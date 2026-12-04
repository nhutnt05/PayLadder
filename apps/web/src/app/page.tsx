"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useApi } from "@/components/auth";
import { Badge, ErrorBox, errorText, ModeBadge, PageTitle, StatusBadge, useLoad, When } from "@/components/ui";
import type { Status } from "@/lib/api";
import { celoscanAddress, countdown, formatBase, formatUsdt, shortAddress } from "@/lib/format";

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
        {s && <EngineBadge s={s} />}
        <button className="btn" onClick={tick} disabled={busy || !s || s.engine.kind === "off"} title="Run one scheduler pass now">
          {busy ? "Running…" : "Run engine now"}
        </button>
      </PageTitle>
      <ErrorBox error={error} />
      {tickMsg && <p className="muted mb-4 text-sm">{tickMsg}</p>}
      {s && s.engine.kind === "off" && (
        <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Engine off: {s.engine.disabledReason ?? "not configured"}. Recipients and obligations can still be managed.
        </div>
      )}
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

      {s && (
        <section className="card mt-4 overflow-x-auto p-0">
          <div className="flex items-center justify-between px-4 pt-4">
            <h2 className="font-semibold">Next conversions</h2>
            <Link href="/obligations" className="link text-sm">
              All obligations
            </Link>
          </div>
          {s.nextConversions.length === 0 ? (
            <p className="muted px-4 py-6 text-sm">No open obligations.</p>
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
              const pct = c.spent !== null && BigInt(c.limit) > 0n ? Number((BigInt(c.spent) * 100n) / BigInt(c.limit)) : null;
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
                        used {formatBase(c.spent, c.decimals)} / {formatBase(c.limit, c.decimals)} · left {formatBase(c.remaining, c.decimals)}
                      </>
                    )}
                  </div>
                  {pct !== null && (
                    <div className="mt-1 h-1.5 rounded bg-slate-200 dark:bg-slate-800">
                      <div className={`h-1.5 rounded ${pct > 80 ? "bg-red-500" : "bg-indigo-500"}`} style={{ width: `${Math.min(pct, 100)}%` }} />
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
