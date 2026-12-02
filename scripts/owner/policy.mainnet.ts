// Session policy for Celo mainnet (docs/01 §6, PL-WAL-01, PL-OPS-02).
// Shape per https://docs.altana.network/concepts/sessions and /sdk/grant-session:
//   calls: { to, signature } = that method on that contract only (AND semantics);
//          `signature` is a signature string, or the raw 4-byte hex selector.
//   spend: { token, limit (smallest unit), period: "day" } fixed to 00:00 UTC.
// The docs show no argument constraints (spender / recipient), so approve and transfer are
// scoped by contract + method only. Residual risk: docs/00 PL-WAL-06.
import type { Address, SessionPermissions, TokenInfo } from "./types.js";
import { toBase as decimalToBase } from "@payladder/core";

/** Textile LimitOrderReactor from the hackathon brief. TO VERIFY against quote.reactor (Q-TX-7). */
export const MAINNET_DEFAULT_REACTOR: Address = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";

/** 40 USD₮ per UTC day (PL-OPS-02). Relay fees paid in USD₮ count against this same cap (Q-ALT-9). */
export const USDT_DAILY_CAP = 40n * 10n ** 6n;

export const APPROVE_SIGNATURE = "approve(address,uint256)";
export const TRANSFER_SIGNATURE = "transfer(address,uint256)";

const SELECTOR_HEX = /^0x[0-9a-fA-F]{8}$/;
const SIGNATURE = /^[A-Za-z_$][A-Za-z0-9_$]*\([^()]*(\([^()]*\)[^()]*)*\)$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export interface LocalTokenCap {
  token: TokenInfo;
  /** Decimals as read onchain right before the grant. */
  onchainDecimals: number;
  /** Daily cap as a decimal string in whole tokens, e.g. "60000". */
  capDecimal: string;
}

export interface MainnetPolicyInput {
  usdt: TokenInfo;
  reactor: Address;
  /** The reactor method transactions.swap calls: 4-byte hex selector or signature string. */
  swapSelector: string;
  locals: readonly LocalTokenCap[];
}

export function buildMainnetPermissions(input: MainnetPolicyInput): SessionPermissions {
  if (!ADDRESS.test(input.reactor)) throw new Error("reactor is not an address");
  if (!SELECTOR_HEX.test(input.swapSelector) && !SIGNATURE.test(input.swapSelector)) {
    throw new Error(
      "swap selector must be a 4-byte hex selector (first 4 bytes of transactions.swap.data, " +
        'from scripts/quote-probe.ts) or a signature like "fill(bytes)"',
    );
  }
  if (input.locals.length === 0) throw new Error("at least one local token is required");
  const symbols = input.locals.map((l) => l.token.symbol);
  if (new Set(symbols).size !== symbols.length) throw new Error("duplicate local token");
  if (symbols.includes(input.usdt.symbol)) throw new Error("USDT is not a local token");

  const localSpend = input.locals.map((l) => {
    if (l.token.expectedDecimals !== null && l.token.expectedDecimals !== l.onchainDecimals) {
      throw new Error(`${l.token.symbol}: onchain decimals ${l.onchainDecimals} != expected ${l.token.expectedDecimals}`);
    }
    const limit = decimalToBase(l.capDecimal, l.onchainDecimals);
    if (limit === 0n) throw new Error(`${l.token.symbol}: cap must be greater than 0`);
    return { token: l.token.address, limit, period: "day" as const };
  });

  return {
    calls: [
      { to: input.usdt.address, signature: APPROVE_SIGNATURE },
      { to: input.reactor, signature: input.swapSelector },
      ...input.locals.map((l) => ({ to: l.token.address, signature: TRANSFER_SIGNATURE })),
    ],
    spend: [{ token: input.usdt.address, limit: USDT_DAILY_CAP, period: "day" }, ...localSpend],
  };
}
