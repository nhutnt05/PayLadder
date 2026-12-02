// FxProvider: the executor's view of an FX venue. TextileFxProvider is the real one; FakeFxProvider
// (fake.ts) is for tests. Taker only, USD₮ -> local only (PL-CMP-07).
import { toBase } from "@payladder/core";
import type { z } from "zod";
import {
  cancelResponseSchema,
  errorEnvelopeSchema,
  previewResponseSchema,
  ratesErrorSchema,
  requestResponseSchema,
  statusResponseSchema,
  submitResponseSchema,
  tickersResponseSchema,
  type CancelResult,
  type PreviewResult,
  type RequestResult,
  type RfqStatus,
  type Ticker,
} from "./types.js";

export type Address = `0x${string}`;
export type Hex = `0x${string}`;

export interface PreviewParams {
  sellToken: Address;
  buyToken: Address;
  /** Exact output, local token base units. */
  buyAmount: bigint;
}

export interface RequestParams extends PreviewParams {
  /** The wallet that broadcasts transactions.swap (our Altana wallet). The quote is bound to it. */
  taker: Address;
}

/** Reference rate from the Rates feed, 1e18 fixed point, "local per 1 USD₮" in whole units. */
export interface ReferenceRate {
  tickerId: string;
  /** Net-of-fees rate for selling USD₮ (the side we trade): the reference used for deviation. */
  rateWad: bigint;
  bid: string;
  ask: string;
  lastPrice: string;
}

export interface FxProvider {
  preview(p: PreviewParams): Promise<PreviewResult>;
  /** no_quote is a normal result, never thrown. */
  request(p: RequestParams): Promise<RequestResult>;
  submit(rfqId: string, claimToken: string, txHash: Hex): Promise<{ status?: string }>;
  status(rfqId: string, claimToken: string): Promise<RfqStatus>;
  cancel(rfqId: string, claimToken: string): Promise<CancelResult>;
  /** tickerId as published by the Rates feed, e.g. "USDT_NGN". */
  referenceRate(tickerId: string): Promise<ReferenceRate>;
}

/**
 * Rates-feed ticker for each local token. cNGN -> "NGN" is documented (rates.html); wARS and wBRL
 * match tickers of the same name in GET /pairs (2 Dec 2026). IDRX, wMXN, wCOP are TO VERIFY: /pairs
 * lists USDT_IDR, USDT_MXN, USDT_COP, but nothing says those price these tokens.
 */
export const TICKER_FOR_LOCAL: Readonly<Record<string, string>> = {
  cNGN: "USDT_NGN",
  wARS: "USDT_WARS",
  wBRL: "USDT_WBRL",
};

// ---- Errors -----------------------------------------------------------------------------------

/** A documented v2 error: { error: { code, message, request_id, details? } } (errors.html). */
export class TextileApiError extends Error {
  override name = "TextileApiError";
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    message: string,
    readonly requestId: string | undefined,
    readonly details: Record<string, unknown> | undefined,
    /** Seconds, from the Retry-After header (only on time-window 429s). */
    readonly retryAfterSec: number | undefined,
  ) {
    super(`Textile ${httpStatus} ${code}: ${message}${requestId ? ` (request_id ${requestId})` : ""}`);
  }
  /** details.reason, e.g. "proof_of_control_required", "insufficient_funds". */
  get reason(): string | undefined {
    const r = this.details?.["reason"];
    return typeof r === "string" ? r : undefined;
  }
  /** errors.html: 429, 502, 503 are transient; 500 may be retried. */
  get retryable(): boolean {
    return [429, 500, 502, 503].includes(this.httpStatus);
  }
}

export class TextileTimeoutError extends Error {
  override name = "TextileTimeoutError";
}

/** Thrown before any network call when the configuration cannot work. */
export class TextileConfigError extends Error {
  override name = "TextileConfigError";
}

export const TEXTILE_API_KEY_REQUIRED = "TEXTILE_API_KEY required for smart-wallet taker (Q-TX-8)";

// ---- Real client --------------------------------------------------------------------------------

export interface TextileFxProviderOptions {
  /** Partner key. Sent as Authorization: Bearer. Never logged. */
  apiKey?: string | undefined;
  baseUrl?: string;
  ratesBaseUrl?: string;
  chainId?: number;
  fetch?: typeof fetch;
  /** POST /request can block ~70 s server-side: 75 s (rfq.html, errors.html). */
  requestTimeoutMs?: number;
  timeoutMs?: number;
}

export class TextileFxProvider implements FxProvider {
  readonly baseUrl: string;
  readonly ratesBaseUrl: string;
  readonly chainId: number;
  readonly #apiKey: string | undefined;
  readonly #fetch: typeof fetch;
  readonly #requestTimeoutMs: number;
  readonly #timeoutMs: number;

  constructor(opts: TextileFxProviderOptions = {}) {
    this.baseUrl = opts.baseUrl ?? "https://api.textilecredit.com/v2";
    this.ratesBaseUrl = opts.ratesBaseUrl ?? "https://api.textilecredit.com";
    this.chainId = opts.chainId ?? 42220;
    this.#apiKey = opts.apiKey || undefined;
    this.#fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.#requestTimeoutMs = opts.requestTimeoutMs ?? 75_000;
    this.#timeoutMs = opts.timeoutMs ?? 15_000;
  }

  get hasApiKey(): boolean {
    return this.#apiKey !== undefined;
  }

  // POST /v2/rfq/preview: indicative, keyless, no taker (rfq.html #preview-a-price).
  async preview(p: PreviewParams): Promise<PreviewResult> {
    const body = this.#tradeBody(p);
    return (await this.#call("POST", "/rfq/preview", previewResponseSchema, { body })).data;
  }

  // POST /v2/rfq/request: firm quote bound to taker (rfq.html #request-a-firm-quote).
  // With a partner key no takerProof is needed (authentication.html). Without one, proof must be
  // signed by the taker; how an Altana session key could do that (ERC-1271) is not documented
  // (Q-ALT-7), so we refuse instead of guessing. includeAttribution is never sent (F15).
  async request(p: RequestParams): Promise<RequestResult> {
    if (!this.#apiKey) throw new TextileConfigError(TEXTILE_API_KEY_REQUIRED);
    const body = { ...this.#tradeBody(p), taker: p.taker };
    return (await this.#call("POST", "/rfq/request", requestResponseSchema, { body, timeoutMs: this.#requestTimeoutMs }))
      .data;
  }

  // POST /v2/rfq/{id}/submit { txHash } (rfq.html #report-the-transaction). Idempotent per hash.
  async submit(rfqId: string, claimToken: string, txHash: Hex): Promise<{ status?: string }> {
    const res = await this.#call("POST", `/rfq/${encodeURIComponent(rfqId)}/submit`, submitResponseSchema, {
      body: { txHash },
      claimToken,
    });
    return res.data.status === undefined ? {} : { status: res.data.status };
  }

  // GET /v2/rfq/{id} (rfq.html #read-the-status).
  async status(rfqId: string, claimToken: string): Promise<RfqStatus> {
    return (await this.#call("GET", `/rfq/${encodeURIComponent(rfqId)}`, statusResponseSchema, { claimToken })).data;
  }

  // POST /v2/rfq/{id}/cancel (rfq.html #release-a-quote). Only while "quoted"; else 409.
  async cancel(rfqId: string, claimToken: string): Promise<CancelResult> {
    return (await this.#call("POST", `/rfq/${encodeURIComponent(rfqId)}/cancel`, cancelResponseSchema, { claimToken }))
      .data;
  }

  // GET https://api.textilecredit.com/tickers?ticker_id=... (rates.html). No auth.
  async referenceRate(tickerId: string): Promise<ReferenceRate> {
    const url = `${this.ratesBaseUrl}/tickers?ticker_id=${encodeURIComponent(tickerId)}`;
    const res = await this.#fetchWithTimeout(url, { method: "GET" }, this.#timeoutMs);
    const json = await res.json().catch(() => undefined);
    if (!res.ok) {
      const e = ratesErrorSchema.safeParse(json);
      throw new TextileApiError(res.status, "rates_error", e.success ? e.data.error : res.statusText, undefined, undefined, undefined);
    }
    const t: Ticker | undefined = tickersResponseSchema.parse(json).find((x) => x.ticker_id === tickerId);
    if (!t) throw new TextileApiError(404, "rates_error", `ticker ${tickerId} not in response`, undefined, undefined, undefined);
    if (/^0+(\.0+)?$/.test(t.bid)) {
      throw new TextileApiError(503, "rates_no_liquidity", `${tickerId} bid is 0: nothing fillable`, undefined, undefined, undefined);
    }
    return { tickerId, rateWad: toBase(t.bid, 18), bid: t.bid, ask: t.ask, lastPrice: t.last_price };
  }

  #tradeBody(p: PreviewParams) {
    if (p.buyAmount <= 0n) throw new TextileConfigError("buyAmount must be positive");
    // Exact output: buyAmount only, never sellAmount (rfq.html: exactly one of the two).
    return { chainId: this.chainId, sellToken: p.sellToken, buyToken: p.buyToken, buyAmount: p.buyAmount.toString() };
  }

  async #call<S extends z.ZodType>(
    method: "GET" | "POST",
    path: string,
    schema: S,
    opts: { body?: unknown; claimToken?: string; timeoutMs?: number },
  ): Promise<z.infer<S>> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (this.#apiKey) headers["Authorization"] = `Bearer ${this.#apiKey}`;
    if (opts.claimToken) headers["X-Rfq-Claim"] = opts.claimToken;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    const init: RequestInit = { method, headers };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);

    const res = await this.#fetchWithTimeout(`${this.baseUrl}${path}`, init, opts.timeoutMs ?? this.#timeoutMs);
    const json: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      const retryAfter = Number.parseInt(res.headers.get("Retry-After") ?? "", 10);
      const env = errorEnvelopeSchema.safeParse(json);
      if (env.success) {
        const e = env.data.error;
        throw new TextileApiError(
          res.status,
          e.code,
          e.message,
          e.request_id,
          e.details,
          Number.isFinite(retryAfter) ? retryAfter : undefined,
        );
      }
      throw new TextileApiError(res.status, "http_error", res.statusText || "non-JSON error body", undefined, undefined, undefined);
    }
    return schema.parse(json);
  }

  async #fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    try {
      return await this.#fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        // A client timeout cancels nothing server-side (errors.html): the caller must check status.
        throw new TextileTimeoutError(`Textile request timed out after ${timeoutMs} ms: ${url.replace(/\?.*$/, "")}`);
      }
      throw err;
    }
  }
}
