// FX rate math. All rates are 1e18 fixed-point bigints meaning "local tokens per 1 USD₮" in whole
// (human) units, so a quote and a reference can be compared regardless of token decimals.
import { MoneyError, mulDivDown, mulDivUp } from "./money.js";

export const WAD = 10n ** 18n;
export const RAY = 10n ** 27n;
export const BPS = 10_000n;

/**
 * All-in rate of a quote: buyAmount local base units for takerPays USD₮ base units (fee included,
 * since Textile's fee is inside takerPays). Rounded DOWN, i.e. never better than reality.
 *   rate = (buyAmount / 10^buyDecimals) / (takerPays / 10^sellDecimals), as 1e18 fixed point.
 */
export function effectiveRate(
  takerPays: bigint,
  buyAmount: bigint,
  sellDecimals: number,
  buyDecimals: number,
): bigint {
  if (takerPays <= 0n) throw new MoneyError("effectiveRate: takerPays must be positive");
  if (buyAmount < 0n) throw new MoneyError("effectiveRate: buyAmount must be non-negative");
  return mulDivDown(buyAmount * 10n ** BigInt(sellDecimals), WAD, takerPays * 10n ** BigInt(buyDecimals));
}

/** |actual - reference| / reference in basis points, rounded UP (a check never passes by rounding). */
export function deviationBps(actual: bigint, reference: bigint): bigint {
  if (reference <= 0n) throw new MoneyError("deviationBps: reference must be positive");
  if (actual < 0n) throw new MoneyError("deviationBps: actual must be non-negative");
  const diff = actual > reference ? actual - reference : reference - actual;
  return mulDivUp(diff, BPS, reference);
}

// ---- Textile rateRay (1e27 fixed point). Orientation is TO VERIFY (Q-TX-9). ----------------------
// Both readings are implemented; RATE_RAY_ORIENTATION below is the single place that picks one.
// Both assume rateRay is a price in whole-token units (not base units): also part of Q-TX-9.

/** Reading A: rateRay = local per 1 USD₮ (buy per sell). Rounded down. */
export function rayBuyPerSellToRate(rateRay: bigint): bigint {
  if (rateRay <= 0n) throw new MoneyError("rateRay must be positive");
  return rateRay / (RAY / WAD);
}

/** Reading B: rateRay = USD₮ per 1 local (sell per buy); inverted. Rounded down. */
export function raySellPerBuyToRate(rateRay: bigint): bigint {
  if (rateRay <= 0n) throw new MoneyError("rateRay must be positive");
  return mulDivDown(WAD, RAY, rateRay);
}

export type RateRayOrientation = "BUY_PER_SELL" | "SELL_PER_BUY" | "UNVERIFIED";

/**
 * THE switch. Set to "BUY_PER_SELL" or "SELL_PER_BUY" once Q-TX-9 is answered (record the date and
 * source in docs/03). Until then rateFromRay throws, so no code depends on an unverified fact;
 * use effectiveRate(takerPays, buyAmount, ...) instead, which needs no orientation.
 */
export const RATE_RAY_ORIENTATION: RateRayOrientation = "UNVERIFIED";

export function rateFromRay(rateRay: bigint, orientation: RateRayOrientation = RATE_RAY_ORIENTATION): bigint {
  switch (orientation) {
    case "BUY_PER_SELL":
      return rayBuyPerSellToRate(rateRay);
    case "SELL_PER_BUY":
      return raySellPerBuyToRate(rateRay);
    case "UNVERIFIED":
      throw new MoneyError("rateRay orientation is unverified (Q-TX-9); use effectiveRate()");
  }
}
