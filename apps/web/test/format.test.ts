import { describe, expect, it } from "vitest";
import { countdown, formatBase, formatIct, formatRateWad, formatUsdt, formatUtc, ictInputToUtcIso, utcToIctInput } from "../src/lib/format.js";

describe("formatBase", () => {
  it("formats base units with the token's decimals, grouped", () => {
    expect(formatBase("25000000000", 6)).toBe("25,000");
    expect(formatUsdt("16723456")).toBe("16.723456");
    expect(formatBase("1234567", 2)).toBe("12,345.67"); // IDRX has 2 decimals
    expect(formatBase(0n, 6)).toBe("0");
  });
  it("truncates long fractions (never rounds up) and marks the cut", () => {
    expect(formatBase("1999999999999999999", 18)).toBe("1.999999…");
    expect(formatBase("1000000000000000001", 18)).toBe("1…");
    expect(formatBase("1500000000000000000000", 18)).toBe("1,500");
  });
  it("handles missing values and unknown decimals", () => {
    expect(formatBase(null, 6)).toBe("—");
    expect(formatBase("12", null)).toBe("12 (raw)");
    expect(formatBase("1.5", 6)).toBe("?");
  });
  it("rates are 1e18 fixed point", () => {
    expect(formatRateWad("1495515695067264573991")).toBe("1,495.5156…");
    expect(formatRateWad(null)).toBe("—");
  });
});

describe("ICT time", () => {
  it("shows UTC instants in ICT (UTC+7) and UTC", () => {
    expect(formatIct("2026-12-02T12:00:00.000Z")).toBe("2026-12-02 19:00 ICT");
    expect(formatUtc("2026-12-02T12:00:00.000Z")).toBe("2026-12-02 12:00 UTC");
    expect(formatIct("2026-12-02T20:30:00.000Z")).toBe("2026-12-03 03:30 ICT");
  });
  it("reads a datetime-local value as ICT", () => {
    expect(ictInputToUtcIso("2026-12-03T07:00")).toBe("2026-12-03T00:00:00.000Z");
    expect(ictInputToUtcIso("2026-12-03T03:30")).toBe("2026-12-02T20:30:00.000Z");
    expect(utcToIctInput(new Date("2026-12-02T20:30:00.000Z"))).toBe("2026-12-03T03:30");
    expect(() => ictInputToUtcIso("tomorrow")).toThrow();
  });
});

describe("countdown", () => {
  it("days, hours, minutes", () => {
    expect(countdown(3 * 86400_000 + 4 * 3600_000 + 12 * 60_000)).toBe("3 d 4 h 12 m");
    expect(countdown(65_000)).toBe("1 m 5 s");
    expect(countdown(0)).toBe("expired");
  });
});
