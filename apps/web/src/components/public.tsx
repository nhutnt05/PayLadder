"use client";
// Shared pieces of the public pages (header with language switch, footer, small building blocks).
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";
import { Icon, Logo, type IconName } from "./icons";

const LINKS: { href: string; key: MessageKey; icon: IconName }[] = [
  { href: "/try", key: "nav.try", icon: "play" },
  { href: "/judges", key: "nav.judges", icon: "checkCircle" },
  { href: "/proof", key: "nav.proof", icon: "receipt" },
];

export function PublicHeader() {
  const path = usePathname();
  const { t, lang, setLang } = useI18n();
  return (
    <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-white/80 backdrop-blur dark:border-slate-800 dark:bg-slate-950/80">
      <div className="mx-auto flex max-w-5xl items-center gap-2 px-4 py-2.5">
        <Link href="/" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
          <Logo className="h-7 w-7" />
          <span className="hidden sm:inline">PayLadder</span>
        </Link>
        <nav className="ml-1 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {LINKS.map((l) => {
            const active = path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm transition ${
                  active ? "bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                <Icon name={l.icon} className="h-4 w-4" />
                {t(l.key)}
              </Link>
            );
          })}
        </nav>
        <div className="flex shrink-0 items-center rounded-lg border border-slate-200 p-0.5 text-xs dark:border-slate-700" role="group" aria-label="Language">
          {(["vi", "en"] as const).map((l) => (
            <button
              key={l}
              onClick={() => setLang(l)}
              aria-pressed={lang === l}
              className={`rounded-md px-2 py-1 font-medium uppercase ${lang === l ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "text-slate-500"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
    </header>
  );
}

export function PublicFooter() {
  const { t } = useI18n();
  return (
    <footer className="muted mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 pb-8 text-xs">
      <span>{t("footer.note")}</span>
      <span className="flex gap-3">
        <a className="link" href="https://github.com/nhutnt05/PayLadder" target="_blank" rel="noreferrer">
          GitHub
        </a>
        <Link className="link" href="/console">
          {t("nav.console")}
        </Link>
      </span>
    </footer>
  );
}

export function TxLink({ href, children }: { href: string | null | undefined; children: ReactNode }) {
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1 break-all">
      {children} <Icon name="external" className="h-3 w-3 shrink-0" />
    </a>
  );
}

export function WhySafe({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <p className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
      <Icon name="shield" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        <strong>{t("try.why")}:</strong> {children}
      </span>
    </p>
  );
}
