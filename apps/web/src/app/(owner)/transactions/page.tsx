"use client";
// Transaction history: wallet payments and agent payouts in one table (GET /api/v1/transactions).
// Search, filters, sorting and pagination run in the browser over the rows the server returns.
import { fromBase } from "@payladder/core";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Badge, CopyButton, Dialog, EmptyState, ErrorBox, PageTitle, Skeleton, StatusBadge, useLoad } from "@/components/ui";
import type { TransactionRow } from "@/lib/api";
import { downloadXlsx } from "@/lib/xlsx";
import { formatBase, formatIct, formatUsdt, formatUtc, shortAddress } from "@/lib/format";

const PAGE = 15;
type SortKey = "date" | "amount" | "status" | "recipient";
const tokenLabel = (t: string) => (t === "USDT" ? "USD₮" : t);

/** Compares base-unit amounts of possibly different decimals without floats: scale both to 18 decimals. */
function amountKey(r: TransactionRow): bigint {
  const d = r.decimals ?? 18;
  return BigInt(r.amount) * 10n ** BigInt(Math.max(0, 18 - d));
}

export default function TransactionsPage() {
  const { data, error, loading, reload } = useLoad<{ items: TransactionRow[] }>("/transactions");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [token, setToken] = useState("all");
  const [kind, setKind] = useState<"all" | "wallet" | "agent">("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "date", dir: -1 });
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<TransactionRow | null>(null);

  const rows = useMemo(() => data?.items ?? [], [data]);
  const statuses = useMemo(() => [...new Set(rows.map((r) => r.status))].sort(), [rows]);
  const tokens = useMemo(() => [...new Set(rows.map((r) => r.token))].sort(), [rows]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out = rows.filter(
      (r) =>
        (status === "all" || r.status === status) &&
        (token === "all" || r.token === token) &&
        (kind === "all" || r.kind === kind) &&
        (!needle || [r.recipient ?? "", r.toAddress, r.txHash ?? "", r.memo ?? "", String(r.refId)].some((v) => v.toLowerCase().includes(needle))),
    );
    const cmp = (a: TransactionRow, b: TransactionRow): number => {
      switch (sort.key) {
        case "date":
          return a.date.localeCompare(b.date);
        case "amount": {
          const x = amountKey(a);
          const y = amountKey(b);
          return x < y ? -1 : x > y ? 1 : 0;
        }
        case "status":
          return a.status.localeCompare(b.status);
        case "recipient":
          return (a.recipient ?? a.toAddress).localeCompare(b.recipient ?? b.toAddress);
      }
    };
    return out.sort((a, b) => cmp(a, b) * sort.dir);
  }, [rows, q, status, token, kind, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const cur = Math.min(page, pages - 1);
  const shown = filtered.slice(cur * PAGE, cur * PAGE + PAGE);
  const filtersOn = q !== "" || status !== "all" || token !== "all" || kind !== "all";

  const th = (key: SortKey, label: string, cls = "") => (
    <th className={cls} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button className="inline-flex items-center gap-1 uppercase hover:text-slate-800" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "date" || key === "amount" ? -1 : 1 }))}>
        {label}
        <Icon name="sort" className={`h-3 w-3 ${sort.key === key ? "text-brand-600" : "text-slate-300"}`} />
      </button>
    </th>
  );

  function exportExcel() {
    const plain = (base: string | null, decimals: number | null) => (base === null || decimals === null ? "" : fromBase(BigInt(base), decimals));
    downloadXlsx(
      `payladder-transactions-${new Date().toISOString().slice(0, 10)}`,
      "Transactions",
      ["Date (ICT)", "Date (UTC)", "Type", "Reference", "Recipient", "Recipient address", "Amount", "Token", "USD₮ cost", "Network", "Status", "Transaction hash", "CeloScan link", "Description", "Error"],
      filtered.map((r) => [
        formatIct(r.date),
        r.date.slice(0, 19).replace("T", " "),
        r.kind === "wallet" ? "Wallet payment" : "Agent payout",
        r.refId,
        r.recipient ?? "Unsaved address",
        r.toAddress,
        r.decimals === null ? r.amount : { decimal: plain(r.amount, r.decimals) },
        tokenLabel(r.token),
        r.usdtCost ? { decimal: plain(r.usdtCost, 6) } : "",
        r.network,
        r.status.replace(/_/g, " ").toLowerCase(),
        r.txHash ?? "",
        r.explorerUrl ?? "",
        r.memo ?? "",
        r.error ?? "",
      ]),
      [20, 20, 16, 11, 24, 44, 16, 9, 12, 14, 20, 68, 40, 30, 30],
    );
  }

  return (
    <div className="space-y-6">
      <PageTitle title="Transactions" subtitle="Every payment from your wallet and every agent payout. Only rows with a transaction hash were broadcast; Confirmed means the receipt was mined and the transfer verified.">
        <button className="btn" onClick={() => void reload()} disabled={loading}>
          <Icon name="refresh" className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
        <button className="btn" onClick={exportExcel} disabled={filtered.length === 0}>
          <Icon name="download" className="h-4 w-4" /> Export to Excel
        </button>
      </PageTitle>
      <ErrorBox error={error} />

      <section className="card-flush">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
          <div className="relative min-w-[14rem] flex-1">
            <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              className="input pl-9"
              placeholder="Search recipient, address, hash, description…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
              aria-label="Search transactions"
            />
          </div>
          <select className="input w-auto" value={status} onChange={(e) => (setStatus(e.target.value), setPage(0))} aria-label="Filter by status">
            <option value="all">All statuses</option>
            {statuses.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, " ").toLowerCase()}
              </option>
            ))}
          </select>
          <select className="input w-auto" value={token} onChange={(e) => (setToken(e.target.value), setPage(0))} aria-label="Filter by token">
            <option value="all">All tokens</option>
            {tokens.map((t) => (
              <option key={t} value={t}>
                {tokenLabel(t)}
              </option>
            ))}
          </select>
          <select className="input w-auto" value={kind} onChange={(e) => (setKind(e.target.value as typeof kind), setPage(0))} aria-label="Filter by source">
            <option value="all">All sources</option>
            <option value="wallet">Wallet payments</option>
            <option value="agent">Agent payouts</option>
          </select>
          {filtersOn && (
            <button
              className="btn-ghost"
              onClick={() => {
                setQ("");
                setStatus("all");
                setToken("all");
                setKind("all");
                setPage(0);
              }}
            >
              Clear filters
            </button>
          )}
        </div>

        {!data && !error ? (
          <div className="p-5">
            <Skeleton rows={6} />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-5">
            <EmptyState icon="list" title="No transactions yet" action={<Link href="/payments" className="btn-primary">Send a payment</Link>}>
              Payments you sign and payouts the agent runs are listed here.
            </EmptyState>
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">No transactions match these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  {th("date", "Date")}
                  {th("recipient", "Recipient")}
                  {th("amount", "Amount", "text-right")}
                  <th>Token</th>
                  <th>Network</th>
                  {th("status", "Status")}
                  <th>Hash</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="cursor-pointer" onClick={() => setOpen(r)}>
                    <td className="whitespace-nowrap">
                      <span className="text-slate-900">{formatIct(r.date)}</span>
                      <span className="block text-xs text-slate-400">{r.kind === "wallet" ? `Wallet payment #${r.refId}` : `Agent payout · obligation #${r.refId}`}</span>
                    </td>
                    <td>
                      <span className="block max-w-[12rem] truncate text-slate-900">{r.recipient ?? "Unsaved address"}</span>
                      <span className="mono text-slate-400">{shortAddress(r.toAddress)}</span>
                    </td>
                    <td className="num whitespace-nowrap text-right font-medium">{formatBase(r.amount, r.decimals, 4)}</td>
                    <td>{tokenLabel(r.token)}</td>
                    <td className="whitespace-nowrap text-slate-600">{r.network}</td>
                    <td>
                      <span className="inline-flex items-center gap-1">
                        <StatusBadge status={r.status} />
                        {r.tagVerified && <Badge tone="indigo">tagged</Badge>}
                      </span>
                    </td>
                    <td>{r.txHash ? <span className="mono text-slate-600">{shortAddress(r.txHash)}</span> : <span className="text-xs text-slate-400">—</span>}</td>
                    <td className="whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                      {r.explorerUrl ? (
                        <a className="btn-ghost" href={r.explorerUrl} target="_blank" rel="noreferrer">
                          CeloScan <Icon name="external" className="h-3 w-3" />
                        </a>
                      ) : (
                        <button className="btn-ghost" onClick={() => setOpen(r)}>
                          Details
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {filtered.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-sm text-slate-500">
            <span>
              {cur * PAGE + 1}–{Math.min(filtered.length, cur * PAGE + PAGE)} of {filtered.length}
            </span>
            <div className="flex gap-1">
              <button className="btn btn-sm" disabled={cur === 0} onClick={() => setPage(cur - 1)}>
                Previous
              </button>
              <span className="px-2 py-1">
                Page {cur + 1} / {pages}
              </span>
              <button className="btn btn-sm" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>
                Next
              </button>
            </div>
          </div>
        )}
      </section>

      {open && (
        <Dialog title={open.kind === "wallet" ? `Wallet payment #${open.refId}` : `Agent payout for obligation #${open.refId}`} onClose={() => setOpen(null)}>
          <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {(
              [
                ["Status", <span key="s" className="inline-flex gap-1"><StatusBadge status={open.status} />{open.tagVerified && <Badge tone="indigo">tag verified</Badge>}</span>],
                ["Date", <span key="d">{formatIct(open.date)} <span className="block text-xs text-slate-400">{formatUtc(open.date)}</span></span>],
                ["Recipient", open.recipient ?? "Unsaved address"],
                ["Address", <span key="a" className="mono flex items-center gap-1 break-all">{open.toAddress}<CopyButton text={open.toAddress} label="" /></span>],
                ["Amount", <span key="m" className="num font-semibold">{formatBase(open.amount, open.decimals, 18)} {tokenLabel(open.token)}</span>],
                ...(open.usdtCost ? ([["USD₮ cost", <span key="u" className="num">{formatUsdt(open.usdtCost)} USD₮</span>]] as const) : []),
                ["Network", open.network],
                ["Transaction", open.txHash ? <span key="h" className="mono flex items-center gap-1 break-all">{open.txHash}<CopyButton text={open.txHash} label="" /></span> : open.status === "SIMULATED" ? "Dry run: nothing was broadcast" : "Not broadcast"],
                ...(open.memo ? ([["Description", open.memo]] as const) : []),
                ...(open.error ? ([["Error", <span key="e" className="text-red-700">{open.error}</span>]] as const) : []),
              ] as [string, ReactNode][]
            ).map(([k, v]) => (
              <div key={k} className="flex gap-4 px-3 py-2 text-sm">
                <dt className="w-28 shrink-0 text-slate-500">{k}</dt>
                <dd className="min-w-0 flex-1">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Link className="btn" href={open.kind === "wallet" ? `/payments/${open.refId}` : "/obligations"}>
              {open.kind === "wallet" ? "Open payment details" : "Open in Agent payouts"}
            </Link>
            {open.explorerUrl && (
              <a className="btn-primary" href={open.explorerUrl} target="_blank" rel="noreferrer">
                View on CeloScan <Icon name="external" className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
