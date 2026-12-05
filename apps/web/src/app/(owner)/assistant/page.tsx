"use client";
// Payment assistant: findings from GET /api/v1/insights. The backend computes them with deterministic
// rules over your payments, approvals and policies (apps/server routes/insights.ts). There is no language
// model in PayLadder, so nothing here is generated text: each finding names the data it comes from.
import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { InsightItem, SEVERITY } from "@/components/insights";
import { EmptyState, ErrorBox, PageTitle, Skeleton, useLoad } from "@/components/ui";
import type { Insights, InsightSeverity } from "@/lib/api";
import { formatIct } from "@/lib/format";

export default function AssistantPage() {
  const { data, error, loading, reload } = useLoad<Insights>("/insights");
  const [sev, setSev] = useState<InsightSeverity | "all">("all");
  const counts = useMemo(() => {
    const c: Record<InsightSeverity, number> = { critical: 0, warning: 0, info: 0, ok: 0 };
    for (const i of data?.items ?? []) c[i.severity]++;
    return c;
  }, [data]);
  const items = (data?.items ?? []).filter((i) => sev === "all" || i.severity === sev);

  return (
    <div className="space-y-6">
      <PageTitle
        title="AI Payment Assistant"
        subtitle="Reviews your pending payments, approvals and policies, and flags what needs attention: payments above your limits, first payments to new addresses, unusually large amounts, failed transactions and gaps in your policies."
      >
        <button className="btn" onClick={() => void reload()} disabled={loading}>
          <Icon name="refresh" className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> {loading ? "Analysing…" : "Run checks again"}
        </button>
      </PageTitle>

      <div className="flex items-start gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
        <Icon name="bot" className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          <strong>How it works:</strong> the assistant runs rule-based checks on the server over your own data. It does not use a generative language model, does not invent figures and never moves funds: every finding points to the payment, approval or setting it comes from.
        </p>
      </div>

      <ErrorBox error={error} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(["critical", "warning", "info", "ok"] as const).map((k) => (
          <button
            key={k}
            onClick={() => setSev(sev === k ? "all" : k)}
            aria-pressed={sev === k}
            className={`card p-4 text-left transition hover:shadow-lift ${sev === k ? "ring-2 ring-brand-500" : ""}`}
          >
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-slate-500">
              <span className={`h-2 w-2 rounded-full ${SEVERITY[k].dot.split(" ")[0]}`} />
              {SEVERITY[k].label}
            </p>
            <p className="kpi">{data ? counts[k] : "—"}</p>
          </button>
        ))}
      </div>

      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title">Findings {sev !== "all" && <span className="font-normal text-slate-500">· {SEVERITY[sev].label}</span>}</h2>
          {data && <p className="text-xs text-slate-500">Checked {formatIct(data.generatedAt)}</p>}
        </div>
        <div className="mt-4">
          {!data && !error ? (
            <Skeleton rows={4} />
          ) : items.length === 0 ? (
            <EmptyState icon="check" title={sev === "all" ? "Nothing needs your attention" : `No ${SEVERITY[sev].label.toLowerCase()} findings`}>
              Your policies are on and no pending payment looks unusual.
            </EmptyState>
          ) : (
            <ul className="space-y-3">
              {items.map((i) => (
                <InsightItem key={i.id} i={i} />
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
