// Exact decimal-string <-> base-unit conversion for the owner CLI (bigint only, no floats).
// TODO(D1-B1): switch to packages/core toBase/fromBase once they land; same rules.

const DECIMAL = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

/** "60000" or "12.5" -> base units. Rejects negatives, exponents, "1.", ".5", and too many fraction digits. */
export function decimalToBase(value: string, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 77) throw new Error(`bad decimals ${decimals}`);
  const m = DECIMAL.exec(value);
  if (!m) throw new Error(`"${value}" is not a plain non-negative decimal (e.g. 60000 or 12.5)`);
  const whole = m[1] ?? "0";
  const frac = m[2] ?? "";
  if (frac.length > decimals) {
    throw new Error(`"${value}" has ${frac.length} fraction digits; the token has ${decimals} decimals`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

/** Base units -> decimal string, trailing zeros trimmed ("40000000", 6 -> "40"). */
export function baseToDecimal(value: bigint, decimals: number): string {
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const unit = 10n ** BigInt(decimals);
  const whole = abs / unit;
  const frac = (abs % unit).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}
