// Wallet payments (owner signs in the browser), policies, transaction history and the rule-based assistant.
import { TOKENS } from "@payladder/chain";
import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Address, type Hash, type Log } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { evaluatePayment } from "../src/payments/policy.js";
import { checkReceipt, type ExpectedTransfer, type PaymentVerifier, type VerifyResult } from "../src/payments/verifier.js";
import { AUTH, createRecipient, makeApp, VALID_RECIPIENT, type TestCtx } from "./helpers.js";

const FROM: Address = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const STRANGER: Address = "0x000000000000000000000000000000000000bEEF";
const HASH: Hash = `0x${"ab".repeat(32)}`;

class FakeVerifier implements PaymentVerifier {
  next: VerifyResult = { state: "pending" };
  calls: ExpectedTransfer[] = [];
  async verify(_h: Hash, e: ExpectedTransfer) {
    this.calls.push(e);
    return this.next;
  }
}

let ctx: TestCtx;
let verifier: FakeVerifier;
const post = (url: string, payload?: unknown) => ctx.app.inject({ method: "POST", url: `/api/v1${url}`, headers: AUTH, ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });
const get = (url: string) => ctx.app.inject({ method: "GET", url: `/api/v1${url}`, headers: AUTH });
async function putPolicies(over: Record<string, unknown>) {
  const s = (await get("/settings")).json();
  const body = {
    mode: s.mode,
    leadTimeMin: s.leadTimeMin,
    safetyMarginMin: s.safetyMarginMin,
    maxDeviationBps: s.maxDeviationBps,
    perPayoutMaxUsdt: s.perPayoutMaxUsdtDecimal,
    approveToleranceBps: s.approveToleranceBps,
    ...over,
  };
  const r = await ctx.app.inject({ method: "PUT", url: "/api/v1/settings", headers: AUTH, payload: body });
  expect(r.statusCode, r.body).toBe(200);
  return r.json();
}

beforeEach(async () => {
  verifier = new FakeVerifier();
  ctx = await makeApp({ verifier, attributionCode: "celo_x" });
});
afterEach(() => ctx.close());

describe("policy rules (pure)", () => {
  const base = { paused: false, allowlistOnly: true, dailyLimitEnabled: true, dailyLimitUsdt: 100_000_000n, perPayoutMaxUsdt: 20_000_000n, token: "USDT", amount: 5_000_000n, savedRecipient: true, spentTodayUsdt: 0n };
  it("ready to sign inside every limit", () => expect(evaluatePayment(base)).toEqual({ blocked: null, needsApproval: [] }));
  it("paused blocks", () => expect(evaluatePayment({ ...base, paused: true }).blocked).toMatch(/paused/));
  it("allowlist blocks an unknown address, and allows it when off", () => {
    expect(evaluatePayment({ ...base, savedRecipient: false }).blocked).toMatch(/not a saved recipient/);
    expect(evaluatePayment({ ...base, savedRecipient: false, allowlistOnly: false }).blocked).toBeNull();
  });
  it("over the per-payment maximum or the daily limit needs approval", () => {
    expect(evaluatePayment({ ...base, amount: 25_000_000n }).needsApproval[0]).toMatch(/per-payment maximum/);
    expect(evaluatePayment({ ...base, spentTodayUsdt: 98_000_000n }).needsApproval[0]).toMatch(/daily limit/);
    expect(evaluatePayment({ ...base, spentTodayUsdt: 98_000_000n, dailyLimitEnabled: false }).needsApproval).toEqual([]);
  });
  it("a local-currency payment always needs one approval (no USD value without a quote)", () => {
    expect(evaluatePayment({ ...base, token: "cNGN", amount: 1n }).needsApproval[0]).toMatch(/cannot be valued/);
  });
});

describe("receipt check (pure)", () => {
  const token = TOKENS.USDT.address;
  const log = (from: Address, to: Address, value: bigint, address: Address = token): Log =>
    ({
      address,
      topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from, to } }),
      data: encodeAbiParameters([{ type: "uint256" }], [value]),
      blockHash: HASH,
      blockNumber: 1n,
      logIndex: 0,
      transactionHash: HASH,
      transactionIndex: 0,
      removed: false,
    }) as Log;
  const expected = { token, from: FROM, to: STRANGER, amount: 5_000_000n };
  it("confirms the exact transfer", () => expect(checkReceipt({ status: "success", from: FROM, logs: [log(FROM, STRANGER, 5_000_000n)] }, expected)).toEqual({ ok: true }));
  it("a reverted receipt fails", () => expect(checkReceipt({ status: "reverted", from: FROM, logs: [] }, expected)).toMatchObject({ ok: false }));
  it("wrong amount, token, recipient or signer fails", () => {
    expect(checkReceipt({ status: "success", from: FROM, logs: [log(FROM, STRANGER, 4_000_000n)] }, expected)).toMatchObject({ ok: false });
    expect(checkReceipt({ status: "success", from: FROM, logs: [log(FROM, STRANGER, 5_000_000n, TOKENS.cNGN.address)] }, expected)).toMatchObject({ ok: false });
    expect(checkReceipt({ status: "success", from: FROM, logs: [log(FROM, FROM, 5_000_000n)] }, expected)).toMatchObject({ ok: false });
    expect(checkReceipt({ status: "success", from: STRANGER, logs: [log(FROM, STRANGER, 5_000_000n)] }, expected)).toMatchObject({ ok: false, reason: expect.stringMatching(/not by the connected wallet/) });
  });
});

describe("wallet payments API", () => {
  async function usdtRecipient() {
    return createRecipient(ctx.app, { token: "USDT" });
  }

  it("full path: create → sign-check → submitted → verify pending → verify confirmed", async () => {
    const r = await usdtRecipient();
    const c = await post("/payments", { toAddress: r.address, token: "USDT", amount: "5", memo: "Invoice 12" });
    expect(c.statusCode, c.body).toBe(201);
    const p = c.json();
    expect(p).toMatchObject({ status: "AWAITING_SIGNATURE", amount: "5000000", recipient: { id: r.id }, memo: "Invoice 12" });

    const sc = (await post(`/payments/${p.id}/sign-check`)).json();
    expect(sc).toMatchObject({ ok: true, attributionCode: "celo_x", token: TOKENS.USDT.address, amount: "5000000" });

    expect((await post(`/payments/${p.id}/submitted`, { txHash: HASH, fromAddress: FROM })).json().status).toBe("PROCESSING");
    // A hash alone is not success: still processing while the receipt is missing.
    expect((await post(`/payments/${p.id}/verify`)).json().status).toBe("PROCESSING");
    verifier.next = { state: "confirmed", tagVerified: true, codes: ["payladder", "celo_x"] };
    const done = (await post(`/payments/${p.id}/verify`)).json();
    expect(done).toMatchObject({ status: "CONFIRMED", tagVerified: true, explorerUrl: `https://celoscan.io/tx/${HASH}` });
    expect(verifier.calls.at(-1)).toEqual({ token: TOKENS.USDT.address, from: FROM, to: r.address, amount: 5_000_000n });
  });

  it("a lowercase address matches its saved (checksummed) recipient on the allowlist", async () => {
    const r = await usdtRecipient();
    const c = await post("/payments", { toAddress: r.address.toLowerCase(), token: "USDT", amount: "1" });
    expect(c.statusCode, c.body).toBe(201);
    expect(c.json()).toMatchObject({ status: "AWAITING_SIGNATURE", recipient: { id: r.id }, toAddress: r.address });
  });

  it("the same transaction hash cannot be recorded for two payments", async () => {
    const r = await usdtRecipient();
    const a = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "1" })).json();
    const b = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "2" })).json();
    expect((await post(`/payments/${a.id}/submitted`, { txHash: HASH, fromAddress: FROM })).statusCode).toBe(200);
    const dup = await post(`/payments/${b.id}/submitted`, { txHash: HASH, fromAddress: FROM });
    expect(dup.statusCode).toBe(409);
    expect((await get(`/payments/${b.id}`)).json().status).toBe("AWAITING_SIGNATURE");
  });

  it("preview explains the decision, matches enforcement and writes nothing", async () => {
    const r = await usdtRecipient();
    const ok = (await post("/payments/preview", { toAddress: r.address, token: "USDT", amount: "5" })).json();
    expect(ok).toMatchObject({ decision: "ready", method: "rules" });
    expect(ok.checks.map((c: { id: string; status: string }) => `${c.id}:${c.status}`)).toEqual(["paused:pass", "allowlist:pass", "per-payment:pass", "daily:pass"]);
    expect(ok.signals.map((x: { id: string }) => x.id)).toContain("first");

    const big = (await post("/payments/preview", { toAddress: r.address, token: "USDT", amount: "25" })).json();
    expect(big.decision).toBe("needs_approval");
    expect(big.checks.find((c: { id: string }) => c.id === "per-payment").status).toBe("warn");

    const stranger = (await post("/payments/preview", { toAddress: "0x000000000000000000000000000000000000dEaD", token: "USDT", amount: "1" })).json();
    expect(stranger.decision).toBe("blocked");
    // The same draft is refused by the real create call: the review cannot disagree with enforcement.
    expect((await post("/payments", { toAddress: "0x000000000000000000000000000000000000dEaD", token: "USDT", amount: "1" })).statusCode).toBe(400);

    expect((await get("/payments")).json().items).toHaveLength(0);
    expect((await post("/payments/preview", { toAddress: "0x12", token: "USDT", amount: "1" })).statusCode).toBe(400);
  });

  it("refuses payments and policy changes without owner credentials", async () => {
    const r = await usdtRecipient();
    const anon = (method: "GET" | "POST" | "PUT", url: string, payload?: Record<string, unknown>) => ctx.app.inject({ method, url: `/api/v1${url}`, ...(payload ? { payload } : {}) });
    expect((await anon("POST", "/payments", { toAddress: r.address, token: "USDT", amount: "1" })).statusCode).toBe(401);
    expect((await anon("POST", "/payments/preview", { toAddress: r.address, token: "USDT", amount: "1" })).statusCode).toBe(401);
    expect((await anon("GET", "/payments")).statusCode).toBe(401);
    expect((await anon("PUT", "/settings", { paused: true })).statusCode).toBe(401);
    expect((await get("/settings")).json().paused).toBe(false);
  });

  it("a failed receipt ends FAILED with an understandable reason", async () => {
    const r = await usdtRecipient();
    const p = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "1" })).json();
    await post(`/payments/${p.id}/submitted`, { txHash: HASH, fromAddress: FROM });
    verifier.next = { state: "failed", reason: "The transaction reverted onchain. No funds moved." };
    expect((await post(`/payments/${p.id}/verify`)).json()).toMatchObject({ status: "FAILED", error: /reverted/ });
  });

  it("over the per-payment maximum waits for approval, then can be signed; reject ends it", async () => {
    const r = await usdtRecipient();
    const p = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "25" })).json();
    expect(p.status).toBe("PENDING_APPROVAL");
    expect(p.policyNotes[0]).toMatch(/per-payment maximum/);
    expect((await post(`/payments/${p.id}/sign-check`)).statusCode).toBe(409);
    expect((await post(`/payments/${p.id}/approve`)).json().status).toBe("AWAITING_SIGNATURE");
    expect((await post(`/payments/${p.id}/reject`, { reason: "changed my mind" })).json()).toMatchObject({ status: "REJECTED", error: "changed my mind" });
    expect((await post(`/payments/${p.id}/approve`)).statusCode).toBe(409);
  });

  it("allowlist: an unknown address is refused until the policy is turned off", async () => {
    const r1 = await post("/payments", { toAddress: STRANGER, token: "USDT", amount: "1" });
    expect(r1.statusCode).toBe(400);
    expect(r1.json().error.code).toBe("policy_blocked");
    await putPolicies({ allowlistOnly: false });
    expect((await post("/payments", { toAddress: STRANGER, token: "USDT", amount: "1" })).json().status).toBe("AWAITING_SIGNATURE");
  });

  it("pause refuses new payments, approvals and signing", async () => {
    const r = await usdtRecipient();
    const p = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "1" })).json();
    await putPolicies({ paused: true });
    expect((await post("/payments", { toAddress: r.address, token: "USDT", amount: "1" })).statusCode).toBe(409);
    expect((await post(`/payments/${p.id}/sign-check`)).statusCode).toBe(409);
    await putPolicies({ paused: false });
    expect((await post(`/payments/${p.id}/sign-check`)).statusCode).toBe(200);
  });

  it("daily limit counts processing and confirmed USD₮ payments of the day", async () => {
    const r = await usdtRecipient();
    await putPolicies({ dailyLimitUsdt: "10" });
    const a = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "8" })).json();
    expect(a.status).toBe("AWAITING_SIGNATURE");
    await post(`/payments/${a.id}/submitted`, { txHash: HASH, fromAddress: FROM });
    const b = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "3" })).json();
    expect(b.status).toBe("PENDING_APPROVAL");
    expect(b.policyNotes[0]).toMatch(/daily limit/);
  });

  it("the same transaction hash cannot be recorded twice; bad input is a 400", async () => {
    const r = await usdtRecipient();
    const a = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "1" })).json();
    const b = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "1" })).json();
    await post(`/payments/${a.id}/submitted`, { txHash: HASH, fromAddress: FROM });
    expect((await post(`/payments/${b.id}/submitted`, { txHash: HASH, fromAddress: FROM })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await post("/payments", { toAddress: r.address, token: "USDT", amount: "0" })).statusCode).toBe(400);
    expect((await post("/payments", { toAddress: "0x123", token: "USDT", amount: "1" })).statusCode).toBe(400);
  });

  it("settings expose and audit the policies", async () => {
    const s = await putPolicies({ paused: true, dailyLimitEnabled: false, dailyLimitUsdt: "250", allowlistOnly: false });
    expect(s).toMatchObject({ paused: true, dailyLimitEnabled: false, dailyLimitUsdt: "250000000", dailyLimitUsdtDecimal: "250", allowlistOnly: false });
    const audit = await ctx.prisma.auditEvent.findFirst({ where: { action: "SETTINGS_UPDATED" }, orderBy: { id: "desc" } });
    expect(JSON.parse(audit!.data).changes).toMatchObject({ paused: { old: false, new: true }, dailyLimitUsdt: { old: "100", new: "250" } });
  });
});

describe("transactions and insights", () => {
  it("history lists wallet payments with explorer links; status carries the attribution code", async () => {
    const r = await createRecipient(ctx.app, { token: "USDT" });
    const p = (await post("/payments", { toAddress: r.address, token: "USDT", amount: "2" })).json();
    await post(`/payments/${p.id}/submitted`, { txHash: HASH, fromAddress: FROM });
    const items = (await get("/transactions")).json().items;
    expect(items[0]).toMatchObject({ id: `w-${p.id}`, kind: "wallet", recipient: VALID_RECIPIENT.name, token: "USDT", amount: "2000000", network: "Celo mainnet", status: "PROCESSING", explorerUrl: `https://celoscan.io/tx/${HASH}` });
    expect((await get("/status")).json()).toMatchObject({ attributionCode: "celo_x", paused: false });
  });

  it("assistant: explains approvals, flags first payments and policy gaps, and says it is rule-based", async () => {
    const r = await createRecipient(ctx.app, { token: "USDT" });
    await post("/payments", { toAddress: r.address, token: "USDT", amount: "25" });
    await putPolicies({ dailyLimitEnabled: false });
    const res = (await get("/insights")).json();
    expect(res.method).toBe("rules");
    const titles = res.items.map((i: { title: string }) => i.title).join(" | ");
    expect(titles).toMatch(/needs your approval/);
    expect(titles).toMatch(/First payment to/);
    expect(titles).toMatch(/No daily limit/);
    expect(res.items[0].severity).not.toBe("ok");
  });
});
