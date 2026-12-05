// Payment review ("AI review" in the console): explains, check by check, what the policy engine will
// decide for a draft payment, and adds anomaly signals from the owner's own history. Deterministic: no
// language model, nothing generated, and it never authorises anything. The decision is the same
// evaluatePayment() that POST /payments enforces, so the review cannot disagree with enforcement.
import { fromBase } from "@payladder/core";
import type { PrismaClient, Recipient, Settings } from "@prisma/client";
import type { PolicyDecision } from "./policy.js";

export type CheckStatus = "pass" | "warn" | "fail";
export interface ReviewCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}
export interface PaymentReview {
  /** What POST /payments will do with this draft. */
  decision: "ready" | "needs_approval" | "blocked";
  summary: string;
  checks: ReviewCheck[];
  /** Signals worth a second look; they never block on their own. */
  signals: ReviewCheck[];
  method: "rules";
}

/** Larger than this multiple of the median confirmed payment (same token) is flagged. Same rule as /insights. */
const UNUSUAL_MULTIPLE = 3n;
const usd = (v: bigint) => `${fromBase(v, 6)} USD₮`;

function median(values: bigint[]): bigint | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return s[Math.floor(s.length / 2)]!;
}

export async function reviewDraft(
  prisma: PrismaClient,
  a: { s: Settings; token: string; amount: string; decimals: number; toAddress: string; recipient: Recipient | null; spentTodayUsdt: bigint; decision: PolicyDecision },
): Promise<PaymentReview> {
  const { s, token, decision } = a;
  const amount = BigInt(a.amount);
  const label = token === "USDT" ? "USD₮" : token;
  const checks: ReviewCheck[] = [];

  checks.push(s.paused ? { id: "paused", label: "Payments active", status: "fail", detail: "Payments are paused. Resume them on the Policies page." } : { id: "paused", label: "Payments active", status: "pass", detail: "Payments are not paused." });

  if (a.recipient) checks.push({ id: "allowlist", label: "Approved recipient", status: "pass", detail: `${a.recipient.name} is a saved recipient.` });
  else if (s.allowlistOnly) checks.push({ id: "allowlist", label: "Approved recipient", status: "fail", detail: "This address is not a saved recipient and the allowlist is on. Add the recipient first." });
  else checks.push({ id: "allowlist", label: "Approved recipient", status: "warn", detail: "Not a saved recipient. Allowed because the allowlist is off." });

  if (token === "USDT") {
    const max = BigInt(s.perPayoutMaxUsdt);
    checks.push(
      amount > max
        ? { id: "per-payment", label: "Maximum per payment", status: "warn", detail: `${usd(amount)} is above the ${usd(max)} maximum: it will wait for approval.` }
        : { id: "per-payment", label: "Maximum per payment", status: "pass", detail: `${usd(amount)} is within the ${usd(max)} maximum.` },
    );
    if (s.dailyLimitEnabled) {
      const limit = BigInt(s.dailyLimitUsdt);
      const after = a.spentTodayUsdt + amount;
      checks.push(
        after > limit
          ? { id: "daily", label: "Daily limit", status: "warn", detail: `Today would reach ${usd(after)}, above the ${usd(limit)} daily limit: it will wait for approval.` }
          : { id: "daily", label: "Daily limit", status: "pass", detail: `Today would reach ${usd(after)} of the ${usd(limit)} daily limit.` },
      );
    } else checks.push({ id: "daily", label: "Daily limit", status: "warn", detail: "No daily limit is set." });
  } else {
    checks.push({ id: "valuation", label: "Spending limits", status: "warn", detail: `Limits are in USD₮ and a ${label} amount cannot be valued without a live quote, so it needs one approval.` });
  }

  // Signals from the owner's own history.
  const signals: ReviewCheck[] = [];
  const lower = a.toAddress.toLowerCase();
  const confirmed = await prisma.walletPayment.findMany({ where: { status: "CONFIRMED" }, select: { token: true, amount: true, toAddress: true } });
  const paidAgent = await prisma.payout.count({ where: { status: "PAID", dryRun: false, obligation: { recipient: { address: { equals: a.toAddress } } } } });
  if (!confirmed.some((c) => c.toAddress.toLowerCase() === lower) && paidAgent === 0) {
    signals.push({ id: "first", label: "First payment to this address", status: "warn", detail: "Nothing has been paid to this address before. Confirm it with the recipient through a second channel." });
  }
  const m = median(confirmed.filter((c) => c.token === token).map((c) => BigInt(c.amount)));
  if (m !== null && m > 0n && amount > m * UNUSUAL_MULTIPLE) {
    signals.push({ id: "unusual", label: "Unusually large", status: "warn", detail: `More than ${UNUSUAL_MULTIPLE}× your median confirmed ${label} payment (${fromBase(m, a.decimals)} ${label}).` });
  }
  if (a.recipient?.fundedByTeam) signals.push({ id: "funded", label: "Team-funded recipient", status: "warn", detail: "This recipient is marked as funded by your team: an internal transfer, not a payment to an independent party." });

  const result: PaymentReview["decision"] = decision.blocked ? "blocked" : decision.needsApproval.length ? "needs_approval" : "ready";
  const summary =
    result === "blocked"
      ? `Will be refused: ${decision.blocked}`
      : result === "needs_approval"
        ? `Allowed after your approval (${decision.needsApproval.length} rule${decision.needsApproval.length === 1 ? "" : "s"}). Nothing is sent until you sign.`
        : "Within all your rules. It will be ready to sign as soon as you create it.";
  return { decision: result, summary, checks, signals, method: "rules" };
}
