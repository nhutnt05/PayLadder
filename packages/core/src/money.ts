// Integer base-unit money math (PL-FX-06, rule 3: bigint only, never Number/parseFloat).

/** Plain non-negative decimal: no sign, exponent, leading zeros, "1." or ".5". */
const DECIMAL = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;
const MAX_DECIMALS = 77; // uint256 holds < 10^78

export class MoneyError extends Error {
  override name = "MoneyError";
}

function checkDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new MoneyError(`decimals must be an integer in [0, ${MAX_DECIMALS}], got ${decimals}`);
  }
}

/**
 * "12.5" with 6 decimals -> 12_500_000n. Exact: throws instead of rounding when the string has
 * more fraction digits than the token has decimals. Rejects "", "-1", "1e3", "1.", ".5", "01", " 1".
 */
export function toBase(value: string, decimals: number): bigint {
  checkDecimals(decimals);
  const m = DECIMAL.exec(value);
  if (!m) throw new MoneyError(`not a plain non-negative decimal: ${JSON.stringify(value)}`);
  const whole = m[1] ?? "0";
  const frac = m[2] ?? "";
  if (frac.length > decimals) {
    throw new MoneyError(`${JSON.stringify(value)} has ${frac.length} fraction digits; max is ${decimals}`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** 12_500_000n with 6 decimals -> "12.5". Trailing fraction zeros trimmed; negatives keep their sign. */
export function fromBase(value: bigint, decimals: number): string {
  checkDecimals(decimals);
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const unit = 10n ** BigInt(decimals);
  const frac = (abs % unit).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${abs / unit}${frac ? `.${frac}` : ""}`;
}

function checkMulDiv(a: bigint, b: bigint, d: bigint): void {
  if (a < 0n || b < 0n) throw new MoneyError("mulDiv: operands must be non-negative");
  if (d <= 0n) throw new MoneyError("mulDiv: divisor must be positive");
}

/** floor(a * b / d) for non-negative a, b and positive d. */
export function mulDivDown(a: bigint, b: bigint, d: bigint): bigint {
  checkMulDiv(a, b, d);
  return (a * b) / d;
}

/** ceil(a * b / d) for non-negative a, b and positive d. */
export function mulDivUp(a: bigint, b: bigint, d: bigint): bigint {
  checkMulDiv(a, b, d);
  const p = a * b;
  return p === 0n ? 0n : (p - 1n) / d + 1n;
}
