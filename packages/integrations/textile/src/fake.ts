// Deterministic in-memory FxProvider for engine tests. Behaves like the documented API where it
// matters to the executor: no_quote is a result, claim tokens are checked, cancel only while quoted,
// submit is idempotent per hash, statuses move quoted -> submitted -> filled.
import { mulDivUp, WAD } from "@payladder/core";
import type {
  Address,
  FxProvider,
  Hex,
  PreviewParams,
  ReferenceRate,
  RequestParams,
} from "./provider.js";
import { TextileApiError } from "./provider.js";
import type { CancelResult, FirmQuote, NoQuote, PreviewResult, RequestResult, RfqStatus } from "./types.js";

export interface FakeFxConfig {
  /** Local per 1 USD₮, 1e18 fixed point (whole units). */
  rateWad: bigint;
  /** Fee added on the sell side, in bps of the pre-fee cost. */
  feeBps?: bigint;
  sellDecimals?: number;
  buyDecimals?: number;
  /** Quote lifetime from `now()`. Default 60 s (the documented cap). */
  expiresInMs?: number;
  reactor?: Address;
  /** First 4 bytes put at the start of transactions.swap.data. */
  swapSelector?: Hex;
  /** Reference rate returned by referenceRate(); defaults to rateWad. */
  referenceRateWad?: bigint;
  now?: () => Date;
}

type Stored = { quote: FirmQuote; status: RfqStatus };

/** Fields of a scripted no_quote (the documented ones). */
export interface FakeNoQuote {
  reason: string;
  retryAfterMs?: number;
  reservedUntil?: string | number;
  availableBuyAmount?: bigint;
  availableSellAmount?: bigint;
}

export class FakeFxProvider implements FxProvider {
  readonly calls: { method: string; args: unknown[] }[] = [];
  readonly #cfg: Required<Omit<FakeFxConfig, "referenceRateWad" | "now">> & { referenceRateWad?: bigint };
  readonly #now: () => Date;
  readonly #rfqs = new Map<string, Stored>();
  #noQuoteQueue: FakeNoQuote[] = [];
  #seq = 0;

  constructor(cfg: FakeFxConfig) {
    this.#cfg = {
      feeBps: 30n,
      sellDecimals: 6,
      buyDecimals: 6,
      expiresInMs: 60_000,
      reactor: "0x00000000000000000000000000000000000000aa",
      swapSelector: "0x12345678",
      ...cfg,
    };
    this.#now = cfg.now ?? (() => new Date());
  }

  /** The next n preview/request calls return no_quote with these fields. */
  queueNoQuote(fields: FakeNoQuote, times = 1): void {
    for (let i = 0; i < times; i++) this.#noQuoteQueue.push(fields);
  }

  setRate(rateWad: bigint): void {
    this.#cfg.rateWad = rateWad;
  }

  /** Simulates the onchain fill being detected. */
  markFilled(rfqId: string): void {
    const s = this.#get(rfqId);
    s.status = { ...s.status, status: "filled", filledAt: this.#now() };
  }

  /** Simulates a quote lapsing unexecuted. */
  markExpired(rfqId: string): void {
    const s = this.#get(rfqId);
    s.status = { ...s.status, status: "expired" };
  }

  #price(buyAmount: bigint) {
    const { rateWad, feeBps, sellDecimals, buyDecimals } = this.#cfg;
    // USD₮ needed = buy / rate, rounded up (the maker never gives more than asked).
    const base = mulDivUp(buyAmount * 10n ** BigInt(sellDecimals), WAD, rateWad * 10n ** BigInt(buyDecimals));
    const feeAmount = mulDivUp(base, feeBps, 10_000n);
    const takerPays = base + feeAmount;
    return { sellAmount: takerPays, buyAmount, feeAmount, takerPays, rateRay: rateWad * 10n ** 9n };
  }

  #takeNoQuote(): NoQuote | undefined {
    const n = this.#noQuoteQueue.shift();
    return n ? { ...n, status: "no_quote" } : undefined;
  }

  async preview(p: PreviewParams): Promise<PreviewResult> {
    this.calls.push({ method: "preview", args: [p] });
    return this.#takeNoQuote() ?? { status: "preview", ...this.#price(p.buyAmount) };
  }

  async request(p: RequestParams): Promise<RequestResult> {
    this.calls.push({ method: "request", args: [p] });
    const rfqId = `rfq_fake_${++this.#seq}`;
    const claimToken = `rfqc_fake_${this.#seq}`;
    const nq = this.#takeNoQuote();
    if (nq) return { ...nq, rfqId, claimToken };

    const now = this.#now();
    const expiresAt = new Date(now.getTime() + this.#cfg.expiresInMs);
    const price = this.#price(p.buyAmount);
    const swapData = `${this.#cfg.swapSelector}${"00".repeat(32)}` as Hex;
    const quote: FirmQuote = {
      rfqId,
      claimToken,
      status: "quoted",
      quote: {
        ...price,
        expiresAt,
        orderDeadline: expiresAt,
        latestOrderDeadline: expiresAt,
        reactor: this.#cfg.reactor,
        taker: p.taker,
        encodedOrder: "0x",
        signature: "0x",
        orders: [],
      },
      transactions: {
        swap: { to: this.#cfg.reactor, data: swapData, value: 0n, chainId: 42220 },
      },
    };
    this.#rfqs.set(rfqId, {
      quote,
      status: {
        rfqId,
        status: "quoted",
        chainId: 42220,
        sellToken: p.sellToken,
        buyToken: p.buyToken,
        sellAmount: price.sellAmount,
        buyAmount: price.buyAmount,
        feeAmount: price.feeAmount,
        taker: p.taker,
        quoteTtlMs: this.#cfg.expiresInMs,
        expiresAt,
        noQuoteReason: null,
        txHash: null,
        submittedAt: null,
        filledAt: null,
        failReason: null,
        createdAt: now,
      },
    });
    return quote;
  }

  async submit(rfqId: string, claimToken: string, txHash: Hex): Promise<{ status?: string }> {
    this.calls.push({ method: "submit", args: [rfqId, txHash] });
    const s = this.#owned(rfqId, claimToken);
    if (s.status.txHash && s.status.txHash !== txHash) throw this.#err(409, "conflict", "different txHash already reported");
    if (s.status.status === "quoted") s.status = { ...s.status, status: "submitted", txHash, submittedAt: this.#now() };
    return { status: s.status.status };
  }

  async status(rfqId: string, claimToken: string): Promise<RfqStatus> {
    this.calls.push({ method: "status", args: [rfqId] });
    const s = this.#owned(rfqId, claimToken);
    if (s.status.status === "quoted" && s.quote.quote.expiresAt.getTime() <= this.#now().getTime()) {
      s.status = { ...s.status, status: "expired" };
    }
    return s.status;
  }

  async cancel(rfqId: string, claimToken: string): Promise<CancelResult> {
    this.calls.push({ method: "cancel", args: [rfqId] });
    const s = this.#owned(rfqId, claimToken);
    if (s.status.status !== "quoted") throw this.#err(409, "conflict", `cannot cancel a ${s.status.status} RFQ`);
    return { rfqId, status: "released" };
  }

  async referenceRate(tickerId: string): Promise<ReferenceRate> {
    this.calls.push({ method: "referenceRate", args: [tickerId] });
    const rateWad = this.#cfg.referenceRateWad ?? this.#cfg.rateWad;
    const s = `${rateWad / WAD}.${(rateWad % WAD).toString().padStart(18, "0")}`;
    return { tickerId, rateWad, bid: s, ask: s, lastPrice: s };
  }

  #get(rfqId: string): Stored {
    const s = this.#rfqs.get(rfqId);
    if (!s) throw this.#err(404, "not_found", "no such RFQ");
    return s;
  }

  #owned(rfqId: string, claimToken: string): Stored {
    const s = this.#get(rfqId);
    if (s.quote.claimToken !== claimToken) throw this.#err(404, "not_found", "no such RFQ for this caller");
    return s;
  }

  #err(status: number, code: string, message: string): TextileApiError {
    return new TextileApiError(status, code, message, "req_fake", undefined, undefined);
  }
}
