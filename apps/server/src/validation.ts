// zod request schemas. Money enters as a decimal string and is converted with core toBase using the
// token's onchain decimals; it is stored as integer base units (/^[0-9]+$/). No floats anywhere.
import { toBase } from "@payladder/core";
import { getAddress, isAddress } from "viem";
import { z } from "zod";
import { OBLIGATION_KINDS, OBLIGATION_STATUSES, SETTINGS_MODES, TOKEN_SYMBOLS } from "./domain.js";

/** Integer base units, as stored. */
export const BASE_UNITS = /^[0-9]+$/;

export function assertBaseUnits(s: string, field: string): string {
  if (!BASE_UNITS.test(s)) throw new Error(`${field} is not integer base units`);
  return s;
}

/** A positive decimal amount in whole-token units, e.g. "25000" or "18.50". Converted by the route. */
export const decimalAmount = z
  .string()
  .trim()
  .regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/, "must be a decimal string like \"25000\" or \"18.50\"");

/** Decimal string -> base units string; rejects too many fraction digits (toBase) and zero. */
export function toPositiveBase(value: string, decimals: number, field: string): string {
  let v: bigint;
  try {
    v = toBase(value, decimals);
  } catch (e) {
    throw new ValidationError(`${field}: ${(e as Error).message}`, [field]);
  }
  if (v <= 0n) throw new ValidationError(`${field} must be greater than 0`, [field]);
  return v.toString();
}

/** Strict EIP-55: mixed case must checksum; stored checksummed. The zero address is refused. */
export const evmAddress = z
  .string()
  .trim()
  .refine((s) => isAddress(s, { strict: true }), "not a valid address (checksum mismatch or malformed)")
  .refine((s) => !/^0x0{40}$/i.test(s), "zero address")
  .transform((s) => getAddress(s));

export const idParam = z.object({ id: z.coerce.number().int().positive() });

export const tokenSymbol = z.enum(TOKEN_SYMBOLS);

const name = z.string().trim().min(1).max(80);
const country = z
  .string()
  .trim()
  .regex(/^[A-Z]{2}$/, "ISO 3166-1 alpha-2, upper case, e.g. NG");

const recipientFields = {
  name,
  country,
  address: evmAddress,
  token: tokenSymbol,
  external: z.boolean(),
  consentToBeNamed: z.boolean(),
  fundedByTeam: z.boolean(),
};

export const recipientCreate = z.strictObject({
  ...recipientFields,
  consentToBeNamed: recipientFields.consentToBeNamed.default(false),
  fundedByTeam: recipientFields.fundedByTeam.default(false),
});

// Built from the default-free fields: zod 4 applies .default() inside .partial(), which would reset
// omitted booleans on every PATCH.
export const recipientPatch = z
  .strictObject(recipientFields)
  .partial()
  .refine((o) => Object.keys(o).length > 0, "nothing to update");

const isoDate = z.iso.datetime({ offset: true }).transform((s) => new Date(s));
const memo = z.string().trim().max(280);

export const obligationCreate = z.strictObject({
  recipientId: z.number().int().positive(),
  token: tokenSymbol,
  /** Local token, whole units, decimal string. */
  amountLocal: decimalAmount,
  dueAt: isoDate,
  kind: z.enum(OBLIGATION_KINDS),
  memo: memo.optional(),
  /** USD₮, whole units, decimal string. */
  maxUsdt: decimalAmount,
});

export const obligationPatch = z
  .strictObject({
    amountLocal: decimalAmount,
    dueAt: isoDate,
    kind: z.enum(OBLIGATION_KINDS),
    memo: memo.nullable(),
    maxUsdt: decimalAmount,
  })
  .partial()
  .refine((o) => Object.keys(o).length > 0, "nothing to update");

/** Owner approval. approvedMaxUsdt (USD₮, whole units) defaults to the engine's suggestion. */
export const obligationApprove = z.strictObject({ approvedMaxUsdt: decimalAmount.optional() }).optional();
export const obligationReject = z.strictObject({ reason: z.string().trim().max(500).optional() }).optional();

export const obligationQuery = z.object({ status: z.enum(OBLIGATION_STATUSES).optional() });

export const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** Cursor: return events with id < before (newest first). */
  before: z.coerce.number().int().positive().optional(),
  /** Filter: entries about one record, e.g. refType=Recipient&refId=3. */
  refType: z.string().trim().min(1).max(40).optional(),
  refId: z.string().trim().min(1).max(80).optional(),
});

export const settingsPut = z
  .strictObject({
    mode: z.enum(SETTINGS_MODES),
    leadTimeMin: z.number().int().min(10).max(10_080),
    safetyMarginMin: z.number().int().min(0).max(10_080),
    maxDeviationBps: z.number().int().min(0).max(10_000),
    /** USD₮, whole units, decimal string. */
    perPayoutMaxUsdt: decimalAmount,
    approveToleranceBps: z.number().int().min(0).max(10_000),
    /** Payment policies. Optional, so older callers that send only the fields above keep working. */
    paused: z.boolean().optional(),
    dailyLimitEnabled: z.boolean().optional(),
    /** USD₮, whole units, decimal string. */
    dailyLimitUsdt: decimalAmount.optional(),
    allowlistOnly: z.boolean().optional(),
  })
  .refine((s) => s.safetyMarginMin < s.leadTimeMin, {
    message: "safetyMarginMin must be less than leadTimeMin (the window would be empty)",
    path: ["safetyMarginMin"],
  });

/** A 400 raised by route logic (cross-field or conversion checks zod cannot express). */
export class ValidationError extends Error {
  override name = "ValidationError";
  constructor(
    message: string,
    readonly path: (string | number)[] = [],
  ) {
    super(message);
  }
}
