import { describe, expect, it } from "vitest";
import { approvedMaxFromPreview } from "../src/approval.js";
import { MoneyError } from "../src/money.js";
import {
  deviationBps,
  effectiveRate,
  RATE_RAY_ORIENTATION,
  rateFromRay,
  RAY,
  rayBuyPerSellToRate,
  raySellPerBuyToRate,
  WAD,
} from "../src/rate.js";
import { runwayDays } from "../src/runway.js";

describe("effectiveRate (local per 1 USD₮, 1e18, rounded down)", () => {
  it.each([
    // 25,000 cNGN (6 dec) for 18.5 USD₮ -> 1351.351351...
    ["cNGN 6 dec", 18_500_000n, 25_000_000_000n, 6, 6, 1351351351351351351351n],
    // 100 wBRL (18 dec) for 18.2 USD₮ -> 5.494505...
    ["wBRL 18 dec", 18_200_000n, 100n * 10n ** 18n, 6, 18, 5494505494505494505n],
    // 300,000 IDRX (2 dec) for 18.5 USD₮ -> 16216.216216...
    ["IDRX 2 dec", 18_500_000n, 30_000_000n, 6, 2, 16216216216216216216216n],
    // exact: 1500 local for 1 USD₮
    ["exact", 1_000_000n, 1_500_000_000n, 6, 6, 1500n * WAD],
  ])("%s", (_n, takerPays, buy, sd, bd, want) => {
    expect(effectiveRate(takerPays, buy, sd, bd)).toBe(want);
  });

  it("rounds down: never reports a better rate than reality", () => {
    const r = effectiveRate(3_000_000n, 1_000_000n, 6, 6); // 1/3
    expect(r).toBe(333333333333333333n);
    expect(r * 3n).toBeLessThan(WAD);
  });

  it("rejects zero takerPays", () => {
    expect(() => effectiveRate(0n, 1n, 6, 6)).toThrow(MoneyError);
  });
});

describe("deviationBps (absolute, rounded up)", () => {
  it.each([
    [10_000n, 10_000n, 0n],
    [10_100n, 10_000n, 100n],
    [9_900n, 10_000n, 100n], // symmetric
    [10_150n, 10_000n, 150n], // exactly at the 150 bps default limit
    [10_151n, 10_000n, 151n], // just over: must not round back under
    [100_001n, 100_000n, 1n], // 0.1 bps rounds UP to 1
    [0n, 10_000n, 10_000n],
  ])("actual %s vs reference %s -> %s bps", (a, r, want) => expect(deviationBps(a, r)).toBe(want));

  it("rejects a zero reference", () => {
    expect(() => deviationBps(1n, 0n)).toThrow(MoneyError);
  });
});

describe("rateRay helpers (Q-TX-9)", () => {
  it("BUY_PER_SELL reads the ray directly", () => {
    expect(rayBuyPerSellToRate(1500n * RAY)).toBe(1500n * WAD);
  });
  it("SELL_PER_BUY inverts", () => {
    expect(raySellPerBuyToRate(RAY / 1500n)).toBe(1500n * WAD);
    expect(raySellPerBuyToRate(RAY)).toBe(WAD);
  });
  it("the two readings disagree, which is why one must be picked", () => {
    expect(rateFromRay(2n * RAY, "BUY_PER_SELL")).toBe(2n * WAD);
    expect(rateFromRay(2n * RAY, "SELL_PER_BUY")).toBe(WAD / 2n);
  });
  it("stays unverified until Q-TX-9 is answered: rateFromRay throws by default", () => {
    expect(RATE_RAY_ORIENTATION).toBe("UNVERIFIED");
    expect(() => rateFromRay(RAY)).toThrow(/Q-TX-9/);
  });
  it("rejects a non-positive ray", () => {
    expect(() => rayBuyPerSellToRate(0n)).toThrow(MoneyError);
    expect(() => raySellPerBuyToRate(-1n)).toThrow(MoneyError);
  });
});

describe("approvedMaxFromPreview (rounded up)", () => {
  it.each([
    [18_500_000n, 100, 18_685_000n], // 18.5 USD₮ + 1%
    [18_500_000n, 0, 18_500_000n],
    [1n, 1, 2n], // 1.0001 -> 2: never below preview x (1 + tol)
    [3n, 50, 4n], // 3.015 -> 4
    [0n, 100, 0n],
    [10n ** 18n, 10_000, 2n * 10n ** 18n], // 18-decimal amount, +100%
  ])("preview %s, %i bps -> %s", (p, tol, want) => expect(approvedMaxFromPreview(p, tol)).toBe(want));

  it.each([-1, 10_001, 1.5])("rejects tolerance %s", (tol) => {
    expect(() => approvedMaxFromPreview(1n, tol)).toThrow(MoneyError);
  });
});

describe("runwayDays", () => {
  it.each([
    [100_000_000n, 60_000_000n, 50n], // 100 USD₮, 60 due in 30 d -> 2/day -> 50 days
    [1_000_000n, 31_000_000n, 0n], // under one day
    [59_999_999n, 60_000_000n, 29n], // floors, never rounds up
    [0n, 1n, 0n],
    [10n ** 30n, 1n, 30n * 10n ** 30n], // huge, no overflow
  ])("balance %s, outflow %s -> %s days", (b, o, want) => expect(runwayDays(b, o)).toBe(want));

  it("returns null when nothing is due", () => {
    expect(runwayDays(100n, 0n)).toBeNull();
  });
  it("rejects negatives", () => {
    expect(() => runwayDays(-1n, 1n)).toThrow(MoneyError);
    expect(() => runwayDays(1n, -1n)).toThrow(MoneyError);
  });
});
