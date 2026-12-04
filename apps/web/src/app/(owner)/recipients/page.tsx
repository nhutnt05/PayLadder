"use client";
import Link from "next/link";
import { useMemo, useState, type FormEvent } from "react";
import { useApi } from "@/components/auth";
import { Icon } from "@/components/icons";
import { AddressChip, Badge, Dialog, EmptyState, ErrorBox, errorText, PageTitle, Skeleton, useLoad, useToast } from "@/components/ui";
import { TOKEN_SYMBOLS, type AuditEvent, type Recipient } from "@/lib/api";
import { celoscanAddress } from "@/lib/format";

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
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const VERIFY_REMINDER =
  "Verify this address with the recipient over a second channel (call or video) before the first payout. Two team members check it.";

const initials = (name: string) =>
  name
    .replace(/^TEST\s*[–-]\s*/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export default function RecipientsPage() {
  const { call } = useApi();
  const toast = useToast();
  const { data, error, reload } = useLoad<{ items: Recipient[] }>("/recipients");
  const [editing, setEditing] = useState<Recipient | "new" | null>(null);
  const [q, setQ] = useState("");

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const items = data?.items ?? [];
    return needle ? items.filter((r) => [r.name, r.country, r.token, r.address].some((x) => x.toLowerCase().includes(needle))) : items;
  }, [data, q]);

  async function saved(r: Recipient, created: boolean) {
    setEditing(null);
    await reload();
    // Point at what the server recorded for this change (append-only audit log).
    let recorded = "";
    try {
      const a = await call<{ items: AuditEvent[] }>(`/audit?refType=Recipient&refId=${r.id}&limit=1`);
      const e = a.items[0];
      if (e) recorded = ` Recorded in the audit log as ${e.action} (#${e.id}).`;
    } catch {
      /* the save itself succeeded; the pointer is a nicety */
    }
    toast(
      <span>
        <strong>{r.name}</strong> {created ? "added" : "updated"}.{recorded}{" "}
        {created && (
          <Link href={`/obligations?new=1&recipient=${r.id}`} className="link">
            Create an obligation for them
          </Link>
        )}
      </span>,
    );
  }

  return (
    <>
      <PageTitle title="Recipients" subtitle="The people and companies you pay, the token they receive and their Celo address.">
        <button className="btn-primary" onClick={() => setEditing("new")}>
          <Icon name="plus" className="h-4 w-4" /> Add recipient
        </button>
      </PageTitle>
      <ErrorBox error={error} />
      {editing && <RecipientForm initial={editing === "new" ? null : editing} onCancel={() => setEditing(null)} onSaved={saved} />}

      <div className="card overflow-hidden p-0">
        {data && data.items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
            <label className="relative w-full max-w-xs">
              <Icon name="search" className="muted pointer-events-none absolute left-3 top-2.5 h-4 w-4" />
              <input className="input pl-9" placeholder="Search name, country, token, address" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search recipients" />
            </label>
            <p className="muted text-xs">
              {shown.length} of {data.items.length} recipients
            </p>
          </div>
        )}
        {!data && !error && <Skeleton />}
        {data?.items.length === 0 && (
          <EmptyState
            icon="users"
            title="No recipients yet"
            action={
              <button className="btn-primary" onClick={() => setEditing("new")}>
                <Icon name="plus" className="h-4 w-4" /> Add your first recipient
              </button>
            }
          >
            Use the wallet address from the recipient&apos;s own message, checked by two people.
          </EmptyState>
        )}
        {data && data.items.length > 0 && shown.length === 0 && <p className="muted px-5 py-8 text-center text-sm">No recipient matches “{q}”.</p>}
        {shown.length > 0 && (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Recipient</th>
                  <th>Receives</th>
                  <th>Celo address</th>
                  <th>Flags</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div className="flex items-center gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-emerald-500 text-xs font-semibold text-white">
                          {initials(r.name)}
                        </span>
                        <div>
                          <p className="font-medium">{r.name}</p>
                          <p className="muted text-xs">
                            <Icon name="globe" className="mr-1 inline h-3 w-3" />
                            {r.country}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <Badge tone="blue">{r.token}</Badge>
                    </td>
                    <td>
                      <AddressChip address={r.address} href={celoscanAddress(r.address)} />
                      <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400" title={VERIFY_REMINDER}>
                        Verify with the recipient before paying
                      </p>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {r.external ? <Badge tone="green">external</Badge> : <Badge tone="gray">team / test</Badge>}
                        {r.consentToBeNamed && <Badge tone="blue">may be named</Badge>}
                        {r.fundedByTeam && <Badge tone="red">funded by team</Badge>}
                      </div>
                    </td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Link href={`/obligations?new=1&recipient=${r.id}`} className="btn btn-sm" title={`New obligation for ${r.name}`}>
                          <Icon name="send" className="h-3.5 w-3.5" /> Pay
                        </Link>
                        <button className="btn btn-sm" onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`}>
                          <Icon name="edit" className="h-3.5 w-3.5" /> Edit
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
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
  const addr = f.address.trim();
  const addrBad = addr.length > 0 && !ADDRESS.test(addr);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { ...f, country: f.country.trim().toUpperCase(), name: f.name.trim(), address: addr };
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
    <Dialog title={initial ? `Edit ${initial.name}` : "New recipient"} onClose={onCancel} persistent>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="label sm:col-span-2">
            Name
            <input className="input mt-1" value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={80} autoFocus placeholder="Full name or company" />
          </label>
          <label className="label">
            Country
            <input className="input mt-1 uppercase" value={f.country} onChange={(e) => set("country", e.target.value)} required maxLength={2} placeholder="NG" />
            <span className="help">2-letter ISO code</span>
          </label>
          <label className="label sm:col-span-3">
            Paid in
            <select className="input mt-1" value={f.token} onChange={(e) => set("token", e.target.value)}>
              {TOKEN_SYMBOLS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="label sm:col-span-3">
            Wallet address on Celo
            <input
              className={`input mt-1 font-mono ${addrBad ? "border-red-400 focus:border-red-500 focus:ring-red-500/30" : ""}`}
              value={f.address}
              onChange={(e) => set("address", e.target.value)}
              required
              placeholder="0x…"
              spellCheck={false}
              aria-invalid={addrBad}
            />
            {addrBad && <span className="help text-red-600 dark:text-red-400">A Celo address is 0x followed by 40 hex characters.</span>}
            <span className="help text-amber-700 dark:text-amber-400">⚠ {VERIFY_REMINDER}</span>
            {initial && addr !== initial.address && (
              <span className="help text-red-600 dark:text-red-400">
                Address change: recorded as RECIPIENT_ADDRESS_CHANGED with the old and new address. Refused while a payout is approved or executing.
              </span>
            )}
          </label>
        </div>
        <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
          <legend className="px-1 text-xs font-medium text-slate-500">About this recipient</legend>
          <Check label="External (independent, not the team)" v={f.external} on={(v) => set("external", v)} />
          <Check label="Consents to be named publicly" v={f.consentToBeNamed} on={(v) => set("consentToBeNamed", v)} />
          <Check label="Wallet funded by the team" v={f.fundedByTeam} on={(v) => set("fundedByTeam", v)} />
        </fieldset>
        <ErrorBox error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn-primary" disabled={busy || addrBad}>
            {busy ? "Saving…" : initial ? "Save changes" : "Add recipient"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function Check({ label, v, on }: { label: string; v: boolean; on: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" className="h-4 w-4 rounded accent-indigo-600" checked={v} onChange={(e) => on(e.target.checked)} />
      {label}
    </label>
  );
}
