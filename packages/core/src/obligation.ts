// Obligation model and state machine (PL-OBL-04).

export const OBLIGATION_STATUSES = [
  "SCHEDULED",
  "AWAITING_APPROVAL",
  "APPROVED",
  "EXECUTING",
  "PAID",
  "FAILED",
  "CANCELLED",
  "SKIPPED_DRY_RUN",
] as const;
export type ObligationStatus = (typeof OBLIGATION_STATUSES)[number];

export type ObligationKind = "PAYROLL" | "INVOICE" | "GRANT";

export interface Obligation {
  id: string;
  recipientId: string;
  /** Local token symbol, e.g. "cNGN". */
  token: string;
  /** Exact output, local token base units. */
  amountLocal: bigint;
  dueAt: Date;
  kind: ObligationKind;
  memo?: string;
  /** Hard ceiling on USD₮ cost, base units. */
  maxUsdt: bigint;
  status: ObligationStatus;
  approvedMaxUsdt?: bigint;
  lockedAt?: Date;
}

/**
 * Allowed transitions. EXECUTING -> APPROVED covers no_quote, a rejected firm quote, a session error,
 * and reconcile finding "not filled, no transfer" (Architecture §3). EXECUTING is never CANCELLED:
 * a payout in flight is settled by reconcile, not by the owner. Terminal: PAID, FAILED, CANCELLED,
 * SKIPPED_DRY_RUN.
 */
export const TRANSITIONS: Readonly<Record<ObligationStatus, readonly ObligationStatus[]>> = {
  SCHEDULED: ["AWAITING_APPROVAL", "APPROVED", "CANCELLED", "FAILED"],
  AWAITING_APPROVAL: ["APPROVED", "CANCELLED", "FAILED"],
  APPROVED: ["EXECUTING", "CANCELLED", "FAILED"],
  EXECUTING: ["PAID", "APPROVED", "SKIPPED_DRY_RUN", "FAILED"],
  PAID: [],
  FAILED: [],
  CANCELLED: [],
  SKIPPED_DRY_RUN: [],
};

export const TERMINAL_STATUSES: readonly ObligationStatus[] = OBLIGATION_STATUSES.filter(
  (s) => TRANSITIONS[s].length === 0,
);

export function isTerminal(status: ObligationStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

export function canTransition(from: ObligationStatus, to: ObligationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export class InvalidTransitionError extends Error {
  override name = "InvalidTransitionError";
  constructor(
    readonly from: ObligationStatus,
    readonly to: ObligationStatus,
  ) {
    super(`Invalid obligation transition ${from} -> ${to}`);
  }
}

export function assertTransition(from: ObligationStatus, to: ObligationStatus): void {
  if (!canTransition(from, to)) throw new InvalidTransitionError(from, to);
}
