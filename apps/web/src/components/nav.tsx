"use client";
// Owner console shell: a navy sidebar with the sections, a top bar with the page context, the payout
// agent's state and the wallet connection. On small screens the sidebar becomes a drawer.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useApi } from "./auth";
import { Icon, Logo, type IconName } from "./icons";
import { WalletButton } from "./wallet";

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
}
const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Overview",
    items: [
      { href: "/console", label: "Dashboard", icon: "home" },
      { href: "/transactions", label: "Transactions", icon: "list" },
      { href: "/assistant", label: "AI Assistant", icon: "bot" },
    ],
  },
  {
    title: "Payments",
    items: [
      { href: "/payments", label: "Send payment", icon: "send" },
      { href: "/approvals", label: "Approvals", icon: "checkCircle" },
      { href: "/recipients", label: "Recipients", icon: "users" },
    ],
  },
  {
    title: "Agent & controls",
    items: [
      { href: "/obligations", label: "Agent payouts", icon: "layers" },
      { href: "/policies", label: "Policies", icon: "sliders" },
      { href: "/audit", label: "Audit log", icon: "log" },
    ],
  },
];
const ALL = GROUPS.flatMap((g) => g.items);

/** Items that wait for the owner (agent payouts + wallet payments), shown on the Approvals link. */
function usePendingApprovals(path: string) {
  const { call } = useApi();
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      Promise.all([call<{ items: unknown[] }>("/approvals"), call<{ items: { status: string }[] }>("/payments")])
        .then(([a, p]) => live && setN(a.items.length + p.items.filter((x) => x.status === "PENDING_APPROVAL").length))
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

function SidebarLinks({ path, pending, onNavigate }: { path: string; pending: number | null; onNavigate?: () => void }) {
  return (
    <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4" aria-label="Main">
      {GROUPS.map((g) => (
        <div key={g.title}>
          <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{g.title}</p>
          <ul className="space-y-0.5">
            {g.items.map((l) => {
              const active = path === l.href || path.startsWith(`${l.href}/`);
              return (
                <li key={l.href}>
                  <Link
                    href={l.href}
                    onClick={() => onNavigate?.()}
                    aria-current={active ? "page" : undefined}
                    className={`group flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${
                      active ? "bg-white/10 font-medium text-white" : "text-slate-400 hover:bg-white/5 hover:text-slate-100"
                    }`}
                  >
                    <Icon name={l.icon} className={`h-4 w-4 ${active ? "text-brand-300" : "text-slate-500 group-hover:text-slate-300"}`} />
                    <span className="flex-1">{l.label}</span>
                    {l.href === "/approvals" && pending !== null && pending > 0 && (
                      <span className="rounded-full bg-amber-400 px-1.5 text-[11px] font-semibold leading-5 text-navy-950" aria-label={`${pending} waiting`}>
                        {pending}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function SidebarFooter() {
  const { signOut, address } = useApi();
  return (
    <div className="border-t border-white/10 px-4 py-3 text-xs text-slate-400">
      {address ? (
        <div className="flex items-center justify-between gap-2">
          <span className="mono truncate" title={`Signed in as ${address}`}>
            {address.slice(0, 6)}…{address.slice(-4)}
          </span>
          <button className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:bg-white/10 hover:text-white" onClick={signOut}>
            <Icon name="logout" className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      ) : (
        <p className="flex items-center gap-1.5" title="The API runs on this computer only, so the console needs no sign-in. Set REQUIRE_SIGN_IN=true in .env to require a wallet sign-in.">
          <Icon name="shield" className="h-3.5 w-3.5" /> Local console: this computer only
        </p>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const pending = usePendingApprovals(path);
  const [drawer, setDrawer] = useState(false);
  const current = ALL.find((l) => path === l.href || path.startsWith(`${l.href}/`));

  useEffect(() => setDrawer(false), [path]);

  return (
    <div className="min-h-screen lg:pl-64">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-navy-900 lg:flex">
        <Link href="/" className="flex items-center gap-2.5 px-6 py-5 font-semibold tracking-tight text-white">
          <Logo className="h-8 w-8" />
          PayLadder
        </Link>
        <SidebarLinks path={path} pending={pending} />
        <SidebarFooter />
      </aside>

      {/* Mobile drawer */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-navy-950/60" onClick={() => setDrawer(false)} />
          <aside className="animate-fade-up absolute inset-y-0 left-0 flex w-72 flex-col bg-navy-900">
            <div className="flex items-center justify-between px-5 py-4">
              <span className="flex items-center gap-2.5 font-semibold text-white">
                <Logo className="h-8 w-8" /> PayLadder
              </span>
              <button className="rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" onClick={() => setDrawer(false)} aria-label="Close navigation">
                <Icon name="x" className="h-5 w-5" />
              </button>
            </div>
            <SidebarLinks path={path} pending={pending} onNavigate={() => setDrawer(false)} />
            <SidebarFooter />
          </aside>
        </div>
      )}

      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
          <button className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setDrawer(true)} aria-label="Open navigation">
            <Icon name="menu" className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-900">{current?.label ?? "Console"}</p>
            <p className="hidden text-xs text-slate-500 sm:block">Celo Mainnet · chain 42220</p>
          </div>
          <Link href="/payments" className="btn hidden sm:inline-flex">
            <Icon name="plus" className="h-4 w-4" /> New payment
          </Link>
          <WalletButton />
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6 lg:px-8 lg:pt-8">{children}</main>
      <footer className="mx-auto max-w-7xl px-4 pb-8 text-xs text-slate-500 sm:px-6 lg:px-8">
        Times in ICT (UTC+7) with UTC underneath. Amounts are exact token base units, formatted for reading. Balances and transactions are read from Celo mainnet.
      </footer>
    </div>
  );
}
