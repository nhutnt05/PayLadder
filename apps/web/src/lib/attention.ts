// What needs the owner right now, with the next step (D4-C1). Pure: derived from GET /status only, so
// it is unit-tested without a browser. Worst first.
import type { Status } from "./api";
import { formatUsdt } from "./format";
import { agentOffByDesign } from "./ux";

export type AttentionTone = "red" | "amber";

export interface Attention {
  key: string;
  tone: AttentionTone;
  title: string;
  detail: string;
  next: string;
}

const GRANT =
  "On the owner machine run `pnpm tsx scripts/owner/grant-session.ts --network mainnet …` (see scripts/owner/README.md), then restart the agent server so it loads the new session.";

const dayReset = (nowMs: number) => {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};

function inWords(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

/** First line of the recorded error, without a trailing full stop (the banner adds its own). */
const msgOf = (data: Record<string, unknown>) =>
  typeof data["error"] === "string" ? (data["error"] as string).split("\n")[0]!.replace(/\.+$/, "") : "";

export function attention(s: Status, nowMs: number): Attention[] {
  const out: Attention[] = [];
  const alerts = s.alerts ?? [];
  const has = (action: string) => alerts.filter((a) => a.action === action);
  const sess = s.session;

  // Session state first: nothing can be paid until it is fixed.
  if (sess?.revoked === true || (sess?.revoked !== false && has("SESSION_REVOKED").length > 0)) {
    out.push({
      key: "revoked",
      tone: "red",
      title: "Agent session revoked: the agent cannot pay",
      detail: "The wallet refused the agent's key. No money moved. AUTO mode was switched to APPROVE.",
      next: `Grant a new session. A revoked key can never be reused. ${GRANT}`,
    });
  } else if (sess?.expired) {
    out.push({
      key: "expired",
      tone: "red",
      title: "Agent session expired: the agent cannot pay",
      detail: `The session expired on ${new Date(sess.expiresAt).toISOString().slice(0, 16).replace("T", " ")} UTC.`,
      next: `Grant a new session with a later expiry. ${GRANT}`,
    });
  } else if (!sess && s.engine.kind === "off" && !agentOffByDesign(s.engine)) {
    const why = s.engine.disabledReason ?? s.sessionError ?? "";
    const hosted = /AGENT_SESSION_JSON_B64/.test(why);
    const mismatch = /Signer mismatch/.test(why);
    const noSession = /session/i.test(why);
    out.push({
      key: "off",
      tone: "amber",
      title: "Engine off: payouts will not run",
      detail: `${s.engine.disabledReason ?? "not configured"}. Recipients and obligations can still be managed.`,
      next: mismatch
        ? "Nothing will be signed. Make ALTANA_WALLET_ADDRESS (and EXPECTED_AGENT_WALLET, if set) the registered agent wallet, then restart the server."
        : hosted
        ? "Wallet payments (Send payment) still work. To run agent payouts on this server, grant an Altana session on the owner machine and add it as the host secrets AGENT_SESSION_JSON_B64 and AGENT_SESSION_KEY (see docs/SIGNING.md), then restart."
        : noSession
        ? `Wallet payments (Send payment) still work. To run the agent without the Altana session fee, set WALLET_MODE=direct in .env (the wallet's own key in .env.owner signs, limits checked off-chain; DRY_RUN stays on until you arm it) and restart the server. Or grant a session: ${GRANT}`
        : "Check ENGINE_MODE and the chain settings in .env, then restart the server.",
    });
  }

  // Daily cap hit (only matters while the session is otherwise usable).
  // Caps reset at 00:00 UTC: only today's refusals still matter.
  const today = dayReset(nowMs) - 86_400_000;
  const limit = has("SESSION_LIMIT").filter((a) => Date.parse(a.ts) >= today);
  if (out.length === 0 && limit.length > 0) {
    const ids = [...new Set(limit.map((a) => a.refId).filter(Boolean))];
    out.push({
      key: "limit",
      tone: "amber",
      title: "Daily spend cap reached",
      detail: `${ids.length ? `Obligation ${ids.map((i) => `#${i}`).join(", ")}: ` : ""}${msgOf(limit[0]!.data) || "the session's cap for this UTC day does not cover the payout"}. Nothing was sent; AUTO was switched to APPROVE.`,
      next: `It retries by itself after the cap resets at 00:00 UTC (in ${inWords(dayReset(nowMs) - nowMs)}). Caps cannot be raised: to pay sooner, grant a new session with a higher cap. Or reject the payout on the Obligations page.`,
    });
  }

  const untagged = has("CRITICAL_UNTAGGED");
  if (untagged.length > 0) {
    const tx = alerts.find((a) => a.action === "CRITICAL_UNTAGGED")?.txHash;
    out.push({
      key: "untagged",
      tone: "red",
      title: "A transaction went out without our attribution tag",
      detail: `${tx ? `Transaction ${tx}. ` : ""}The payout itself is done, but it will not count as tagged. AUTO was switched to APPROVE.`,
      next: "Open it on Celoscan from the Audit log, record it (docs/03_OPEN_QUESTIONS.md, Q-TAG-6), and switch AUTO back on only once you know why.",
    });
  }

  const manual = alerts.filter((a) => ["RECONCILE_MANUAL", "CRITICAL_SPLIT_TRANSFER_FAILED", "CRITICAL_RECONCILE_TRANSFER_MISSING"].includes(a.action));
  if (manual.length > 0) {
    const ids = [...new Set(manual.map((a) => a.refId).filter(Boolean))];
    out.push({
      key: "manual",
      tone: "red",
      title: "A payout needs a manual check",
      detail: `Obligation ${ids.map((i) => `#${i}`).join(", ")}: the agent could not prove from the chain whether the recipient was paid.`,
      next: "Do not pay it again. Open the Audit log for this obligation, compare with Celoscan (wallet → recipient transfer), and settle it by hand.",
    });
  }

  // Q-TX-8: Textile will not quote while the wallet holds less USD₮ than the payout costs. The server
  // only returns this while the obligation is still APPROVED, so it clears once paid or rejected.
  const funds = has("FIRM_INSUFFICIENT_FUNDS");
  if (funds.length > 0) {
    const ids = [...new Set(funds.map((a) => a.refId).filter(Boolean))];
    const d = funds[0]!.data;
    const str = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : undefined);
    const need = str("required") && str("available") ? ` Textile asked for ${formatUsdt(str("required"))} USD₮; the wallet holds ${formatUsdt(str("available"))}.` : "";
    out.push({
      key: "funds",
      tone: "amber",
      title: "Wallet is short of USD₮: payout waiting",
      detail: `Obligation ${ids.map((i) => `#${i}`).join(", ")} is approved, but there is not enough USD₮ in the wallet to buy the local token.${need} Nothing was sent.`,
      next: "Send USD₮ to the agent wallet (address on this page). The agent re-checks every few minutes and pays once the balance covers it, while the conversion window is open.",
    });
  }

  const held = has("AUTO_APPROVAL_HELD");
  if (s.mode === "APPROVE" && held.length > 0) {
    const ids = [...new Set(held.map((a) => a.refId).filter(Boolean))];
    out.push({
      key: "held",
      tone: "amber",
      title: `${ids.length} payout${ids.length === 1 ? "" : "s"} approved by AUTO, now on hold`,
      detail:
        ids.length === 1
          ? `Obligation #${ids[0]} was approved automatically, but the mode is now APPROVE, so it will not be paid without you.`
          : `Obligations ${ids.map((i) => `#${i}`).join(", ")} were approved automatically, but the mode is now APPROVE, so they will not be paid without you.`,
      next: ids.length === 1 ? "Switch to AUTO to let it run, or reject it on the Obligations page." : "Switch to AUTO to let them run, or reject them on the Obligations page.",
    });
  }
  return out;
}
