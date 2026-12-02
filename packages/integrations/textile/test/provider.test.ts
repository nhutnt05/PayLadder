import { describe, expect, it, vi } from "vitest";
import {
  TEXTILE_API_KEY_REQUIRED,
  TextileApiError,
  TextileConfigError,
  TextileFxProvider,
  TextileTimeoutError,
} from "../src/provider.js";
import { redactSecrets, toJson } from "../src/redact.js";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const WALLET = "0x1111111111111111111111111111111111111111";
const REACTOR = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";
const MAKER = "0x2222222222222222222222222222222222222222";
const KEY = "tx_live_abcd1234.supersecret";

const routing = {
  preferenceApplied: false,
  restrictionApplied: false,
  fallbackUsed: false,
  targetMakerWallets: [],
  preferredQuotesReceived: 0,
  openMarketQuotesReceived: 3,
};

// Shapes as in rfq.html examples (values made up).
const QUOTED = {
  data: {
    rfqId: "rfq_01",
    claimToken: "rfqc_SECRET",
    status: "quoted",
    quote: {
      sellAmount: "1435000",
      buyAmount: "2000000000",
      feeAmount: "4300",
      takerPays: "1435000",
      rateRay: "1393728222996515679442508710",
      expiresAt: "2026-12-02T12:00:27.000Z",
      orderDeadline: "2026-12-02T12:00:30.000Z",
      latestOrderDeadline: "2026-12-02T12:00:40.000Z",
      reactor: REACTOR,
      taker: WALLET,
      encodedOrder: "0xabcd",
      signature: "0x1234",
      orders: [{ encodedOrder: "0xabcd", signature: "0x1234", sellAmount: "1435000", buyAmount: "2000000000", feeAmount: "4300", maker: MAKER }],
    },
    transactions: {
      approval: { to: USDT, data: "0x095ea7b3", value: "0", chainId: 42220 },
      swap: { to: REACTOR, data: "0x0d3359150000", value: "0", chainId: 42220 },
    },
    routing,
  },
};
const NO_QUOTE = {
  data: {
    rfqId: "rfq_02",
    claimToken: "rfqc_SECRET2",
    status: "no_quote",
    reason: "no_makers_online",
    availableBuyAmount: "1000000000",
    availableComplete: false,
    reservedUntil: "2026-12-02T12:01:00.000Z",
    retryAfterMs: 4000,
    routing,
  },
};
const PREVIEW = {
  data: {
    status: "preview",
    sellAmount: "1435000",
    buyAmount: "2000000000",
    feeAmount: "4300",
    takerPays: "1435000",
    rateRay: "1393728222996515679442508710",
    availableSellAmount: "50000000000",
    routing,
  },
};
const STATUS_FILLED = {
  data: {
    rfqId: "rfq_01",
    status: "filled",
    chainId: 42220,
    sellToken: USDT,
    buyToken: CNGN,
    sellAmount: "1435000",
    buyAmount: "2000000000",
    feeAmount: "4300",
    taker: WALLET,
    quoteTtlMs: 60000,
    replyBy: "2026-12-02T12:00:00.750Z",
    expiresAt: "2026-12-02T12:00:27.000Z",
    noQuoteReason: null,
    txHash: `0x${"ab".repeat(32)}`,
    submittedAt: "2026-12-02T12:00:10.000Z",
    filledAt: "2026-12-02T12:00:12.000Z",
    failReason: null,
    routing,
    createdAt: "2026-12-02T12:00:00.000Z",
  },
};
const errorBody = (code: string, message: string, details?: object) => ({
  error: { code, message, request_id: "req_123", ...(details ? { details } : {}) },
});

type Call = { url: string; init: RequestInit };
function mockFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { "Content-Type": "application/json", ...headers } });
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}
const provider = (m: ReturnType<typeof mockFetch>, apiKey: string | null = KEY) =>
  new TextileFxProvider({ apiKey: apiKey ?? undefined, fetch: m.fetch });
const headersOf = (c: Call) => c.init.headers as Record<string, string>;
const bodyOf = (c: Call) => JSON.parse(String(c.init.body)) as Record<string, unknown>;

describe("preview", () => {
  it("POSTs exact-output on chain 42220 without taker, and parses amounts to bigint", async () => {
    const m = mockFetch(200, PREVIEW);
    const r = await provider(m, null).preview({ sellToken: USDT, buyToken: CNGN, buyAmount: 2_000_000_000n });
    expect(m.calls[0]?.url).toBe("https://api.textilecredit.com/v2/rfq/preview");
    expect(bodyOf(m.calls[0]!)).toEqual({ chainId: 42220, sellToken: USDT, buyToken: CNGN, buyAmount: "2000000000" });
    expect(headersOf(m.calls[0]!)["Authorization"]).toBeUndefined();
    expect(r).toMatchObject({ status: "preview", takerPays: 1_435_000n, rateRay: 1393728222996515679442508710n });
  });

  it("returns no_quote as a result", async () => {
    const m = mockFetch(200, { data: { status: "no_quote", reason: "no_valid_quote" } });
    expect(await provider(m).preview({ sellToken: USDT, buyToken: CNGN, buyAmount: 1n })).toEqual({
      status: "no_quote",
      reason: "no_valid_quote",
    });
  });

  it("rejects a non-positive buyAmount before calling the API", async () => {
    const m = mockFetch(200, PREVIEW);
    await expect(provider(m).preview({ sellToken: USDT, buyToken: CNGN, buyAmount: 0n })).rejects.toThrow(TextileConfigError);
    expect(m.calls).toHaveLength(0);
  });
});

describe("request", () => {
  const params = { sellToken: USDT, buyToken: CNGN, buyAmount: 2_000_000_000n, taker: WALLET } as const;

  it("with a key: Bearer auth, taker set, NO takerProof, NO includeAttribution (F15)", async () => {
    const m = mockFetch(200, QUOTED);
    await provider(m).request(params);
    const c = m.calls[0]!;
    expect(c.url).toBe("https://api.textilecredit.com/v2/rfq/request");
    expect(headersOf(c)["Authorization"]).toBe(`Bearer ${KEY}`);
    expect(bodyOf(c)).toEqual({ chainId: 42220, sellToken: USDT, buyToken: CNGN, buyAmount: "2000000000", taker: WALLET });
  });

  it("parses a firm quote: bigint amounts, Date deadlines, reactor, swap tx", async () => {
    const r = await provider(mockFetch(200, QUOTED)).request(params);
    if (r.status !== "quoted") throw new Error("expected quoted");
    expect(r.quote.takerPays).toBe(1_435_000n);
    expect(r.quote.expiresAt).toEqual(new Date("2026-12-02T12:00:27.000Z"));
    expect(r.quote.reactor).toBe(REACTOR);
    expect(r.transactions.swap.data.slice(0, 10)).toBe("0x0d335915");
    expect(r.transactions.swap.value).toBe(0n);
    expect(r.quote.orders[0]?.maker).toBe(MAKER);
  });

  it("accepts a quote without transactions.approval", async () => {
    const body = structuredClone(QUOTED);
    delete (body.data.transactions as { approval?: unknown }).approval;
    const r = await provider(mockFetch(200, body)).request(params);
    expect(r.status === "quoted" && r.transactions.approval).toBeUndefined();
  });

  it("returns no_quote with reason, retryAfterMs, availableBuyAmount, reservedUntil", async () => {
    const r = await provider(mockFetch(200, NO_QUOTE)).request(params);
    expect(r).toMatchObject({
      status: "no_quote",
      reason: "no_makers_online",
      retryAfterMs: 4000,
      availableBuyAmount: 1_000_000_000n,
      reservedUntil: "2026-12-02T12:01:00.000Z",
      availableComplete: false,
    });
  });

  it("keeps an unknown future no_quote reason instead of failing", async () => {
    const r = await provider(mockFetch(200, { data: { ...NO_QUOTE.data, reason: "new_reason" } })).request(params);
    expect(r.status === "no_quote" && r.reason).toBe("new_reason");
  });

  it("without a key: throws Q-TX-8 and never calls the API (no takerProof for an Altana wallet)", async () => {
    const m = mockFetch(200, QUOTED);
    await expect(provider(m, null).request(params)).rejects.toThrow(TEXTILE_API_KEY_REQUIRED);
    await expect(provider(m, "").request(params)).rejects.toThrow(TextileConfigError);
    expect(m.calls).toHaveLength(0);
  });

  it("uses a 75 s timeout and reports a timeout distinctly", async () => {
    const seen: number[] = [];
    const fetchFn = (async (_u: unknown, init?: RequestInit) => {
      seen.push(1);
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    await expect(new TextileFxProvider({ apiKey: KEY, fetch: fetchFn }).request(params)).rejects.toThrow(TextileTimeoutError);
    expect(seen).toHaveLength(1);
  });

  it("rejects a malformed amount in the response (no silent float parsing)", async () => {
    const bad = structuredClone(QUOTED);
    bad.data.quote.takerPays = "1.5";
    await expect(provider(mockFetch(200, bad)).request(params)).rejects.toThrow();
  });
});

describe("submit / status / cancel", () => {
  it("submit sends txHash with the X-Rfq-Claim header", async () => {
    const m = mockFetch(200, { data: { status: "submitted" } });
    const hash = `0x${"ab".repeat(32)}` as const;
    expect(await provider(m).submit("rfq_01", "rfqc_SECRET", hash)).toEqual({ status: "submitted" });
    expect(m.calls[0]?.url).toBe("https://api.textilecredit.com/v2/rfq/rfq_01/submit");
    expect(headersOf(m.calls[0]!)["X-Rfq-Claim"]).toBe("rfqc_SECRET");
    expect(bodyOf(m.calls[0]!)).toEqual({ txHash: hash });
  });

  it("status parses a filled RFQ with dates", async () => {
    const m = mockFetch(200, STATUS_FILLED);
    const s = await provider(m).status("rfq_01", "rfqc_SECRET");
    expect(m.calls[0]?.init.method).toBe("GET");
    expect(s).toMatchObject({ status: "filled", buyAmount: 2_000_000_000n, failReason: null });
    expect(s.filledAt).toEqual(new Date("2026-12-02T12:00:12.000Z"));
  });

  it.each(["soliciting", "quoted", "no_quote", "submitted", "failed", "expired"])("status accepts %s with nulls", async (status) => {
    const body = { data: { ...STATUS_FILLED.data, status, txHash: null, submittedAt: null, filledAt: null } };
    expect((await provider(mockFetch(200, body)).status("rfq_01", "c")).status).toBe(status);
  });

  it("status rejects an undocumented status value", async () => {
    await expect(provider(mockFetch(200, { data: { ...STATUS_FILLED.data, status: "cancelled" } })).status("r", "c")).rejects.toThrow();
  });

  it("cancel returns released", async () => {
    const m = mockFetch(200, { data: { rfqId: "rfq_01", status: "released" } });
    expect(await provider(m).cancel("rfq_01", "rfqc_SECRET")).toEqual({ rfqId: "rfq_01", status: "released" });
    expect(m.calls[0]?.url).toBe("https://api.textilecredit.com/v2/rfq/rfq_01/cancel");
  });
});

describe("documented errors", () => {
  const call = (m: ReturnType<typeof mockFetch>) =>
    provider(m).request({ sellToken: USDT, buyToken: CNGN, buyAmount: 1n, taker: WALLET });

  it.each([
    [400, "invalid_request", false, undefined],
    [400, "invalid_request", false, { reason: "corridor_unavailable" }],
    [400, "invalid_request", false, { reason: "insufficient_funds", sellToken: USDT, required: "1435000", available: "0" }],
    [401, "unauthorized", false, { reason: "proof_of_control_required" }],
    [403, "forbidden", false, undefined],
    [404, "not_found", false, undefined],
    [409, "conflict", false, undefined],
    [429, "rate_limited", true, undefined],
    [500, "internal", true, undefined],
    [502, "upstream_error", true, { reason: "taker_control_unverifiable" }],
    [503, "venue_unavailable", true, undefined],
  ])("%i %s -> TextileApiError (retryable=%s)", async (status, code, retryable, details) => {
    const err = await call(mockFetch(status, errorBody(code, "msg", details))).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TextileApiError);
    const e = err as TextileApiError;
    expect([e.httpStatus, e.code, e.requestId, e.retryable]).toEqual([status, code, "req_123", retryable]);
    expect(e.reason).toBe((details as { reason?: string } | undefined)?.reason);
  });

  it("reads Retry-After on a rate-limit 429", async () => {
    const err = (await call(mockFetch(429, errorBody("rate_limited", "slow down"), { "Retry-After": "7" })).catch((e: unknown) => e)) as TextileApiError;
    expect(err.retryAfterSec).toBe(7);
  });

  it("handles a non-JSON error body", async () => {
    const err = (await call(mockFetch(500, "<html>oops</html>")).catch((e: unknown) => e)) as TextileApiError;
    expect([err.httpStatus, err.code]).toEqual([500, "http_error"]);
  });

  it("never puts the API key in an error message", async () => {
    const err = (await call(mockFetch(401, errorBody("unauthorized", "bad key"))).catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain("supersecret");
  });
});

describe("referenceRate (Rates feed)", () => {
  const ticker = {
    ticker_id: "USDT_NGN",
    base_currency: "USDT",
    target_currency: "NGN",
    last_price: "1394.02",
    bid: "1394.02",
    ask: "1394.28",
    high: "1394.28",
    low: "1394.02",
    base_volume: "0",
    target_volume: "0",
  };

  it("GETs the unversioned /tickers without auth and returns bid as a 1e18 rate", async () => {
    const m = mockFetch(200, [ticker]);
    const r = await provider(m).referenceRate("USDT_NGN");
    expect(m.calls[0]?.url).toBe("https://api.textilecredit.com/tickers?ticker_id=USDT_NGN");
    expect(m.calls[0]?.init.headers).toBeUndefined();
    expect(r).toEqual({ tickerId: "USDT_NGN", rateWad: 1_394_020_000_000_000_000_000n, bid: "1394.02", ask: "1394.28", lastPrice: "1394.02" });
  });

  it("refuses a 0 bid (nothing fillable)", async () => {
    await expect(provider(mockFetch(200, [{ ...ticker, bid: "0" }])).referenceRate("USDT_NGN")).rejects.toThrow(/nothing fillable/);
  });

  it("maps the feed's plain { error } body", async () => {
    const err = (await provider(mockFetch(404, { error: "unknown ticker_id" })).referenceRate("USDT_XXX").catch((e: unknown) => e)) as TextileApiError;
    expect([err.httpStatus, err.message]).toEqual([404, "Textile 404 rates_error: unknown ticker_id"]);
  });
});

describe("redaction", () => {
  it("strips claimToken at any depth and serialises bigint", () => {
    const out = toJson(redactSecrets({ data: { claimToken: "rfqc_SECRET", nested: [{ claimToken: "x" }], amount: 5n } }));
    expect(out).not.toContain("rfqc_SECRET");
    expect(out).toContain('"[redacted]"');
    expect(out).toContain('"amount": "5"');
  });
});
