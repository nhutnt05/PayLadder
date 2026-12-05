"use client";
// Finding cards for the rule-based payment assistant (GET /api/v1/insights).
import Link from "next/link";
import type { Insight, InsightSeverity } from "@/lib/api";
import { Icon, type IconName } from "./icons";

export const SEVERITY: Record<InsightSeverity, { label: string; icon: IconName; box: string; dot: string }> = {
  critical: { label: "Critical", icon: "alert", box: "border-red-200 bg-red-50/60", dot: "bg-red-500 text-red-700" },
  warning: { label: "Warning", icon: "alert", box: "border-amber-200 bg-amber-50/60", dot: "bg-amber-500 text-amber-700" },
  info: { label: "Info", icon: "info", box: "border-slate-200 bg-white", dot: "bg-sky-500 text-sky-700" },
  ok: { label: "OK", icon: "check", box: "border-emerald-200 bg-emerald-50/50", dot: "bg-emerald-500 text-emerald-700" },
};
const CATEGORY: Record<Insight["category"], string> = { policy: "Policy", approval: "Approval", anomaly: "Unusual activity", system: "System" };

export function InsightItem({ i }: { i: Insight }) {
  const s = SEVERITY[i.severity];
  return (
    <li className={`flex gap-3 rounded-xl border p-4 ${s.box}`}>
      <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white ring-1 ring-inset ring-slate-200 ${s.dot.split(" ")[1]}`}>
        <Icon name={s.icon} className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-slate-900">{i.title}</p>
        <p className="mt-0.5 break-words text-sm text-slate-600 [overflow-wrap:anywhere]">{i.detail}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span>{s.label}</span>·<span>{CATEGORY[i.category]}</span>
          {i.href && (
            <>
              ·
              <Link href={i.href} className="link">
                Open
              </Link>
            </>
          )}
        </p>
      </div>
    </li>
  );
}
