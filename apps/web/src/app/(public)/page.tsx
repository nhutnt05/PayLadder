"use client";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";

const FEATURES: { icon: IconName; t: MessageKey; d: MessageKey }[] = [
  { icon: "wallet", t: "home.f1.t", d: "home.f1.d" },
  { icon: "shield", t: "home.f2.t", d: "home.f2.d" },
  { icon: "alert", t: "home.f3.t", d: "home.f3.d" },
];

export default function Home() {
  const { t } = useI18n();
  return (
    <div className="space-y-10">
      <section className="pt-4 text-center sm:pt-10">
        <span className="badge bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">Celo · Altana · Textile FX</span>
        <h1 className="mx-auto mt-4 max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">{t("home.title")}</h1>
        <p className="muted mx-auto mt-4 max-w-2xl text-base">{t("home.lead")}</p>
        <div className="mt-8 flex flex-col items-center gap-3">
          <Link href="/try" className="btn-primary px-6 py-3 text-base shadow-lg">
            <Icon name="play" className="h-5 w-5" /> {t("home.cta")}
          </Link>
          <p className="muted max-w-md text-xs">{t("home.ctaNote")}</p>
          <Link href="/judges" className="link text-sm">
            {t("home.judges")} →
          </Link>
        </div>
      </section>
      <section className="grid gap-4 sm:grid-cols-3">
        {FEATURES.map((f) => (
          <div key={f.t} className="card">
            <Icon name={f.icon} className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
            <h2 className="mt-3 font-semibold">{t(f.t)}</h2>
            <p className="muted mt-1 text-sm">{t(f.d)}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
