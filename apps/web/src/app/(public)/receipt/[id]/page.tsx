"use client";
import { useEffect, useState } from "react";
import { TxLink } from "@/components/public";
import { CopyButton } from "@/components/ui";
import { formatBase, formatIct, formatRateWad } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { sbx, type SandboxPayout } from "@/lib/sandbox";

type Receipt = SandboxPayout & { wallet: string; sessionGrantTx: string | null; explorer: string };

export default function ReceiptPage({ params }: { params: { id: string } }) {
  const { t } = useI18n();
  const [r, setR] = useState<Receipt | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    sbx<Receipt>(`/sandbox/receipts/${encodeURIComponent(params.id)}`).then(setR, () => setErr(t("receipt.notFound")));
  }, [params.id, t]);
  if (err) return <p className="text-sm text-red-600">{err}</p>;
  if (!r) return <p className="muted text-sm">{t("common.loading")}</p>;
  const row = (k: string, v: React.ReactNode) => (
    <div className="grid grid-cols-[9rem_1fr] gap-2 py-2 text-sm">
      <dt className="muted">{k}</dt>
      <dd className="min-w-0 break-all">{v}</dd>
    </div>
  );
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("receipt.title")}</h1>
        <CopyButton text={typeof window === "undefined" ? "" : window.location.href} label={t("receipt.share")} />
      </div>
      <p className="muted text-xs">{t("receipt.note")}</p>
      <dl className="card divide-y divide-slate-100 dark:divide-slate-800">
        {row("Status", <strong>{r.status}</strong>)}
        {row(t("s5.gets"), `${formatBase(r.buyAmount, 6)} tNGN → ${r.recipient}`)}
        {row(t("s5.pays"), `${formatBase(r.sellAmount, 6)} tUSDT`)}
        {row(t("s5.rate"), `${formatRateWad(r.rateWad)} tNGN/tUSDT · ${t("s5.ref")} ${formatRateWad(r.referenceRateWad)}`)}
        {row(t("receipt.from"), <TxLink href={`${r.explorer}/address/${r.wallet}`}>{r.wallet}</TxLink>)}
        {row(t("receipt.grant"), r.sessionGrantTx ? <TxLink href={`${r.explorer}/tx/${r.sessionGrantTx}`}>{r.sessionGrantTx}</TxLink> : "—")}
        {row(t("s5.swapTx"), <TxLink href={r.swapTxUrl}>{r.swapTx ?? "—"}</TxLink>)}
        {row(t("s5.payTx"), <TxLink href={r.payTxUrl}>{r.payTx ?? "—"}</TxLink>)}
        {row(t("s5.tag"), <code>{r.tagCodes.join(",") || "—"}</code>)}
        {row("", r.paidAt ? formatIct(r.paidAt) : formatIct(r.createdAt))}
      </dl>
    </div>
  );
}
