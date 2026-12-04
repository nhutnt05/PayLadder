"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApi } from "./auth";

const LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/recipients", label: "Recipients" },
  { href: "/obligations", label: "Obligations" },
  { href: "/approvals", label: "Approvals" },
  { href: "/audit", label: "Audit log" },
];

export function Nav() {
  const path = usePathname();
  const { signOut } = useApi();
  return (
    <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3">
        <span className="shrink-0 font-semibold">PayLadder</span>
        <nav className="flex flex-1 gap-1 overflow-x-auto text-sm">
          {LINKS.map((l) => {
            const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 ${
                  active ? "bg-slate-200 font-medium dark:bg-slate-800" : "hover:bg-slate-100 dark:hover:bg-slate-900"
                }`}
              >
                {l.label}
              </Link>
            );
          })}
        </nav>
        <button className="btn shrink-0 px-2 py-1 text-xs" onClick={signOut}>
          Sign out
        </button>
      </div>
    </header>
  );
}
