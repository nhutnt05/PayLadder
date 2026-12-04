"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { TxLink } from "@/components/public";
import { useI18n } from "@/lib/i18n";
import { sbx } from "@/lib/sandbox";

interface Judges {
  project: { name: string; repoUrl: string; videoUrl: string | null };
  agentWallet: { address: string; url: string } | null;
  attributionCode: string | null;
  checks: {
    taggedTransactions: { count: number; latest: string | null };
    erc8004: { registry: string; identitiesOwned: string | null; error: string | null };
  };
  walletMode?: "session" | "direct";
  payouts: { live: number; toIndependentRecipients: number };
  sandbox: { wallets: number; paid: number; refused: number } | null;
}

function Check({ ok, label, children }: { ok: boolean; label: string; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <li className="flex items-start gap-3 py-3">
      <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${ok ? "bg-emerald-500 text-white" : "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"}`}>
        <Icon name={ok ? "check" : "clock"} className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 text-sm">
        <div className="font-medium">
          {label} · <span className={ok ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}>{ok ? t("judges.met") : t("judges.notYet")}</span>
        </div>
        <div className="muted mt-0.5 break-all text-xs">{children}</div>
      </div>
    </li>
  );
}

export default function JudgesPage() {
  const { t } = useI18n();
  const [d, setD] = useState<Judges | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    sbx<Judges>("/public/judges").then(setD, (e: Error) => setErr(e.message));
  }, []);
  const ids = d?.checks.erc8004.identitiesOwned;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{t("judges.title")}</h1>
      <p className="max-w-3xl text-sm leading-relaxed">{t("judges.what")}</p>
      <div className="flex flex-wrap gap-2">
        <Link href="/try" className="btn-primary">
          <Icon name="play" className="h-4 w-4" /> {t("home.cta")}
        </Link>
        <Link href="/proof" className="btn">
          <Icon name="receipt" className="h-4 w-4" /> {t("nav.proof")}
        </Link>
        {d?.project.videoUrl ? (
          <a href={d.project.videoUrl} target="_blank" rel="noreferrer" className="btn">
            <Icon name="play" className="h-4 w-4" /> {t("judges.video")}
          </a>
        ) : (
          <span className="btn opacity-60">{t("judges.videoPending")}</span>
        )}
        <a href="https://github.com/nhutnt05/PayLadder" target="_blank" rel="noreferrer" className="btn">
          <Icon name="external" className="h-4 w-4" /> {t("judges.repo")}
        </a>
      </div>
      <section className="card">
        <h2 className="font-semibold">{t("judges.reqs")}</h2>
        {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
        {!d && !err && <p className="muted mt-2 text-sm">{t("common.loading")}</p>}
        {d && (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            <Check ok={Boolean(d.agentWallet)} label={t("judges.wallet")}>
              {d.agentWallet ? <TxLink href={d.agentWallet.url}>{d.agentWallet.address}</TxLink> : "—"}
            </Check>
            <Check ok={d.checks.taggedTransactions.count > 0} label={t("judges.tag")}>
              {d.attributionCode ? <code>{d.attributionCode}</code> : null} · {d.checks.taggedTransactions.count}{" "}
              {d.checks.taggedTransactions.latest && <TxLink href={d.checks.taggedTransactions.latest}>{t("common.viewTx")}</TxLink>}
            </Check>
            <Check ok={ids !== null && ids !== undefined && ids !== "0"} label={t("judges.erc8004")}>
              Registry <code>{d.checks.erc8004.registry}</code> · {d.checks.erc8004.error ?? `${ids ?? "?"}`}
            </Check>
            <Check ok={d.payouts.toIndependentRecipients > 0} label={t("judges.corridor")}>
              {d.payouts.toIndependentRecipients} / {d.payouts.live} · <a className="link" href="/proof">{t("nav.proof")}</a>
            </Check>
          </ul>
        )}
      </section>
      {d && (
        <section className="card">
          <h2 className="font-semibold">{t("judges.signing")}</h2>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed">{t(d.walletMode === "direct" ? "judges.direct" : "judges.session")}</p>
        </section>
      )}
      {d?.sandbox && (
        <section className="card">
          <h2 className="font-semibold">{t("judges.sandbox")}</h2>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {d.sandbox.wallets} · {d.sandbox.paid} · {d.sandbox.refused}
          </p>
          <p className="muted text-xs">{t("judges.sandboxStats")}</p>
        </section>
      )}
    </div>
  );
}
