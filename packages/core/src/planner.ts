// JIT planner (PL-FX-04). Pure: same inputs, same plan.
// Conversion window: [dueAt - leadTime, dueAt - safetyMargin], both ends inclusive.
import { isTerminal, type Obligation } from "./obligation.js";

export type PlanAction = "WAIT" | "PREPARE" | "EXECUTE" | "FAIL";

export interface PlanItem {
  obligationId: string;
  action: PlanAction;
  reason: string;
}

export interface PlannerSettings {
  /** Window opens this many minutes before dueAt (default 24 h = 1440). */
  leadTimeMin: number;
  /** Window closes this many minutes before dueAt (default 2 h = 120). */
  safetyMarginMin: number;
}

const MINUTE_MS = 60_000;

export function conversionWindow(dueAt: Date, settings: PlannerSettings): { opensAt: Date; closesAt: Date } {
  return {
    opensAt: new Date(dueAt.getTime() - settings.leadTimeMin * MINUTE_MS),
    closesAt: new Date(dueAt.getTime() - settings.safetyMarginMin * MINUTE_MS),
  };
}

function checkSettings(s: PlannerSettings): void {
  if (!Number.isInteger(s.leadTimeMin) || !Number.isInteger(s.safetyMarginMin) || s.safetyMarginMin < 0) {
    throw new Error("planner: leadTimeMin and safetyMarginMin must be non-negative integers");
  }
  if (s.leadTimeMin <= s.safetyMarginMin) {
    throw new Error("planner: leadTimeMin must be greater than safetyMarginMin (empty window)");
  }
}

/**
 * One item per non-terminal obligation, in input order. Terminal ones (PAID, FAILED, CANCELLED,
 * SKIPPED_DRY_RUN) are omitted.
 *   - past the window close: FAIL, except EXECUTING -> WAIT (a payout in flight is settled by
 *     reconcile; failing it blindly could hide a landed transfer and invite a double pay, PL-OPS-03);
 *   - before the window: WAIT;
 *   - in the window: SCHEDULED -> PREPARE, APPROVED -> EXECUTE, AWAITING_APPROVAL / EXECUTING -> WAIT.
 */
export function plan(now: Date, obligations: readonly Obligation[], settings: PlannerSettings): PlanItem[] {
  checkSettings(settings);
  const t = now.getTime();
  const items: PlanItem[] = [];
  for (const o of obligations) {
    if (isTerminal(o.status)) continue;
    const { opensAt, closesAt } = conversionWindow(o.dueAt, settings);
    const item = (action: PlanAction, reason: string) => items.push({ obligationId: o.id, action, reason });

    if (t > closesAt.getTime()) {
      if (o.status === "EXECUTING") item("WAIT", "past window but EXECUTING: reconcile decides");
      else item("FAIL", `window closed at ${closesAt.toISOString()} while ${o.status}`);
      continue;
    }
    if (t < opensAt.getTime()) {
      item("WAIT", `window opens at ${opensAt.toISOString()}`);
      continue;
    }
    switch (o.status) {
      case "SCHEDULED":
        item("PREPARE", "in window: fetch preview");
        break;
      case "APPROVED":
        item("EXECUTE", "in window: approved");
        break;
      case "AWAITING_APPROVAL":
        item("WAIT", "in window: awaiting owner approval");
        break;
      case "EXECUTING":
        item("WAIT", "in window: execution in progress");
        break;
    }
  }
  return items;
}
