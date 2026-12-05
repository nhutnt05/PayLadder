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

describe("dashboard helpers (D3-C1)", () => {
  it("capPercent: whole percent from base units, clamped, unknown stays unknown", async () => {
    const { capPercent } = await import("../src/lib/format.js");
    expect(capPercent("16736668", "40000000")).toBe(41);
    expect(capPercent("0", "40000000")).toBe(0);
    expect(capPercent("50000000", "40000000")).toBe(100);
    expect(capPercent(null, "40000000")).toBeNull();
    expect(capPercent("1", "0")).toBeNull();
  });

  it("formatBps", async () => {
    const { formatBps } = await import("../src/lib/format.js");
    expect(formatBps(150)).toBe("150 bps (1.5%)");
  });

  it("settingsWithMode keeps every other setting and sends the USD₮ cap as a decimal", async () => {
    const { settingsWithMode } = await import("../src/lib/api.js");
    const s = { mode: "APPROVE", perPayoutMaxUsdt: "20000000", perPayoutMaxUsdtDecimal: "20", approveToleranceBps: 200, leadTimeMin: 1440, safetyMarginMin: 120, maxDeviationBps: 150, paused: false, dailyLimitEnabled: true, dailyLimitUsdt: "100000000", dailyLimitUsdtDecimal: "100", allowlistOnly: true } as const;
    expect(settingsWithMode(s, "AUTO")).toEqual({ mode: "AUTO", leadTimeMin: 1440, safetyMarginMin: 120, maxDeviationBps: 150, perPayoutMaxUsdt: "20", approveToleranceBps: 200 });
  });
});
