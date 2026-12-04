"use client";
import { useState, type FormEvent } from "react";
import { useApi } from "@/components/auth";
import { Badge, ErrorBox, errorText, PageTitle, useLoad } from "@/components/ui";
import { TOKEN_SYMBOLS, type AuditEvent, type Recipient } from "@/lib/api";
import { celoscanAddress, formatIct } from "@/lib/format";

type Form = {
  name: string;
  country: string;
  token: string;
  address: string;
  external: boolean;
  consentToBeNamed: boolean;
  fundedByTeam: boolean;
};
const EMPTY: Form = { name: "", country: "", token: "cNGN", address: "", external: true, consentToBeNamed: false, fundedByTeam: false };

const VERIFY_REMINDER =
  "Verify this address with the recipient over a second channel (call or video) before the first payout. Two team members check it.";

export default function RecipientsPage() {
  const { call } = useApi();
  const { data, error, reload } = useLoad<{ items: Recipient[] }>("/recipients");
  const [editing, setEditing] = useState<Recipient | "new" | null>(null);
  const [lastAudit, setLastAudit] = useState<{ recipient: string; events: AuditEvent[] } | null>(null);

  async function saved(r: Recipient, created: boolean) {
    setEditing(null);
    await reload();
    // Show what the server recorded for this change (append-only audit log).
    try {
      const a = await call<{ items: AuditEvent[] }>(`/audit?refType=Recipient&refId=${r.id}&limit=${created ? 1 : 2}`);
      setLastAudit({ recipient: r.name, events: a.items });
    } catch {
      setLastAudit(null);
    }
  }

  return (
    <>
      <PageTitle title="Recipients">
        <button className="btn-primary" onClick={() => setEditing("new")}>
          Add recipient
        </button>
      </PageTitle>
      <ErrorBox error={error} />
      {lastAudit && (
        <div className="card mb-4 border-indigo-200 dark:border-indigo-900">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-medium">Audit log entry for {lastAudit.recipient}</p>
            <button className="muted text-xs" onClick={() => setLastAudit(null)}>
              dismiss
            </button>
          </div>
          {lastAudit.events.map((e) => (
            <div key={e.id} className="mt-2 text-sm">
              <span className="font-mono text-xs">#{e.id}</span> <Badge tone={e.action === "RECIPIENT_ADDRESS_CHANGED" ? "red" : "indigo"}>{e.action}</Badge>{" "}
              <span className="muted text-xs">{formatIct(e.ts)} by {e.actor}</span>
              <pre className="mono mt-1 overflow-x-auto rounded bg-slate-100 p-2 dark:bg-slate-950">{JSON.stringify(e.data, null, 2)}</pre>
            </div>
          ))}
        </div>
      )}
      {editing && <RecipientForm initial={editing === "new" ? null : editing} onCancel={() => setEditing(null)} onSaved={saved} />}

      <div className="card overflow-x-auto p-0">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Country</th>
              <th>Token</th>
              <th>Address</th>
              <th>Flags</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="muted py-6 text-center">
                  No recipients yet. Use “Add recipient” with the wallet address from the recipient’s own message, checked by two people.
                </td>
              </tr>
            )}
            {data?.items.map((r) => (
              <tr key={r.id}>
                <td className="font-medium">{r.name}</td>
                <td>{r.country}</td>
                <td>{r.token}</td>
                <td>
                  <a className="link mono break-all" href={celoscanAddress(r.address)} target="_blank" rel="noreferrer">
                    {r.address}
                  </a>
                  <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">⚠ Verify with recipient before paying.</p>
                </td>
                <td className="space-x-1 space-y-1">
                  {r.external ? <Badge tone="green">external</Badge> : <Badge tone="gray">team / test</Badge>}
                  {r.consentToBeNamed && <Badge tone="blue">may be named</Badge>}
                  {r.fundedByTeam && <Badge tone="red">funded by team</Badge>}
                </td>
                <td>
                  <button className="btn px-2 py-1 text-xs" onClick={() => setEditing(r)}>
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function RecipientForm({
  initial,
  onCancel,
  onSaved,
}: {
  initial: Recipient | null;
  onCancel: () => void;
  onSaved: (r: Recipient, created: boolean) => void;
}) {
  const { call } = useApi();
  const [f, setF] = useState<Form>(
    initial
      ? {
          name: initial.name,
          country: initial.country,
          token: initial.token,
          address: initial.address,
          external: initial.external,
          consentToBeNamed: initial.consentToBeNamed,
          fundedByTeam: initial.fundedByTeam,
        }
      : EMPTY,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { ...f, country: f.country.trim().toUpperCase(), name: f.name.trim(), address: f.address.trim() };
      if (initial) {
        // Send only what changed, so the audit entry lists exactly the edited fields.
        const patch = Object.fromEntries(Object.entries(body).filter(([k, v]) => initial[k as keyof Form] !== v));
        if (Object.keys(patch).length === 0) return onCancel();
        onSaved(await call<Recipient>(`/recipients/${initial.id}`, { method: "PATCH", body: patch }), false);
      } else {
        onSaved(await call<Recipient>("/recipients", { method: "POST", body }), true);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card mb-4 space-y-4">
      <h2 className="font-semibold">{initial ? `Edit ${initial.name}` : "New recipient"}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm">
          Name
          <input className="input mt-1" value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={80} />
        </label>
        <label className="text-sm">
          Country (ISO, e.g. NG)
          <input className="input mt-1 uppercase" value={f.country} onChange={(e) => set("country", e.target.value)} required maxLength={2} />
        </label>
        <label className="text-sm">
          Paid in
          <select className="input mt-1" value={f.token} onChange={(e) => set("token", e.target.value)}>
            {TOKEN_SYMBOLS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="text-sm sm:col-span-2">
          Wallet address on Celo
          <input className="input mt-1 font-mono" value={f.address} onChange={(e) => set("address", e.target.value)} required placeholder="0x…" />
          <span className="mt-1 block text-xs text-amber-700 dark:text-amber-400">⚠ {VERIFY_REMINDER}</span>
          {initial && f.address.trim() !== initial.address && (
            <span className="mt-1 block text-xs text-red-600 dark:text-red-400">
              Address change: recorded as RECIPIENT_ADDRESS_CHANGED with the old and new address. Refused while a payout is approved or executing.
            </span>
          )}
        </label>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        <Check label="External (independent, not the team)" v={f.external} on={(v) => set("external", v)} />
        <Check label="Consents to be named publicly" v={f.consentToBeNamed} on={(v) => set("consentToBeNamed", v)} />
        <Check label="Wallet funded by the team" v={f.fundedByTeam} on={(v) => set("fundedByTeam", v)} />
      </div>
      <ErrorBox error={error} />
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>
          {busy ? "Saving…" : initial ? "Save changes" : "Add recipient"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Check({ label, v, on }: { label: string; v: boolean; on: (v: boolean) => void }) {
  return (
    <label className="inline-flex items-center gap-2">
      <input type="checkbox" className="h-4 w-4" checked={v} onChange={(e) => on(e.target.checked)} />
      {label}
    </label>
  );
}
