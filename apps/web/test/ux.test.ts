import { describe, expect, it } from "vitest";
import type { Status } from "../src/lib/api.js";
import { engineLabel, formatTyped, percentOf, receiptText, relative, runwaySummary, setupSteps, statusCounts, statusLabel } from "../src/lib/ux.js";

const NOW = Date.parse("2026-12-05T09:30:00Z");

describe("relative", () => {
  it("coarse future and past spans", () => {
    expect(relative(NOW + 45 * 60_000, NOW)).toBe("in 45 min");
    expect(relative(NOW + (2 * 1440 + 3 * 60) * 60_000, NOW)).toBe("in 2 d 3 h");
    expect(relative(NOW - 5 * 3600_000, NOW)).toBe("5 h ago");
    expect(relative(NOW + 10_000, NOW)).toBe("just now");
  });
});

describe("percentOf (bigint)", () => {
  it("clamps and handles a zero base", () => {
    expect(percentOf("50", "200")).toBe(25);
    expect(percentOf("500", "200")).toBe(100);
    expect(percentOf("1", "0")).toBeNull();
    // Beyond Number precision: still exact.
    expect(percentOf(10n ** 30n, 4n * 10n ** 30n)).toBe(25);
  });
});

describe("runwaySummary", () => {
  const base = { wallet: { address: null, usdtBalance: "30000000", error: null }, runway: { days: null, outflow30dUsdt: "20000000", basis: "" } };
  it("covered when the balance pays everything due in 30 days", () => {
    expect(runwaySummary(base)).toMatchObject({ headline: "Covered", tone: "green", coverage: 100 });
  });
  it("names the shortfall in USD₮", () => {
    const r = runwaySummary({ ...base, wallet: { ...base.wallet, usdtBalance: "5000000" } });
    expect(r.headline).toBe("Short 15 USD₮");
    expect(r.tone).toBe("red");
    expect(r.coverage).toBe(25);
  });
  it("nothing due, or balance unknown", () => {
    expect(runwaySummary({ ...base, runway: { ...base.runway, outflow30dUsdt: "0" } }).headline).toBe("No payouts due");
    expect(runwaySummary({ ...base, wallet: { ...base.wallet, usdtBalance: null } }).tone).toBe("gray");
  });
});

describe("setupSteps", () => {
  it("fresh install: nothing done", () => {
    expect(setupSteps({ recipients: 0, obligations: [], payouts: 0 }).map((s) => s.done)).toEqual([false, false, false, false]);
  });
  it("an obligation awaiting approval: first two done", () => {
    expect(setupSteps({ recipients: 1, obligations: [{ status: "AWAITING_APPROVAL" }], payouts: 0 }).map((s) => s.done)).toEqual([true, true, false, false]);
  });
  it("a payout done: all done", () => {
    expect(setupSteps({ recipients: 1, obligations: [{ status: "PAID" }], payouts: 1 }).every((s) => s.done)).toBe(true);
  });
});

describe("statusCounts / statusLabel", () => {
  it("counts per status and labels in plain words", () => {
    expect(statusCounts([{ status: "PAID" }, { status: "PAID" }, { status: "SCHEDULED" }])).toEqual({ PAID: 2, SCHEDULED: 1 });
    expect(statusLabel("AWAITING_APPROVAL")).toBe("Needs approval");
    expect(statusLabel("SOMETHING_NEW")).toBe("something new");
  });
});

const payout: Status["recentPayouts"][number] = {
  id: 1,
  obligationId: 7,
  recipient: "TEST – Ada",
  token: "cNGN",
  decimals: 6,
  amountLocal: "25000000000",
  takerPays: "17051002",
  status: "PAID",
  dryRun: false,
  txHash: "0xabc",
  celoscanUrl: "https://celoscan.io/tx/0xabc",
  tagVerified: true,
  at: "2026-12-05T03:00:00Z",
};

describe("receiptText", () => {
  it("live payout: amounts, both time zones, the Celoscan link and the tag", () => {
    const t = receiptText(payout, "real");
    expect(t.split("\n")[0]).toBe("PayLadder payout receipt");
    expect(t).toMatch(/Amount received: 25,000 cNGN/);
    expect(t).toMatch(/Cost: 17\.051002 USD₮/);
    expect(t).toMatch(/2026-12-05 10:00 ICT \(2026-12-05 03:00 UTC\)/);
    expect(t).toMatch(/Transaction: https:\/\/celoscan\.io\/tx\/0xabc/);
    expect(t).toMatch(/Attribution tag: verified/);
  });
  it("simulated and dry-run receipts say no money moved and carry no tx link", () => {
    const fake = receiptText(payout, "fake");
    expect(fake.split("\n")[0]).toMatch(/^SIMULATION/);
    expect(fake).not.toMatch(/Transaction:/);
    const dry = receiptText({ ...payout, dryRun: true, txHash: null, celoscanUrl: null }, "real");
    expect(dry.split("\n")[0]).toMatch(/^DRY RUN/);
    expect(dry).not.toMatch(/Attribution tag/);
  });
});

describe("engineLabel", () => {
  it("is explicit about simulation and live mainnet", () => {
    const flags = { DRY_RUN: false, MAINNET_ARMED: true };
    expect(engineLabel({ kind: "fake", dryRun: false, disabledReason: null, flags }).text).toBe("Simulation");
    expect(engineLabel({ kind: "real", dryRun: false, disabledReason: null, flags })).toMatchObject({ text: "Mainnet · LIVE", tone: "red" });
    expect(engineLabel({ kind: "real", dryRun: true, disabledReason: null, flags }).text).toBe("Mainnet · dry run");
  });
});

describe("formatTyped", () => {
  it("groups a typed amount exactly, and falls back to the raw text", () => {
    expect(formatTyped("25000", 6)).toBe("25,000");
    expect(formatTyped("1234.5", 2)).toBe("1,234.5");
    expect(formatTyped("1.123", 2)).toBe("1.123"); // too many decimals for the token: left as typed
    expect(formatTyped("12", undefined)).toBe("12");
  });
});

describe("walletSetupSteps (AI agent not enabled)", () => {
  it("walks recipient -> wallet -> payment -> confirmed", async () => {
    const { walletSetupSteps } = await import("../src/lib/ux.js");
    expect(walletSetupSteps({ recipients: 0, walletConnected: false, payments: [] }).map((s) => s.done)).toEqual([false, false, false, false]);
    const all = walletSetupSteps({ recipients: 1, walletConnected: true, payments: [{ status: "AWAITING_SIGNATURE" }, { status: "CONFIRMED" }] });
    expect(all.map((s) => s.done)).toEqual([true, true, true, true]);
    expect(all.map((s) => s.href)).toEqual(["/recipients", "/wallet", "/payments", "/transactions"]);
  });
});
