"use client";
// Payment policies: the rules the server enforces before any payment can be signed or any payout run.
// Everything here is stored by PUT /api/v1/settings and applied server-side (apps/server payments/policy.ts,
// engine/scheduler.ts); the browser only edits them.
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useApi } from "@/components/auth";
import { Icon } from "@/components/icons";
import { Badge, Dialog, ErrorBox, errorText, PageTitle, Skeleton, useLoad, useToast } from "@/components/ui";
import type { Recipient, Settings, Status } from "@/lib/api";
import { formatBase, shortAddress } from "@/lib/format";

interface Form {
  mode: Settings["mode"];
  perPayoutMaxUsdt: string;
  dailyLimitEnabled: boolean;
  dailyLimitUsdt: string;
  allowlistOnly: boolean;
  maxDeviationBps: string;
  approveToleranceBps: string;
  leadTimeMin: string;
  safetyMarginMin: string;
}

const fromSettings = (s: Settings): Form => ({
  mode: s.mode,
  perPayoutMaxUsdt: s.perPayoutMaxUsdtDecimal,
  dailyLimitEnabled: s.dailyLimitEnabled,
  dailyLimitUsdt: s.dailyLimitUsdtDecimal,
  allowlistOnly: s.allowlistOnly,
  maxDeviationBps: String(s.maxDeviationBps),
  approveToleranceBps: String(s.approveToleranceBps),
  leadTimeMin: String(s.leadTimeMin),
  safetyMarginMin: String(s.safetyMarginMin),
});

const DECIMAL6 = /^\d+(\.\d{1,6})?$/;
const INT = /^\d+$/;

function validate(f: Form): Partial<Record<keyof Form, string>> {
  const e: Partial<Record<keyof Form, string>> = {};
  if (!DECIMAL6.test(f.perPayoutMaxUsdt) || /^0+(\.0+)?$/.test(f.perPayoutMaxUsdt)) e.perPayoutMaxUsdt = "A positive USD₮ amount with at most 6 decimals.";
  if (f.dailyLimitEnabled && (!DECIMAL6.test(f.dailyLimitUsdt) || /^0+(\.0+)?$/.test(f.dailyLimitUsdt))) e.dailyLimitUsdt = "A positive USD₮ amount with at most 6 decimals.";
  const int = (k: keyof Form, min: number, max: number) => {
    const v = f[k] as string;
    if (!INT.test(v) || Number(v) < min || Number(v) > max) e[k] = `A whole number from ${min} to ${max}.`;
  };
  int("maxDeviationBps", 0, 10_000);
  int("approveToleranceBps", 0, 10_000);
  int("leadTimeMin", 10, 10_080);
  int("safetyMarginMin", 0, 10_080);
  if (!e.leadTimeMin && !e.safetyMarginMin && Number(f.safetyMarginMin) >= Number(f.leadTimeMin)) e.safetyMarginMin = "Must be less than the lead time.";
  return e;
}

const body = (f: Form, paused: boolean) => ({
  mode: f.mode,
  perPayoutMaxUsdt: f.perPayoutMaxUsdt,
  dailyLimitEnabled: f.dailyLimitEnabled,
  // A disabled limit keeps its stored amount unless the field still holds a valid positive one.
  ...(DECIMAL6.test(f.dailyLimitUsdt) && !/^0+(\.0+)?$/.test(f.dailyLimitUsdt) ? { dailyLimitUsdt: f.dailyLimitUsdt } : {}),
  allowlistOnly: f.allowlistOnly,
  maxDeviationBps: Number(f.maxDeviationBps),
  approveToleranceBps: Number(f.approveToleranceBps),
  leadTimeMin: Number(f.leadTimeMin),
  safetyMarginMin: Number(f.safetyMarginMin),
  paused,
});

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

function PolicyRow({ title, detail, control, children }: { title: string; detail: string; control: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="max-w-xl">
        <p className="font-medium text-slate-900">{title}</p>
        <p className="mt-0.5 text-sm text-slate-500">{detail}</p>
        {children}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

export default function PoliciesPage() {
  const { call } = useApi();
  const toast = useToast();
  const settings = useLoad<Settings>("/settings");
  const status = useLoad<Status>("/status");
  const recipients = useLoad<{ items: Recipient[] }>("/recipients");
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmPause, setConfirmPause] = useState(false);
  const [pausing, setPausing] = useState(false);

  useEffect(() => {
    if (settings.data) setForm(fromSettings(settings.data));
  }, [settings.data]);

  const errors = useMemo(() => (form ? validate(form) : {}), [form]);
  const dirty = form && settings.data ? JSON.stringify(form) !== JSON.stringify(fromSettings(settings.data)) : false;
  const s = settings.data;

  async function save() {
    if (!form || !s || Object.keys(errors).length || saving) return;
    setSaving(true);
    setError(null);
    try {
      await call<Settings>("/settings", { method: "PUT", body: body(form, s.paused) });
      await settings.reload();
      toast("Policies saved. They apply to the next payment and the next agent run.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function setPaused(paused: boolean) {
    if (!s) return;
    setPausing(true);
    setError(null);
    try {
      // Pause/resume keeps the saved policies; unsaved edits on this page stay in the form.
      await call<Settings>("/settings", { method: "PUT", body: body(fromSettings(s), paused) });
      await settings.reload();
      setConfirmPause(false);
      toast(paused ? "All payments paused." : "Payments resumed.", paused ? "indigo" : "green");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPausing(false);
    }
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const caps = status.data?.session?.caps ?? [];

  return (
    <div className="space-y-6">
      <PageTitle title="Policies" subtitle="Rules checked by the server before a payment can be signed and before the agent pays anyone. Changes are recorded in the audit log." />
      <ErrorBox error={settings.error ?? error} />

      {!s || !form ? (
        <div className="card">
          <Skeleton rows={6} />
        </div>
      ) : (
        <>
          {/* Kill switch */}
          <section className={`card flex flex-wrap items-center justify-between gap-4 ${s.paused ? "border-amber-300 bg-amber-50" : ""}`}>
            <div className="flex items-start gap-3">
              <span className={`mt-0.5 flex h-9 w-9 items-center justify-center rounded-lg ${s.paused ? "bg-amber-100 text-amber-700" : "bg-emerald-50 text-emerald-600"}`}>
                <Icon name={s.paused ? "pause" : "shield"} className="h-5 w-5" />
              </span>
              <div>
                <p className="font-semibold text-slate-900">{s.paused ? "All payments are paused" : "Payments are active"}</p>
                <p className="text-sm text-slate-600">
                  {s.paused ? "New wallet payments are refused and the agent prepares and sends nothing until you resume." : "Pausing stops new wallet payments and every agent payout at once. Transactions already broadcast cannot be stopped."}
                </p>
              </div>
            </div>
            {s.paused ? (
              <button className="btn-primary" disabled={pausing} onClick={() => void setPaused(false)}>
                <Icon name="play" className="h-4 w-4" /> {pausing ? "Resuming…" : "Resume payments"}
              </button>
            ) : (
              <button className="btn-danger" disabled={pausing} onClick={() => setConfirmPause(true)}>
                <Icon name="pause" className="h-4 w-4" /> Pause all payments
              </button>
            )}
          </section>

          <div className="grid gap-6 xl:grid-cols-3">
            <section className="card xl:col-span-2">
              <div className="flex items-center justify-between">
                <h2 className="section-title">Spending rules</h2>
                {dirty && <Badge tone="amber">Unsaved changes</Badge>}
              </div>
              <div className="mt-1 divide-y divide-slate-100">
                <PolicyRow
                  title="Maximum per payment"
                  detail="USD₮ payments above this need an explicit approval before they can be signed. The agent never pays more than this for one payout."
                  control={
                    <div className="w-44">
                      <div className="relative">
                        <input className={`input num pr-14 ${errors.perPayoutMaxUsdt ? "input-error" : ""}`} inputMode="decimal" value={form.perPayoutMaxUsdt} onChange={(e) => set("perPayoutMaxUsdt", e.target.value.trim())} aria-label="Maximum per payment in USD₮" />
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-400">USD₮</span>
                      </div>
                      {errors.perPayoutMaxUsdt && <span className="field-error">{errors.perPayoutMaxUsdt}</span>}
                    </div>
                  }
                />
                <PolicyRow
                  title="Daily spending limit"
                  detail="Total USD₮ sent from wallet payments per UTC day (processing and confirmed). A payment that would go over it needs your approval."
                  control={<Switch checked={form.dailyLimitEnabled} onChange={(v) => set("dailyLimitEnabled", v)} label="Daily spending limit" />}
                >
                  {form.dailyLimitEnabled && (
                    <div className="mt-3 w-44">
                      <div className="relative">
                        <input className={`input num pr-14 ${errors.dailyLimitUsdt ? "input-error" : ""}`} inputMode="decimal" value={form.dailyLimitUsdt} onChange={(e) => set("dailyLimitUsdt", e.target.value.trim())} aria-label="Daily limit in USD₮" />
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-400">USD₮</span>
                      </div>
                      {errors.dailyLimitUsdt && <span className="field-error">{errors.dailyLimitUsdt}</span>}
                    </div>
                  )}
                </PolicyRow>
                <PolicyRow
                  title="Recipient allowlist"
                  detail="Only addresses saved on the Recipients page can be paid. Payments to any other address are refused."
                  control={<Switch checked={form.allowlistOnly} onChange={(v) => set("allowlistOnly", v)} label="Recipient allowlist" />}
                />
                <PolicyRow
                  title="Agent approval mode"
                  detail={form.mode === "APPROVE" ? "You approve every agent payout after seeing its price preview." : "The agent approves payouts by itself when the price is within the maximum and the rate check below."}
                  control={
                    <div className="flex rounded-lg bg-slate-100 p-0.5 text-sm" role="radiogroup" aria-label="Agent approval mode">
                      {(["APPROVE", "AUTO"] as const).map((m) => (
                        <button key={m} type="button" role="radio" aria-checked={form.mode === m} onClick={() => set("mode", m)} className={`rounded-md px-3 py-1.5 font-medium ${form.mode === m ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>
                          {m === "APPROVE" ? "I approve" : "Automatic"}
                        </button>
                      ))}
                    </div>
                  }
                />
              </div>

              <details className="mt-2 rounded-lg border border-slate-200 px-4 py-3">
                <summary className="cursor-pointer text-sm font-medium text-slate-700">Advanced agent settings</summary>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  {(
                    [
                      ["maxDeviationBps", "Max rate deviation (bps)", "How far the Textile price may be from the reference rate. 100 bps = 1%."],
                      ["approveToleranceBps", "Approval tolerance (bps)", "How much above your approved price the firm quote may be."],
                      ["leadTimeMin", "Lead time (minutes)", "When the conversion window opens before a due date."],
                      ["safetyMarginMin", "Safety margin (minutes)", "When the window closes before the due date."],
                    ] as const
                  ).map(([k, label, help]) => (
                    <label key={k} className="label">
                      {label}
                      <input className={`input num mt-1 ${errors[k] ? "input-error" : ""}`} inputMode="numeric" value={form[k]} onChange={(e) => set(k, e.target.value.trim())} />
                      {errors[k] ? <span className="field-error">{errors[k]}</span> : <span className="help">{help}</span>}
                    </label>
                  ))}
                </div>
              </details>

              <div className="mt-5 flex justify-end gap-2">
                <button className="btn" disabled={!dirty || saving} onClick={() => setForm(fromSettings(s))}>
                  Discard
                </button>
                <button className="btn-primary" disabled={!dirty || saving || Object.keys(errors).length > 0} onClick={() => void save()}>
                  {saving ? "Saving…" : "Save policies"}
                </button>
              </div>
            </section>

            <div className="space-y-6">
              <section className="card">
                <div className="flex items-center justify-between">
                  <h2 className="section-title">Allowlist</h2>
                  <Badge tone={s.allowlistOnly ? "green" : "amber"}>{s.allowlistOnly ? "Enforced" : "Off"}</Badge>
                </div>
                {recipients.error && <p className="mt-2 text-xs text-red-600">{recipients.error}</p>}
                {!recipients.data ? (
                  <div className="mt-3">
                    <Skeleton rows={2} />
                  </div>
                ) : recipients.data.items.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">No saved recipients yet. With the allowlist on, every payment is refused until you add one.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-slate-100 text-sm">
                    {recipients.data.items.slice(0, 6).map((r) => (
                      <li key={r.id} className="flex items-center justify-between py-2">
                        <span className="truncate">{r.name}</span>
                        <span className="mono text-slate-500">{shortAddress(r.address)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <Link href="/recipients" className="link mt-3 inline-flex items-center gap-1 text-sm">
                  Manage recipients <Icon name="arrow" className="h-3.5 w-3.5" />
                </Link>
              </section>

              <section className="card">
                <h2 className="section-title">Agent wallet limits</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {status.data?.session?.mode === "direct" ? "Direct mode: checked by the server before each agent transaction (no onchain session)." : "Read from the agent's Altana session on Celo. Changed only by granting a new session."}
                </p>
                {status.error && <p className="mt-2 text-xs text-red-600">{status.error}</p>}
                {!status.data ? (
                  <div className="mt-3">
                    <Skeleton rows={2} />
                  </div>
                ) : caps.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">{status.data.sessionError ?? "No agent session is configured."}</p>
                ) : (
                  <ul className="mt-3 space-y-2 text-sm">
                    {caps.map((c, i) => (
                      <li key={i} className="flex items-center justify-between">
                        <span className="text-slate-600">
                          {c.symbol ?? "Token"} per {c.period.toLowerCase()}
                        </span>
                        <span className="num font-medium">{formatBase(c.limit, c.decimals, 6)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </>
      )}

      {confirmPause && (
        <Dialog
          title="Pause all payments?"
          onClose={() => !pausing && setConfirmPause(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmPause(false)} disabled={pausing}>
                Cancel
              </button>
              <button className="btn-danger" onClick={() => void setPaused(true)} disabled={pausing}>
                {pausing ? "Pausing…" : "Pause payments"}
              </button>
            </>
          }
        >
          <p className="text-slate-600">New wallet payments will be refused and the agent will not prepare or send payouts until you resume. Transactions already broadcast are not affected.</p>
        </Dialog>
      )}
    </div>
  );
}
