"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useApi } from "@/components/auth";
import { Icon } from "@/components/icons";
import { Dialog, EmptyState, ErrorBox, errorText, PageTitle, Skeleton, StatusBadge, useLoad, useNow, useToast, When } from "@/components/ui";
import { OBLIGATION_KINDS, TOKEN_DECIMALS, type Obligation, type Recipient } from "@/lib/api";
import { formatBase, formatIct, formatUsdt, ictInputToUtcIso, utcToIctInput } from "@/lib/format";
import { CANCELLABLE, formatTyped, STATUS_ORDER, statusCounts, statusLabel } from "@/lib/ux";

const DECIMAL = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const KIND_LABEL: Record<string, string> = { PAYROLL: "Payroll", INVOICE: "Invoice", GRANT: "Grant" };

export default function ObligationsPage() {
  const { call } = useApi();
  const toast = useToast();
  const now = useNow(30_000);
  const [filter, setFilter] = useState("");
  const [q, setQ] = useState("");
  const { data, error, reload } = useLoad<{ items: Obligation[] }>("/obligations");
  const recipients = useLoad<{ items: Recipient[] }>("/recipients");
  const [form, setForm] = useState<{ recipientId: number | null } | null>(null);
  const [cancelling, setCancelling] = useState<Obligation | null>(null);
  const [busy, setBusy] = useState(false);

  // Deep link from Recipients / Dashboard: /obligations?new=1&recipient=3 opens the form prefilled.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("new") === "1") {
      const r = Number(p.get("recipient"));
      setForm({ recipientId: Number.isSafeInteger(r) && r > 0 ? r : null });
      window.history.replaceState(null, "", "/obligations");
    }
  }, []);

  const counts = useMemo(() => statusCounts(data?.items ?? []), [data]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (o) => (!filter || o.status === filter) && (!needle || o.recipient.name.toLowerCase().includes(needle) || (o.memo ?? "").toLowerCase().includes(needle) || String(o.id) === needle),
    );
  }, [data, filter, q]);

  async function cancel(o: Obligation) {
    setBusy(true);
    try {
      await call(`/obligations/${o.id}`, { method: "DELETE" });
      setCancelling(null);
      toast(`Obligation #${o.id} to ${o.recipient.name} cancelled. Nothing will be paid.`);
      await reload();
    } catch (e) {
      toast(errorText(e), "red");
    } finally {
      setBusy(false);
    }
  }

  const noRecipients = recipients.data?.items.length === 0;

  return (
    <>
      <PageTitle title="Obligations" subtitle="What you owe, to whom, by when, and the most each payout may cost in USD₮.">
        <button className="btn" onClick={() => void reload()}>
          <Icon name="refresh" className="h-4 w-4" /> Refresh
        </button>
        <button className="btn-primary" onClick={() => setForm({ recipientId: null })} disabled={!recipients.data?.items.length}>
          <Icon name="plus" className="h-4 w-4" /> New obligation
        </button>
      </PageTitle>
      <ErrorBox error={error ?? recipients.error} />
      {form && recipients.data && recipients.data.items.length > 0 && (
        <ObligationForm
          recipients={recipients.data.items}
          initialRecipientId={form.recipientId}
          onCancel={() => setForm(null)}
          onSaved={async (msg) => {
            setForm(null);
            toast(msg);
            await reload();
          }}
        />
      )}

      <div className="card overflow-hidden p-0">
        {data && data.items.length > 0 && (
          <div className="space-y-3 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by status">
              <Chip active={filter === ""} onClick={() => setFilter("")} label="All" n={data.items.length} />
              {STATUS_ORDER.filter((st) => counts[st]).map((st) => (
                <Chip key={st} active={filter === st} onClick={() => setFilter(st)} label={statusLabel(st)} n={counts[st]!} highlight={st === "AWAITING_APPROVAL"} />
              ))}
            </div>
            <label className="relative block max-w-xs">
              <Icon name="search" className="muted pointer-events-none absolute left-3 top-2.5 h-4 w-4" />
              <input className="input pl-9" placeholder="Search recipient, memo or #id" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search obligations" />
            </label>
          </div>
        )}
        {!data && !error && <Skeleton rows={4} />}
        {data?.items.length === 0 && (
          <EmptyState
            icon="list"
            title="No obligations yet"
            action={
              noRecipients ? (
                <Link href="/recipients" className="btn-primary">
                  <Icon name="users" className="h-4 w-4" /> Add a recipient first
                </Link>
              ) : (
                <button className="btn-primary" onClick={() => setForm({ recipientId: null })}>
                  <Icon name="plus" className="h-4 w-4" /> Create your first obligation
                </button>
              )
            }
          >
            An obligation says who is paid, the exact local amount, the due date and the most it may cost in USD₮.
          </EmptyState>
        )}
        {data && data.items.length > 0 && shown.length === 0 && <p className="muted px-5 py-8 text-center text-sm">Nothing matches this filter.</p>}
        {shown.length > 0 && (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Recipient</th>
                  <th className="text-right">They receive</th>
                  <th className="text-right">Max cost</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((o) => (
                  <tr key={o.id}>
                    <td className="mono muted">{o.id}</td>
                    <td>
                      <p className="font-medium">{o.recipient.name}</p>
                      <p className="muted text-xs">
                        {KIND_LABEL[o.kind] ?? o.kind}
                        {o.memo && ` · ${o.memo}`}
                      </p>
                    </td>
                    <td className="whitespace-nowrap text-right font-medium tabular-nums">
                      {formatBase(o.amountLocal, o.decimals)} <span className="muted font-normal">{o.token}</span>
                    </td>
                    <td className="whitespace-nowrap text-right tabular-nums">
                      {formatUsdt(o.maxUsdt)} <span className="muted">USD₮</span>
                      {o.approvedMaxUsdt && <span className="block text-xs text-sky-700 dark:text-sky-400">approved ≤ {formatUsdt(o.approvedMaxUsdt)}</span>}
                    </td>
                    <td>
                      <When iso={o.dueAt} now={now} />
                    </td>
                    <td>
                      <StatusBadge status={o.status} />
                      {o.status === "AWAITING_APPROVAL" && (
                        <Link href="/approvals" className="link mt-1 block text-xs">
                          Review →
                        </Link>
                      )}
                    </td>
                    <td className="text-right">
                      {CANCELLABLE.has(o.status) && (
                        <button className="btn-ghost text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950" onClick={() => setCancelling(o)}>
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {cancelling && (
        <Dialog
          title={`Cancel obligation #${cancelling.id}?`}
          onClose={() => setCancelling(null)}
          footer={
            <>
              <button className="btn" onClick={() => setCancelling(null)} disabled={busy}>
                Keep it
              </button>
              <button className="btn-danger" onClick={() => void cancel(cancelling)} disabled={busy}>
                {busy ? "Cancelling…" : "Yes, cancel"}
              </button>
            </>
          }
        >
          <p>
            {cancelling.recipient.name} will <strong>not</strong> be paid {formatBase(cancelling.amountLocal, cancelling.decimals)} {cancelling.token}. This is recorded in the
            audit log and cannot be undone; create a new obligation to pay later.
          </p>
        </Dialog>
      )}
    </>
  );
}

function Chip({ active, onClick, label, n, highlight = false }: { active: boolean; onClick: () => void; label: string; n: number; highlight?: boolean }) {
  return (
    <button
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`chip ${
        active
          ? "border-indigo-600 bg-indigo-600 text-white"
          : highlight
            ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
      }`}
    >
      {label}
      <span className={`rounded-full px-1.5 ${active ? "bg-white/20" : "bg-slate-100 dark:bg-slate-800"}`}>{n}</span>
    </button>
  );
}

const QUICK_DUE = [
  { label: "Tomorrow", days: 1 },
  { label: "In 3 days", days: 3 },
  { label: "In a week", days: 7 },
  { label: "In 2 weeks", days: 14 },
];
const dueInDays = (days: number) => utcToIctInput(new Date(Date.now() + days * 86_400_000)).slice(0, 11) + "09:00";

function ObligationForm({
  recipients,
  initialRecipientId,
  onCancel,
  onSaved,
}: {
  recipients: Recipient[];
  initialRecipientId: number | null;
  onCancel: () => void;
  onSaved: (msg: string) => void;
}) {
  const { call } = useApi();
  const [recipientId, setRecipientId] = useState(recipients.find((r) => r.id === initialRecipientId)?.id ?? recipients[0]!.id);
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState(() => dueInDays(3));
  const [kind, setKind] = useState<string>("INVOICE");
  const [memo, setMemo] = useState("");
  const [maxUsdt, setMaxUsdt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const recipient = recipients.find((r) => r.id === recipientId)!;

  const dueUtc = useMemo(() => {
    try {
      return ictInputToUtcIso(due);
    } catch {
      return null;
    }
  }, [due]);
  const amountOk = DECIMAL.test(amount.trim());
  const maxOk = DECIMAL.test(maxUsdt.trim());

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!amountOk || !maxOk) {
      setError('Amounts are plain numbers in whole units, like "25000" or "18.50" (no commas).');
      return;
    }
    if (!dueUtc) {
      setError("Pick a due date and time.");
      return;
    }
    setBusy(true);
    try {
      const o = await call<Obligation>("/obligations", {
        method: "POST",
        body: {
          recipientId,
          token: recipient.token,
          amountLocal: amount.trim(),
          dueAt: dueUtc,
          kind,
          ...(memo.trim() ? { memo: memo.trim() } : {}),
          maxUsdt: maxUsdt.trim(),
        },
      });
      onSaved(`Obligation #${o.id} created: ${recipient.name} gets ${formatTyped(amount.trim(), TOKEN_DECIMALS[recipient.token])} ${recipient.token}, due ${formatIct(dueUtc)}.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="New obligation" onClose={onCancel} persistent>
      <form onSubmit={submit} className="space-y-4">
        <label className="label">
          Who gets paid
          <select className="input mt-1" value={recipientId} onChange={(e) => setRecipientId(Number(e.target.value))}>
            {recipients.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · {r.token} · {r.country}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="label">
            They receive
            <div className="relative mt-1">
              <input className="input pr-16" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="25000" required autoFocus />
              <span className="muted pointer-events-none absolute right-3 top-2 text-sm">{recipient.token}</span>
            </div>
            <span className="help">Exact: they get this amount. The USD₮ cost is quoted later.</span>
          </label>
          <label className="label">
            Most it may cost
            <div className="relative mt-1">
              <input className="input pr-16" inputMode="decimal" value={maxUsdt} onChange={(e) => setMaxUsdt(e.target.value)} placeholder="20" required />
              <span className="muted pointer-events-none absolute right-3 top-2 text-sm">USD₮</span>
            </div>
            <span className="help">Hard ceiling. A pricier quote is never paid.</span>
          </label>
        </div>
        <div>
          <label className="label">
            Due (ICT, UTC+7)
            <input type="datetime-local" className="input mt-1" value={due} onChange={(e) => setDue(e.target.value)} required />
          </label>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {QUICK_DUE.map((d) => (
              <button type="button" key={d.days} className="chip border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" onClick={() => setDue(dueInDays(d.days))}>
                {d.label}
              </button>
            ))}
          </div>
          <span className="help">{dueUtc ? `= ${dueUtc.slice(0, 16).replace("T", " ")} UTC` : "—"}</span>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="label">
            Kind
            <select className="input mt-1" value={kind} onChange={(e) => setKind(e.target.value)}>
              {OBLIGATION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k] ?? k}
                </option>
              ))}
            </select>
          </label>
          <label className="label sm:col-span-2">
            Memo <span className="muted font-normal">(optional)</span>
            <input className="input mt-1" value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={280} placeholder="Invoice #12, logo design" />
          </label>
        </div>

        {amountOk && maxOk && dueUtc && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-100">
            <p className="font-medium">Summary</p>
            <p className="mt-1">
              <strong>{recipient.name}</strong> receives <strong>
                {formatTyped(amount.trim(), TOKEN_DECIMALS[recipient.token])} {recipient.token}
              </strong> by {formatIct(dueUtc)}. Before the due date the agent fetches a price;
              you approve it (or auto-pay does, within your limits). It never pays more than <strong>{formatTyped(maxUsdt.trim(), 6)} USD₮</strong>.
            </p>
          </div>
        )}
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Create obligation"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
