// Payout engine integration tests (D2-B1): real Prisma/SQLite + routes, FakeFxProvider,
// FakeSessionWallet (caps, allowlist, revoke enforced in memory) and a fake chain reader.
import { FakeSessionWallet, SessionWalletError, type ExecuteOutcome, type SessionCall, type SessionWallet } from "@payladder/altana";
import { TOKENS, type DirectSender, type SafetyFlags } from "@payladder/chain";
import { WAD } from "@payladder/core";
import { FakeFxProvider, TextileApiError, TextileTimeoutError, type PreviewParams, type RequestParams } from "@payladder/textile";
import { decodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChainReader, FoundTransfer, TransferQuery } from "../src/engine/chainReader.js";
import { createDirectWallet } from "../src/engine/directWallet.js";
import { DEFAULT_RETRY_MS, Executor, MAX_BACKOFF_MS } from "../src/engine/executor.js";
import { Scheduler } from "../src/engine/scheduler.js";
import { AUTH, createRecipient, makeApp, NOW, VALID_RECIPIENT, type TestCtx } from "./helpers.js";

const WALLET: Address = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const REACTOR: Address = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";
const SWAP_SELECTOR: Hex = "0x12345678";
const USDT = TOKENS.USDT.address;
const CNGN = TOKENS.cNGN.address;
const RATE = 1500n * WAD; // 1500 cNGN per USD₮
const AMOUNT = 25_000_000_000n; // 25,000 cNGN (6 decimals)

/** Delegates to FakeSessionWallet, remembers outcomes (tags), can "crash" after a landed execute. */
class TestWallet implements SessionWallet {
  readonly outcomes = new Map<Hex, ExecuteOutcome>();
  crashAfterExecute = false;
  /** Runs before the inner execute (e.g. to move the clock: a slow relay). */
  beforeExecute: (() => void) | undefined;
  /** Thrown instead of executing (nothing lands). */
  throwNext: Error | undefined;
  constructor(readonly inner: FakeSessionWallet) {}
  get address() {
    return this.inner.address;
  }
  status() {
    return this.inner.status();
  }
  simulate(calls: readonly SessionCall[]) {
    return this.inner.simulate(calls);
  }
  async execute(calls: readonly SessionCall[]) {
    this.beforeExecute?.();
    if (this.throwNext) {
      const e = this.throwNext;
      this.throwNext = undefined;
      throw e;
    }
    const out = await this.inner.execute(calls);
    this.outcomes.set(out.txHash, out);
    if (this.crashAfterExecute) throw new Error("process killed after the tx landed");
    return out;
  }
}

/** Chain view derived from what the fake wallet executed. */
class TestChain implements ChainReader {
  allowances = new Map<string, bigint>();
  balances = new Map<string, bigint>();
  onAllowance: (() => void) | undefined;
  constructor(readonly wallet: TestWallet) {}
  async allowance(token: Address) {
    this.onAllowance?.();
    return this.allowances.get(getAddress(token)) ?? 0n;
  }
  async balanceOf(token: Address) {
    return this.balances.get(getAddress(token)) ?? 0n;
  }
  async findTransfers(q: TransferQuery): Promise<FoundTransfer[]> {
    const out: FoundTransfer[] = [];
    for (const b of this.wallet.inner.executed) {
      for (const c of b.calls) {
        if (getAddress(c.to) !== getAddress(q.token) || !c.data) continue;
        const d = decodeFunctionData({ abi: erc20Abi, data: c.data });
        if (d.functionName === "transfer" && getAddress(d.args[0]) === getAddress(q.to) && d.args[1] === q.amount) {
          out.push({ txHash: b.txHash, blockTime: q.since });
        }
      }
    }
    return out;
  }
  async verifyTag(txHash: Hex) {
    const o = this.wallet.outcomes.get(txHash);
    return { tagVerified: o?.tagVerified ?? false, codes: o?.codes ?? [] };
  }
}

/** FakeFxProvider that can throw scripted errors (429, 5xx, timeouts) on preview / request. */
class FlakyFx extends FakeFxProvider {
  previewErrors: Error[] = [];
  requestErrors: Error[] = [];
  override async preview(p: PreviewParams) {
    const e = this.previewErrors.shift();
    if (e) throw e;
    return super.preview(p);
  }
  override async request(p: RequestParams) {
    const e = this.requestErrors.shift();
    if (e) throw e;
    return super.request(p);
  }
}
const http = (status: number, retryAfterSec?: number) => new TextileApiError(status, status === 429 ? "rate_limited" : "unavailable", "scripted", "req_test", undefined, retryAfterSec);

let ctx: TestCtx;
let clock: Date;
let flags: SafetyFlags;
let fx: FlakyFx;
let wallet: TestWallet;
let chain: TestChain;

function makeWallet(over: { usdtCap?: bigint } = {}) {
  return new TestWallet(
    new FakeSessionWallet({
      address: WALLET,
      expiry: Math.floor(Date.UTC(2026, 11, 31) / 1000),
      calls: [
        { to: USDT, signature: "approve(address,uint256)" },
        { to: REACTOR, signature: SWAP_SELECTOR },
        { to: CNGN, signature: "transfer(address,uint256)" },
      ],
      spend: [
        { token: USDT, limit: over.usdtCap ?? 40_000_000n, period: "day" },
        { token: CNGN, limit: 100_000_000_000n, period: "day" },
      ],
      fee: { token: USDT, amount: 10_000n },
      attributionCode: "celo_test",
      now: () => clock,
    }),
  );
}

function engine(over: { split?: boolean; w?: TestWallet; tickers?: Record<string, string> } = {}) {
  const w = over.w ?? wallet;
  const ex = new Executor({
    prisma: ctx.prisma,
    fx,
    wallet: w,
    chain,
    flags: () => flags,
    reactor: REACTOR,
    splitExecute: over.split ?? false,
    now: () => clock,
    sleep: async () => {},
    ...(over.tickers ? { tickers: over.tickers } : {}),
  });
  return { ex, sched: new Scheduler(ex, ctx.prisma, { now: () => clock }) };
}

async function setMode(mode: "AUTO" | "APPROVE") {
  await ctx.prisma.settings.upsert({ where: { id: 1 }, update: { mode }, create: { id: 1, mode } });
}

async function newObligation(maxUsdt = "20") {
  const r = await createRecipient(ctx.app);
  const res = await ctx.app.inject({
    method: "POST",
    url: "/api/v1/obligations",
    headers: AUTH,
    payload: {
      recipientId: r.id,
      token: "cNGN",
      amountLocal: "25000",
      dueAt: new Date(NOW.getTime() + 3 * 3600_000).toISOString(), // window: [due-24h, due-2h] contains NOW
      kind: "INVOICE",
      maxUsdt,
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id as number;
}

const ob = (id: number) => ctx.prisma.obligation.findUniqueOrThrow({ where: { id } });
const actions = async (id?: number) =>
  (await ctx.prisma.auditEvent.findMany({ where: id === undefined ? {} : { refType: "Obligation", refId: String(id) }, orderBy: { id: "asc" } })).map((a) => a.action);
const auditData = async (action: string) => {
  const a = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action }, orderBy: { id: "desc" } });
  return JSON.parse(a.data) as Record<string, any>;
};
const fxCalls = (m: string) => fx.calls.filter((c) => c.method === m);
const mode = async () => (await ctx.prisma.settings.findUniqueOrThrow({ where: { id: 1 } })).mode;

function selectors(calls: readonly SessionCall[]) {
  return calls.map((c) => {
    if (getAddress(c.to) === getAddress(REACTOR)) return "swap";
    const d = decodeFunctionData({ abi: erc20Abi, data: c.data! });
    return `${getAddress(c.to) === getAddress(USDT) ? "USDT" : "cNGN"}.${d.functionName}(${d.args[1]})`;
  });
}

beforeEach(async () => {
  ctx = await makeApp();
  clock = new Date(NOW);
  flags = { DRY_RUN: false, MAINNET_ARMED: true };
  fx = new FlakyFx({ rateWad: RATE, referenceRateWad: RATE, reactor: REACTOR, swapSelector: SWAP_SELECTOR, now: () => clock });
  wallet = makeWallet();
  chain = new TestChain(wallet);
});
afterEach(async () => ctx.close());

describe("happy paths", () => {
  it("AUTO: preview -> APPROVED -> one atomic batch -> submit -> PAID, tagged", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();

    await sched.tick();
    const approved = await ob(id);
    expect(approved.status).toBe("APPROVED");
    const preview = await auditData("PREVIEW");
    expect(preview["decision"]).toBe("AUTO_APPROVED");
    expect(BigInt(approved.approvedMaxUsdt!)).toBeLessThanOrEqual(20_000_000n);

    await sched.tick();
    const paid = await ob(id);
    expect(paid.status).toBe("PAID");
    expect(wallet.inner.executed).toHaveLength(1);
    const batch = wallet.inner.executed[0]!;
    const takerPays = BigInt((await auditData("PAID"))["takerPays"]);
    expect(selectors(batch.calls)).toEqual([`USDT.approve(${takerPays})`, "swap", `cNGN.transfer(${AMOUNT})`]);
    const transfer = decodeFunctionData({ abi: erc20Abi, data: batch.calls[2]!.data! });
    expect(getAddress(transfer.args[0] as Address)).toBe(VALID_RECIPIENT.address);

    expect(fxCalls("request")[0]!.args[0]).toMatchObject({ taker: WALLET, buyAmount: AMOUNT });
    expect(fxCalls("submit")).toHaveLength(1);
    expect(fxCalls("submit")[0]!.args).toEqual([expect.stringMatching(/^rfq_fake_/), batch.txHash]);

    const payout = await ctx.prisma.payout.findFirstOrThrow({ where: { obligationId: id } });
    expect(payout).toMatchObject({ status: "PAID", dryRun: false, tagVerified: true, txHash: batch.txHash });
    const audit = await auditData("PAID");
    expect(audit).toMatchObject({
      txHash: batch.txHash,
      tagVerified: true,
      codes: ["altana", "payladder", "celo_test"],
      buyAmount: AMOUNT.toString(),
      celoscan: `https://celoscan.io/tx/${batch.txHash}`,
    });
    for (const k of ["takerPays", "feeAmount", "rateRay", "rateWad"]) expect(audit[k]).toMatch(/^[0-9]+$/);
    expect(await actions(id)).toEqual(["OBLIGATION_CREATED", "PREVIEW", "EXECUTION_LOCKED", "PAID"]);
    // claimToken is stored for submit/status but never written to the audit log or the raw quote.
    const firm = await ctx.prisma.quote.findFirstOrThrow({ where: { kind: "FIRM" } });
    expect(firm.claimToken).toMatch(/^rfqc_fake_/);
    expect(firm.raw).not.toContain("rfqc_fake_");
    expect(JSON.stringify(await ctx.prisma.auditEvent.findMany())).not.toContain("rfqc_fake_");
  });

  it("APPROVE: waits for the owner, who approves the suggested max; then PAID", async () => {
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    const waiting = await ob(id);
    expect(waiting.status).toBe("AWAITING_APPROVAL");
    const preview = await auditData("PREVIEW");
    const takerPays = BigInt(preview["takerPays"]);
    // suggestion = ceil(takerPays * 1.02), tolerance 200 bps (settings default)
    expect(BigInt(waiting.approvedMaxUsdt!)).toBe((takerPays * 10_200n + 9_999n) / 10_000n);

    await sched.tick();
    expect((await ob(id)).status).toBe("AWAITING_APPROVAL");
    expect(fxCalls("request")).toHaveLength(0);

    const res = await ctx.app.inject({ method: "POST", url: `/api/v1/obligations/${id}/approve`, headers: AUTH, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "APPROVED", approvedMaxUsdt: waiting.approvedMaxUsdt });

    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
    expect(await actions(id)).toContain("OBLIGATION_APPROVED");
  });

  it("AUTO falls back to approval when the preview exceeds perPayoutMaxUsdt", async () => {
    await setMode("AUTO");
    await ctx.prisma.settings.update({ where: { id: 1 }, data: { perPayoutMaxUsdt: "10000000" } });
    const id = await newObligation();
    await engine().sched.tick();
    expect((await ob(id)).status).toBe("AWAITING_APPROVAL");
    expect((await auditData("PREVIEW"))["reasons"].join()).toMatch(/perPayoutMaxUsdt/);
  });

  it("resets a leftover USD₮ allowance first: approve(reactor, 0) leads the batch", async () => {
    await setMode("AUTO");
    chain.allowances.set(getAddress(USDT), 5n);
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
    expect(selectors(wallet.inner.executed[0]!.calls)).toEqual([
      "USDT.approve(0)",
      expect.stringMatching(/^USDT\.approve\(\d+\)$/),
      "swap",
      `cNGN.transfer(${AMOUNT})`,
    ]);
  });

  it("SPLIT_EXECUTE: batch 1 = approvals + swap, batch 2 = transfer; Textile gets the swap tx", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine({ split: true });
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
    const [b1, b2] = wallet.inner.executed;
    expect(selectors(b1!.calls)).toEqual([expect.stringMatching(/^USDT\.approve/), "swap"]);
    expect(selectors(b2!.calls)).toEqual([`cNGN.transfer(${AMOUNT})`]);
    expect(fxCalls("submit")[0]!.args[1]).toBe(b1!.txHash);
    expect(await auditData("PAID")).toMatchObject({ txHash: b2!.txHash, swapTxHash: b1!.txHash, tagVerified: true, split: true });
  });

  it("DRY_RUN: firm quote, simulate, release the RFQ, SKIPPED_DRY_RUN; nothing sent", async () => {
    await setMode("AUTO");
    flags = { DRY_RUN: true, MAINNET_ARMED: false };
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("SKIPPED_DRY_RUN");
    expect(wallet.inner.executed).toHaveLength(0);
    expect(fxCalls("cancel")).toHaveLength(1);
    expect(fxCalls("submit")).toHaveLength(0);
    expect(await auditData("SKIPPED_DRY_RUN")).toMatchObject({ simulation: { ok: true, fee: "10000" }, cancel: "released", calls: [3] });
    expect(await ctx.prisma.payout.findFirstOrThrow({ where: { obligationId: id } })).toMatchObject({ dryRun: true, txHash: null });
  });

  it("armed needs both flags: DRY_RUN=false alone stays a dry run", async () => {
    await setMode("AUTO");
    flags = { DRY_RUN: false, MAINNET_ARMED: false };
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("SKIPPED_DRY_RUN");
    expect(wallet.inner.executed).toHaveLength(0);
  });
});

describe("approve / reject routes", () => {
  it("refuses an approvedMax above maxUsdt, approves an explicit lower one, rejects to CANCELLED", async () => {
    const a = await newObligation();
    const b = await newObligation();
    await engine().sched.tick();
    const over = await ctx.app.inject({ method: "POST", url: `/api/v1/obligations/${a}/approve`, headers: AUTH, payload: { approvedMaxUsdt: "20.01" } });
    expect(over.statusCode).toBe(400);
    const ok = await ctx.app.inject({ method: "POST", url: `/api/v1/obligations/${a}/approve`, headers: AUTH, payload: { approvedMaxUsdt: "17.5" } });
    expect(ok.json()).toMatchObject({ status: "APPROVED", approvedMaxUsdt: "17500000" });
    const again = await ctx.app.inject({ method: "POST", url: `/api/v1/obligations/${a}/approve`, headers: AUTH, payload: {} });
    expect(again.statusCode).toBe(409);

    const rej = await ctx.app.inject({ method: "POST", url: `/api/v1/obligations/${b}/reject`, headers: AUTH, payload: { reason: "too expensive" } });
    expect(rej.json()).toMatchObject({ status: "CANCELLED" });
    expect(await auditData("OBLIGATION_REJECTED")).toMatchObject({ from: "AWAITING_APPROVAL", reason: "too expensive" });
    const noAuth = await ctx.app.inject({ method: "POST", url: `/api/v1/obligations/${a}/reject` });
    expect(noAuth.statusCode).toBe(401);
  });
});

describe("failure branches", () => {
  async function approvedObligation(maxUsdt?: string) {
    await setMode("AUTO");
    const id = await newObligation(maxUsdt);
    const e = engine();
    await e.sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    return { id, ...e };
  }

  it("no_quote on the firm request: back to APPROVED, retried after retryAfterMs", async () => {
    const { id, sched } = await approvedObligation();
    fx.queueNoQuote({ reason: "no_makers_online", retryAfterMs: 30_000 });
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect((await ob(id)).lockedAt).toBeNull();
    expect(await auditData("FIRM_NO_QUOTE")).toMatchObject({ reason: "no_makers_online", retryAfterMs: 30_000 });

    clock = new Date(clock.getTime() + 10_000);
    await sched.tick();
    expect(fxCalls("request")).toHaveLength(1); // still backing off

    clock = new Date(clock.getTime() + 21_000);
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
    expect(fxCalls("request")).toHaveLength(2);
  });

  it("firm quote above approvedMax: cancel, QUOTE_REJECTED, back to APPROVED, nothing sent", async () => {
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    await ctx.app.inject({ method: "POST", url: `/api/v1/obligations/${id}/approve`, headers: AUTH, payload: { approvedMaxUsdt: "16" } });
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect((await auditData("QUOTE_REJECTED"))["problems"].join()).toMatch(/takerPays \d+ > approvedMaxUsdt 16000000/);
    expect(fxCalls("cancel")).toHaveLength(1);
    expect(wallet.inner.executed).toHaveLength(0);
  });

  it("rate moved past maxDeviationBps since the reference: rejected", async () => {
    const { id, sched } = await approvedObligation();
    fx.setRate((RATE * 97n) / 100n); // 3% worse than the reference
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect((await auditData("QUOTE_REJECTED"))["problems"].join()).toMatch(/deviation \d+ bps > 150/);
  });

  it("quote expiring in under 15 s: rejected and released", async () => {
    fx = new FlakyFx({ rateWad: RATE, reactor: REACTOR, swapSelector: SWAP_SELECTOR, now: () => clock, expiresInMs: 10_000 });
    const { id } = await approvedObligation();
    await engine().sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect((await auditData("QUOTE_REJECTED"))["problems"].join()).toMatch(/before expiresAt/);
    expect(fxCalls("cancel")).toHaveLength(1);
  });

  it("a reactor other than the allowlisted one aborts the payout", async () => {
    fx = new FlakyFx({ rateWad: RATE, reactor: "0x00000000000000000000000000000000000000bb", swapSelector: SWAP_SELECTOR, now: () => clock });
    const { id } = await approvedObligation();
    await engine().sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect((await auditData("QUOTE_REJECTED"))["problems"].join()).toMatch(/not the allowlisted/);
    expect(wallet.inner.executed).toHaveLength(0);
  });

  it("session cap exceeded: SESSION_LIMIT, AUTO paused, obligation back to APPROVED", async () => {
    wallet = makeWallet({ usdtCap: 10_000_000n }); // 10 USD₮/day < ~16.7 needed
    chain = new TestChain(wallet);
    const { id, sched } = await approvedObligation();
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect(await auditData("SESSION_LIMIT")).toMatchObject({ kind: "SESSION_LIMIT", cancel: "released" });
    expect(await mode()).toBe("APPROVE");
    expect(await actions()).toContain("MODE_FORCED_APPROVE");
    expect(wallet.inner.executed).toHaveLength(0);
  });

  it("session revoked: SESSION_REVOKED, AUTO paused", async () => {
    const { id, sched } = await approvedObligation();
    wallet.inner.revoke();
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect(await auditData("SESSION_REVOKED")).toMatchObject({ kind: "SESSION_REVOKED" });
    expect(await mode()).toBe("APPROVE");
  });

  it("session error after the window closed: FAILED, not APPROVED", async () => {
    const { id, sched, ex } = await approvedObligation();
    wallet.inner.revoke();
    clock = new Date(NOW.getTime() + 61 * 60_000); // window closes at due - 2 h = NOW + 1 h
    // The planner would FAIL it outright; drive execute directly to reach the session-error branch.
    expect(await ex.execute(id)).toBe("failed");
    expect((await ob(id)).status).toBe("FAILED");
    void sched;
  });

  it("untagged transaction: PAID but CRITICAL_UNTAGGED and mode forced to APPROVE", async () => {
    const { id, sched } = await approvedObligation();
    wallet.inner.setUntagged();
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
    expect(await auditData("PAID")).toMatchObject({ tagVerified: false, codes: [] });
    expect(await actions(id)).toContain("CRITICAL_UNTAGGED");
    expect(await mode()).toBe("APPROVE");
    expect((await ctx.prisma.payout.findFirstOrThrow({ where: { obligationId: id } })).tagVerified).toBe(false);
  });

  it("window closed before approval: planner FAILs the obligation", async () => {
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    clock = new Date(NOW.getTime() + 61 * 60_000);
    await sched.tick();
    expect((await ob(id)).status).toBe("FAILED");
    expect((await auditData("OBLIGATION_FAILED"))["reason"]).toMatch(/window closed/);
  });
});

describe("restart safety (no double pay)", () => {
  it("crash after execute, before the DB write: reconcile marks PAID from the transfer log; no second execute", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const first = engine();
    await first.sched.tick();
    wallet.crashAfterExecute = true;
    await first.sched.tick();
    expect((await ob(id)).status).toBe("EXECUTING");
    expect(await actions(id)).toContain("EXECUTE_UNCERTAIN");
    expect(wallet.inner.executed).toHaveLength(1);

    // "Reboot": a fresh engine (empty memory) reconciles before anything else.
    wallet.crashAfterExecute = false;
    const second = engine();
    const report = await second.sched.reconcileAll();
    expect(report.steps).toEqual([{ id, action: "RECONCILE", result: "paid" }]);
    expect((await ob(id)).status).toBe("PAID");
    expect(await auditData("PAID")).toMatchObject({ reconciled: true, via: "transfer log", tagVerified: true, txHash: wallet.inner.executed[0]!.txHash });

    clock = new Date(clock.getTime() + 120_000);
    await second.sched.tick();
    await second.sched.tick();
    expect(wallet.inner.executed).toHaveLength(1);
    expect(await ctx.prisma.payout.count({ where: { obligationId: id } })).toBe(1);
  });

  it("execute outcome unknown and nothing landed: stays EXECUTING while the quote lives, retried after it expires", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    wallet.inner.failNext("PENDING");
    await sched.tick();
    expect((await ob(id)).status).toBe("EXECUTING");

    await sched.tick(); // quote still "quoted", no transfer: wait, do not resend
    expect((await ob(id)).status).toBe("EXECUTING");
    expect(fxCalls("request")).toHaveLength(1);

    clock = new Date(clock.getTime() + 61_000); // quote expired
    await sched.tick(); // reconcile -> APPROVED, then the same tick executes afresh
    expect(await actions(id)).toContain("RECONCILED_RETRY");
    expect((await ob(id)).status).toBe("PAID");
    expect(wallet.inner.executed).toHaveLength(1);
  });

  it("concurrent ticks run one at a time: a single execute", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    await Promise.all([sched.tick(), sched.tick(), sched.tick()]);
    expect((await ob(id)).status).toBe("PAID");
    expect(wallet.inner.executed).toHaveLength(1);
  });
});

describe("local dust", () => {
  it("reports local tokens left in the wallet after a batch, never converts them back", async () => {
    await setMode("AUTO");
    chain.balances.set(getAddress(CNGN), 5_000_000n); // 5 cNGN
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
    expect(await auditData("LOCAL_DUST")).toMatchObject({ token: "cNGN", balance: "5000000" });
    expect(wallet.inner.executed).toHaveLength(1);
  });
});

describe("AUTO mode conditions (D3-B1)", () => {
  const reasons = async () => (await auditData("PREVIEW"))["reasons"].join(" | ") as string;

  it("all conditions hold: AUTO_APPROVED with approvedMax ≤ perPayoutMax and ≤ maxUsdt", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    await engine().ex.prepare(id);
    expect((await ob(id)).status).toBe("APPROVED");
    expect(await reasons()).toBe("");
  });

  it.each<[string, () => Promise<number>, RegExp, Record<string, string>?]>([
    ["over the obligation's maxUsdt", () => newObligation("10"), /> maxUsdt/],
    [
      "over perPayoutMaxUsdt",
      async () => {
        await ctx.prisma.settings.update({ where: { id: 1 }, data: { perPayoutMaxUsdt: "10000000" } });
        return newObligation();
      },
      /perPayoutMaxUsdt/,
    ],
    [
      "deviation over maxDeviationBps",
      async () => {
        fx.setRate(1400n * WAD); // quote 1400 vs reference 1500: ~700 bps
        return newObligation();
      },
      /deviation \d+ bps > 150/,
    ],
    ["no reference rate for the token", () => newObligation(), /deviation unknown/, {}],
    [
      "outside the conversion window",
      async () => {
        const id = await newObligation();
        clock = new Date(NOW.getTime() - 22 * 3600_000); // window opens due-24h = NOW-21h
        return id;
      },
      /outside the conversion window/,
    ],
  ])("%s -> AWAITING_APPROVAL with the reason", async (_l, setup, reason, tickers) => {
    await setMode("AUTO");
    const id = await setup();
    await engine(tickers ? { tickers } : {}).ex.prepare(id);
    expect((await ob(id)).status).toBe("AWAITING_APPROVAL");
    expect(await reasons()).toMatch(reason);
    expect((await auditData("PREVIEW"))["decision"]).toBe("AWAITING_APPROVAL");
  });

  it("an AUTO-approved payout is held, not executed, once the mode is forced to APPROVE", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick(); // AUTO_APPROVED
    await setMode("APPROVE"); // e.g. MODE_FORCED_APPROVE after a session error elsewhere
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect(wallet.inner.executed).toHaveLength(0);
    expect(fxCalls("request")).toHaveLength(0);
    expect((await actions(id)).filter((a) => a === "AUTO_APPROVAL_HELD")).toHaveLength(1);
  });

  it("an owner-approved payout still executes in APPROVE mode", async () => {
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    const res = await ctx.app.inject({ method: "POST", url: `/api/v1/obligations/${id}/approve`, headers: AUTH, payload: {} });
    expect(res.statusCode).toBe(200);
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
  });
});

describe("Textile back-off (D3-B1)", () => {
  it("429 with Retry-After: the preview waits exactly that long", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { ex } = engine();
    fx.previewErrors.push(http(429, 30));
    expect(await ex.prepare(id)).toBe("deferred");
    expect(await auditData("PREVIEW_FAILED")).toMatchObject({ httpStatus: 429, retryAfterSec: 30, retryInMs: 30_000 });
    clock = new Date(NOW.getTime() + 29_000);
    expect(ex.isDeferred(id)).toBe(true);
    clock = new Date(NOW.getTime() + 31_000);
    expect(ex.isDeferred(id)).toBe(false);
  });

  it("5xx and timeouts double the wait up to the ceiling; a success resets it", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { ex } = engine();
    const waits: number[] = [];
    for (const e of [http(503), http(502), new TextileTimeoutError("timeout"), http(500), http(503)]) {
      fx.previewErrors.push(e);
      await ex.prepare(id);
      waits.push((await auditData("PREVIEW_FAILED"))["retryInMs"]);
    }
    expect(waits).toEqual([DEFAULT_RETRY_MS, 2 * DEFAULT_RETRY_MS, 4 * DEFAULT_RETRY_MS, MAX_BACKOFF_MS, MAX_BACKOFF_MS]);
    expect(await ex.prepare(id)).toBe("approved"); // success resets the count
    await ctx.prisma.obligation.update({ where: { id }, data: { status: "SCHEDULED" } });
    fx.previewErrors.push(http(503));
    await ex.prepare(id);
    expect((await auditData("PREVIEW_FAILED"))["retryInMs"]).toBe(DEFAULT_RETRY_MS);
  });

  it("a 4xx that is not transient waits the default, without doubling", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { ex } = engine();
    for (let i = 0; i < 2; i++) {
      fx.previewErrors.push(http(400));
      await ex.prepare(id);
      expect((await auditData("PREVIEW_FAILED"))["retryInMs"]).toBe(DEFAULT_RETRY_MS);
    }
  });

  it("firm request 503: unlocked to APPROVED, nothing sent, retried after the back-off", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { ex, sched } = engine();
    await sched.tick();
    fx.requestErrors.push(http(503), http(503));
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    clock = new Date(NOW.getTime() + DEFAULT_RETRY_MS + 1);
    await sched.tick(); // second 503: now 120 s
    expect(await auditData("FIRM_REQUEST_FAILED")).toMatchObject({ httpStatus: 503 });
    clock = new Date(clock.getTime() + DEFAULT_RETRY_MS + 1);
    expect(ex.isDeferred(id)).toBe(true);
    clock = new Date(clock.getTime() + DEFAULT_RETRY_MS);
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
    expect(wallet.inner.executed).toHaveLength(1);
  });
});

describe("bugs from Days 3–4 (D5-B1)", () => {
  const underfunded = () =>
    new TextileApiError(400, "invalid_request", "insufficient funds", "req_test", { reason: "insufficient_funds", sellToken: USDT, required: "1380138", available: "100000" }, undefined);

  it("firm request insufficient_funds (Q-TX-8): one FIRM_INSUFFICIENT_FUNDS alert, no FIRM_REQUEST_FAILED spam, slow re-check, pays once funded", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { ex, sched } = engine();
    await sched.tick(); // preview → APPROVED
    fx.requestErrors.push(underfunded(), underfunded());
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect(await auditData("FIRM_INSUFFICIENT_FUNDS")).toMatchObject({ reason: "insufficient_funds", required: "1380138", available: "100000", retryInMs: MAX_BACKOFF_MS });
    clock = new Date(clock.getTime() + DEFAULT_RETRY_MS + 1);
    expect(ex.isDeferred(id)).toBe(true); // not the 60 s quote-failure retry
    clock = new Date(clock.getTime() + MAX_BACKOFF_MS);
    await sched.tick(); // still short: re-checked, not audited again
    expect((await ob(id)).status).toBe("APPROVED");
    clock = new Date(clock.getTime() + MAX_BACKOFF_MS + 1);
    await sched.tick(); // topped up
    expect((await ob(id)).status).toBe("PAID");
    const a = await actions(id);
    expect(a.filter((x) => x === "FIRM_INSUFFICIENT_FUNDS")).toHaveLength(1);
    expect(a).not.toContain("FIRM_REQUEST_FAILED");
    expect(wallet.inner.executed).toHaveLength(1);
  });

  it("a different Textile failure in the middle of a shortfall does not raise a second alert", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    fx.requestErrors.push(underfunded());
    await sched.tick();
    clock = new Date(clock.getTime() + MAX_BACKOFF_MS + 1);
    fx.requestErrors.push(new TextileApiError(503, "unavailable", "scripted", "req_test", undefined, undefined));
    await sched.tick(); // a different failure does not clear the streak
    clock = new Date(clock.getTime() + MAX_BACKOFF_MS + 1);
    fx.requestErrors.push(underfunded());
    await sched.tick();
    expect((await actions(id)).filter((x) => x === "FIRM_INSUFFICIENT_FUNDS")).toHaveLength(1);
  });
});

describe("relay timeout and quote expiry during execute (D3-B1)", () => {
  it("relay_unreachable is a timeout, not a refusal: stays EXECUTING, quote not released, no resend before reconcile", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    wallet.throwNext = new SessionWalletError("RELAY_FAILED", "no answer from the relay", { altanaCode: "relay_unreachable" });
    await sched.tick();
    expect((await ob(id)).status).toBe("EXECUTING");
    expect(await actions(id)).toContain("EXECUTE_UNCERTAIN");
    expect(fxCalls("cancel")).toHaveLength(0);

    await sched.tick(); // quote alive, no transfer: wait
    expect(fxCalls("request")).toHaveLength(1);

    clock = new Date(clock.getTime() + 61_000); // quote lapsed: the swap cannot fill any more
    await sched.tick();
    expect(await actions(id)).toContain("RECONCILED_RETRY");
    expect((await ob(id)).status).toBe("PAID");
    expect(wallet.inner.executed).toHaveLength(1);
  });

  it("the quote expires while the batch is pending: reconcile first, then one fresh quote, one payment", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    wallet.beforeExecute = () => {
      clock = new Date(clock.getTime() + 90_000); // the relay sat on it past expiresAt
      wallet.beforeExecute = undefined;
    };
    wallet.inner.failNext("PENDING", 100);
    await sched.tick();
    expect((await ob(id)).status).toBe("EXECUTING");
    expect(fxCalls("request")).toHaveLength(1);

    await sched.tick(); // RFQ expired, no transfer since the lock -> APPROVED -> fresh quote -> PAID
    const acts = await actions(id);
    expect(acts.indexOf("RECONCILED_RETRY")).toBeGreaterThan(acts.indexOf("EXECUTE_UNCERTAIN"));
    expect(fxCalls("request")).toHaveLength(2);
    expect((await ob(id)).status).toBe("PAID");
    expect(wallet.inner.executed).toHaveLength(1);
  });

  it("a definitive refusal after expiry (relay code 3xx) releases the quote and goes back to APPROVED", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    wallet.inner.failNext("RELAY_FAILED", 300);
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect(fxCalls("cancel")).toHaveLength(1);
    expect(wallet.inner.executed).toHaveLength(0);
  });

  it("the quote runs short before sending (slow allowance read): rejected at send time, nothing sent", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sched } = engine();
    await sched.tick();
    chain.onAllowance = () => {
      clock = new Date(clock.getTime() + 50_000); // 10 s left of 60
      chain.onAllowance = undefined;
    };
    await sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect((await auditData("QUOTE_REJECTED"))["problems"].join()).toMatch(/at send time/);
    expect(fxCalls("cancel")).toHaveLength(1);
    expect(wallet.inner.executed).toHaveLength(0);
  });
});

describe("local dust audit (D3-B1)", () => {
  it("the same leftover is reported once; a changed balance is reported again", async () => {
    await setMode("AUTO");
    chain.balances.set(getAddress(CNGN), 5_000_000n);
    const { ex } = engine();
    await ex.checkDust(["cNGN"]);
    await ex.checkDust(["cNGN", "cNGN"]);
    chain.balances.set(getAddress(CNGN), 7_000_000n);
    await ex.checkDust(["cNGN"]);
    chain.balances.set(getAddress(CNGN), 5_000n); // below 0.01 cNGN: not dust
    await ex.checkDust(["cNGN"]);
    const rows = await ctx.prisma.auditEvent.findMany({ where: { action: "LOCAL_DUST" }, orderBy: { id: "asc" } });
    expect(rows.map((r) => JSON.parse(r.data).balance)).toEqual(["5000000", "7000000"]);
  });
});

describe("direct mode (WALLET_MODE=direct: plain tagged txs from the wallet's own key)", () => {
  function directEngine() {
    const sent: SessionCall[] = [];
    let n = 0;
    const sender: DirectSender = {
      address: WALLET,
      network: "mainnet",
      codes: ["payladder", "celo_test"],
      tagged: (c) => ({ to: c.to, data: c.data ?? "0x" }),
      estimate: async () => ({ gas: 1n, maxFeePerGas: 1n, maxFeeWei: 1n }),
      send: async (c) => {
        sent.push(c);
        n += 1;
        return { txHash: `0x${n.toString(16).padStart(64, "0")}` as Hex, codes: ["payladder", "celo_test"], tagVerified: true, gasUsed: 1n, feeWei: 1n, latencyMs: 5 };
      },
    };
    const w = createDirectWallet({ sender, policy: { usdt: USDT, reactor: REACTOR, localTokens: [CNGN], usdtDailyCap: 40_000_000n }, spentToday: async () => new Map() });
    const ex = new Executor({ prisma: ctx.prisma, fx, wallet: w, chain, flags: () => flags, reactor: REACTOR, splitExecute: true, now: () => clock, sleep: async () => {} });
    return { sent, sched: new Scheduler(ex, ctx.prisma, { now: () => clock }) };
  }

  it("pays through approve → swap (submitted to Textile) → transfer, each its own tx, and records PAID", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    const { sent, sched } = directEngine();
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
    expect(selectors(sent)).toEqual([expect.stringMatching(/^USDT\.approve\(\d+\)$/), "swap", `cNGN.transfer(${AMOUNT})`]);
    expect(fxCalls("submit")[0]!.args[1]).toBe(`0x${"2".padStart(64, "0")}`);
    expect(await auditData("PAID")).toMatchObject({ txHash: `0x${"3".padStart(64, "0")}`, swapTxHash: `0x${"2".padStart(64, "0")}`, tagVerified: true, split: true });
  });

  it("DRY_RUN in direct mode sends nothing", async () => {
    await setMode("AUTO");
    flags = { DRY_RUN: true, MAINNET_ARMED: false };
    const id = await newObligation();
    const { sent, sched } = directEngine();
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("SKIPPED_DRY_RUN");
    expect(sent).toHaveLength(0);
  });
});

describe("pause policy", () => {
  it("a paused scheduler prepares and executes nothing; resuming continues", async () => {
    await setMode("AUTO");
    const id = await newObligation();
    await ctx.prisma.settings.update({ where: { id: 1 }, data: { paused: true } });
    const { sched } = engine();
    const r = await sched.tick();
    expect(r.steps).toEqual([]);
    expect((await ob(id)).status).toBe("SCHEDULED");
    await ctx.prisma.settings.update({ where: { id: 1 }, data: { paused: false } });
    await sched.tick();
    await sched.tick();
    expect((await ob(id)).status).toBe("PAID");
  });
});
