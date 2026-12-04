// Sandbox API (Celo Sepolia) end to end against a fake chain: register → faucet → session key →
// granted → identity → quote → approve → attacks → revoke → after-revoke attempt → receipt.
import { randomBytes } from "node:crypto";
import { MockTokenAbi, parseDeployment, SESSION_LIMITS, type SandboxCall } from "@payladder/sandbox";
import { decodeFunctionData, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decideFaucet, type FaucetPolicy } from "../src/sandbox/faucet.js";
import type { SandboxIO } from "../src/sandbox/io.js";
import { RateLimiter } from "../src/sandbox/rateLimit.js";
import { shortError, type SandboxDeps } from "../src/sandbox/routes.js";
import { hashToken, SecretBox, tokenMatches } from "../src/sandbox/secrets.js";
import { SandboxStore } from "../src/sandbox/store.js";
import { makeApp, type TestCtx } from "./helpers.js";

const D = parseDeployment({
  chainId: 11142220,
  tusdt: "0x1111111111111111111111111111111111111111",
  tngn: "0x2222222222222222222222222222222222222222",
  reactor: "0x3333333333333333333333333333333333333333",
  deployer: "0x4444444444444444444444444444444444444444",
  deployedAt: "2026-12-05T00:00:00Z",
  txs: {},
});
const WALLET = "0x52908400098527886E0F7030069857D2E4169EE7";
const RECIPIENT = "0x8ba1f109551bD432803012645Ac136ddd64DBA72";
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

/** A fake Celo Sepolia that enforces the session like the wallet would (allowlist, tNGN cap, revoke). */
class FakeChain implements SandboxIO {
  deployment = D;
  faucetAddress = "0x2b82DC93C1a72162cdFdB5E84270bc088c2D7711" as Address;
  attributionCode = "celo_test";
  faucetWei = 10n * 10n ** 18n;
  live = new Set<string>();
  agents = 0n;
  dripped: Address[] = [];
  executed: SandboxCall[][] = [];
  spentTngn = 0n;
  n = 0;
  async referenceRateWad() {
    return 1441_250000000000000000n;
  }
  async faucetBalance() {
    return this.faucetWei;
  }
  async drip(to: Address) {
    this.dripped.push(to);
    return [hash(++this.n), hash(++this.n), hash(++this.n)];
  }
  async balances() {
    return { native: 6n * 10n ** 17n, tusdt: 50_000000n, tngn: 20_000_000000n };
  }
  async sessionLive(wallet: Address, key: Hex) {
    return this.live.has(`${wallet}:${key}`);
  }
  async agentCount() {
    return this.agents;
  }
  async execute(session: { walletAddress: string; publicKey: string }, privateKey: Hex, calls: readonly SandboxCall[]) {
    expect(privateKey).toMatch(/^0x[0-9a-f]{64}$/);
    if (!this.live.has(`${session.walletAddress}:${session.publicKey}`)) throw new Error("Unauthorized: key not authorized\nstack…");
    for (const c of calls) {
      if (c.to === D.reactor) continue; // swap: allowed, no cap of its own here
      const fn = decodeFunctionData({ abi: MockTokenAbi, data: c.data }).functionName;
      const ok = (c.to === D.tusdt && fn === "approve") || (c.to === D.tngn && fn === "transfer");
      if (!ok) throw new Error(`ExceededSpendLimit or call not allowed: ${fn} on ${c.to}`);
      if (c.to === D.tngn && fn === "transfer") {
        const amount = (decodeFunctionData({ abi: MockTokenAbi, data: c.data }).args as readonly [string, bigint])[1];
        if (this.spentTngn + amount > SESSION_LIMITS.tngnPerDay) throw new Error("ExceededSpendLimit(tNGN)");
        this.spentTngn += amount;
      }
    }
    this.executed.push([...calls]);
    return { transactionHash: hash(++this.n), status: "CONFIRMED" };
  }
  async tagCodes() {
    return ["altana", "payladder", "celo_test"];
  }
}

const POLICY: FaucetPolicy = { enabled: true, dailyBudgetWei: 6n * 10n ** 18n, perIpPerDay: 3, reserveWei: 5n * 10n ** 16n };

describe("sandbox API", () => {
  let ctx: TestCtx;
  let chain: FakeChain;
  let store: SandboxStore;
  let clock: Date;
  let token: string;
  const H = () => ({ "x-sandbox-token": token });

  beforeEach(async () => {
    chain = new FakeChain();
    store = new SandboxStore(":memory:");
    clock = new Date("2026-12-05T08:00:00Z");
    const sandbox: SandboxDeps = { store, io: chain, box: new SecretBox(randomBytes(32).toString("hex")), faucet: { ...POLICY }, now: () => clock };
    ctx = await makeApp({ sandbox });
    const res = await ctx.app.inject({ method: "POST", url: "/api/v1/sandbox/wallets", payload: { address: WALLET.toLowerCase(), passkeyId: "cred-1" } });
    expect(res.statusCode).toBe(201);
    token = res.json().token;
  });
  afterEach(async () => {
    await ctx.close();
    store.close();
  });

  const post = (url: string, payload: unknown = {}, headers = H()) => ctx.app.inject({ method: "POST", url: `/api/v1/sandbox${url}`, headers, payload: payload as object });
  const get = (url: string, headers = H()) => ctx.app.inject({ method: "GET", url: `/api/v1/sandbox${url}`, headers });

  async function grant() {
    const k = (await post(`/wallets/${WALLET}/session-key`)).json();
    chain.live.add(`${WALLET}:${k.sessionPublicKey}`);
    const r = await post(`/wallets/${WALLET}/granted`, { txHash: hash(900), session: { walletAddress: WALLET, publicKey: k.sessionPublicKey, expiry: k.expiry, permissions: {} } });
    expect(r.statusCode, r.body).toBe(200);
    return k as { sessionPublicKey: Hex; sessionAddress: Address };
  }

  it("config is public and describes the session the visitor will grant", async () => {
    const c = (await ctx.app.inject({ method: "GET", url: "/api/v1/sandbox/config" })).json();
    expect(c.chainId).toBe(11142220);
    expect(c.permissions.calls).toHaveLength(3);
    expect(c.limits.tngnPerDay).toBe("10000000000");
    expect(JSON.stringify(c)).not.toMatch(/privateKey|secret/i);
  });

  it("a wallet registers once; the token is required afterwards", async () => {
    expect((await ctx.app.inject({ method: "POST", url: "/api/v1/sandbox/wallets", payload: { address: WALLET } })).statusCode).toBe(409);
    expect((await get(`/wallets/${WALLET}`, {} as { "x-sandbox-token": string })).statusCode).toBe(401);
    expect((await get(`/wallets/${WALLET}`, { "x-sandbox-token": "wrong" })).statusCode).toBe(401);
    const me = (await get(`/wallets/${WALLET}`)).json();
    expect(me.steps).toMatchObject({ granted: false, paid: false });
  });

  it("the full flow A→Z", async () => {
    // faucet
    const f = await post(`/wallets/${WALLET}/faucet`);
    expect(f.statusCode, f.body).toBe(200);
    expect(f.json().txs).toHaveLength(3);
    expect(chain.dripped).toEqual([WALLET]);

    // session key: public half only
    const k = (await post(`/wallets/${WALLET}/session-key`)).json();
    expect(k.sessionPublicKey).toMatch(/^0x04/);
    expect(JSON.stringify(k)).not.toMatch(/privateKey/);
    expect(k.permissions.spend[1].limit).toBe("10000000000");
    // the stored key is encrypted
    const row = store.wallet(WALLET)!;
    expect(row.session_key_enc).toMatch(/^v1\./);

    // granted is checked onchain
    const notYet = await post(`/wallets/${WALLET}/granted`, { session: { walletAddress: WALLET, publicKey: k.sessionPublicKey, expiry: k.expiry, permissions: {} } });
    expect(notYet.json().error.code).toBe("not_on_chain");
    chain.live.add(`${WALLET}:${k.sessionPublicKey}`);
    expect((await post(`/wallets/${WALLET}/granted`, { txHash: hash(901), session: { walletAddress: WALLET, publicKey: k.sessionPublicKey, expiry: k.expiry, permissions: {} } })).statusCode).toBe(200);

    // identity, checked onchain
    expect((await post(`/wallets/${WALLET}/identity`, {})).json().error.code).toBe("no_identity");
    chain.agents = 1n;
    expect((await post(`/wallets/${WALLET}/identity`, { agentId: "17", txHash: hash(902) })).statusCode).toBe(200);

    // invoice → quote → approve: two executes, tagged
    const q = await post(`/wallets/${WALLET}/quote`, { recipient: RECIPIENT, amount: "2000" });
    expect(q.statusCode, q.body).toBe(201);
    const quote = q.json();
    expect(quote).toMatchObject({ status: "AWAITING_APPROVAL", buyAmount: "2000000000", sellAmount: "1387685" });
    const paid = (await post(`/payouts/${quote.id}/approve`)).json();
    expect(paid.status, paid.error).toBe("PAID");
    expect(chain.executed).toHaveLength(2);
    expect(chain.executed[0]!.map((c) => c.to)).toEqual([D.tusdt, D.reactor]);
    expect(chain.executed[1]!.map((c) => c.to)).toEqual([D.tngn]);
    expect(paid.tagCodes).toContain("celo_test");
    expect(paid.payTxUrl).toMatch(/^https:\/\/sepolia\.celoscan\.io\/tx\/0x/);
    expect((await post(`/payouts/${quote.id}/approve`)).statusCode).toBe(409); // never twice

    // attacks: all refused by the (fake) wallet; refusals recorded
    for (const a of ["over_cap", "steal_usdt", "forbidden_call"]) {
      const r = (await post(`/wallets/${WALLET}/attack`, { attack: a })).json();
      expect(r.outcome, `${a}: ${r.detail}`).toBe("refused");
    }
    expect((await post(`/wallets/${WALLET}/attack`, { attack: "after_revoke" })).json().error.code).toBe("not_revoked");

    // revoke is checked onchain
    expect((await post(`/wallets/${WALLET}/revoked`, { txHash: hash(903) })).json().error.code).toBe("still_live");
    chain.live.clear();
    expect((await post(`/wallets/${WALLET}/revoked`, { txHash: hash(903) })).statusCode).toBe(200);
    const after = (await post(`/wallets/${WALLET}/attack`, { attack: "after_revoke" })).json();
    expect(after.outcome).toBe("refused");
    expect(after.detail).toBe("Unauthorized: key not authorized"); // first line only
    expect((await post(`/wallets/${WALLET}/quote`, { recipient: RECIPIENT, amount: "10" })).json().error.code).toBe("revoked");

    // progress
    const me = (await get(`/wallets/${WALLET}`)).json();
    expect(me.steps).toEqual({ funded: true, granted: true, identity: true, paid: true, hacked: true, revoked: true, blockedAfterRevoke: true });

    // public receipt, no token needed
    const receipt = await ctx.app.inject({ method: "GET", url: `/api/v1/sandbox/receipts/${quote.id}` });
    expect(receipt.statusCode).toBe(200);
    expect(receipt.json()).toMatchObject({ status: "PAID", wallet: WALLET, recipient: RECIPIENT, sessionGrantTx: hash(901) });
  });

  it("a payout is refused before a grant, above the maximum, and after 10 minutes", async () => {
    expect((await post(`/wallets/${WALLET}/quote`, { recipient: RECIPIENT, amount: "100" })).json().error.code).toBe("not_granted");
    await grant();
    expect((await post(`/wallets/${WALLET}/quote`, { recipient: RECIPIENT, amount: "5000.000001" })).statusCode).toBe(400);
    expect((await post(`/wallets/${WALLET}/quote`, { recipient: RECIPIENT, amount: "1.1234567" })).statusCode).toBe(400);
    const q = (await post(`/wallets/${WALLET}/quote`, { recipient: RECIPIENT, amount: "100" })).json();
    clock = new Date(clock.getTime() + 11 * 60 * 1000);
    expect((await post(`/payouts/${q.id}/approve`)).json().error.code).toBe("quote_expired");
    expect(chain.executed).toHaveLength(0);
  });

  it("another visitor's token cannot approve, reject or attack", async () => {
    await grant();
    const q = (await post(`/wallets/${WALLET}/quote`, { recipient: RECIPIENT, amount: "100" })).json();
    const other = await ctx.app.inject({ method: "POST", url: "/api/v1/sandbox/wallets", payload: { address: RECIPIENT } });
    const H2 = { "x-sandbox-token": other.json().token as string };
    expect((await post(`/payouts/${q.id}/approve`, {}, H2)).statusCode).toBe(401);
    expect((await post(`/payouts/${q.id}/reject`, {}, H2)).statusCode).toBe(401);
    expect((await post(`/wallets/${WALLET}/attack`, { attack: "over_cap" }, H2)).statusCode).toBe(401);
    expect(chain.executed).toHaveLength(0);
  });

  it("the faucet gives once per wallet per 24 h", async () => {
    expect((await post(`/wallets/${WALLET}/faucet`)).statusCode).toBe(200);
    const again = await post(`/wallets/${WALLET}/faucet`);
    expect(again.statusCode).toBe(429);
    expect(again.json().error.code).toBe("wallet_limit");
    expect(chain.dripped).toHaveLength(1);
  });

  it("the faucet kill switch and an empty faucet stop it, without touching the chain", async () => {
    await ctx.close();
    const off = new FakeChain();
    const s2 = new SandboxStore(":memory:");
    ctx = await makeApp({ sandbox: { store: s2, io: off, box: new SecretBox(randomBytes(32).toString("hex")), faucet: { ...POLICY, enabled: false }, now: () => clock } });
    const t = (await ctx.app.inject({ method: "POST", url: "/api/v1/sandbox/wallets", payload: { address: WALLET } })).json().token;
    const r = await ctx.app.inject({ method: "POST", url: `/api/v1/sandbox/wallets/${WALLET}/faucet`, headers: { "x-sandbox-token": t } });
    expect([r.statusCode, r.json().error.code]).toEqual([503, "faucet_disabled"]);
    expect(off.dripped).toEqual([]);
    s2.close();
  });

  it("rate limits writes per IP", async () => {
    await ctx.close();
    const s2 = new SandboxStore(":memory:");
    ctx = await makeApp({ sandbox: { store: s2, io: new FakeChain(), box: new SecretBox(randomBytes(32).toString("hex")), faucet: POLICY, now: () => clock, writesPerMinute: 2 } });
    const codes = [];
    for (let i = 0; i < 3; i++) {
      const addr = `0x${String(i + 1).repeat(40)}`;
      codes.push((await ctx.app.inject({ method: "POST", url: "/api/v1/sandbox/wallets", payload: { address: addr } })).statusCode);
    }
    expect(codes).toEqual([201, 201, 429]);
    s2.close();
  });

  it("owner routes stay closed to sandbox visitors", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: H() })).statusCode).toBe(401);
  });
});

describe("sandbox off", () => {
  it("config says it is off; the other routes do not exist", async () => {
    const ctx = await makeApp();
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/sandbox/config" })).json()).toEqual({ enabled: false });
    expect((await ctx.app.inject({ method: "POST", url: "/api/v1/sandbox/wallets", payload: { address: WALLET } })).statusCode).toBe(404);
    await ctx.close();
  });
});

describe("faucet policy", () => {
  const base = { policy: POLICY, now: new Date("2026-12-05T08:00:00Z"), dropWei: 6n * 10n ** 17n, walletDrops: [], ipDropsLast24h: 0, spentTodayWei: 0n, faucetBalanceWei: 10n ** 19n };
  it("allows a first drop", () => expect(decideFaucet(base)).toEqual({ ok: true }));
  it("one per wallet per 24 h, with the time it opens again", () => {
    const d = decideFaucet({ ...base, walletDrops: ["2026-12-05T07:00:00.000Z"] });
    expect(d).toMatchObject({ ok: false, code: "wallet_limit", retryAt: "2026-12-06T07:00:00.000Z" });
  });
  it("per IP", () => expect(decideFaucet({ ...base, ipDropsLast24h: 3 })).toMatchObject({ ok: false, code: "ip_limit" }));
  it("daily budget, reopening at 00:00 UTC", () => {
    expect(decideFaucet({ ...base, spentTodayWei: 54n * 10n ** 17n })).toEqual({ ok: true });
    expect(decideFaucet({ ...base, spentTodayWei: 55n * 10n ** 17n })).toMatchObject({ ok: false, code: "daily_budget", retryAt: "2026-12-06T00:00:00.000Z" });
  });
  it("stops when the faucet would go below its reserve", () => {
    expect(decideFaucet({ ...base, faucetBalanceWei: 6n * 10n ** 17n })).toMatchObject({ ok: false, code: "faucet_empty" });
  });
  it("kill switch first", () => expect(decideFaucet({ ...base, policy: { ...POLICY, enabled: false } })).toMatchObject({ code: "faucet_disabled" }));
});

describe("secrets and limiter", () => {
  it("SecretBox round-trips and detects tampering", () => {
    const box = new SecretBox(randomBytes(32).toString("hex"));
    const sealed = box.seal("0xabc");
    expect(sealed).not.toContain("abc");
    expect(box.open(sealed)).toBe("0xabc");
    const parts = sealed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => box.open(parts.join("."))).toThrow();
    expect(() => new SecretBox("00")).toThrow(/32 bytes/);
  });
  it("tokens are compared by hash", () => {
    expect(tokenMatches("t", hashToken("t"))).toBe(true);
    expect(tokenMatches("u", hashToken("t"))).toBe(false);
    expect(tokenMatches(undefined, hashToken("t"))).toBe(false);
  });
  it("RateLimiter windows reset", () => {
    let t = 0;
    const l = new RateLimiter(2, 1000, () => t);
    expect([l.hit("a"), l.hit("a"), l.hit("a")]).toEqual([0, 0, 1]);
    t = 1000;
    expect(l.hit("a")).toBe(0);
  });
  it("shortError keeps the first line and trims long hex", () => {
    expect(shortError(new Error(`bad 0x${"ab".repeat(60)}\nstack`))).toBe("bad 0x…");
  });
});
