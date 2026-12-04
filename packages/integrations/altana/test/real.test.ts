import { AltanaError, attributionCodes, attributionTag, signerFromPrivateKey } from "@altananetwork/sdk";
import { NotArmedError, type Session } from "@payladder/chain";
import { HttpRequestError, type Hex, type PublicClient } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import { ALTANA_CODE_KIND, mapResult, mapThrown } from "../src/errors.js";
import { AltanaSessionWallet, resolveSessionPaths, type SessionClient } from "../src/real.js";
import { SessionWalletError } from "../src/types.js";

const WALLET = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E" as const;
const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e" as const;
const CODE = "celo_1cf70e86ddb2";
const TX = `0x${"ab".repeat(32)}` as Hex;
const CALLS_ID = `0x${"cd".repeat(32)}` as Hex;
const NOW = new Date("2026-12-04T09:00:00Z");
const armed = () => ({ DRY_RUN: false, MAINNET_ARMED: true });

const signer = signerFromPrivateKey(generatePrivateKey());
const session = {
  walletAddress: WALLET,
  signer,
  publicKey: "0x04" as Hex,
  permissions: { calls: [{ to: USDT, signature: "approve(address,uint256)" }], spend: [{ token: USDT, limit: 40_000_000n, period: "day" }] },
  expiry: Math.floor(Date.parse("2026-12-31T00:00:00Z") / 1000),
} as unknown as Session;

const call = { to: USDT, data: "0x095ea7b3" as Hex };
const taggedInput = `${"0x095ea7b3"}${attributionTag(attributionCodes(["payladder", CODE])).slice(2)}` as Hex;

function make(opts: {
  execute?: SessionClient["execute"];
  input?: Hex;
  hasKey?: boolean | Error;
  flags?: () => { DRY_RUN: boolean; MAINNET_ARMED: boolean };
  expiry?: number;
}) {
  const client = {
    execute: vi.fn(opts.execute ?? (async () => ({ callsId: CALLS_ID, status: "CONFIRMED" as const, transactionHash: TX, statusCode: 200 }))),
    quoteExecute: vi.fn(async () => ({ fee: 1000n, feeToken: USDT, feeTokenDeficit: 0n })),
  };
  const publicClient = {
    getTransaction: vi.fn(async () => ({ input: opts.input ?? taggedInput })),
    // SDK accountHasKey = readContract(getKey): resolves -> key held; a non-transport error (the
    // account's revert) -> not held; a viem transport error -> thrown (unknown).
    readContract: vi.fn(async () => {
      if (opts.hasKey instanceof Error) throw opts.hasKey;
      if (opts.hasKey === false) throw new Error("execution reverted: KeyDoesNotExist()");
      return { expiry: 0, keyType: 2, isSuperAdmin: false, publicKey: "0x04" };
    }),
  };
  const w = new AltanaSessionWallet({
    session: opts.expiry ? ({ ...session, expiry: opts.expiry } as Session) : session,
    client: client as unknown as SessionClient,
    publicClient: publicClient as unknown as PublicClient,
    attributionCode: CODE,
    feeToken: USDT,
    flags: opts.flags ?? armed,
    now: () => NOW,
  });
  return { w, client, publicClient };
}

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof SessionWalletError) return e.kind;
    throw e;
  }
}

describe("AltanaSessionWallet.execute", () => {
  it("refuses before signing when not armed (rule 5)", async () => {
    const { w, client } = make({ flags: () => ({ DRY_RUN: true, MAINNET_ARMED: false }) });
    await expect(w.execute([call])).rejects.toBeInstanceOf(NotArmedError);
    const { w: w2, client: c2 } = make({ flags: () => ({ DRY_RUN: false, MAINNET_ARMED: false }) });
    await expect(w2.execute([call])).rejects.toBeInstanceOf(NotArmedError);
    expect(client.execute).not.toHaveBeenCalled();
    expect(c2.execute).not.toHaveBeenCalled();
  });

  it("sends the session batch with feeToken USD₮, then verifies the tag", async () => {
    const { w, client } = make({});
    const out = await w.execute([call]);
    expect(client.execute).toHaveBeenCalledWith({ session: expect.anything(), calls: [call], feeToken: USDT });
    expect(out).toMatchObject({ txHash: TX, callsId: CALLS_ID, tagVerified: true, codes: ["altana", "payladder", CODE] });
    expect(out.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("reports an untagged tx (SDK fallback, Q-TAG-6) as tagVerified false, not as success-with-tag", async () => {
    const { w } = make({ input: "0x095ea7b3" });
    expect(await w.execute([call])).toMatchObject({ tagVerified: false, codes: [] });
  });

  it("an expired session is refused locally, before the relay", async () => {
    const { w, client } = make({ expiry: Math.floor(NOW.getTime() / 1000) });
    expect(await kindOf(w.execute([call]))).toBe("SESSION_EXPIRED");
    expect(client.execute).not.toHaveBeenCalled();
  });

  it("FAILED 3xx before inclusion -> RELAY_FAILED with the status code; no key read", async () => {
    const { w, publicClient } = make({ execute: async () => ({ callsId: CALLS_ID, status: "FAILED", statusCode: 300 }) });
    await expect(w.execute([call])).rejects.toMatchObject({ kind: "RELAY_FAILED", statusCode: 300, callsId: CALLS_ID });
    expect(publicClient.readContract).not.toHaveBeenCalled();
  });

  it("PENDING -> PENDING (may still land: reconcile, never retry blindly)", async () => {
    const { w } = make({ execute: async () => ({ callsId: CALLS_ID, status: "PENDING", statusCode: 100 }) });
    await expect(w.execute([call])).rejects.toMatchObject({ kind: "PENDING", statusCode: 100 });
  });

  it("thrown AltanaError codes map through the table", async () => {
    const { w } = make({
      execute: async () => {
        throw new AltanaError({ code: "spend_limit_exceeded", statement: "cap", action: "grant a new session" });
      },
    });
    await expect(w.execute([call])).rejects.toMatchObject({ kind: "SESSION_LIMIT", altanaCode: "spend_limit_exceeded" });
  });

  it("a thrown refusal with the key gone -> SESSION_REVOKED, keeping the relay code", async () => {
    const refuse = async () => {
      throw new AltanaError({ code: "call_not_permitted", statement: "not allowed", action: "grant a new session" });
    };
    const { w } = make({ execute: refuse, hasKey: false });
    await expect(w.execute([call])).rejects.toMatchObject({ kind: "SESSION_REVOKED", altanaCode: "call_not_permitted" });
    const { w: still } = make({ execute: refuse, hasKey: true });
    await expect(still.execute([call])).rejects.toMatchObject({ kind: "SESSION_NOT_ALLOWED" });
    const { w: unreadable, publicClient } = make({ execute: refuse, hasKey: new HttpRequestError({ url: "http://rpc" }) });
    await expect(unreadable.execute([call])).rejects.toMatchObject({ kind: "SESSION_NOT_ALLOWED" });
    expect(publicClient.readContract).toHaveBeenCalled();
  });

  it("a thrown relay outage does not trigger a key read", async () => {
    const { w, publicClient } = make({
      execute: async () => {
        throw new AltanaError({ code: "relay_unreachable", statement: "down", action: "retry" });
      },
    });
    await expect(w.execute([call])).rejects.toMatchObject({ kind: "RELAY_FAILED" });
    expect(publicClient.readContract).not.toHaveBeenCalled();
  });
});

describe("error mapping table (docs.altana.network/sdk/errors)", () => {
  it.each([
    ["spend_limit_exceeded", "SESSION_LIMIT"],
    ["call_not_permitted", "SESSION_NOT_ALLOWED"],
    ["session_expired", "SESSION_EXPIRED"],
    ["insufficient_funds", "RELAY_FAILED"],
    ["quote_expired", "RELAY_FAILED"],
    ["relay_unreachable", "RELAY_FAILED"],
    ["chain_not_served", "RELAY_FAILED"],
    ["wallet_unknown_to_relay", "RELAY_FAILED"],
    ["price_unavailable", "RELAY_FAILED"],
    ["prices_stale", "RELAY_FAILED"],
    ["unknown", "UNKNOWN"],
  ] as const)("AltanaError %s -> %s", (code, kind) => {
    expect(mapThrown(new AltanaError({ code, statement: "s", action: "a" })).kind).toBe(kind);
    expect(ALTANA_CODE_KIND[code]).toBe(kind);
  });

  it("finds an AltanaError wrapped in a cause chain", () => {
    const inner = new AltanaError({ code: "call_not_permitted", statement: "s", action: "a" });
    expect(mapThrown(new Error("outer", { cause: inner })).kind).toBe("SESSION_NOT_ALLOWED");
  });

  it.each([
    ["The relay rejected ... intent reverted: ExceededSpendLimit(0x48065f…)", "SESSION_LIMIT"],
    ["... intent reverted: NoSpendPermissions(0xd76f5f…)", "SESSION_LIMIT"],
    ["fee token not supported", "UNKNOWN"],
  ])("plain Error %j -> %s", (msg, kind) => expect(mapThrown(new Error(msg)).kind).toBe(kind));

  it.each([
    [{ status: "FAILED", statusCode: 300 }, undefined, "RELAY_FAILED"],
    [{ status: "FAILED", statusCode: 404 }, undefined, "RELAY_FAILED"],
    [{ status: "FAILED", statusCode: 500 }, false, "RELAY_FAILED"],
    [{ status: "FAILED", statusCode: 500 }, true, "SESSION_REVOKED"],
    [{ status: "FAILED", statusCode: 600 }, undefined, "RELAY_FAILED"],
    [{ status: "FAILED" }, true, "SESSION_REVOKED"],
    [{ status: "PENDING", statusCode: 100 }, undefined, "PENDING"],
    [{ status: "PENDING" }, undefined, "PENDING"],
  ] as const)("result %j, key revoked %s -> %s", (r, revoked, kind) => {
    const e = mapResult({ ...r, callsId: CALLS_ID }, revoked);
    expect(e.kind).toBe(kind);
    if ("statusCode" in r) expect(e.statusCode).toBe(r.statusCode);
  });

  it("isSessionPolicy marks the kinds that should pause AUTO", () => {
    expect(new SessionWalletError("SESSION_LIMIT", "x").isSessionPolicy).toBe(true);
    expect(new SessionWalletError("RELAY_FAILED", "x").isSessionPolicy).toBe(false);
    expect(new SessionWalletError("PENDING", "x").isSessionPolicy).toBe(false);
  });
});

describe("status", () => {
  it("reports caps from the session, spentThisPeriod unknown (no documented read)", async () => {
    const { w } = make({});
    const s = await w.status();
    expect(s.caps).toEqual([{ token: USDT, limit: 40_000_000n, period: "day", spentThisPeriod: undefined }]);
    expect(s.unknown).toContain("caps.spentThisPeriod");
    expect(s.expiresAt.toISOString()).toBe("2026-12-31T00:00:00.000Z");
    expect(s.revoked).toBe(false);
  });

  it("revoked is unknown (not false) when the key read fails", async () => {
    const { w } = make({ hasKey: new HttpRequestError({ url: "https://forno.celo.org" }) });
    const s = await w.status();
    expect(s.revoked).toBeUndefined();
    expect(s.unknown).toContain("revoked");
  });
});

describe("revocation read", () => {
  it("key gone -> revoked true; and an on-chain FAILED then maps to SESSION_REVOKED", async () => {
    const { w } = make({ hasKey: false, execute: async () => ({ callsId: CALLS_ID, status: "FAILED", statusCode: 500, transactionHash: TX }) });
    expect((await w.status()).revoked).toBe(true);
    await expect(w.execute([call])).rejects.toMatchObject({ kind: "SESSION_REVOKED", statusCode: 500, txHash: TX });
  });

  it("key still there + on-chain FAILED -> RELAY_FAILED (a policy or swap revert, not revocation)", async () => {
    const { w } = make({ hasKey: true, execute: async () => ({ callsId: CALLS_ID, status: "FAILED", statusCode: 500 }) });
    await expect(w.execute([call])).rejects.toMatchObject({ kind: "RELAY_FAILED", statusCode: 500 });
  });
});

describe("resolveSessionPaths", () => {
  it("resolves relative paths against the base dir, keeps absolute ones, defaults when empty", () => {
    const base = process.platform === "win32" ? "D:\\repo" : "/repo";
    const r = resolveSessionPaths({ SESSION_JSON_PATH: "", SESSION_KEY_PATH: "keys/a.key" }, base);
    expect(r.jsonPath.replace(/\\/g, "/")).toMatch(/repo\/\.session\/agent\.session\.json$/);
    expect(r.keyPath.replace(/\\/g, "/")).toMatch(/repo\/keys\/a\.key$/);
  });
});
