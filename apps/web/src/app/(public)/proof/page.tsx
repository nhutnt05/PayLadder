"use client";
import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { TxLink } from "@/components/public";
import { formatIct } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { sbx } from "@/lib/sandbox";

interface ProofRow {
  id: number;
  at: string;
  txHash: string;
  txUrl: string;
  tagVerified: boolean;
  tagCodes: string[];
  recipient: string;
  independent: boolean;
  country: string;
  token: string;
  amountLocal: string;
  paidUsdt: string;
  rateLocalPerUsdt: string | null;
  feeBps: string | null;
}

export default function ProofPage() {
  const { t } = useI18n();
  const [rows, setRows] = useState<ProofRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    sbx<{ payouts: ProofRow[] }>("/public/proof").then((r) => setRows(r.payouts), (e: Error) => setErr(e.message));
  }, []);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">{t("proof.title")}</h1>
      <p className="muted text-sm">{t("proof.subtitle")}</p>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {rows === null && !err && <p className="muted text-sm">{t("common.loading")}</p>}
      {rows && rows.length === 0 && (
        <div className="card flex items-center gap-3 text-sm">
          <Icon name="info" className="h-5 w-5 shrink-0 text-slate-400" /> {t("proof.empty")}
        </div>
      )}
      {rows && rows.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="table">
            <thead>
              <tr>
                <th>{t("proof.when")}</th>
                <th>{t("proof.to")}</th>
                <th>{t("proof.amount")}</th>
                <th>{t("proof.rate")}</th>
                <th>{t("proof.fee")}</th>
                <th>{t("proof.tag")}</th>
                <th>Tx</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{formatIct(r.at)}</td>
                  <td>
                    {r.recipient} <span className="muted text-xs">({r.country})</span>
                  </td>
                  <td className="whitespace-nowrap tabular-nums">
                    {r.amountLocal} {r.token}
                    <div className="muted text-xs">{r.paidUsdt} USD₮</div>
                  </td>
                  <td className="tabular-nums">{r.rateLocalPerUsdt ?? "—"}</td>
                  <td className="tabular-nums">{r.feeBps !== null ? `${r.feeBps} bps` : "—"}</td>
                  <td>
                    <span className={r.tagVerified ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"}>{r.tagVerified ? "✓" : "✗"}</span>{" "}
                    <code className="text-xs">{r.tagCodes.join(",") || "—"}</code>
                  </td>
                  <td>
                    <TxLink href={r.txUrl}>{`${r.txHash.slice(0, 10)}…`}</TxLink>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
