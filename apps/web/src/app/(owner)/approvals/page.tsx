"use client";
import { fromBase, toBase } from "@payladder/core";
import { useCallback, useEffect, useState } from "react";
import { PaymentActions, PaymentStatus, paymentAmount, usePaymentRunner } from "@/components/payments";
import { useApi } from "@/components/auth";
import { Icon } from "@/components/icons";
import { AddressChip, Dialog, EmptyState, ErrorBox, errorText, Meter, PageTitle, Skeleton, useLoad, useNow, useToast, When } from "@/components/ui";
import type { Approval, WalletPayment } from "@/lib/api";
import { celoscanAddress, formatBase, formatIct, formatRateWad, formatUsdt } from "@/lib/format";
import { percentOf, relative } from "@/lib/ux";

const DECIMAL = /^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/;

export default function ApprovalsPage() {
  const { data, error, reload } = useLoad<{ items: Approval[] }>("/approvals");
  const n = (data?.items.length ?? 0);
  return (
    <div className="space-y-8">
      <PageTitle title="Approvals" subtitle="Everything that waits for your decision: wallet payments a policy flagged, and agent payouts with a price preview.">
        <button className="btn" onClick={() => void reload()}>
          <Icon name="refresh" className="h-4 w-4" /> Refresh
        </button>
      </PageTitle>

      <WalletPaymentApprovals />

      <section>
        <h2 className="section-title">Agent payouts {n > 0 && <span className="font-normal text-slate-500">({n})</span>}</h2>
        <p className="mb-4 mt-0.5 text-sm text-slate-500">
          Each payout below has an indicative price. Approving sets the most it may cost in USD₮. <strong className="text-slate-700">The firm price is fetched at execution and must be ≤ your max.</strong>
        </p>
        <ErrorBox error={error} />
        {!data && !error && (
          <div className="card">
            <Skeleton rows={4} />
          </div>
        )}
        {data?.items.length === 0 && (
          <div className="card">
            <EmptyState icon="checkCircle" title="No agent payouts awaiting approval">
              A payout appears here once its conversion window opens (24 h before it is due) and the agent has fetched a price.
            </EmptyState>
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          {data?.items.map((a) => <ApprovalCard key={a.id} a={a} onDone={reload} />)}
        </div>
      </section>
    </div>
  );
}

/** Wallet payments stopped by a policy (PENDING_APPROVAL), approved or rejected here. */
function WalletPaymentApprovals() {
  const list = useLoad<{ items: WalletPayment[] }>("/payments");
  const [items, setItems] = useState<WalletPayment[] | null>(null);
  useEffect(() => {
    if (list.data) setItems(list.data.items);
  }, [list.data]);
  const onUpdate = useCallback((p: WalletPayment) => setItems((xs) => (xs ?? []).map((x) => (x.id === p.id ? p : x))), []);
  const runner = usePaymentRunner(onUpdate);
  // Keep a payment visible after approval so its "Sign in wallet" button is right there.
  const [seen] = useState(() => new Set<number>());
  const shown = (items ?? []).filter((p) => {
    if (p.status === "PENDING_APPROVAL") seen.add(p.id);
    return seen.has(p.id);
  });
  return (
    <section>
      <h2 className="section-title">Wallet payments {shown.filter((p) => p.status === "PENDING_APPROVAL").length > 0 && <span className="font-normal text-slate-500">({shown.filter((p) => p.status === "PENDING_APPROVAL").length})</span>}</h2>
      <p className="mb-4 mt-0.5 text-sm text-slate-500">Payments above a limit or to a token without a USD₮ limit. Approving does not send anything: you still sign each one in your wallet.</p>
      <ErrorBox error={list.error} />
      {items === null && !list.error ? (
        <div className="card">
          <Skeleton rows={2} />
        </div>
      ) : shown.length === 0 ? (
        <div className="card">
          <EmptyState icon="checkCircle" title="No wallet payments awaiting approval">
            Payments within your policies go straight to signing.
          </EmptyState>
        </div>
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {shown.map((p) => (
            <li key={p.id} className="card">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="num text-lg font-semibold">{paymentAmount(p)}</p>
                  <p className="text-sm text-slate-600">
                    #{p.id} · to {p.recipient?.name ?? "an unsaved address"} · {formatIct(p.createdAt)}
                  </p>
                  <p className="mono mt-0.5 break-all text-slate-500">{p.toAddress}</p>
                </div>
                <PaymentStatus p={p} />
              </div>
              {p.memo && <p className="mt-2 text-sm text-slate-600">{p.memo}</p>}
              {p.policyNotes.length > 0 && (
                <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {p.policyNotes.map((nt) => (
                    <li key={nt} className="flex gap-1.5">
                      <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {nt}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4">
                <PaymentActions p={p} runner={runner} onUpdate={onUpdate} compact />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ApprovalCard({ a, onDone }: { a: Approval; onDone: () => Promise<void> }) {
  const { call } = useApi();
  const toast = useToast();
  const now = useNow(30_000);
  const [max, setMax] = useState(a.suggestedMaxUsdt ? fromBase(BigInt(a.suggestedMaxUsdt), 6) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);
  const p = a.preview;

  // How much of the ceiling the preview uses, and how much room the typed max leaves (bigint).
  const maxBase = DECIMAL.test(max.trim()) ? toBase(max.trim(), 6) : null;
  const usedPct = p ? percentOf(p.takerPays, a.maxUsdt) : null;
  const overCeiling = maxBase !== null && maxBase > BigInt(a.maxUsdt);
  const belowPreview = maxBase !== null && p !== null && maxBase < BigInt(p.takerPays);

  async function act(kind: "approve" | "reject") {
    setError(null);
    if (kind === "approve" && !DECIMAL.test(max.trim())) {
      setError("Max must be a USD₮ amount like 17.50 (up to 6 decimals).");
      return;
    }
    setBusy(kind);
    try {
      await call(`/obligations/${a.id}/${kind}`, { method: "POST", body: kind === "approve" ? { approvedMaxUsdt: max.trim() } : {} });
      setConfirmReject(false);
      toast(
        kind === "approve"
          ? `Approved #${a.id}: ${a.recipient.name} will be paid if the firm price is ≤ ${max.trim()} USD₮.`
          : `Rejected #${a.id}. ${a.recipient.name} will not be paid for it.`,
      );
      await onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-lg font-semibold">{a.recipient.name}</p>
          <p className="muted text-xs">
            #{a.id} · <AddressChip address={a.recipient.address} href={celoscanAddress(a.recipient.address)} />
          </p>
        </div>
        <div className="text-right text-sm">
          <p className="muted text-xs">due {relative(Date.parse(a.dueAt), now)}</p>
          <When iso={a.dueAt} />
        </div>
      </div>

      <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-950/60">
        <p className="muted text-xs">Recipient gets</p>
        <p className="text-2xl font-semibold tracking-tight">
          {formatBase(a.amountLocal, a.decimals)} <span className="muted text-base font-normal">{a.token}</span>
        </p>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
          <dt className="muted">Preview cost</dt>
          <dd className="text-right font-medium tabular-nums">{p ? `${formatUsdt(p.takerPays)} USD₮` : "—"}</dd>
          <dt className="muted">of which fee</dt>
          <dd className="text-right tabular-nums">{p ? `${formatUsdt(p.feeAmount)} USD₮` : "—"}</dd>
          <dt className="muted">Rate (all-in)</dt>
          <dd className="text-right tabular-nums">{p ? `${formatRateWad(p.rateWad)} ${a.token} / USD₮` : "—"}</dd>
          <dt className="muted">Obligation ceiling</dt>
          <dd className="text-right tabular-nums">{formatUsdt(a.maxUsdt)} USD₮</dd>
        </dl>
        {usedPct !== null && (
          <div className="mt-3 space-y-1">
            <Meter pct={usedPct} label="Preview cost as a share of the ceiling" neutral />
            <p className="muted text-xs">Preview uses {usedPct}% of the ceiling.</p>
          </div>
        )}
        {p && <p className="muted mt-2 text-xs">Price fetched {formatIct(p.at)}. Indicative, not a firm quote.</p>}
      </div>

      <div>
        <label className="label" htmlFor={`max-${a.id}`}>
          Your max USD₮ cost
        </label>
        <div className="mt-1 flex gap-2">
          <div className="relative flex-1">
            <input id={`max-${a.id}`} className="input pr-16" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} aria-label="Approved max USD₮" />
            <span className="muted pointer-events-none absolute right-3 top-2 text-sm">USD₮</span>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {a.suggestedMaxUsdt && (
            <button type="button" className="chip border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" onClick={() => setMax(fromBase(BigInt(a.suggestedMaxUsdt!), 6))}>
              Suggested {formatUsdt(a.suggestedMaxUsdt)}
            </button>
          )}
          <button type="button" className="chip border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" onClick={() => setMax(fromBase(BigInt(a.maxUsdt), 6))}>
            Ceiling {formatUsdt(a.maxUsdt)}
          </button>
        </div>
        <span className="help">Suggested = preview + tolerance. Cannot exceed the obligation ceiling.</span>
        {overCeiling && <span className="help text-red-600 dark:text-red-400">Above the ceiling of {formatUsdt(a.maxUsdt)} USD₮: the server will refuse it.</span>}
        {belowPreview && <span className="help text-amber-700 dark:text-amber-400">Below the preview cost: the payout will likely wait until the price drops under your max.</span>}
      </div>
      <p className="text-xs">The firm price is fetched at execution and must be ≤ your max.</p>
      <ErrorBox error={error} />
      <div className="flex gap-2">
        <button className="btn-primary flex-1" disabled={busy !== null || overCeiling} onClick={() => act("approve")}>
          <Icon name="check" className="h-4 w-4" />
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
        <button className="btn-danger" disabled={busy !== null} onClick={() => setConfirmReject(true)}>
          Reject
        </button>
      </div>
      {confirmReject && (
        <Dialog
          title={`Reject payout #${a.id}?`}
          onClose={() => setConfirmReject(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmReject(false)} disabled={busy !== null}>
                Keep it
              </button>
              <button className="btn-danger" onClick={() => void act("reject")} disabled={busy !== null}>
                {busy === "reject" ? "Rejecting…" : "Yes, reject and cancel"}
              </button>
            </>
          }
        >
          <p>
            {a.recipient.name} will <strong>not</strong> be paid {formatBase(a.amountLocal, a.decimals)} {a.token} for this obligation. It is cancelled and recorded in the audit log.
          </p>
        </Dialog>
      )}
    </div>
  );
}
