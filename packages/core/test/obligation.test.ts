import { describe, expect, it } from "vitest";
import {
  assertTransition,
  canTransition,
  InvalidTransitionError,
  isTerminal,
  OBLIGATION_STATUSES,
  TERMINAL_STATUSES,
  type ObligationStatus,
} from "../src/obligation.js";
import { plan, type PlannerSettings } from "../src/planner.js";
import type { Obligation } from "../src/obligation.js";

describe("obligation transitions", () => {
  it.each([
    ["SCHEDULED", "AWAITING_APPROVAL"],
    ["SCHEDULED", "APPROVED"], // AUTO mode
    ["SCHEDULED", "CANCELLED"],
    ["SCHEDULED", "FAILED"],
    ["AWAITING_APPROVAL", "APPROVED"],
    ["AWAITING_APPROVAL", "CANCELLED"], // owner rejects
    ["AWAITING_APPROVAL", "FAILED"],
    ["APPROVED", "EXECUTING"],
    ["APPROVED", "CANCELLED"],
    ["APPROVED", "FAILED"],
    ["EXECUTING", "PAID"],
    ["EXECUTING", "APPROVED"], // no_quote / quote rejected / session error / reconcile "not filled"
    ["EXECUTING", "SKIPPED_DRY_RUN"],
    ["EXECUTING", "FAILED"],
  ] as const)("allows %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  it.each([
    ["SCHEDULED", "EXECUTING"], // must be approved first
    ["SCHEDULED", "PAID"],
    ["AWAITING_APPROVAL", "EXECUTING"],
    ["APPROVED", "PAID"], // skipping EXECUTING (no lock) is never allowed
    ["APPROVED", "AWAITING_APPROVAL"],
    ["EXECUTING", "CANCELLED"], // in-flight payouts are settled by reconcile
    ["EXECUTING", "EXECUTING"], // double lock
    ["PAID", "EXECUTING"], // no second payout
    ["PAID", "APPROVED"],
    ["FAILED", "SCHEDULED"],
    ["CANCELLED", "APPROVED"],
    ["SKIPPED_DRY_RUN", "EXECUTING"],
    ["SCHEDULED", "SCHEDULED"],
  ] as const)("rejects %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => assertTransition(from, to)).toThrow(InvalidTransitionError);
  });

  it("terminal states have no way out", () => {
    expect([...TERMINAL_STATUSES].sort()).toEqual(["CANCELLED", "FAILED", "PAID", "SKIPPED_DRY_RUN"]);
    for (const t of TERMINAL_STATUSES) {
      expect(isTerminal(t)).toBe(true);
      for (const to of OBLIGATION_STATUSES) expect(canTransition(t, to)).toBe(false);
    }
  });
});

describe("planner", () => {
  const settings: PlannerSettings = { leadTimeMin: 24 * 60, safetyMarginMin: 120 };
  const dueAt = new Date("2026-12-04T12:00:00Z"); // window: [12-03 12:00, 12-04 10:00]
  const ob = (status: ObligationStatus, id = "o1"): Obligation => ({
    id,
    recipientId: "r1",
    token: "cNGN",
    amountLocal: 25_000_000_000n,
    dueAt,
    kind: "INVOICE",
    maxUsdt: 30_000_000n,
    status,
  });
  const at = (iso: string) => new Date(iso);
  const one = (now: string, status: ObligationStatus) => plan(at(now), [ob(status)], settings)[0];

  it.each([
    // before the window
    ["2026-12-03T11:59:59Z", "SCHEDULED", "WAIT"],
    ["2026-12-03T11:59:59Z", "APPROVED", "WAIT"],
    // window opens (inclusive)
    ["2026-12-03T12:00:00Z", "SCHEDULED", "PREPARE"],
    ["2026-12-03T12:00:00Z", "APPROVED", "EXECUTE"],
    // inside
    ["2026-12-04T09:00:00Z", "SCHEDULED", "PREPARE"],
    ["2026-12-04T09:00:00Z", "APPROVED", "EXECUTE"],
    ["2026-12-04T09:00:00Z", "AWAITING_APPROVAL", "WAIT"],
    ["2026-12-04T09:00:00Z", "EXECUTING", "WAIT"],
    // window closes (inclusive): last chance to execute
    ["2026-12-04T10:00:00Z", "APPROVED", "EXECUTE"],
    // past the window
    ["2026-12-04T10:00:01Z", "SCHEDULED", "FAIL"],
    ["2026-12-04T10:00:01Z", "AWAITING_APPROVAL", "FAIL"],
    ["2026-12-04T10:00:01Z", "APPROVED", "FAIL"],
    ["2026-12-05T00:00:00Z", "APPROVED", "FAIL"],
    // EXECUTING past the window is left to reconcile (no double pay)
    ["2026-12-04T10:00:01Z", "EXECUTING", "WAIT"],
  ] as const)("at %s, %s -> %s", (now, status, action) => {
    expect(one(now, status)?.action).toBe(action);
  });

  it("omits terminal obligations, even past the window", () => {
    const now = at("2026-12-05T00:00:00Z");
    const terminal = ["PAID", "FAILED", "CANCELLED", "SKIPPED_DRY_RUN"] as const;
    expect(plan(now, terminal.map((s, i) => ob(s, `t${i}`)), settings)).toEqual([]);
  });

  it("keeps input order and gives a reason for every item", () => {
    const items = plan(at("2026-12-04T09:00:00Z"), [ob("APPROVED", "a"), ob("SCHEDULED", "b"), ob("PAID", "c")], settings);
    expect(items.map((i) => [i.obligationId, i.action])).toEqual([
      ["a", "EXECUTE"],
      ["b", "PREPARE"],
    ]);
    for (const i of items) expect(i.reason.length).toBeGreaterThan(0);
  });

  it("is pure: same inputs give the same plan, inputs untouched", () => {
    const input = [ob("SCHEDULED")];
    const snapshot = structuredClone(input);
    const now = at("2026-12-04T09:00:00Z");
    expect(plan(now, input, settings)).toEqual(plan(now, input, settings));
    expect(input).toEqual(snapshot);
  });

  it.each([
    [{ leadTimeMin: 120, safetyMarginMin: 120 }],
    [{ leadTimeMin: 60, safetyMarginMin: 120 }],
    [{ leadTimeMin: 1440, safetyMarginMin: -1 }],
    [{ leadTimeMin: 1440.5, safetyMarginMin: 120 }],
  ])("rejects an empty or invalid window %j", (bad) => {
    expect(() => plan(at("2026-12-04T09:00:00Z"), [ob("SCHEDULED")], bad)).toThrow();
  });
});
