"use client";
// Shared pieces of the public pages (header, footer, small building blocks).
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { Icon, Logo } from "./icons";

const LINKS: { href: string; label: string }[] = [
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#simulator", label: "Try it" },
  { href: "/#features", label: "Features" },
  { href: "/#security", label: "Security" },
  { href: "/docs", label: "Docs" },
];

export function PublicHeader() {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-navy-950 text-white">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight text-white">
          <Logo className="h-7 w-7" />
          <span>PayLadder</span>
        </Link>
        <nav className="ml-4 hidden min-w-0 flex-1 items-center gap-1 md:flex" aria-label="Main">
          {LINKS.map((l) => {
            const active = !l.href.startsWith("/#") && path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`rounded-md px-3 py-1.5 text-sm transition ${active ? "bg-white/10 font-medium text-white" : "text-slate-400 hover:bg-white/5 hover:text-white"}`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link href="/docs" className="inline-flex items-center rounded-lg border border-white/20 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-white/10 md:hidden">
            Docs
          </Link>
          <Link href="/dashboard" className="btn-primary btn-sm shadow-glow">
            Launch Dashboard <Icon name="arrow" className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-white/10 bg-navy-950 text-slate-400">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-3">
        <div className="md:col-span-2">
          <Link href="/" className="flex items-center gap-2 font-semibold text-white">
            <Logo className="h-7 w-7" /> PayLadder
          </Link>
          <p className="mt-3 max-w-sm text-sm text-slate-400">Cross-border payments for businesses: pay people abroad in their own currency, with your rules checked before any money moves.</p>
        </div>
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-slate-500">Product</p>
          <ul className="mt-3 space-y-2 text-sm">
            <li><Link className="text-slate-400 transition hover:text-white" href="/#how-it-works">How it works</Link></li>
            <li><Link className="text-slate-400 transition hover:text-white" href="/#simulator">Try it</Link></li>
            <li><Link className="text-slate-400 transition hover:text-white" href="/#features">Features</Link></li>
            <li><Link className="text-slate-400 transition hover:text-white" href="/#security">Security</Link></li>
            <li><Link className="text-slate-400 transition hover:text-white" href="/docs">Docs</Link></li>
            <li><Link className="text-slate-400 transition hover:text-white" href="/dashboard">Dashboard</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10">
        <p className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-5 text-xs text-slate-500 sm:px-6"><span>PayLadder never holds your funds and never asks for your private key or recovery phrase.</span><span className="font-mono">Built on Celo</span></p>
      </div>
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
