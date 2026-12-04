"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useApi } from "./auth";
import { Icon, Logo, type IconName } from "./icons";

const LINKS: { href: string; label: string; icon: IconName }[] = [
  { href: "/console", label: "Dashboard", icon: "home" },
  { href: "/recipients", label: "Recipients", icon: "users" },
  { href: "/obligations", label: "Obligations", icon: "list" },
  { href: "/approvals", label: "Approvals", icon: "checkCircle" },
  { href: "/audit", label: "Audit log", icon: "log" },
];

/** How many payouts wait for the owner: shown on the Approvals tab so it is seen from every page. */
function usePendingApprovals(path: string) {
  const { call } = useApi();
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      call<{ items: unknown[] }>("/approvals")
        .then((r) => live && setN(r.items.length))
        .catch(() => live && setN(null));
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [call, path]);
  return n;
}

export function Nav() {
  const path = usePathname();
  const { signOut, address } = useApi();
  const pending = usePendingApprovals(path);
  return (
    <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/80 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/80">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5">
        <Link href="/console" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
          <Logo />
          <span className="hidden sm:inline">PayLadder</span>
        </Link>
        <nav className="flex flex-1 gap-1 overflow-x-auto text-sm" aria-label="Main">
          {LINKS.map((l) => {
            const active = path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 transition ${
                  active
                    ? "bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white"
                }`}
              >
                <Icon name={l.icon} className="h-4 w-4" />
                <span className="hidden md:inline">{l.label}</span>
                {l.href === "/approvals" && pending !== null && pending > 0 && (
                  <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold leading-5 text-white" aria-label={`${pending} waiting`}>
                    {pending}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
        {address ? (
          <>
            <span className="hidden shrink-0 items-center gap-1.5 rounded-full border border-slate-200 px-2.5 py-1 text-xs lg:inline-flex dark:border-slate-700" title={`Signed in as ${address}`}>
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span className="mono">
                {address.slice(0, 6)}…{address.slice(-4)}
              </span>
            </span>
            <button className="btn-ghost shrink-0" onClick={signOut} title="Sign out">
              <Icon name="logout" className="h-4 w-4" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </>
        ) : (
          <span
            className="hidden shrink-0 items-center gap-1.5 rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-600 sm:inline-flex dark:border-slate-700 dark:text-slate-300"
            title="The API runs on this computer only, so the console needs no sign-in. Set REQUIRE_SIGN_IN=true in .env to require a wallet sign-in."
          >
            <Icon name="shield" className="h-3.5 w-3.5" /> This computer
          </span>
        )}
      </div>
    </header>
  );
}
