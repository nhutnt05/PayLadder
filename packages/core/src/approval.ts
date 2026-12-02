// APPROVE mode (PL-WAL-07): the owner approves a max USD₮ cost = preview x (1 + tolerance).
import { MoneyError, mulDivUp } from "./money.js";
import { BPS } from "./rate.js";

/** ceil(previewTakerPays * (10000 + toleranceBps) / 10000). toleranceBps in [0, 10000]. */
export function approvedMaxFromPreview(previewTakerPays: bigint, toleranceBps: number): bigint {
  if (previewTakerPays < 0n) throw new MoneyError("previewTakerPays must be non-negative");
  if (!Number.isInteger(toleranceBps) || toleranceBps < 0 || toleranceBps > 10_000) {
    throw new MoneyError(`toleranceBps must be an integer in [0, 10000], got ${toleranceBps}`);
  }
  return mulDivUp(previewTakerPays, BPS + BigInt(toleranceBps), BPS);
}
