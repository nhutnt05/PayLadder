// Runway (Overview §3): floor(USD₮ balance / average daily USD₮ outflow of the next 30 days).
import { MoneyError, mulDivDown } from "./money.js";

export const RUNWAY_HORIZON_DAYS = 30n;

/**
 * @param usdtBalance            USD₮ base units held now.
 * @param upcomingUsdtOutflows30d total USD₮ base units due in the next 30 days.
 * @returns whole days, or null when nothing is due (runway is unbounded).
 */
export function runwayDays(usdtBalance: bigint, upcomingUsdtOutflows30d: bigint): bigint | null {
  if (usdtBalance < 0n || upcomingUsdtOutflows30d < 0n) throw new MoneyError("runwayDays: negative amount");
  if (upcomingUsdtOutflows30d === 0n) return null;
  // balance / (outflow / 30) = balance * 30 / outflow, floored; no intermediate rounding.
  return mulDivDown(usdtBalance, RUNWAY_HORIZON_DAYS, upcomingUsdtOutflows30d);
}
