// Payment policies for wallet payments (the owner signs in their own browser wallet). Pure: the route
// gathers the facts, this decides. Limits are in USD₮ because that is the only unit PayLadder can value
// without a quote; a local-currency payment always gets one explicit approval step instead.
import { fromBase } from "@payladder/core";

export interface PolicyInput {
  paused: boolean;
  allowlistOnly: boolean;
  dailyLimitEnabled: boolean;
  /** USD₮ base units. */
  dailyLimitUsdt: bigint;
  /** USD₮ base units. */
  perPayoutMaxUsdt: bigint;
  token: string;
  /** Base units of `token`. */
  amount: bigint;
  /** The address is one of the saved recipients. */
  savedRecipient: boolean;
  /** USD₮ already committed today by wallet payments (processing or confirmed), base units. */
  spentTodayUsdt: bigint;
}

export interface PolicyDecision {
  /** Set when the payment may not be created at all. */
  blocked: string | null;
  /** Reasons the payment needs an explicit approval before it can be signed. Empty: ready to sign. */
  needsApproval: string[];
}

const usd = (v: bigint) => `${fromBase(v, 6)} USD₮`;

export function evaluatePayment(p: PolicyInput): PolicyDecision {
  if (p.paused) return { blocked: "Payments are paused. Resume them on the Policies page first.", needsApproval: [] };
  if (p.allowlistOnly && !p.savedRecipient) {
    return { blocked: "This address is not a saved recipient, and the recipient allowlist policy is on. Add the recipient first, or turn the policy off.", needsApproval: [] };
  }
  const reasons: string[] = [];
  if (p.token === "USDT") {
    if (p.amount > p.perPayoutMaxUsdt) reasons.push(`Amount ${usd(p.amount)} is above the per-payment maximum of ${usd(p.perPayoutMaxUsdt)}.`);
    if (p.dailyLimitEnabled && p.spentTodayUsdt + p.amount > p.dailyLimitUsdt) {
      reasons.push(`Today's wallet payments would reach ${usd(p.spentTodayUsdt + p.amount)}, above the daily limit of ${usd(p.dailyLimitUsdt)}.`);
    }
  } else {
    reasons.push(`Limits are set in USD₮, and a ${p.token} amount cannot be valued without a live quote, so local-currency payments need one approval.`);
  }
  return { blocked: null, needsApproval: reasons };
}
