// zod schemas for Textile FX RFQ v2 and the Rates feed, as documented (read 2 Dec 2026):
//   https://fx-docs.textilecredit.com/api/v2/rfq.html
//   https://fx-docs.textilecredit.com/api/v2/errors.html
//   https://fx-docs.textilecredit.com/api/rates.html
// Every v2 success body is wrapped in { data: ... }. Amounts are decimal strings in atomic units and
// are parsed to bigint. Objects are "loose": undocumented extra fields are kept, never required.
import { z } from "zod";

const amount = z
  .string()
  .regex(/^[0-9]+$/, "atomic amount must be a decimal integer string")
  .transform((s) => BigInt(s));
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "invalid address") as z.ZodType<`0x${string}`>;
const hex = z.string().regex(/^0x[0-9a-fA-F]*$/, "invalid hex") as z.ZodType<`0x${string}`>;
const isoDate = z.iso.datetime().transform((s) => new Date(s));

/** routing: same object on preview, request, no_quote and status. */
export const routingSchema = z.looseObject({
  preferenceApplied: z.boolean(),
  restrictionApplied: z.boolean(),
  fallbackUsed: z.boolean(),
  targetMakerWallets: z.array(z.string()),
  preferredQuotesReceived: z.number(),
  openMarketQuotesReceived: z.number(),
});

/** Documented no_quote reasons. Unknown future reasons are kept as strings, not rejected. */
export const NO_QUOTE_REASONS = ["no_makers_online", "no_restricted_liquidity", "no_valid_quote"] as const;
export type NoQuoteReason = (typeof NO_QUOTE_REASONS)[number];

/** HTTP 200 "status": "no_quote" (rfq.html #no-quote). Not an error. */
export const noQuoteSchema = z.looseObject({
  rfqId: z.string().optional(),
  claimToken: z.string().optional(),
  status: z.literal("no_quote"),
  reason: z.union([z.enum(NO_QUOTE_REASONS), z.string()]),
  availableSellAmount: amount.optional(),
  availableBuyAmount: amount.optional(),
  availableComplete: z.boolean().optional(),
  /** Format not documented; kept as given. */
  reservedUntil: z.union([z.string(), z.number()]).optional(),
  retryAfterMs: z.number().nonnegative().optional(),
  routing: routingSchema.optional(),
});
export type NoQuote = z.infer<typeof noQuoteSchema>;

// ---- POST /v2/rfq/preview ---------------------------------------------------------------------
export const previewPriceSchema = z.looseObject({
  status: z.literal("preview"),
  sellAmount: amount,
  buyAmount: amount,
  feeAmount: amount,
  takerPays: amount,
  rateRay: amount,
  availableSellAmount: amount.optional(),
  routing: routingSchema.optional(),
});
export const previewResponseSchema = z.object({
  data: z.discriminatedUnion("status", [previewPriceSchema, noQuoteSchema]),
});
export type PreviewPrice = z.infer<typeof previewPriceSchema>;
export type PreviewResult = PreviewPrice | NoQuote;

// ---- POST /v2/rfq/request -----------------------------------------------------------------------
export const txSchema = z.looseObject({
  to: address,
  data: hex,
  value: amount,
  chainId: z.number().int(),
});
export type TextileTx = z.infer<typeof txSchema>;

export const orderSchema = z.looseObject({
  encodedOrder: hex,
  signature: hex,
  sellAmount: amount,
  buyAmount: amount,
  feeAmount: amount,
  maker: address,
});

export const quoteSchema = z.looseObject({
  sellAmount: amount,
  buyAmount: amount,
  /** Already inside takerPays. */
  feeAmount: amount,
  /** What leaves the wallet: approve exactly this to the reactor. */
  takerPays: amount,
  /** 1e27 fixed point; formula/orientation not documented (Q-TX-9). */
  rateRay: amount,
  /** Accept cutoff: treat as the deadline. */
  expiresAt: isoDate,
  orderDeadline: isoDate,
  latestOrderDeadline: isoDate,
  reactor: address,
  taker: address,
  encodedOrder: hex,
  signature: hex,
  orders: z.array(orderSchema),
});
export type FirmQuoteBody = z.infer<typeof quoteSchema>;

export const quotedSchema = z.looseObject({
  rfqId: z.string(),
  /** Returned once. A credential: never log it. */
  claimToken: z.string(),
  status: z.literal("quoted"),
  quote: quoteSchema,
  transactions: z.looseObject({
    /** Prose says it may be skipped when allowance suffices, so optional. Untagged plain approve. */
    approval: txSchema.optional(),
    /** Broadcast exactly as returned. */
    swap: txSchema,
  }),
  routing: routingSchema.optional(),
  /** Only with includeAttribution, which we never set (F15). */
  attributionSuffix: hex.nullable().optional(),
});
export type FirmQuote = z.infer<typeof quotedSchema>;

export const requestResponseSchema = z.object({
  data: z.discriminatedUnion("status", [quotedSchema, noQuoteSchema]),
});
export type RequestResult = FirmQuote | NoQuote;

// ---- GET /v2/rfq/{id} ---------------------------------------------------------------------------
export const RFQ_STATUSES = ["soliciting", "quoted", "no_quote", "submitted", "filled", "failed", "expired"] as const;
export type RfqStatusValue = (typeof RFQ_STATUSES)[number];

export const statusSchema = z.looseObject({
  rfqId: z.string(),
  status: z.enum(RFQ_STATUSES),
  chainId: z.number().int(),
  sellToken: address,
  buyToken: address,
  /** Echoes the request until a winner exists, then the settled debit (fee included). */
  sellAmount: amount,
  buyAmount: amount,
  feeAmount: amount,
  taker: address,
  quoteTtlMs: z.number(),
  replyBy: isoDate.nullable().optional(),
  expiresAt: isoDate.nullable().optional(),
  noQuoteReason: z.string().nullable(),
  txHash: hex.nullable(),
  submittedAt: isoDate.nullable(),
  filledAt: isoDate.nullable(),
  failReason: z.string().nullable(),
  routing: routingSchema.optional(),
  createdAt: isoDate,
});
export const statusResponseSchema = z.object({ data: statusSchema });
export type RfqStatus = z.infer<typeof statusSchema>;

// ---- POST /v2/rfq/{id}/cancel and /submit -------------------------------------------------------
export const cancelResponseSchema = z.object({
  data: z.looseObject({ rfqId: z.string(), status: z.literal("released") }),
});
export type CancelResult = z.infer<typeof cancelResponseSchema>["data"];

/** Submit returns "the current status"; its shape is not documented, so only `status` is read. */
export const submitResponseSchema = z.object({ data: z.looseObject({ status: z.string().optional() }) });

// ---- Errors (errors.html) -----------------------------------------------------------------------
export const errorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    request_id: z.string().optional(),
    details: z.looseObject({}).optional(),
  }),
});

// ---- Rates feed (rates.html): unversioned, no auth, plain { error: string } on failure -----------
const decimalString = z.string().regex(/^[0-9]+(\.[0-9]+)?$/, "price must be a decimal string");
export const tickerSchema = z.looseObject({
  ticker_id: z.string(),
  base_currency: z.string(),
  target_currency: z.string(),
  last_price: decimalString,
  /** Net-of-fees rate for selling base (USD₮) at ~100-stable notional; "0" = nothing fillable. */
  bid: decimalString,
  ask: decimalString,
  high: decimalString,
  low: decimalString,
  base_volume: decimalString,
  target_volume: decimalString,
});
export const tickersResponseSchema = z.array(tickerSchema);
export type Ticker = z.infer<typeof tickerSchema>;
export const ratesErrorSchema = z.object({ error: z.string() });
