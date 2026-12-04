"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { formatIct, formatUtc } from "@/lib/format";
import { useApi } from "./auth";

/** Loads `path` on mount and whenever reload() is called. */
export function useLoad<T>(path: string | null) {
  const { call } = useApi();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await call<T>(path));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [call, path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload };
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    const issues = e.issues?.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    return issues && issues !== e.message ? `${e.message} (${issues})` : e.message;
  }
  return (e as Error).message ?? String(e);
}

export function ErrorBox({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
      {error}
    </div>
  );
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-semibold">{title}</h1>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

type Tone = "gray" | "green" | "amber" | "red" | "blue" | "indigo";
const TONES: Record<Tone, string> = {
  gray: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300",
  red: "bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-300",
  blue: "bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-300",
  indigo: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-300",
};

export function Badge({ tone = "gray", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${TONES[tone]}`}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  SCHEDULED: "gray",
  AWAITING_APPROVAL: "amber",
  APPROVED: "blue",
  EXECUTING: "indigo",
  PAID: "green",
  SKIPPED_DRY_RUN: "gray",
  FAILED: "red",
  CANCELLED: "gray",
};
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? "gray"}>{status.replace(/_/g, " ")}</Badge>;
}

export function ModeBadge({ mode }: { mode: string }) {
  return <Badge tone={mode === "AUTO" ? "indigo" : "amber"}>{mode}</Badge>;
}

/** ICT first (team time), UTC underneath. */
export function When({ iso }: { iso: string }) {
  return (
    <span className="whitespace-nowrap">
      {formatIct(iso)}
      <span className="muted block text-xs">{formatUtc(iso)}</span>
    </span>
  );
}
