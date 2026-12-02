// Enum-like values stored as String columns (SQLite). One place, shared by zod and the routes.
import { TOKENS, type TokenSymbol } from "@payladder/chain";
import { OBLIGATION_STATUSES, type ObligationKind } from "@payladder/core";

export const OBLIGATION_KINDS = ["PAYROLL", "INVOICE", "GRANT"] as const satisfies readonly ObligationKind[];
export const SETTINGS_MODES = ["APPROVE", "AUTO"] as const;
export const QUOTE_KINDS = ["PREVIEW", "FIRM"] as const;
export const AUDIT_ACTORS = ["admin", "agent", "system"] as const;
export { OBLIGATION_STATUSES };

export type SettingsMode = (typeof SETTINGS_MODES)[number];
export type AuditActor = (typeof AUDIT_ACTORS)[number];

/** Every token a recipient may choose: the local stablecoins, or USD₮ for those who prefer it (00 §4). */
export const TOKEN_SYMBOLS = Object.keys(TOKENS) as [TokenSymbol, ...TokenSymbol[]];

export const USDT_DECIMALS = 6;

/** Decimals confirmed onchain (docs/01 §7). Throws for a token whose decimals are not pinned. */
export function tokenDecimals(symbol: TokenSymbol): number {
  const d = TOKENS[symbol].expectedDecimals;
  if (d === null) throw new Error(`decimals for ${symbol} are not confirmed (run scripts/check-tokens.ts)`);
  return d;
}

/** Name prefix that marks team test recipients (D1-C1 seed). En dash. */
export const TEST_NAME_PREFIX = "TEST –";
