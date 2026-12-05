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
