"use client";
// One wallet payment: amounts, parties, the onchain record, its actions and its audit trail.
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { PaymentActions, PaymentStatus, PaymentTimeline, paymentAmount, usePaymentRunner } from "@/components/payments";
import { CopyButton, EmptyState, ErrorBox, PageTitle, Skeleton, useLoad } from "@/components/ui";
import { WalletRequirement } from "@/components/wallet";
import type { AuditEvent, WalletPayment } from "@/lib/api";
import { auditBy, formatIct, formatUtc } from "@/lib/format";

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:gap-4">
      <dt className="w-40 shrink-0 text-sm text-slate-500">{k}</dt>
      <dd className="min-w-0 flex-1 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

export default function PaymentDetailsPage() {
  const params = useParams<{ id: string }>();
  const id = /^\d+$/.test(params.id) ? Number(params.id) : null;
  const loaded = useLoad<WalletPayment>(id === null ? null : `/payments/${id}`);
  const audit = useLoad<{ items: AuditEvent[] }>(id === null ? null : `/audit?refType=WalletPayment&refId=${id}&limit=50`);
  const [p, setP] = useState<WalletPayment | null>(null);

  useEffect(() => {
    if (loaded.data) setP(loaded.data);
  }, [loaded.data]);
  const reloadAudit = audit.reload;
  const onUpdate = useCallback(
    (x: WalletPayment) => {
      setP(x);
      void reloadAudit();
    },
    [reloadAudit],
  );
  const runner = usePaymentRunner(onUpdate);

  if (id === null || loaded.error?.includes("not found")) {
    return (
      <div className="card">
        <EmptyState icon="search" title="Payment not found" action={<Link href="/payments" className="btn-primary">Back to payments</Link>}>
          There is no payment with this number.
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Link href="/payments" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900">
        <Icon name="chevron" className="h-4 w-4 rotate-180" /> Payments
      </Link>
      <PageTitle title={`Payment #${id}`} subtitle={p ? `Created ${formatIct(p.createdAt)}` : undefined}>
        {p && <PaymentStatus p={p} />}
      </PageTitle>
      <ErrorBox error={loaded.error} />
      {!p ? (
        <div className="card">
          <Skeleton rows={6} />
        </div>
      ) : (
        <>
          {(p.status === "AWAITING_SIGNATURE" || p.status === "PROCESSING") && <WalletRequirement />}
          <div className="grid gap-6 xl:grid-cols-3">
            <section className="card-flush xl:col-span-2">
              <div className="card-header">
                <div>
                  <p className="num text-2xl font-semibold text-slate-900">{paymentAmount(p)}</p>
                  <p className="text-sm text-slate-500">to {p.recipient?.name ?? "an unsaved address"}</p>
                </div>
                <PaymentTimeline p={p} />
              </div>
              <dl className="divide-y divide-slate-100">
                <Row k="Recipient">{p.recipient ? <Link className="link" href="/recipients">{p.recipient.name}</Link> : "Not a saved recipient"}</Row>
                <Row k="Recipient address">
                  <span className="mono flex items-center gap-1 break-all">
                    {p.toAddress}
                    <CopyButton text={p.toAddress} label="" />
                  </span>
                </Row>
                <Row k="Amount">
                  <span className="num">{paymentAmount(p)}</span> <span className="text-xs text-slate-400">({p.amount} base units)</span>
                </Row>
                <Row k="Network">Celo Mainnet</Row>
                {p.memo && <Row k="Description">{p.memo}</Row>}
                <Row k="Paid from">{p.fromAddress ? <span className="mono break-all">{p.fromAddress}</span> : <span className="text-slate-400">Not signed yet</span>}</Row>
                <Row k="Transaction">
                  {p.txHash ? (
                    <span className="mono flex items-center gap-1 break-all">
                      {p.txHash}
                      <CopyButton text={p.txHash} label="" />
                    </span>
                  ) : (
                    <span className="text-slate-400">Not sent</span>
                  )}
                </Row>
                {p.status === "CONFIRMED" && (
                  <Row k="Verification">
                    Receipt mined and the exact transfer found{p.confirmedAt ? ` · ${formatIct(p.confirmedAt)}` : ""}. Attribution tag: {p.tagVerified ? `verified (${p.tagCodes.join(", ")})` : "not found"}.
                  </Row>
                )}
                {p.error && (
                  <Row k={p.status === "REJECTED" ? "Reason" : "Error"}>
                    <span className={p.status === "FAILED" ? "text-red-700" : ""}>{p.error}</span>
                  </Row>
                )}
                {p.policyNotes.length > 0 && (
                  <Row k="Held by policy">
                    <ul className="space-y-1">
                      {p.policyNotes.map((n) => (
                        <li key={n} className="flex gap-1.5 text-amber-800">
                          <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          {n}
                        </li>
                      ))}
                    </ul>
                  </Row>
                )}
              </dl>
              <div className="border-t border-slate-100 px-5 py-4">
                <PaymentActions p={p} runner={runner} onUpdate={onUpdate} />
              </div>
            </section>

            <section className="card">
              <h2 className="section-title">Activity</h2>
              <p className="mt-0.5 text-xs text-slate-500">From the audit log.</p>
              {audit.error && <p className="mt-2 text-xs text-red-600">{audit.error}</p>}
              {!audit.data ? (
                <div className="mt-3">
                  <Skeleton rows={3} />
                </div>
              ) : audit.data.items.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No events yet.</p>
              ) : (
                <ol className="mt-4 space-y-4 border-l border-slate-200 pl-4">
                  {[...audit.data.items].reverse().map((e) => (
                    <li key={e.id} className="relative">
                      <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-brand-500 ring-4 ring-white" />
                      <p className="text-sm font-medium text-slate-900">{e.action.replace(/^WALLET_PAYMENT_/, "").replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}</p>
                      <p className="text-xs text-slate-500" title={formatUtc(e.ts)}>
                        {formatIct(e.ts)} · by {auditBy(e)}
                      </p>
                      {e.txHash && (
                        <a className="link mono text-xs" href={`https://celoscan.io/tx/${e.txHash}`} target="_blank" rel="noreferrer">
                          {e.txHash.slice(0, 10)}…
                        </a>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
