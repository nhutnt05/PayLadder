// /api/v1/insights: the payment assistant. Deterministic rules over the database and the policies, so
// every finding can be traced to a row and a rule. There is no language model here: nothing is generated,
// nothing is executed, and each finding says which data it comes from.
import { fromBase } from "@payladder/core";
import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../app.js";
import { ALERT_ACTIONS } from "./engine.js";
import { getOrCreateSettings } from "./settings.js";

export type Severity = "critical" | "warning" | "info" | "ok";
export interface Insight {
  id: string;
  severity: Severity;
  category: "policy" | "approval" | "anomaly" | "system";
  title: string;
  detail: string;
  /** Where the owner can act on it. */
  href?: string;
}

const DAY_MS = 86_400_000;
const usd = (v: bigint) => `${fromBase(v, 6)} USD₮`;
/** Larger than this multiple of the median past payment (same token) is flagged as unusual. */
export const UNUSUAL_MULTIPLE = 3n;

function median(values: bigint[]): bigint | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return s[Math.floor(s.length / 2)]!;
}

export async function computeInsights(deps: AppDeps): Promise<Insight[]> {
  const { prisma } = deps;
  const now = deps.now();
  const out: Insight[] = [];
  const s = await getOrCreateSettings(prisma);

  // System state.
  if (s.paused) out.push({ id: "paused", severity: "warning", category: "system", title: "Payments are paused", detail: "The agent does not prepare or execute payouts, and new wallet payments are refused, until you resume.", href: "/policies" });
  // Switched off on purpose (ENGINE_MODE=off, e.g. the hosted app keeps no agent key): nothing to fix, no finding.
  if (deps.engine.kind === "off" && deps.engine.disabledReason !== "ENGINE_MODE=off") {
    out.push({ id: "engine-off", severity: "info", category: "system", title: "The payout agent is not running", detail: `${deps.engine.disabledReason ?? "No engine is configured"}. Wallet payments still work.`, href: "/dashboard" });
  }
  const alerts = await prisma.auditEvent.findMany({ where: { action: { in: [...ALERT_ACTIONS] }, ts: { gte: new Date(now.getTime() - DAY_MS) } }, orderBy: { id: "desc" }, take: 5 });
  for (const a of alerts) {
    out.push({ id: `alert-${a.id}`, severity: "critical", category: "system", title: `Agent alert: ${a.action.replace(/_/g, " ").toLowerCase()}`, detail: `Recorded ${a.ts.toISOString().slice(0, 16).replace("T", " ")} UTC in the audit log (event #${a.id}).`, href: "/audit" });
  }

  // Policy coverage.
  if (!s.dailyLimitEnabled) out.push({ id: "no-daily-limit", severity: "warning", category: "policy", title: "No daily limit on wallet payments", detail: "Turn on the daily limit so a run of payments cannot drain the wallet in one day.", href: "/policies" });
  if (!s.allowlistOnly) out.push({ id: "no-allowlist", severity: "warning", category: "policy", title: "Payments to any address are allowed", detail: "The recipient allowlist is off: wallet payments can go to addresses that are not saved recipients.", href: "/policies" });
  if (s.mode === "AUTO") out.push({ id: "auto", severity: "info", category: "policy", title: "The agent approves payouts within limits by itself", detail: `AUTO mode: previews at or below ${usd(BigInt(s.perPayoutMaxUsdt))} and within ${s.maxDeviationBps / 100}% of the reference rate are approved without you.`, href: "/policies" });

  // Agent payouts waiting for approval: compare the latest preview with the owner's ceiling.
  const waiting = await prisma.obligation.findMany({
    where: { status: "AWAITING_APPROVAL" },
    include: { recipient: true, quotes: { where: { kind: "PREVIEW" }, orderBy: { id: "desc" }, take: 1 } },
  });
  for (const o of waiting) {
    const q = o.quotes[0];
    const max = BigInt(o.maxUsdt);
    if (!q) {
      out.push({ id: `ob-${o.id}-nopreview`, severity: "info", category: "approval", title: `Payout #${o.id} to ${o.recipient.name} has no price yet`, detail: "The agent has not fetched a Textile preview for it yet.", href: "/approvals" });
    } else if (BigInt(q.takerPays) > max) {
      out.push({ id: `ob-${o.id}-over`, severity: "warning", category: "approval", title: `Payout #${o.id} costs more than its ceiling`, detail: `The preview needs ${usd(BigInt(q.takerPays))}, above the ${usd(max)} ceiling set for this payout. Approving it would be refused at execution; reject it or raise the ceiling.`, href: "/approvals" });
    } else {
      out.push({ id: `ob-${o.id}-ok`, severity: "ok", category: "approval", title: `Payout #${o.id} to ${o.recipient.name} is within its ceiling`, detail: `The preview needs ${usd(BigInt(q.takerPays))} of the ${usd(max)} ceiling. The final price is checked again against your approval before anything is sent.`, href: "/approvals" });
    }
  }

  // Wallet payments: why they wait, and whether they look unusual.
  const open = await prisma.walletPayment.findMany({ where: { status: { in: ["PENDING_APPROVAL", "AWAITING_SIGNATURE"] } }, include: { recipient: true } });
  const done = await prisma.walletPayment.findMany({ where: { status: "CONFIRMED" }, select: { token: true, amount: true, toAddress: true } });
  const paidAddresses = new Set([
    ...done.map((d) => d.toAddress.toLowerCase()),
    ...(await prisma.payout.findMany({ where: { status: "PAID", dryRun: false }, include: { obligation: { include: { recipient: true } } } })).map((p) => p.obligation.recipient.address.toLowerCase()),
  ]);
  for (const p of open) {
    const who = p.recipient?.name ?? `${p.toAddress.slice(0, 6)}…${p.toAddress.slice(-4)}`;
    for (const [i, note] of (JSON.parse(p.policyNotes) as string[]).entries()) {
      if (p.status === "PENDING_APPROVAL") out.push({ id: `wp-${p.id}-policy-${i}`, severity: "warning", category: "approval", title: `Payment #${p.id} to ${who} needs your approval`, detail: note, href: "/payments" });
    }
    const m = median(done.filter((d) => d.token === p.token).map((d) => BigInt(d.amount)));
    if (m !== null && m > 0n && BigInt(p.amount) > m * UNUSUAL_MULTIPLE) {
      out.push({ id: `wp-${p.id}-large`, severity: "warning", category: "anomaly", title: `Payment #${p.id} is unusually large`, detail: `It is more than ${UNUSUAL_MULTIPLE}× the median of your confirmed ${p.token} payments. Check the amount before signing.`, href: "/payments" });
    }
    if (!paidAddresses.has(p.toAddress.toLowerCase())) {
      out.push({ id: `wp-${p.id}-new`, severity: "info", category: "anomaly", title: `First payment to ${who}`, detail: `Nothing has been paid to ${p.toAddress} before. Confirm the address with the recipient through a second channel.`, href: "/payments" });
    }
  }

  // Recent failures.
  const failed = await prisma.walletPayment.count({ where: { status: "FAILED", updatedAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } } });
  if (failed > 0) out.push({ id: "failed-7d", severity: "warning", category: "anomaly", title: `${failed} payment${failed === 1 ? "" : "s"} failed in the last 7 days`, detail: "Open the transaction history to see each error.", href: "/transactions" });

  // Recipients that would not count as independent.
  const funded = await prisma.recipient.count({ where: { fundedByTeam: true } });
  if (funded > 0) out.push({ id: "funded", severity: "info", category: "policy", title: `${funded} recipient${funded === 1 ? " is" : "s are"} marked as funded by your team`, detail: "Payments to wallets your team funded are internal transfers, not payments to independent people.", href: "/recipients" });

  const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2, ok: 3 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export const insightRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/insights", async () => ({ generatedAt: deps.now().toISOString(), method: "rules", items: await computeInsights(deps) }));
  };
