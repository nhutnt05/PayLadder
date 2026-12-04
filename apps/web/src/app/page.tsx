"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApi } from "@/components/auth";
import { Badge, ErrorBox, errorText, ModeBadge, PageTitle, StatusBadge, useLoad, When } from "@/components/ui";
import { settingsWithMode, type Settings, type Status } from "@/lib/api";
import { attention, type Attention } from "@/lib/attention";
import { capPercent, celoscanAddress, countdown, formatBase, formatBps, formatUsdt, shortAddress } from "@/lib/format";

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export default function Dashboard() {
  const { call } = useApi();
  const { data: s, error, reload } = useLoad<Status>("/status");
  const now = useNow();
  const [tickMsg, setTickMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setInterval(() => void reload(), 15_000);
    return () => clearInterval(t);
  }, [reload]);

  async function tick() {
    setBusy(true);
    setTickMsg(null);
    try {
      const r = await call<{ steps: { id: number; action: string; result: string; error?: string }[] }>("/engine/tick", { method: "POST" });
      const acted = r.steps.filter((x) => x.result !== "skipped" && x.result !== "waiting");
      setTickMsg(acted.length ? acted.map((x) => `#${x.id} ${x.action}: ${x.result}${x.error ? ` (${x.error})` : ""}`).join(" · ") : "Nothing to do right now.");
      await reload();
    } catch (e) {
      setTickMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle title="Dashboard">
        {s && <ModeBadge mode={s.mode} />}
        {s && <ModeToggle mode={s.mode} onChanged={reload} />}
        {s && <EngineBadge s={s} />}
        <button className="btn" onClick={tick} disabled={busy || !s || s.engine.kind === "off"} title="Run one scheduler pass now">
          {busy ? "Running…" : "Run engine now"}
        </button>
      </PageTitle>
      <ErrorBox error={error} />
      {tickMsg && <p className="muted mb-4 text-sm">{tickMsg}</p>}
      {s && <AttentionList items={attention(s, now)} />}
      {s && (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="card">
            <p className="muted text-sm">USD₮ balance</p>
            <p className="mt-1 text-2xl font-semibold">{s.wallet.usdtBalance === null ? "—" : `${formatUsdt(s.wallet.usdtBalance)} USD₮`}</p>
            {s.wallet.address ? (
              <a className="link mono" href={celoscanAddress(s.wallet.address)} target="_blank" rel="noreferrer">
                {shortAddress(s.wallet.address)}
              </a>
            ) : (
              <p className="muted text-xs">no wallet configured</p>
            )}
            {s.wallet.error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{s.wallet.error}</p>}
          </div>
          <div className="card">
            <p className="muted text-sm">Runway</p>
            <p className="mt-1 text-2xl font-semibold">
              {s.runway.days === null ? (s.wallet.usdtBalance === null ? "—" : "∞") : `${s.runway.days} days`}
            </p>
            <p className="muted text-xs">
              Upcoming 30 d: up to {formatUsdt(s.runway.outflow30dUsdt)} USD₮ ({s.runway.basis})
            </p>
          </div>
          <SessionCard s={s} now={now} />
        </div>
      )}

      {s && <RecentPayouts s={s} />}

      {s && (
        <section className="card mt-4 overflow-x-auto p-0">
          <div className="flex items-center justify-between px-4 pt-4">
            <h2 className="font-semibold">Next conversions</h2>
            <Link href="/obligations" className="link text-sm">
              All obligations
            </Link>
          </div>
          {s.nextConversions.length === 0 ? (
            <p className="muted px-4 py-6 text-sm">
              No open obligations. Add one on the{" "}
              <Link href="/obligations" className="link">
                Obligations
              </Link>{" "}
              page; the agent previews it when its window opens (24 h before the due date).
            </p>
          ) : (
            <table className="table mt-2">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Recipient</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Due</th>
                  <th>Window opens</th>
                </tr>
              </thead>
              <tbody>
                {s.nextConversions.map((c) => {
                  const open = Date.parse(c.opensAt) <= now && now <= Date.parse(c.closesAt);
                  return (
                    <tr key={c.id}>
                      <td className="mono">{c.id}</td>
                      <td>{c.recipient}</td>
                      <td className="whitespace-nowrap">
                        {formatBase(c.amountLocal, c.decimals)} {c.token}
                      </td>
                      <td>
                        <StatusBadge status={c.status} />
                      </td>
                      <td>
                        <When iso={c.dueAt} />
                      </td>
                      <td>
                        <When iso={c.opensAt} />
                        {open ? <Badge tone="green">window open</Badge> : Date.parse(c.opensAt) > now ? <span className="muted text-xs">in {countdown(Date.parse(c.opensAt) - now)}</span> : <Badge tone="red">closed</Badge>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}

function EngineBadge({ s }: { s: Status }) {
  if (s.engine.kind === "off") return <Badge tone="gray">engine off</Badge>;
  const label = `${s.engine.kind === "fake" ? "fake engine" : "mainnet"} · ${s.engine.dryRun ? "dry run" : "ARMED"}`;
  return <Badge tone={s.engine.dryRun ? "blue" : s.engine.kind === "fake" ? "indigo" : "red"}>{label}</Badge>;
}

function SessionCard({ s, now }: { s: Status; now: number }) {
  const sess = s.session;
  return (
    <div className="card">
      <div className="flex items-center justify-between">
        <p className="muted text-sm">Agent session</p>
        {sess && (sess.revoked ? <Badge tone="red">REVOKED</Badge> : sess.revoked === null ? <Badge tone="amber">revoked: unknown</Badge> : <Badge tone="green">active</Badge>)}
      </div>
      {!sess ? (
        <p className="muted mt-2 text-sm">{s.sessionError ?? "No session loaded."}</p>
      ) : (
        <>
          <p className="mt-1 text-lg font-semibold">{sess.expired ? "Expired" : `Expires in ${countdown(Date.parse(sess.expiresAt) - now)}`}</p>
          <p className="muted text-xs">
            <When iso={sess.expiresAt} />
          </p>
          <ul className="mt-3 space-y-2 text-sm">
            {sess.caps.map((c, i) => {
              const sym = c.symbol ?? shortAddress(c.token);
              const pct = capPercent(c.spent, c.limit);
              const approx = c.spentSource === "audit-log" ? "≈ " : "";
              return (
                <li key={i}>
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">{sym}</span>
                    <span className="muted text-xs">per {c.period}</span>
                  </div>
                  <div className="text-xs">
                    {c.spent === null ? (
                      <>limit {formatBase(c.limit, c.decimals)} · used: unknown (no onchain read, Q-ALT-13)</>
                    ) : (
                      <>
                        used {approx}
                        {formatBase(c.spent, c.decimals)} / {formatBase(c.limit, c.decimals)} · left {approx}
                        {formatBase(c.remaining, c.decimals)}
                      </>
                    )}
                    {c.spentSource === "audit-log" && (
                      <span className="muted block" title="The session cannot report what it spent (Q-ALT-13); this counts today's live payouts in the audit log.">
                        estimate from today&apos;s audit log
                      </span>
                    )}
                  </div>
                  {pct !== null && (
                    <div className="mt-1 h-2 rounded bg-slate-200 dark:bg-slate-800" role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${sym} cap used`}>
                      <div className={`h-2 rounded ${pct >= 80 ? "bg-red-500" : pct >= 50 ? "bg-amber-500" : "bg-indigo-500"}`} style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function RecentPayouts({ s }: { s: Status }) {
  return (
    <section className="card mt-4 overflow-x-auto p-0">
      <div className="flex items-center justify-between px-4 pt-4">
        <h2 className="font-semibold">Last payouts</h2>
        <Link href="/audit" className="link text-sm">
          Audit log
        </Link>
      </div>
      {s.recentPayouts.length === 0 ? (
        <p className="muted px-4 py-6 text-sm">No payouts yet. Paid and dry-run payouts appear here with their Celoscan link.</p>
      ) : (
        <table className="table mt-2">
          <thead>
            <tr>
              <th>When</th>
              <th>Recipient</th>
              <th>Amount</th>
              <th>USD₮ cost</th>
              <th>Result</th>
              <th>Transaction</th>
            </tr>
          </thead>
          <tbody>
            {s.recentPayouts.map((p) => (
              <tr key={p.id}>
                <td>
                  <When iso={p.at} />
                </td>
                <td>
                  {p.recipient} <span className="muted text-xs">#{p.obligationId}</span>
                </td>
                <td className="whitespace-nowrap">
                  {formatBase(p.amountLocal, p.decimals)} {p.token}
                </td>
                <td className="whitespace-nowrap">{formatUsdt(p.takerPays)}</td>
                <td className="space-x-1">
                  <StatusBadge status={p.status} />
                  {p.dryRun ? <Badge tone="gray">dry run</Badge> : p.tagVerified ? <Badge tone="green">tag verified</Badge> : <Badge tone="red">UNTAGGED</Badge>}
                </td>
                <td>
                  {p.celoscanUrl && p.txHash ? (
                    <a className="link mono" href={p.celoscanUrl} target="_blank" rel="noreferrer">
                      {shortAddress(p.txHash)}
                    </a>
                  ) : (
                    <span className="muted">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** APPROVE <-> AUTO, with a confirmation that says exactly what changes. */
function ModeToggle({ mode, onChanged }: { mode: Status["mode"]; onChanged: () => Promise<void> | void }) {
  const { call } = useApi();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const target: Status["mode"] = mode === "AUTO" ? "APPROVE" : "AUTO";

  async function ask() {
    setErr(null);
    try {
      setSettings(await call<Settings>("/settings"));
    } catch (e) {
      setErr(errorText(e));
    }
  }

  async function confirm() {
    if (!settings) return;
    setBusy(true);
    setErr(null);
    try {
      await call<Settings>("/settings", { method: "PUT", body: settingsWithMode(settings, target) });
      setSettings(null);
      await onChanged();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button className="btn" onClick={ask} disabled={busy}>
        Switch to {target}
      </button>
      {err && <span className="text-sm text-red-600 dark:text-red-400">{err}</span>}
      {settings && (
        <div className="fixed inset-0 z-10 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="mode-title">
          <div className="card max-w-md">
            <h2 id="mode-title" className="font-semibold">
              Switch to {target} mode?
            </h2>
            {target === "AUTO" ? (
              <p className="mt-2 text-sm">
                The agent will pay <strong>without asking you</strong> when the preview costs at most {formatUsdt(settings.perPayoutMaxUsdt)} USD₮, is within the obligation&apos;s max, is
                within {formatBps(settings.maxDeviationBps)} of the reference rate and the payout is inside its window. Anything else still waits for your approval. A session error or an
                untagged transaction switches back to APPROVE.
              </p>
            ) : (
              <p className="mt-2 text-sm">
                Every payout will wait for your approval. Payouts AUTO has already approved are held and not executed until you reject them or switch AUTO back on.
              </p>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button className="btn" onClick={() => setSettings(null)} disabled={busy}>
                Cancel
              </button>
              <button className="btn btn-primary" onClick={confirm} disabled={busy}>
                {busy ? "Saving…" : `Yes, switch to ${target}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const ATTENTION_TONE: Record<Attention["tone"], string> = {
  red: "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  amber: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
};

/** What needs the owner now: what happened, and what to do next. */
function AttentionList({ items }: { items: Attention[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mb-4 space-y-2" aria-live="polite">
      {items.map((a) => (
        <div key={a.key} role={a.tone === "red" ? "alert" : "status"} className={`rounded-md border px-4 py-3 text-sm ${ATTENTION_TONE[a.tone]}`}>
          <p className="font-semibold">{a.title}</p>
          <p className="mt-1">{a.detail}</p>
          <p className="mt-1">
            <span className="font-semibold">Next: </span>
            {a.next}
          </p>
        </div>
      ))}
    </div>
  );
}
