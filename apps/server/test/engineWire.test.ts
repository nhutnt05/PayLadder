import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { engineHandleFromEnv } from "../src/engine/wire.js";

// No network: building the handle creates a viem client but makes no request.
const prisma = {} as PrismaClient;
const ADDR = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";

describe("engineHandleFromEnv, ENGINE_MODE=off", () => {
  it("off on purpose still exposes the treasury address read-only (no key needed)", () => {
    const h = engineHandleFromEnv({ prisma, baseDir: ".", env: { ENGINE_MODE: "off", ALTANA_WALLET_ADDRESS: ADDR, ATTRIBUTION_CODE: "celo_1cf70e86ddb2", CELO_RPC_URL: "https://forno.celo.org" } });
    expect(h.kind).toBe("off");
    expect(h.disabledReason).toBe("ENGINE_MODE=off");
    expect(h.walletAddress).toBe(ADDR);
    expect(h.chain).toBeDefined();
    expect(h.scheduler).toBeUndefined();
    expect(h.wallet).toBeUndefined();
  });

  it("off without chain settings: plain off, no address", () => {
    const h = engineHandleFromEnv({ prisma, baseDir: ".", env: { ENGINE_MODE: "off" } });
    expect(h).toMatchObject({ kind: "off", disabledReason: "ENGINE_MODE=off" });
    expect(h.walletAddress).toBeUndefined();
  });
});

describe("GET /insights and the engine state", () => {
  it("agent off on purpose: no 'not running' finding; off for another reason: one, with the reason", async () => {
    const { makeApp, AUTH } = await import("./helpers.js");
    const flags = () => ({ DRY_RUN: true, MAINNET_ARMED: false });
    const onPurpose = await makeApp({ engine: () => ({ kind: "off", disabledReason: "ENGINE_MODE=off", flags }) });
    const a = (await onPurpose.app.inject({ method: "GET", url: "/api/v1/insights", headers: AUTH })).json() as { items: { id: string }[] };
    expect(a.items.find((i) => i.id === "engine-off")).toBeUndefined();
    await onPurpose.close();
    const broken = await makeApp({ engine: () => ({ kind: "off", disabledReason: "Session file not found", flags }) });
    const b = (await broken.app.inject({ method: "GET", url: "/api/v1/insights", headers: AUTH })).json() as { items: { id: string; detail: string; href: string }[] };
    expect(b.items.find((i) => i.id === "engine-off")).toMatchObject({ detail: "Session file not found. Wallet payments still work.", href: "/dashboard" });
    await broken.close();
  });
});

describe("engineHandleFromEnv on a hosted server (Render-like env, no local files)", async () => {
  // The server does not depend on the SDK directly: load the copy packages/chain uses.
  const { fileURLToPath, pathToFileURL } = await import("node:url");
  const { join } = await import("node:path");
  const chainDir = fileURLToPath(new URL("../../../packages/chain", import.meta.url));
  const sdkDir = join(chainDir, "node_modules", "@altananetwork", "sdk");
  type Sdk = {
    signerFromPrivateKey(k: string): { publicKey: string };
    serializeSession(s: { walletAddress: string; signer: unknown; publicKey: string; permissions: object; expiry: number }): unknown;
  };
  const sdk = (await import(pathToFileURL(join(sdkDir, "dist", "index.js")).href)) as Sdk;
  const { serializeSession, signerFromPrivateKey } = sdk;
  const { newSessionPrivateKey } = await import("@payladder/chain");
  const HOSTED = {
    ENGINE_MODE: "real",
    SERVER_HOST: "0.0.0.0",
    ALTANA_WALLET_ADDRESS: ADDR,
    ATTRIBUTION_CODE: "celo_1cf70e86ddb2",
    CELO_RPC_URL: "https://forno.celo.org",
    DRY_RUN: "true",
    MAINNET_ARMED: "false",
  };
  function sessionSecrets(walletAddress = ADDR) {
    const key = newSessionPrivateKey();
    const signer = signerFromPrivateKey(key);
    const session = serializeSession({ walletAddress, signer, publicKey: signer.publicKey, permissions: { spend: [] }, expiry: Math.floor(Date.now() / 1000) + 86_400 });
    const envelope = { version: 1, network: "mainnet", chainId: 42220, walletAddress, keyId: `0x${"ab".repeat(32)}`, grantedAt: new Date().toISOString(), session };
    return { AGENT_SESSION_JSON_B64: Buffer.from(JSON.stringify(envelope)).toString("base64"), AGENT_SESSION_KEY: key };
  }

  it("without session secrets: stays off with a reason naming the variables, never a disk path", () => {
    const h = engineHandleFromEnv({ prisma, baseDir: "D:\IT\Intern\PayLadder", env: HOSTED });
    expect(h.kind).toBe("off");
    if (h.kind !== "off") return;
    expect(h.disabledReason).toMatch(/AGENT_SESSION_JSON_B64 and AGENT_SESSION_KEY/);
    expect(h.disabledReason).not.toMatch(/\.session|D:\|agent\.session\.json/);
    expect(h.walletAddress).toBe(ADDR); // the treasury balance still shows
  });

  it("with valid session secrets: starts the real engine behind the signing guard, without any file", async () => {
    const secrets = sessionSecrets();
    const h = engineHandleFromEnv({ prisma, baseDir: "/nonexistent", env: { ...HOSTED, ...secrets } });
    expect(h.kind).toBe("real");
    if (h.kind !== "real") return;
    expect(h.wallet?.address).toBe(ADDR);
    // DRY_RUN=true: the guard refuses before any signer or network is touched, and says why.
    await expect(h.wallet!.execute([{ to: ADDR, data: "0x" }])).rejects.toThrow(/signing guard: not armed/);
    expect(JSON.stringify(h)).not.toContain(secrets.AGENT_SESSION_KEY.slice(2));
  });

  it("signer mismatch: a session for another wallet, or ALTANA_WALLET_ADDRESS off the registered wallet, keeps the agent off", () => {
    const other = "0x000000000000000000000000000000000000bEEF";
    const a = engineHandleFromEnv({ prisma, baseDir: ".", env: { ...HOSTED, ...sessionSecrets(other) } });
    expect(a.kind === "off" && a.disabledReason).toMatch(/expected 0xaC9309a1C6C150D98111AfffF851D07AD650CB5E/);
    const b = engineHandleFromEnv({ prisma, baseDir: ".", env: { ...HOSTED, ...sessionSecrets(other), ALTANA_WALLET_ADDRESS: other } });
    expect(b.kind === "off" && b.disabledReason).toMatch(/Signer mismatch.*authorized agent wallet is 0xaC9309a1C6C150D98111AfffF851D07AD650CB5E/);
  });

  it("direct mode (the owner's admin key) is refused on a hosted server", () => {
    const h = engineHandleFromEnv({ prisma, baseDir: ".", env: { ...HOSTED, WALLET_MODE: "direct" } });
    expect(h.kind === "off" && h.disabledReason).toMatch(/not loopback/);
  });
});
