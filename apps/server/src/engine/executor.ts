// Payout engine (docs/01_ARCHITECTURE.md §3): prepare (preview -> approval), execute (lock -> firm
// quote -> validate -> one atomic session batch -> submit -> PAID), reconcile (settle EXECUTING after a
// crash without ever resending blindly). The session's onchain caps are the security boundary; the
// checks here are pre-checks that keep a bad quote from ever reaching it.
import type { SafetyFlags } from "@payladder/chain";
import { celoscanTx, TOKENS, type TokenSymbol } from "@payladder/chain";
import { SessionWalletError, type SessionCall, type SessionWallet } from "@payladder/altana";
import {
  approvedMaxFromPreview,
  assertTransition,
  conversionWindow,
  deviationBps,
  effectiveRate,
  type ObligationStatus,
} from "@payladder/core";
import {
  TextileApiError,
  TextileTimeoutError,
  TICKER_FOR_LOCAL,
  type FirmQuote,
  type FxProvider,
  type RfqStatus,
} from "@payladder/textile";
import type { Obligation, Prisma, PrismaClient, Recipient, Settings } from "@prisma/client";
import { encodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import { appendAudit, toJsonText } from "../audit.js";
import { tokenDecimals, USDT_DECIMALS } from "../domain.js";
import { getOrCreateSettings } from "../routes/settings.js";
import type { ChainReader } from "./chainReader.js";

/** A firm quote with less than this left is not executed (cancel, re-request). */
export const MIN_QUOTE_LIFETIME_MS = 15_000;
/** Back-off when Textile gives no retryAfterMs, or after a rejected quote / failed request. */
export const DEFAULT_RETRY_MS = 60_000;
/** Ceiling for the doubling back-off on Textile 429 / 5xx / timeouts (60 s, 120 s, 240 s, 480 s). */
export const MAX_BACKOFF_MS = 480_000;
export const CELO_CHAIN_ID = 42220;

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;
type Loaded = Obligation & { recipient: Recipient };

export interface EngineDeps {
  prisma: PrismaClient;
  fx: FxProvider;
  wallet: SessionWallet;
  chain: ChainReader;
  /** Read at every execute (rule 5). */
  flags: () => SafetyFlags;
  /** The reactor allowlisted in the session (scripts/owner/policy.mainnet.ts). */
  reactor: Address;
  /** Q-TAG-3 fallback: batch 1 = approvals + swap, batch 2 = transfer. */
  splitExecute?: boolean;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  log?: (msg: string) => void;
  /** Rates-feed ticker per local token; default TICKER_FOR_LOCAL. */
  tickers?: Readonly<Record<string, string>>;
}

export type StepResult =
  | "skipped"
  | "deferred"
  | "awaiting_approval"
  | "approved"
  | "rejected_quote"
  | "dry_run"
  | "paid"
  | "back_to_approved"
  | "failed"
  | "uncertain"
  | "waiting";

interface RateCheck {
  /** All-in quote rate, local per USD₮, 1e18. */
  rateWad: bigint;
  referenceWad?: bigint;
  deviationBps?: bigint;
  /** Why there is no deviation figure. */
  noReference?: string;
  /** true = no ticker exists for this token (not an outage). */
  noTicker?: boolean;
}

/** The obligation's numbers as bigint (DB columns hold base-unit strings). */
function nums(o: Obligation) {
  return {
    amountLocal: BigInt(o.amountLocal),
    maxUsdt: BigInt(o.maxUsdt),
    approvedMaxUsdt: o.approvedMaxUsdt === null ? undefined : BigInt(o.approvedMaxUsdt),
  };
}

const min = (...xs: bigint[]) => xs.reduce((a, b) => (b < a ? b : a));

function transferCall(token: Address, to: Address, amount: bigint): SessionCall {
  return { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }) };
}
function approveCall(token: Address, spender: Address, amount: bigint): SessionCall {
  return { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }) };
}

/** The firm quote as stored in Quote.raw: everything except the claim token (a credential). */
function rawWithoutClaim(q: unknown): string {
  return toJsonText(q).replace(/"claimToken":"[^"]*"/g, '"claimToken":"[stored separately]"');
}

function textileInfo(e: unknown): Record<string, unknown> {
  if (e instanceof TextileApiError) return { httpStatus: e.httpStatus, code: e.code, reason: e.reason, retryAfterSec: e.retryAfterSec };
  if (e instanceof TextileTimeoutError) return { timeout: true };
  return {};
}

export class Executor {
  readonly #d: EngineDeps;
  readonly #now: () => Date;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #log: (msg: string) => void;
  readonly #tickers: Readonly<Record<string, string>>;
  /** obligationId -> earliest time to try again (no_quote retryAfterMs, rejected quote). In memory. */
  readonly #notBefore = new Map<number, number>();
  /** obligationId -> consecutive transient Textile failures (for the doubling back-off). In memory. */
  readonly #textileFailures = new Map<number, number>();
  /** Obligations whose last firm request failed for lack of USD₮ (audited once per streak). In memory. */
  readonly #underfunded = new Set<number>();

  constructor(deps: EngineDeps) {
    this.#d = deps;
    this.#now = deps.now ?? (() => new Date());
    this.#sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#log = deps.log ?? (() => {});
    this.#tickers = deps.tickers ?? TICKER_FOR_LOCAL;
  }

  get wallet(): SessionWallet {
    return this.#d.wallet;
  }

  get chain(): ChainReader {
    return this.#d.chain;
  }

  isDeferred(id: number): boolean {
    const t = this.#notBefore.get(id);
    return t !== undefined && t > this.#now().getTime();
  }

  #defer(id: number, ms: number | undefined): void {
    this.#notBefore.set(id, this.#now().getTime() + (ms ?? DEFAULT_RETRY_MS));
  }

  /**
   * Back-off after a failed Textile call (fx-docs.textilecredit.com errors.html: 429, 502, 503 are
   * transient and 500 may be retried; a time-window 429 carries Retry-After). Retry-After wins; other
   * transient failures double from DEFAULT_RETRY_MS up to MAX_BACKOFF_MS; anything else waits
   * DEFAULT_RETRY_MS. Returns the delay used, for the audit.
   */
  #textileBackoff(id: number, e: unknown): number {
    const transient = e instanceof TextileTimeoutError || (e instanceof TextileApiError && e.retryable) || e instanceof TypeError;
    let ms = DEFAULT_RETRY_MS;
    if (e instanceof TextileApiError && e.retryAfterSec !== undefined && e.retryAfterSec > 0) {
      ms = e.retryAfterSec * 1000;
    } else if (transient) {
      const n = (this.#textileFailures.get(id) ?? 0) + 1;
      this.#textileFailures.set(id, n);
      ms = Math.min(DEFAULT_RETRY_MS * 2 ** (n - 1), MAX_BACKOFF_MS);
    }
    this.#defer(id, ms);
    return ms;
  }

  #textileOk(id: number): void {
    this.#textileFailures.delete(id);
  }

  #armed(): boolean {
    const f = this.#d.flags();
    return !f.DRY_RUN && f.MAINNET_ARMED;
  }

  async #load(id: number): Promise<Loaded | null> {
    return this.#d.prisma.obligation.findUnique({ where: { id }, include: { recipient: true } });
  }

  async #move(db: Db, id: number, from: ObligationStatus, to: ObligationStatus, data: Prisma.ObligationUpdateManyMutationInput = {}) {
    assertTransition(from, to);
    const r = await db.obligation.updateMany({ where: { id, status: from }, data: { ...data, status: to } });
    if (r.count !== 1) throw new Error(`obligation ${id} is no longer ${from}`);
  }

  #audit(db: Db, action: string, id: number, data: unknown, extra: { txHash?: string; dryRun?: boolean } = {}) {
    return appendAudit(db, { actor: "agent", action, refType: "Obligation", refId: id, data, ...extra });
  }

  async #forceApprove(db: Db, reason: string, id: number): Promise<void> {
    const s = await getOrCreateSettings(db);
    if (s.mode === "APPROVE") return;
    await db.settings.update({ where: { id: 1 }, data: { mode: "APPROVE" } });
    await appendAudit(db, { actor: "agent", action: "MODE_FORCED_APPROVE", refType: "Settings", refId: 1, data: { from: s.mode, reason, obligationId: id } });
  }

  #tokens(o: Obligation) {
    const symbol = o.token as TokenSymbol;
    if (symbol === "USDT" || !(symbol in TOKENS)) throw new Error(`no USD₮ -> ${o.token} conversion: pay USD₮ recipients outside the engine`);
    return { symbol, sell: TOKENS.USDT.address, buy: TOKENS[symbol].address, decimals: tokenDecimals(symbol) };
  }

  async #rate(symbol: string, takerPays: bigint, buyAmount: bigint, decimals: number): Promise<RateCheck> {
    const rateWad = effectiveRate(takerPays, buyAmount, USDT_DECIMALS, decimals);
    const ticker = this.#tickers[symbol];
    if (!ticker) return { rateWad, noReference: `no Rates-feed ticker for ${symbol}`, noTicker: true };
    try {
      const ref = await this.#d.fx.referenceRate(ticker);
      return { rateWad, referenceWad: ref.rateWad, deviationBps: deviationBps(rateWad, ref.rateWad) };
    } catch (e) {
      return { rateWad, noReference: `reference ${ticker} unavailable: ${(e as Error).message}` };
    }
  }

  // ---- prepare ----------------------------------------------------------------------------------

  /** SCHEDULED -> preview -> AWAITING_APPROVAL (APPROVE mode) or APPROVED (AUTO within limits). */
  async prepare(id: number): Promise<StepResult> {
    const o = await this.#load(id);
    if (!o || o.status !== "SCHEDULED") return "skipped";
    const { amountLocal, maxUsdt } = nums(o);
    let t;
    try {
      t = this.#tokens(o);
    } catch (e) {
      await this.#d.prisma.$transaction(async (tx) => {
        await this.#move(tx, id, "SCHEDULED", "FAILED");
        await this.#audit(tx, "OBLIGATION_FAILED", id, { reason: (e as Error).message });
      });
      return "failed";
    }

    let p;
    try {
      p = await this.#d.fx.preview({ sellToken: t.sell, buyToken: t.buy, buyAmount: amountLocal });
    } catch (e) {
      const retryInMs = this.#textileBackoff(id, e);
      await this.#audit(this.#d.prisma, "PREVIEW_FAILED", id, { error: (e as Error).message, ...textileInfo(e), retryInMs });
      return "deferred";
    }
    this.#textileOk(id);
    if (p.status === "no_quote") {
      await this.#audit(this.#d.prisma, "PREVIEW_NO_QUOTE", id, { reason: p.reason, retryAfterMs: p.retryAfterMs });
      this.#defer(id, p.retryAfterMs);
      return "deferred";
    }
    if (p.buyAmount !== amountLocal) {
      await this.#audit(this.#d.prisma, "PREVIEW_FAILED", id, { error: "preview buyAmount differs from amountLocal", buyAmount: p.buyAmount, amountLocal });
      this.#defer(id, DEFAULT_RETRY_MS);
      return "deferred";
    }

    const rate = await this.#rate(t.symbol, p.takerPays, p.buyAmount, t.decimals);
    const s = await getOrCreateSettings(this.#d.prisma);
    const perPayoutMax = BigInt(s.perPayoutMaxUsdt);
    const suggestion = approvedMaxFromPreview(p.takerPays, s.approveToleranceBps);

    // AUTO executes without the owner only when every condition holds (D3-B1); otherwise it waits.
    const w = conversionWindow(o.dueAt, s);
    const t0 = this.#now().getTime();
    const reasons: string[] = [];
    if (t0 < w.opensAt.getTime() || t0 > w.closesAt.getTime()) reasons.push(`outside the conversion window ${w.opensAt.toISOString()} → ${w.closesAt.toISOString()}`);
    if (p.takerPays > maxUsdt) reasons.push(`preview ${p.takerPays} > maxUsdt ${maxUsdt}`);
    if (p.takerPays > perPayoutMax) reasons.push(`preview ${p.takerPays} > perPayoutMaxUsdt ${perPayoutMax}`);
    if (rate.deviationBps === undefined) reasons.push(`deviation unknown: ${rate.noReference}`);
    else if (rate.deviationBps > BigInt(s.maxDeviationBps)) reasons.push(`deviation ${rate.deviationBps} bps > ${s.maxDeviationBps}`);
    const auto = s.mode === "AUTO" && reasons.length === 0;
    const approvedMax = auto ? min(suggestion, maxUsdt, perPayoutMax) : min(suggestion, maxUsdt);

    await this.#d.prisma.$transaction(async (tx) => {
      const q = await tx.quote.create({
        data: {
          obligationId: id,
          kind: "PREVIEW",
          takerPays: p.takerPays.toString(),
          buyAmount: p.buyAmount.toString(),
          feeAmount: p.feeAmount.toString(),
          rateRay: p.rateRay.toString(),
          raw: toJsonText(p),
        },
      });
      await this.#move(tx, id, "SCHEDULED", auto ? "APPROVED" : "AWAITING_APPROVAL", { approvedMaxUsdt: approvedMax.toString() });
      await this.#audit(tx, "PREVIEW", id, {
        quoteId: q.id,
        mode: s.mode,
        takerPays: p.takerPays,
        buyAmount: p.buyAmount,
        feeAmount: p.feeAmount,
        rateRay: p.rateRay,
        rateWad: rate.rateWad,
        referenceWad: rate.referenceWad,
        deviationBps: rate.deviationBps,
        noReference: rate.noReference,
        decision: auto ? "AUTO_APPROVED" : "AWAITING_APPROVAL",
        approvedMaxUsdt: approvedMax,
        reasons,
      });
    });
    return auto ? "approved" : "awaiting_approval";
  }

  // ---- execute ----------------------------------------------------------------------------------

  /** APPROVED -> EXECUTING -> PAID | SKIPPED_DRY_RUN | back to APPROVED | (stays EXECUTING if uncertain). */
  async execute(id: number): Promise<StepResult> {
    const prisma = this.#d.prisma;
    const now = this.#now();
    // a. Lock. The conditional update refuses a row that is already EXECUTING (or anything else).
    if (await this.#holdAutoApproval(id)) return "waiting";
    const o = await prisma.$transaction(async (tx) => {
      const row = await tx.obligation.findUnique({ where: { id }, include: { recipient: true } });
      if (!row || row.status !== "APPROVED" || row.approvedMaxUsdt === null) return null;
      const r = await tx.obligation.updateMany({ where: { id, status: "APPROVED" }, data: { status: "EXECUTING", lockedAt: now } });
      if (r.count !== 1) return null;
      await this.#audit(tx, "EXECUTION_LOCKED", id, { lockedAt: now.toISOString() });
      return { ...row, status: "EXECUTING", lockedAt: now };
    });
    if (!o) return "skipped";
    const { amountLocal, maxUsdt } = nums(o);
    const approvedMax = BigInt(o.approvedMaxUsdt!);
    const t = this.#tokens(o);
    const wallet = getAddress(this.#d.wallet.address);
    const recipient = getAddress(o.recipient.address);

    const unlock = async (action: string | null, data: unknown, retryMs: number | undefined) => {
      await prisma.$transaction(async (tx) => {
        await this.#move(tx, id, "EXECUTING", "APPROVED", { lockedAt: null });
        if (action) await this.#audit(tx, action, id, data);
      });
      this.#defer(id, retryMs);
      return "back_to_approved" as const;
    };

    // b. Firm quote, bound to the wallet.
    let res;
    try {
      res = await this.#d.fx.request({ sellToken: t.sell, buyToken: t.buy, buyAmount: amountLocal, taker: wallet });
    } catch (e) {
      // Q-TX-8: /rfq/request refuses with 400 invalid_request, details.reason "insufficient_funds" when the
      // wallet holds less USD₮ than takerPays. A funding problem, not a quote failure: tell the owner once
      // (dashboard alert), then re-check slowly until the wallet is topped up or the window closes.
      if (e instanceof TextileApiError && e.reason === "insufficient_funds") {
        const first = !this.#underfunded.has(id);
        this.#underfunded.add(id);
        const d = e.details ?? {};
        const asText = (v: unknown) => (typeof v === "string" || typeof v === "bigint" || typeof v === "number" ? String(v) : undefined);
        return unlock(
          first ? "FIRM_INSUFFICIENT_FUNDS" : null,
          { error: (e as Error).message, ...textileInfo(e), required: asText(d["required"]), available: asText(d["available"]), retryInMs: MAX_BACKOFF_MS },
          MAX_BACKOFF_MS,
        );
      }
      const r = await unlock("FIRM_REQUEST_FAILED", { error: (e as Error).message, ...textileInfo(e) }, DEFAULT_RETRY_MS);
      this.#textileBackoff(id, e); // replaces unlock's default delay
      return r;
    }
    this.#textileOk(id);
    this.#underfunded.delete(id);
    if (res.status === "no_quote") {
      return unlock("FIRM_NO_QUOTE", { reason: res.reason, retryAfterMs: res.retryAfterMs }, res.retryAfterMs);
    }
    const fq = res;
    const q = fq.quote;
    const stored = await prisma.quote.create({
      data: {
        obligationId: id,
        kind: "FIRM",
        rfqId: fq.rfqId,
        claimToken: fq.claimToken,
        takerPays: q.takerPays.toString(),
        buyAmount: q.buyAmount.toString(),
        feeAmount: q.feeAmount.toString(),
        rateRay: q.rateRay.toString(),
        expiresAt: q.expiresAt,
        raw: rawWithoutClaim(fq),
      },
    });
    const cancel = async () => {
      try {
        await this.#d.fx.cancel(fq.rfqId, fq.claimToken);
        return "released";
      } catch (e) {
        return `cancel failed: ${(e as Error).message}`;
      }
    };

    // c. Validate.
    const rate = await this.#rate(t.symbol, q.takerPays, q.buyAmount, t.decimals);
    const s = await getOrCreateSettings(prisma);
    const problems = this.#validate(fq, { wallet, approvedMax, maxUsdt, amountLocal, rate, settings: s });
    const figures = {
      quoteId: stored.id,
      rfqId: fq.rfqId,
      takerPays: q.takerPays,
      buyAmount: q.buyAmount,
      feeAmount: q.feeAmount,
      rateRay: q.rateRay,
      rateWad: rate.rateWad,
      referenceWad: rate.referenceWad,
      deviationBps: rate.deviationBps,
      noReference: rate.noReference,
      approvedMaxUsdt: approvedMax,
      expiresAt: q.expiresAt.toISOString(),
    };
    if (problems.length) {
      const cancelled = await cancel();
      return unlock("QUOTE_REJECTED", { ...figures, problems, cancel: cancelled }, DEFAULT_RETRY_MS);
    }

    // d. Build the batch. USD₮ (like USDT on mainnet Ethereum) may refuse approve(x>0) over a
    //    non-zero allowance, so reset first when one is left.
    let allowance: bigint;
    try {
      allowance = await this.#d.chain.allowance(t.sell, wallet, this.#d.reactor);
    } catch (e) {
      const cancelled = await cancel();
      return unlock("EXECUTE_PRECHECK_FAILED", { ...figures, error: `allowance read: ${(e as Error).message}`, cancel: cancelled }, DEFAULT_RETRY_MS);
    }
    const swap: SessionCall = {
      to: fq.transactions.swap.to,
      data: fq.transactions.swap.data,
      ...(fq.transactions.swap.value > 0n ? { value: fq.transactions.swap.value } : {}),
    };
    const leg1: SessionCall[] = [
      ...(allowance > 0n ? [approveCall(t.sell, this.#d.reactor, 0n)] : []),
      approveCall(t.sell, this.#d.reactor, q.takerPays),
      swap,
    ];
    const pay = transferCall(t.buy, recipient, amountLocal);
    const split = this.#d.splitExecute === true;
    const batches: SessionCall[][] = split ? [leg1, [pay]] : [[...leg1, pay]];
    const shape = { split, calls: batches.map((b) => b.length), allowanceBefore: allowance, recipient, token: t.symbol };

    // e. Dry run: simulate, release the quote, record.
    if (!this.#armed()) {
      let simulation: unknown;
      if (this.#d.wallet.simulate) {
        try {
          const sim = await this.#d.wallet.simulate(batches[0]!);
          simulation = { ok: true, batch: 1, fee: sim.fee, feeToken: sim.feeToken, feeTokenDeficit: sim.feeTokenDeficit };
        } catch (e) {
          simulation = { ok: false, batch: 1, error: (e as Error).message, ...(e instanceof SessionWalletError ? { kind: e.kind } : {}) };
        }
        if (split) (simulation as Record<string, unknown>)["note"] = "batch 2 (transfer) not simulated: the local token arrives only with batch 1";
      } else {
        simulation = { ok: null, note: "wallet has no simulate(); checked: quote validation, allowance read, calls built" };
      }
      const cancelled = await cancel();
      await prisma.$transaction(async (tx) => {
        await tx.payout.create({ data: { obligationId: id, quoteId: stored.id, dryRun: true, status: "SKIPPED_DRY_RUN" } });
        await this.#move(tx, id, "EXECUTING", "SKIPPED_DRY_RUN");
        await this.#audit(tx, "SKIPPED_DRY_RUN", id, { ...figures, ...shape, simulation, cancel: cancelled });
      });
      return "dry_run";
    }

    // f. Armed. The allowance read took time: re-check the quote still has MIN_QUOTE_LIFETIME_MS
    //    left, so we never send a batch whose quote may lapse while it is in flight.
    const leftNow = q.expiresAt.getTime() - this.#now().getTime();
    if (leftNow < MIN_QUOTE_LIFETIME_MS) {
      const cancelled = await cancel();
      return unlock("QUOTE_REJECTED", { ...figures, problems: [`only ${leftNow} ms before expiresAt at send time (need ${MIN_QUOTE_LIFETIME_MS})`], cancel: cancelled }, 0);
    }
    let first;
    try {
      first = await this.#d.wallet.execute(batches[0]!);
    } catch (e) {
      return this.#executeFailed(o, e, figures, cancel, s);
    }
    let last = first;
    if (split) {
      await this.#submit(id, fq, first.txHash);
      try {
        last = await this.#d.wallet.execute(batches[1]!);
      } catch (e) {
        // The swap landed: the local token sits in the wallet. Never re-run the swap; the owner
        // finishes the transfer (reconcile keeps the row EXECUTING until a transfer appears).
        await this.#audit(prisma, "CRITICAL_SPLIT_TRANSFER_FAILED", id, {
          ...figures,
          swapTxHash: first.txHash,
          error: (e as Error).message,
          ...(e instanceof SessionWalletError ? { kind: e.kind } : {}),
        }, { txHash: first.txHash, dryRun: false });
        if (e instanceof SessionWalletError && e.isSessionPolicy) await this.#forceApprove(prisma, e.kind, id);
        return "uncertain";
      }
    } else {
      await this.#submit(id, fq, first.txHash);
    }

    const tagVerified = first.tagVerified && last.tagVerified;
    const codes = last.codes;
    await prisma.$transaction(async (tx) => {
      await tx.payout.create({
        data: {
          obligationId: id,
          quoteId: stored.id,
          txHash: last.txHash,
          celoscanUrl: celoscanTx(last.txHash),
          tagVerified,
          tagCodes: JSON.stringify(codes),
          dryRun: false,
          status: "PAID",
        },
      });
      await this.#move(tx, id, "EXECUTING", "PAID");
      await this.#audit(tx, "PAID", id, {
        ...figures,
        ...shape,
        txHash: last.txHash,
        ...(split ? { swapTxHash: first.txHash } : {}),
        celoscan: celoscanTx(last.txHash),
        tagVerified,
        codes,
        latencyMs: split ? first.latencyMs + last.latencyMs : first.latencyMs,
      }, { txHash: last.txHash, dryRun: false });
      if (!tagVerified) {
        await this.#audit(tx, "CRITICAL_UNTAGGED", id, { txHash: last.txHash, swapTxHash: first.txHash, codes, firstCodes: first.codes }, { txHash: last.txHash, dryRun: false });
        await this.#forceApprove(tx, "untagged transaction (Q-TAG-6)", id);
      }
    });
    return "paid";
  }

  #validate(
    fq: FirmQuote,
    c: { wallet: Address; approvedMax: bigint; maxUsdt: bigint; amountLocal: bigint; rate: RateCheck; settings: Settings },
  ): string[] {
    const q = fq.quote;
    const swap = fq.transactions.swap;
    const p: string[] = [];
    const reactor = getAddress(this.#d.reactor);
    if (getAddress(q.reactor) !== reactor) p.push(`quote.reactor ${q.reactor} is not the allowlisted ${reactor}`);
    if (getAddress(swap.to) !== reactor) p.push(`swap.to ${swap.to} is not the allowlisted reactor`);
    if (swap.chainId !== CELO_CHAIN_ID) p.push(`swap.chainId ${swap.chainId} is not ${CELO_CHAIN_ID}`);
    if (swap.value !== 0n) p.push(`swap carries native value ${swap.value}`);
    if (getAddress(q.taker) !== c.wallet) p.push(`quote.taker ${q.taker} is not our wallet`);
    if (q.buyAmount !== c.amountLocal) p.push(`buyAmount ${q.buyAmount} != amountLocal ${c.amountLocal} (exact output)`);
    if (q.takerPays > c.approvedMax) p.push(`takerPays ${q.takerPays} > approvedMaxUsdt ${c.approvedMax}`);
    if (q.takerPays > c.maxUsdt) p.push(`takerPays ${q.takerPays} > maxUsdt ${c.maxUsdt}`);
    if (c.rate.deviationBps !== undefined) {
      if (c.rate.deviationBps > BigInt(c.settings.maxDeviationBps)) p.push(`deviation ${c.rate.deviationBps} bps > ${c.settings.maxDeviationBps}`);
    } else if (!c.rate.noTicker) {
      // A ticker exists but could not be read: do not pay blind. Tokens with no ticker at all rely on
      // the owner's approvedMax (they never pass AUTO, see prepare).
      p.push(c.rate.noReference ?? "reference unavailable");
    }
    const left = q.expiresAt.getTime() - this.#now().getTime();
    if (left < MIN_QUOTE_LIFETIME_MS) p.push(`only ${left} ms before expiresAt (need ${MIN_QUOTE_LIFETIME_MS})`);
    return p;
  }

  async #executeFailed(
    o: Loaded,
    e: unknown,
    figures: Record<string, unknown>,
    cancel: () => Promise<string>,
    s: Settings,
  ): Promise<StepResult> {
    const prisma = this.#d.prisma;
    const id = o.id;
    const se = e instanceof SessionWalletError ? e : undefined;
    const info = {
      ...figures,
      error: (e as Error).message,
      ...(se ? { kind: se.kind, statusCode: se.statusCode, altanaCode: se.altanaCode, callsId: se.callsId, txHash: se.txHash } : {}),
    };
    // Not provably "nothing happened": keep EXECUTING, reconcile decides from the chain (no resend).
    // relay_unreachable = "no answer from the relay" (docs.altana.network/sdk/errors): the bundle may
    // have been accepted before the connection dropped, so it is a timeout, not a refusal. If the firm
    // quote expires meanwhile, the swap cannot fill and the atomic batch reverts; reconcile then sees
    // the RFQ expired and no transfer, and only then allows a fresh quote.
    if (!se || se.kind === "PENDING" || se.kind === "UNKNOWN" || se.altanaCode === "relay_unreachable") {
      await this.#audit(prisma, "EXECUTE_UNCERTAIN", id, info, { dryRun: false });
      return "uncertain";
    }
    const cancelled = await cancel();
    const pastWindow = this.#now().getTime() > conversionWindow(o.dueAt, s).closesAt.getTime();
    await prisma.$transaction(async (tx) => {
      if (se.isSessionPolicy) {
        await this.#audit(tx, se.kind === "SESSION_REVOKED" ? "SESSION_REVOKED" : "SESSION_LIMIT", id, { ...info, cancel: cancelled }, { dryRun: false });
        await this.#forceApprove(tx, se.kind, id);
      } else {
        await this.#audit(tx, "EXECUTE_FAILED", id, { ...info, cancel: cancelled }, { dryRun: false });
      }
      if (pastWindow) {
        await this.#move(tx, id, "EXECUTING", "FAILED", { lockedAt: null });
        await this.#audit(tx, "OBLIGATION_FAILED", id, { reason: `${se.kind} after the window closed` });
      } else {
        await this.#move(tx, id, "EXECUTING", "APPROVED", { lockedAt: null });
      }
    });
    this.#defer(id, DEFAULT_RETRY_MS);
    return pastWindow ? "failed" : "back_to_approved";
  }

  /** POST /rfq/{id}/submit. Retries transient errors; a failure here never un-pays a landed swap. */
  async #submit(id: number, fq: { rfqId: string; claimToken: string }, txHash: Hex, attempts = 3): Promise<void> {
    for (let i = 1; i <= attempts; i++) {
      try {
        await this.#d.fx.submit(fq.rfqId, fq.claimToken, txHash);
        return;
      } catch (e) {
        const transient = e instanceof TextileTimeoutError || (e instanceof TextileApiError && e.retryable) || e instanceof TypeError;
        if (!transient || i === attempts) {
          await this.#audit(this.#d.prisma, "SUBMIT_FAILED", id, { rfqId: fq.rfqId, txHash, attempts: i, error: (e as Error).message }, { txHash, dryRun: false });
          return;
        }
        await this.#sleep(1000 * i);
      }
    }
  }

  // ---- reconcile --------------------------------------------------------------------------------

  /**
   * Settles an EXECUTING obligation from evidence, never by resending (PL-OPS-03):
   *   transfer from our wallet to the recipient since lockedAt -> PAID;
   *   else RFQ filled (single batch: swap and transfer are atomic) -> PAID;
   *   else RFQ expired / failed / no_quote -> APPROVED (a fresh quote is allowed);
   *   else (still quoted / submitted) -> wait.
   */
  async reconcile(id: number): Promise<StepResult> {
    const prisma = this.#d.prisma;
    const o = await this.#load(id);
    if (!o || o.status !== "EXECUTING" || !o.lockedAt) return "skipped";
    const lockedAt = o.lockedAt;
    const t = this.#tokens(o);
    const { amountLocal } = nums(o);
    const wallet = getAddress(this.#d.wallet.address);
    const firm = await prisma.quote.findFirst({
      where: { obligationId: id, kind: "FIRM", createdAt: { gte: lockedAt } },
      orderBy: { id: "desc" },
    });

    let transfers;
    try {
      transfers = await this.#d.chain.findTransfers({ token: t.buy, from: wallet, to: getAddress(o.recipient.address), amount: amountLocal, since: lockedAt });
    } catch (e) {
      await this.#audit(prisma, "RECONCILE_UNKNOWN", id, { error: `transfer search: ${(e as Error).message}` });
      return "waiting";
    }
    // A transfer already credited to another payout is not this one.
    const known = new Set(
      (await prisma.payout.findMany({ where: { txHash: { in: transfers.map((x) => x.txHash) } }, select: { txHash: true } })).map((p) => p.txHash),
    );
    const found = transfers.find((x) => !known.has(x.txHash));

    if (!firm) {
      if (found) {
        await this.#audit(prisma, "RECONCILE_MANUAL", id, { reason: "transfer found but no firm quote stored", txHash: found.txHash }, { txHash: found.txHash, dryRun: false });
        return "waiting";
      }
      // Crashed between lock and storing the quote: nothing can have been executed.
      await prisma.$transaction(async (tx) => {
        await this.#move(tx, id, "EXECUTING", "APPROVED", { lockedAt: null });
        await this.#audit(tx, "RECONCILED_RETRY", id, { reason: "no firm quote after lock" });
      });
      return "back_to_approved";
    }

    let status: RfqStatus | undefined;
    try {
      status = await this.#d.fx.status(firm.rfqId!, firm.claimToken!);
    } catch (e) {
      if (!found) {
        await this.#audit(prisma, "RECONCILE_UNKNOWN", id, { rfqId: firm.rfqId, error: `status: ${(e as Error).message}` });
        return "waiting";
      }
    }

    const split = this.#d.splitExecute === true;
    let txHash: Hex | undefined = found?.txHash;
    let via = "transfer log";
    if (!txHash && status?.status === "filled") {
      if (split) {
        await this.#audit(prisma, "CRITICAL_RECONCILE_TRANSFER_MISSING", id, { rfqId: firm.rfqId, swapTxHash: status.txHash, reason: "swap filled, transfer not found (split execute)" });
        return "waiting";
      }
      txHash = status.txHash ?? undefined;
      via = "rfq filled";
    }

    if (txHash) {
      if (status && status.status !== "filled" && status.status !== "submitted" && !split) await this.#submit(id, { rfqId: firm.rfqId!, claimToken: firm.claimToken! }, txHash);
      let tag: { tagVerified: boolean; codes: string[] } = { tagVerified: false, codes: [] };
      try {
        tag = await this.#d.chain.verifyTag(txHash);
      } catch (e) {
        this.#log(`verifyTag ${txHash}: ${(e as Error).message}`);
      }
      const hash = txHash;
      await prisma.$transaction(async (tx) => {
        await tx.payout.create({
          data: {
            obligationId: id,
            quoteId: firm.id,
            txHash: hash,
            celoscanUrl: celoscanTx(hash),
            tagVerified: tag.tagVerified,
            tagCodes: JSON.stringify(tag.codes),
            dryRun: false,
            status: "PAID",
          },
        });
        await this.#move(tx, id, "EXECUTING", "PAID");
        await this.#audit(tx, "PAID", id, {
          reconciled: true,
          via,
          rfqId: firm.rfqId,
          rfqStatus: status?.status,
          takerPays: firm.takerPays,
          buyAmount: firm.buyAmount,
          feeAmount: firm.feeAmount,
          rateRay: firm.rateRay,
          txHash: hash,
          celoscan: celoscanTx(hash),
          ...tag,
        }, { txHash: hash, dryRun: false });
        if (!tag.tagVerified) {
          await this.#audit(tx, "CRITICAL_UNTAGGED", id, { txHash: hash, codes: tag.codes, reconciled: true }, { txHash: hash, dryRun: false });
          await this.#forceApprove(tx, "untagged transaction (Q-TAG-6)", id);
        }
      });
      return "paid";
    }

    if (status && (status.status === "expired" || status.status === "failed" || status.status === "no_quote")) {
      await prisma.$transaction(async (tx) => {
        await this.#move(tx, id, "EXECUTING", "APPROVED", { lockedAt: null });
        await this.#audit(tx, "RECONCILED_RETRY", id, { rfqId: firm.rfqId, rfqStatus: status.status, failReason: status.failReason, transfer: "none since lock" });
      });
      return "back_to_approved";
    }
    return "waiting";
  }

  // ---- other ------------------------------------------------------------------------------------

  /**
   * An obligation AUTO approved (no owner approval) must not execute once the mode is APPROVE, e.g.
   * after MODE_FORCED_APPROVE. It is held, not executed, and audited once; the owner can reject it or
   * turn AUTO back on. (The state machine has no APPROVED -> AWAITING_APPROVAL edge.)
   */
  async #holdAutoApproval(id: number): Promise<boolean> {
    const prisma = this.#d.prisma;
    const s = await getOrCreateSettings(prisma);
    if (s.mode !== "APPROVE") return false;
    const o = await prisma.obligation.findUnique({ where: { id } });
    if (!o || o.status !== "APPROVED") return false;
    const events = await prisma.auditEvent.findMany({
      where: { refType: "Obligation", refId: String(id), action: { in: ["PREVIEW", "OBLIGATION_APPROVED", "AUTO_APPROVAL_HELD"] } },
      orderBy: { id: "desc" },
    });
    const decision = events.find((e) => e.action !== "AUTO_APPROVAL_HELD");
    const autoApproved = decision?.action === "PREVIEW" && (JSON.parse(decision.data) as { decision?: string }).decision === "AUTO_APPROVED";
    if (!autoApproved) return false;
    if (events[0]?.action !== "AUTO_APPROVAL_HELD") {
      await this.#audit(prisma, "AUTO_APPROVAL_HELD", id, {
        reason: "approved by AUTO, but the mode is now APPROVE: not executed without the owner",
        approvedMaxUsdt: o.approvedMaxUsdt,
      });
    }
    return true;
  }

  /** Planner FAIL: the window closed before the payout could run. */
  async fail(id: number, reason: string): Promise<StepResult> {
    const o = await this.#load(id);
    if (!o || o.status === "EXECUTING") return "skipped";
    try {
      await this.#d.prisma.$transaction(async (tx) => {
        await this.#move(tx, id, o.status as ObligationStatus, "FAILED", { lockedAt: null });
        await this.#audit(tx, "OBLIGATION_FAILED", id, { reason, from: o.status });
      });
    } catch {
      return "skipped";
    }
    return "failed";
  }

  /** Local tokens left in the wallet after payouts are reported, never converted back (PL-CMP-07). */
  async checkDust(symbols: readonly string[]): Promise<void> {
    const wallet = getAddress(this.#d.wallet.address);
    for (const symbol of new Set(symbols)) {
      if (symbol === "USDT" || !(symbol in TOKENS)) continue;
      const sym = symbol as TokenSymbol;
      const decimals = tokenDecimals(sym);
      const dust = 10n ** BigInt(decimals >= 2 ? decimals - 2 : 0); // 0.01 token
      try {
        const bal = await this.#d.chain.balanceOf(TOKENS[sym].address, wallet);
        if (bal > dust) {
          // One entry per change: the same leftover is not re-reported after every payout.
          const last = await this.#d.prisma.auditEvent.findFirst({
            where: { action: "LOCAL_DUST", refType: "Wallet", refId: wallet, data: { contains: `"token":"${sym}"` } },
            orderBy: { id: "desc" },
          });
          if (last && (JSON.parse(last.data) as { balance?: string }).balance === bal.toString()) continue;
          await appendAudit(this.#d.prisma, { actor: "agent", action: "LOCAL_DUST", refType: "Wallet", refId: wallet, data: { token: sym, balance: bal, threshold: dust } });
        }
      } catch (e) {
        this.#log(`balance ${sym}: ${(e as Error).message}`);
      }
    }
  }
}
