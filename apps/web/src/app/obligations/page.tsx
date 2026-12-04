"use client";
import { useMemo, useState, type FormEvent } from "react";
import { useApi } from "@/components/auth";
import { ErrorBox, errorText, PageTitle, StatusBadge, useLoad, When } from "@/components/ui";
import { OBLIGATION_KINDS, type Obligation, type Recipient } from "@/lib/api";
import { formatBase, formatUsdt, ictInputToUtcIso, utcToIctInput } from "@/lib/format";

const DECIMAL = /^(0|[1-9][0-9]*)(\.[0-9]+)?$/;

export default function ObligationsPage() {
  const { call } = useApi();
  const [filter, setFilter] = useState("");
  const { data, error, reload } = useLoad<{ items: Obligation[] }>(`/obligations${filter ? `?status=${filter}` : ""}`);
  const recipients = useLoad<{ items: Recipient[] }>("/recipients");
  const [showForm, setShowForm] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);

  async function cancel(o: Obligation) {
    if (!confirm(`Cancel obligation #${o.id} to ${o.recipient.name}?`)) return;
    setRowError(null);
    try {
      await call(`/obligations/${o.id}`, { method: "DELETE" });
      await reload();
    } catch (e) {
      setRowError(errorText(e));
    }
  }

  return (
    <>
      <PageTitle title="Obligations">
        <select className="input w-auto" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>
          {["SCHEDULED", "AWAITING_APPROVAL", "APPROVED", "EXECUTING", "PAID", "SKIPPED_DRY_RUN", "FAILED", "CANCELLED"].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button className="btn-primary" onClick={() => setShowForm(true)} disabled={!recipients.data?.items.length}>
          New obligation
        </button>
      </PageTitle>
      <ErrorBox error={error ?? recipients.error ?? rowError} />
      {recipients.data?.items.length === 0 && <p className="muted mb-4 text-sm">Add a recipient first.</p>}
      {showForm && recipients.data && (
        <ObligationForm
          recipients={recipients.data.items}
          onCancel={() => setShowForm(false)}
          onSaved={async () => {
            setShowForm(false);
            await reload();
          }}
        />
      )}

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Recipient</th>
              <th>Amount</th>
              <th>Max cost</th>
              <th>Due</th>
              <th>Kind</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.items.length === 0 && (
              <tr>
                <td colSpan={8} className="muted py-6 text-center">
                  No obligations yet. Use “New obligation”: who is paid, the exact local amount, the due date and the most it may cost in USD₮.
                </td>
              </tr>
            )}
            {data?.items.map((o) => (
              <tr key={o.id}>
                <td className="mono">{o.id}</td>
                <td>
                  {o.recipient.name}
                  {o.memo && <span className="muted block text-xs">{o.memo}</span>}
                </td>
                <td className="whitespace-nowrap">
                  {formatBase(o.amountLocal, o.decimals)} {o.token}
                </td>
                <td className="whitespace-nowrap">
                  {formatUsdt(o.maxUsdt)} USD₮
                  {o.approvedMaxUsdt && <span className="muted block text-xs">approved ≤ {formatUsdt(o.approvedMaxUsdt)}</span>}
                </td>
                <td>
                  <When iso={o.dueAt} />
                </td>
                <td>{o.kind}</td>
                <td>
                  <StatusBadge status={o.status} />
                </td>
                <td>
                  {["SCHEDULED", "AWAITING_APPROVAL", "APPROVED"].includes(o.status) && (
                    <button className="btn-danger px-2 py-1 text-xs" onClick={() => cancel(o)}>
                      Cancel
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ObligationForm({ recipients, onCancel, onSaved }: { recipients: Recipient[]; onCancel: () => void; onSaved: () => void }) {
  const { call } = useApi();
  const [recipientId, setRecipientId] = useState(recipients[0]!.id);
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState(() => utcToIctInput(new Date(Date.now() + 3 * 86_400_000)).slice(0, 11) + "09:00");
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

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!DECIMAL.test(amount.trim()) || !DECIMAL.test(maxUsdt.trim())) {
      setError('Amounts are decimal strings in whole units, like "25000" or "18.50".');
      return;
    }
    if (!dueUtc) {
      setError("Pick a due date and time.");
      return;
    }
    setBusy(true);
    try {
      await call("/obligations", {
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
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card mb-4 space-y-4">
      <h2 className="font-semibold">New obligation</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm">
          Recipient
          <select className="input mt-1" value={recipientId} onChange={(e) => setRecipientId(Number(e.target.value))}>
            {recipients.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({r.token})
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Amount the recipient receives, in {recipient.token}
          <input className="input mt-1" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="25000" required />
          <span className="muted mt-1 block text-xs">Exact output: the recipient gets this amount; the USD₮ cost is quoted.</span>
        </label>
        <label className="text-sm">
          Due (ICT, UTC+7)
          <input type="datetime-local" className="input mt-1" value={due} onChange={(e) => setDue(e.target.value)} required />
          <span className="muted mt-1 block text-xs">{dueUtc ? `= ${dueUtc.slice(0, 16).replace("T", " ")} UTC` : "—"}</span>
        </label>
        <label className="text-sm">
          Max USD₮ cost (hard ceiling)
          <input className="input mt-1" inputMode="decimal" value={maxUsdt} onChange={(e) => setMaxUsdt(e.target.value)} placeholder="20" required />
        </label>
        <label className="text-sm">
          Kind
          <select className="input mt-1" value={kind} onChange={(e) => setKind(e.target.value)}>
            {OBLIGATION_KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Memo (optional)
          <input className="input mt-1" value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={280} placeholder="Invoice #12, logo design" />
        </label>
      </div>
      <ErrorBox error={error} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Create obligation"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
