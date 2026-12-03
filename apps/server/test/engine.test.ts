// Payout engine integration tests (D2-B1): real Prisma/SQLite + routes, FakeFxProvider,
// FakeSessionWallet (caps, allowlist, revoke enforced in memory) and a fake chain reader.
import { FakeSessionWallet, type ExecuteOutcome, type SessionCall, type SessionWallet } from "@payladder/altana";
import { TOKENS, type SafetyFlags } from "@payladder/chain";
import { WAD } from "@payladder/core";
import { FakeFxProvider } from "@payladder/textile";
import { decodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChainReader, FoundTransfer, TransferQuery } from "../src/engine/chainReader.js";
import { Executor } from "../src/engine/executor.js";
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
  constructor(readonly wallet: TestWallet) {}
  async allowance(token: Address) {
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

let ctx: TestCtx;
let clock: Date;
let flags: SafetyFlags;
let fx: FakeFxProvider;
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

function engine(over: { split?: boolean; w?: TestWallet } = {}) {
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
  fx = new FakeFxProvider({ rateWad: RATE, referenceRateWad: RATE, reactor: REACTOR, swapSelector: SWAP_SELECTOR, now: () => clock });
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
    fx = new FakeFxProvider({ rateWad: RATE, reactor: REACTOR, swapSelector: SWAP_SELECTOR, now: () => clock, expiresInMs: 10_000 });
    const { id } = await approvedObligation();
    await engine().sched.tick();
    expect((await ob(id)).status).toBe("APPROVED");
    expect((await auditData("QUOTE_REJECTED"))["problems"].join()).toMatch(/before expiresAt/);
    expect(fxCalls("cancel")).toHaveLength(1);
  });

  it("a reactor other than the allowlisted one aborts the payout", async () => {
    fx = new FakeFxProvider({ rateWad: RATE, reactor: "0x00000000000000000000000000000000000000bb", swapSelector: SWAP_SELECTOR, now: () => clock });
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
