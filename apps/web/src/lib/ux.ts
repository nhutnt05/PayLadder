// Owner-facing wording and small derived values for the console. Pure, so it is unit-tested without a
// browser. Money stays bigint/base-unit strings (rule 3): percentages are computed with bigint.
import type { Obligation, Status } from "./api";
import { toBase } from "@payladder/core";
import { formatBase, formatIct, formatUsdt, formatUtc } from "./format";

/** Plain-language label and one-line meaning for each obligation status. */
export const STATUS_INFO: Readonly<Record<string, { label: string; hint: string }>> = {
  SCHEDULED: { label: "Scheduled", hint: "Waiting for its conversion window (opens 24 h before the due date)." },
  AWAITING_APPROVAL: { label: "Needs approval", hint: "A price preview is ready. Approve or reject it on the Approvals page." },
  APPROVED: { label: "Approved", hint: "Approved with a USD₮ ceiling. The agent pays inside the window if the firm price fits." },
  EXECUTING: { label: "Paying…", hint: "The agent is sending the payout now." },
  PAID: { label: "Paid", hint: "The recipient was paid. The transaction link is in the payout list and the audit log." },
  SKIPPED_DRY_RUN: { label: "Dry run", hint: "Everything was checked but nothing was sent (DRY_RUN)." },
  FAILED: { label: "Failed", hint: "The payout did not go through. The audit log says why." },
  CANCELLED: { label: "Cancelled", hint: "Cancelled or rejected. Nothing will be paid." },
  // Wallet payments (signed in the owner's browser wallet) and the merged transaction history.
  DRAFT: { label: "Draft", hint: "Not saved yet. Review it and create the payment." },
  PENDING_APPROVAL: { label: "Pending approval", hint: "A policy asks for an explicit approval before it can be signed." },
  AWAITING_SIGNATURE: { label: "Awaiting signature", hint: "Ready to sign in your wallet. Nothing has been sent yet." },
  PROCESSING: { label: "Processing", hint: "Broadcast by your wallet. Waiting for the onchain receipt." },
  CONFIRMED: { label: "Confirmed", hint: "Mined on Celo and checked: the receipt shows the exact transfer." },
  REJECTED: { label: "Rejected", hint: "Rejected before signing. Nothing was sent." },
  SIMULATED: { label: "Simulated", hint: "A dry run of an agent payout: checked end to end, nothing broadcast." },
};
export const statusLabel = (s: string) => STATUS_INFO[s]?.label ?? s.replace(/_/g, " ").toLowerCase();

/** Statuses an owner can still cancel. */
export const CANCELLABLE = new Set(["SCHEDULED", "AWAITING_APPROVAL", "APPROVED"]);
/** Order of the status filter chips. */
export const STATUS_ORDER = ["AWAITING_APPROVAL", "SCHEDULED", "APPROVED", "EXECUTING", "PAID", "SKIPPED_DRY_RUN", "FAILED", "CANCELLED"] as const;

export function statusCounts(items: Pick<Obligation, "status">[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of items) out[o.status] = (out[o.status] ?? 0) + 1;
  return out;
}

/** A typed decimal ("25000.5") shown grouped ("25,000.5") via base units; the raw text if it does not parse. */
export function formatTyped(value: string, decimals: number | undefined): string {
  if (decimals === undefined) return value;
  try {
    return formatBase(toBase(value, decimals), decimals, decimals);
  } catch {
    return value;
  }
}

/** "in 2 d 3 h", "in 45 min", "5 h ago", "just now". Coarse on purpose: exact times sit next to it. */
export function relative(targetMs: number, nowMs: number): string {
  const diff = targetMs - nowMs;
  const abs = Math.abs(diff);
  const min = Math.round(abs / 60_000);
  if (min < 1) return "just now";
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  const span = d > 0 ? `${d} d${h ? ` ${h} h` : ""}` : h > 0 ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
  return diff >= 0 ? `in ${span}` : `${span} ago`;
}

/** Whole percent a / b, clamped to 0..100; null when b is 0 (bigint, no floats on amounts). */
export function percentOf(a: string | bigint, b: string | bigint): number | null {
  const x = BigInt(a);
  const y = BigInt(b);
  if (y <= 0n) return null;
  const p = (x * 100n) / y;
  return Number(p < 0n ? 0n : p > 100n ? 100n : p);
}

/** How the wallet compares with the next 30 days of obligations, in words. */
export function runwaySummary(s: Pick<Status, "wallet" | "runway">): { headline: string; detail: string; coverage: number | null; tone: "green" | "amber" | "red" | "gray" } {
  const bal = s.wallet.usdtBalance;
  const out = s.runway.outflow30dUsdt;
  if (bal === null) return { headline: "—", detail: "Balance unknown, so the runway cannot be computed.", coverage: null, tone: "gray" };
  if (BigInt(out) === 0n) return { headline: "No payouts due", detail: "Nothing is due in the next 30 days.", coverage: null, tone: "gray" };
  const coverage = percentOf(bal, out);
  const enough = BigInt(bal) >= BigInt(out);
  const short = enough ? 0n : BigInt(out) - BigInt(bal);
  return {
    headline: enough ? "Covered" : `Short ${formatUsdt(short)} USD₮`,
    detail: `Next 30 days: up to ${formatUsdt(out)} USD₮ (each open obligation at its approved max or ceiling).${s.runway.days !== null ? ` About ${s.runway.days} days at that pace.` : ""}`,
    coverage,
    tone: enough ? "green" : coverage !== null && coverage >= 50 ? "amber" : "red",
  };
}

export interface SetupStep {
  key: string;
  title: string;
  detail: string;
  href: string;
  done: boolean;
}

/** First-run checklist: what to do next to get the first payout out. */
export function setupSteps(input: { recipients: number; obligations: Pick<Obligation, "status">[]; payouts: number }): SetupStep[] {
  const st = new Set(input.obligations.map((o) => o.status));
  const decided = input.payouts > 0 || ["APPROVED", "EXECUTING", "PAID", "SKIPPED_DRY_RUN", "FAILED"].some((x) => st.has(x));
  const paid = input.payouts > 0 || st.has("PAID") || st.has("SKIPPED_DRY_RUN");
  return [
    {
      key: "recipient",
      title: "Add a recipient",
      detail: "Name, country, the token they want and the Celo address from their own message, checked by two people.",
      href: "/recipients",
      done: input.recipients > 0,
    },
    {
      key: "obligation",
      title: "Create an obligation",
      detail: "The exact local amount they should receive, the due date and the most it may cost in USD₮.",
      href: "/obligations",
      done: input.obligations.length > 0,
    },
    {
      key: "approve",
      title: "Approve the price preview",
      detail: "24 h before the due date the agent fetches a price. You set the USD₮ ceiling it may pay.",
      href: "/approvals",
      done: decided,
    },
    {
      key: "payout",
      title: "First payout",
      detail: "The agent converts USD₮ and pays inside the window. The transaction appears below with its Celoscan link.",
      href: "/dashboard",
      done: paid,
    },
  ];
}

/** First-run checklist when the AI agent is not enabled: the wallet-payment path. */
export function walletSetupSteps(input: { recipients: number; walletConnected: boolean; payments: { status: string }[] }): SetupStep[] {
  return [
    { key: "recipient", title: "Add a recipient", detail: "Name, country and the Celo address they sent you. Payments go to saved recipients only.", href: "/recipients", done: input.recipients > 0 },
    { key: "wallet", title: "Connect your wallet", detail: "MetaMask or another browser wallet on Celo, holding USD₮ and a little CELO for fees.", href: "/wallet", done: input.walletConnected },
    { key: "payment", title: "Create a payment", detail: "Enter the amount. The AI review checks it against your rules before you create it.", href: "/payments", done: input.payments.length > 0 },
    { key: "confirmed", title: "Sign and confirm", detail: "Sign in your wallet. PayLadder checks the receipt on Celo and marks it Confirmed.", href: "/transactions", done: input.payments.some((p) => p.status === "CONFIRMED") },
  ];
}

type Payout = Status["recentPayouts"][number];

/**
 * Plain-text receipt the owner can paste to the recipient or into the books. Simulated (fake engine)
 * and dry-run payouts say so on the first line: no money moved for them.
 */
export function receiptText(p: Payout, engineKind: Status["engine"]["kind"]): string {
  const lines: string[] = [];
  if (engineKind === "fake") lines.push("SIMULATION (fake engine): not a real transaction, no money moved.");
  else if (p.dryRun) lines.push("DRY RUN: checked but not sent, no money moved.");
  lines.push(`PayLadder payout receipt`);
  lines.push(`Recipient: ${p.recipient} (obligation #${p.obligationId})`);
  lines.push(`Amount received: ${formatBase(p.amountLocal, p.decimals)} ${p.token}`);
  lines.push(`Cost: ${formatUsdt(p.takerPays)} USD₮`);
  lines.push(`Status: ${statusLabel(p.status)}`);
  lines.push(`Date: ${formatIct(p.at)} (${formatUtc(p.at)})`);
  if (p.txHash && engineKind !== "fake") lines.push(`Transaction: ${p.celoscanUrl ?? p.txHash}`);
  if (!p.dryRun && engineKind !== "fake") lines.push(`Attribution tag: ${p.tagVerified ? "verified" : "NOT verified"}`);
  return lines.join("\n");
}

/** The payout agent was switched off on purpose (ENGINE_MODE=off, e.g. the hosted app keeps no agent key). Not a problem to fix. */
export function agentOffByDesign(e: Status["engine"]): boolean {
  return e.kind === "off" && e.disabledReason === "ENGINE_MODE=off";
}

export const AGENT_OFF_TEXT = "Recurring AI agent payouts are not enabled in this workspace. Payments you sign with your wallet work normally.";

/** Human engine label for the header. */
export function engineLabel(e: Status["engine"]): { text: string; tone: "gray" | "blue" | "indigo" | "red"; hint: string } {
  if (agentOffByDesign(e)) return { text: "Agent payouts off", tone: "gray", hint: AGENT_OFF_TEXT };
  if (e.kind === "off") return { text: "Engine off", tone: "gray", hint: e.disabledReason ?? "not configured" };
  if (e.kind === "fake") return { text: e.dryRun ? "Simulation · dry run" : "Simulation", tone: "indigo", hint: "Fake engine: prices and transactions are simulated. No money moves." };
  return e.dryRun
    ? { text: "Mainnet · dry run", tone: "blue", hint: "Real prices, nothing is sent (DRY_RUN or MAINNET_ARMED is off)." }
    : { text: "Mainnet · LIVE", tone: "red", hint: "Real payouts: approved obligations are sent on Celo mainnet." };
}
