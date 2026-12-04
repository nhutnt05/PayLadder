"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useApi } from "@/components/auth";
import { Icon } from "@/components/icons";
import { Badge, EmptyState, ErrorBox, errorText, PageTitle, useLoad } from "@/components/ui";
import { TOKEN_DECIMALS, type AuditEvent, type Obligation } from "@/lib/api";
import { celoscanTx, formatBase, formatIct, formatUtc, LOCAL_KEYS, USDT_KEYS } from "@/lib/format";

type Page = { items: AuditEvent[]; nextBefore: number | null };

const ACTION_TONE = (a: string) =>
  a.startsWith("CRITICAL") || a === "SESSION_REVOKED" || a === "SESSION_LIMIT" || a === "OBLIGATION_FAILED"
    ? "red"
    : a === "PAID"
      ? "green"
      : a.includes("REJECTED") || a.includes("NO_QUOTE") || a.includes("FAILED") || a === "LOCAL_DUST" || a === "MODE_FORCED_APPROVE"
        ? "amber"
        : a === "SKIPPED_DRY_RUN"
          ? "blue"
          : "gray";

export default function AuditPage() {
  const { call } = useApi();
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [onlyMoney, setOnlyMoney] = useState(false);
  const obligations = useLoad<{ items: Obligation[] }>("/obligations");

  const tokenOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of obligations.data?.items ?? []) m.set(String(o.id), o.token);
    return m;
  }, [obligations.data]);

  // Client-side filter over what is loaded: action, actor, ref, tx hash; or only events that moved money.
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return events.filter((e) => {
      if (onlyMoney && !["PAID", "SKIPPED_DRY_RUN", "OBLIGATION_FAILED"].includes(e.action) && !e.txHash) return false;
      if (!needle) return true;
      return [e.action, e.actor, e.refType ?? "", e.refId ?? "", e.txHash ?? "", String(e.id)].some((x) => x.toLowerCase().includes(needle));
    });
  }, [events, q, onlyMoney]);

  async function load(before: number | null) {
    setLoading(true);
    try {
      const page = await call<Page>(`/audit?limit=50${before ? `&before=${before}` : ""}`);
      setEvents((xs) => (before ? [...xs, ...page.items] : page.items));
      setNext(page.nextBefore);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load(null);
  }, []);

  async function exportJson() {
    try {
      const body = await call<unknown>("/audit/export");
      const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `payladder-audit-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <>
      <PageTitle title="Audit log" subtitle="Every action by you and the agent, append-only. Claim tokens and secrets are redacted by the server. Click a row for its full record.">
        <button className="btn" onClick={() => void load(null)} disabled={loading}>
          <Icon name="refresh" className="h-4 w-4" /> Refresh
        </button>
        <button className="btn-primary" onClick={exportJson}>
          <Icon name="download" className="h-4 w-4" /> Export JSON
        </button>
      </PageTitle>
      <ErrorBox error={error} />
      <div className="card overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
          <label className="relative w-full max-w-xs">
            <Icon name="search" className="muted pointer-events-none absolute left-3 top-2.5 h-4 w-4" />
            <input className="input pl-9" placeholder="Filter: action, obligation id, tx hash" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter audit events" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={onlyMoney} onChange={(e) => setOnlyMoney(e.target.checked)} />
            Only payouts and transactions
          </label>
          <span className="muted ml-auto text-xs">
            {shown.length} of {events.length} loaded
          </span>
        </div>
        <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Time</th>
              <th>Action</th>
              <th>Ref</th>
              <th>Amounts</th>
              <th>Transaction</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => {
              const local = e.refType === "Obligation" ? tokenOf.get(e.refId ?? "") : undefined;
              const symbol = typeof e.data["token"] === "string" ? (e.data["token"] as string) : local;
              const tx = (typeof e.data["txHash"] === "string" ? (e.data["txHash"] as string) : null) ?? e.txHash;
              const tag = e.data["tagVerified"];
              return (
                <Fragment key={e.id}>
                  <tr className="cursor-pointer" onClick={() => setOpen(open === e.id ? null : e.id)}>
                    <td className="mono">{e.id}</td>
                    <td className="whitespace-nowrap text-xs">
                      {formatIct(e.ts)}
                      <span className="muted block">{formatUtc(e.ts)}</span>
                    </td>
                    <td className="space-y-1">
                      <Badge tone={ACTION_TONE(e.action)}>{e.action}</Badge>
                      <div className="flex flex-wrap gap-1">
                        <span className="muted text-xs">{e.actor}</span>
                        {/* Only rows that record a send (live) or a skipped send (dry run) carry the badge. */}
                        {e.actor === "agent" && (!e.dryRun || e.action === "SKIPPED_DRY_RUN") &&
                          (e.dryRun ? <Badge tone="blue">dry run</Badge> : <Badge tone="indigo">live</Badge>)}
                      </div>
                    </td>
                    <td className="whitespace-nowrap text-xs">{e.refType ? `${e.refType} ${e.refId ?? ""}` : "—"}</td>
                    <td className="text-xs">
                      <Amounts data={e.data} symbol={symbol} />
                    </td>
                    <td className="text-xs">
                      {tx ? (
                        <a className="link mono" href={celoscanTx(tx)} target="_blank" rel="noreferrer" onClick={(ev) => ev.stopPropagation()}>
                          {tx.slice(0, 10)}…
                        </a>
                      ) : (
                        <span className="muted">—</span>
                      )}
                      {typeof tag === "boolean" && (
                        <div className="mt-1">{tag ? <Badge tone="green">tag verified</Badge> : <Badge tone="red">UNTAGGED</Badge>}</div>
                      )}
                    </td>
                  </tr>
                  {open === e.id && (
                    <tr>
                      <td colSpan={6}>
                        <pre className="mono max-h-80 overflow-auto rounded bg-slate-100 p-2 dark:bg-slate-950">{JSON.stringify(e.data, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
        {events.length === 0 && !loading && <EmptyState icon="log" title="No events yet">Everything you and the agent do is recorded here.</EmptyState>}
        {events.length > 0 && shown.length === 0 && <p className="muted py-8 text-center text-sm">No loaded event matches. Load older events or clear the filter.</p>}
      </div>
      {next !== null && (
        <div className="mt-4 text-center">
          <button className="btn" onClick={() => void load(next)} disabled={loading}>
            {loading ? "Loading…" : "Load older"}
          </button>
        </div>
      )}
    </>
  );
}

/** Known money fields, formatted from base units: USD₮ keys with 6 decimals, local keys with the token's. */
function Amounts({ data, symbol }: { data: Record<string, unknown>; symbol: string | undefined }) {
  const rows: [string, string][] = [];
  for (const k of USDT_KEYS) {
    const v = data[k];
    if (typeof v === "string" && /^[0-9]+$/.test(v)) rows.push([k, `${formatBase(v, 6)} USD₮`]);
  }
  const dec = symbol ? TOKEN_DECIMALS[symbol] : undefined;
  for (const k of LOCAL_KEYS) {
    const v = data[k];
    if (typeof v === "string" && /^[0-9]+$/.test(v)) rows.push([k, dec === undefined ? `${v} (base units)` : `${formatBase(v, dec)} ${symbol}`]);
  }
  if (rows.length === 0) return <span className="muted">—</span>;
  return (
    <dl className="grid grid-cols-[auto_auto] gap-x-2">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="muted">{k}</dt>
          <dd className="whitespace-nowrap">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
