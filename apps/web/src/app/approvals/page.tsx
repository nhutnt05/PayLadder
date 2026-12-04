"use client";
import { fromBase } from "@payladder/core";
import { useState } from "react";
import { useApi } from "@/components/auth";
import { ErrorBox, errorText, PageTitle, useLoad, When } from "@/components/ui";
import type { Approval } from "@/lib/api";
import { formatBase, formatIct, formatRateWad, formatUsdt, shortAddress } from "@/lib/format";

const DECIMAL = /^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/;

export default function ApprovalsPage() {
  const { data, error, reload } = useLoad<{ items: Approval[] }>("/approvals");
  return (
    <>
      <PageTitle title="Approvals">
        <button className="btn" onClick={() => void reload()}>
          Refresh
        </button>
      </PageTitle>
      <p className="muted mb-4 text-sm">
        Each payout below has an indicative preview. Approving sets the most it may cost in USD₮.{" "}
        <strong className="text-slate-700 dark:text-slate-200">The firm price is fetched at execution and must be ≤ your max.</strong>
      </p>
      <ErrorBox error={error} />
      {data?.items.length === 0 && <div className="card muted text-center text-sm">
          Nothing awaiting approval. A payout appears here once its conversion window opens (24 h before it is due) and the agent has fetched a price.
        </div>}
      <div className="grid gap-4 lg:grid-cols-2">
        {data?.items.map((a) => <ApprovalCard key={a.id} a={a} onDone={reload} />)}
      </div>
    </>
  );
}

function ApprovalCard({ a, onDone }: { a: Approval; onDone: () => Promise<void> }) {
  const { call } = useApi();
  const [max, setMax] = useState(a.suggestedMaxUsdt ? fromBase(BigInt(a.suggestedMaxUsdt), 6) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const p = a.preview;

  async function act(kind: "approve" | "reject") {
    setError(null);
    if (kind === "approve" && !DECIMAL.test(max.trim())) {
      setError("Max must be a USD₮ amount like 17.50 (up to 6 decimals).");
      return;
    }
    if (kind === "reject" && !confirm(`Reject and cancel payout #${a.id} to ${a.recipient.name}?`)) return;
    setBusy(kind);
    try {
      await call(`/obligations/${a.id}/${kind}`, { method: "POST", body: kind === "approve" ? { approvedMaxUsdt: max.trim() } : {} });
      await onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">
            #{a.id} · {a.recipient.name}
          </p>
          <p className="muted mono">{shortAddress(a.recipient.address)}</p>
        </div>
        <div className="text-right text-sm">
          <p className="muted text-xs">due</p>
          <When iso={a.dueAt} />
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <dt className="muted">Recipient gets</dt>
        <dd className="text-right font-semibold">
          {formatBase(a.amountLocal, a.decimals)} {a.token}
        </dd>
        <dt className="muted">Preview cost</dt>
        <dd className="text-right">{p ? `${formatUsdt(p.takerPays)} USD₮` : "—"}</dd>
        <dt className="muted">of which fee</dt>
        <dd className="text-right">{p ? `${formatUsdt(p.feeAmount)} USD₮` : "—"}</dd>
        <dt className="muted">Rate (all-in)</dt>
        <dd className="text-right">{p ? `${formatRateWad(p.rateWad)} ${a.token} per USD₮` : "—"}</dd>
        <dt className="muted">Obligation ceiling</dt>
        <dd className="text-right">{formatUsdt(a.maxUsdt)} USD₮</dd>
      </dl>
      {p && <p className="muted text-xs">Preview fetched {formatIct(p.at)} (indicative, not a firm quote).</p>}

      <label className="block text-sm">
        Your max USD₮ cost
        <div className="mt-1 flex gap-2">
          <input className="input" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} aria-label="Approved max USD₮" />
          <span className="self-center text-sm">USD₮</span>
        </div>
        <span className="muted mt-1 block text-xs">
          Suggested: preview + tolerance{a.suggestedMaxUsdt ? ` = ${formatUsdt(a.suggestedMaxUsdt)} USD₮` : ""}. Cannot exceed {formatUsdt(a.maxUsdt)} USD₮.
        </span>
      </label>
      <p className="text-xs">The firm price is fetched at execution and must be ≤ your max.</p>
      <ErrorBox error={error} />
      <div className="flex gap-2">
        <button className="btn-primary flex-1" disabled={busy !== null} onClick={() => act("approve")}>
          {busy === "approve" ? "Approving…" : "Approve"}
        </button>
        <button className="btn-danger" disabled={busy !== null} onClick={() => act("reject")}>
          {busy === "reject" ? "Rejecting…" : "Reject"}
        </button>
      </div>
    </div>
  );
}
