"use client";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { formatIct, formatUtc } from "@/lib/format";
import { relative, STATUS_INFO, statusLabel } from "@/lib/ux";
import { useApi } from "./auth";
import { Icon, type IconName } from "./icons";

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

/** Current time, re-rendered every `ms`. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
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
    <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
      <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{error}</span>
    </div>
  );
}

export function PageTitle({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="muted mt-1 max-w-2xl text-sm">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export type Tone = "gray" | "green" | "amber" | "red" | "blue" | "indigo";
const TONES: Record<Tone, string> = {
  gray: "bg-slate-50 text-slate-700 ring-slate-200",
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  blue: "bg-sky-50 text-sky-700 ring-sky-200",
  indigo: "bg-brand-50 text-brand-700 ring-brand-200",
};
const DOTS: Record<Tone, string> = {
  gray: "bg-slate-400",
  green: "bg-emerald-500",
  amber: "bg-amber-500",
  red: "bg-red-500",
  blue: "bg-sky-500",
  indigo: "bg-brand-500",
};

export function Badge({ tone = "gray", dot = false, title, children }: { tone?: Tone; dot?: boolean; title?: string | undefined; children: ReactNode }) {
  return (
    <span className={`badge ${TONES[tone]}`} title={title}>
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOTS[tone]}`} />}
      {children}
    </span>
  );
}

export const STATUS_TONE: Record<string, Tone> = {
  SCHEDULED: "gray",
  AWAITING_APPROVAL: "amber",
  APPROVED: "blue",
  EXECUTING: "indigo",
  PAID: "green",
  SKIPPED_DRY_RUN: "gray",
  FAILED: "red",
  CANCELLED: "gray",
  DRAFT: "gray",
  PENDING_APPROVAL: "amber",
  AWAITING_SIGNATURE: "blue",
  PROCESSING: "indigo",
  CONFIRMED: "green",
  REJECTED: "gray",
  SIMULATED: "gray",
};
export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge tone={STATUS_TONE[status] ?? "gray"} dot title={STATUS_INFO[status]?.hint}>
      {statusLabel(status)}
    </Badge>
  );
}

export function ModeBadge({ mode }: { mode: string }) {
  return (
    <Badge tone={mode === "AUTO" ? "indigo" : "amber"} dot title={mode === "AUTO" ? "Pays inside your limits without asking" : "Every payout waits for your approval"}>
      {mode === "AUTO" ? "Auto-pay" : "Approve each"}
    </Badge>
  );
}

/** ICT first (team time), UTC underneath, with a relative hint when `now` is given. */
export function When({ iso, now }: { iso: string; now?: number }) {
  return (
    <span className="whitespace-nowrap" title={formatUtc(iso)}>
      {formatIct(iso)}
      <span className="muted block text-xs">{now === undefined ? formatUtc(iso) : relative(Date.parse(iso), now)}</span>
    </span>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300">
        <Icon name={icon} className="h-6 w-6" />
      </div>
      <p className="mt-3 font-medium">{title}</p>
      {children && <p className="muted mt-1 max-w-md text-sm">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-5" style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

/**
 * A 0–100 bar. `invert` colours high values green (coverage) instead of red (usage); `neutral` is a
 * plain share or progress with no good/bad meaning.
 */
export function Meter({ pct, label, invert = false, neutral = false }: { pct: number; label: string; invert?: boolean; neutral?: boolean }) {
  const good = invert ? pct >= 100 : pct < 50;
  const warn = invert ? pct >= 50 : pct < 80;
  const color = neutral ? "bg-indigo-500" : good ? (invert ? "bg-emerald-500" : "bg-indigo-500") : warn ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={`h-2 rounded-full transition-all ${color}`} style={{ width: `${Math.max(pct, 2)}%` }} />
    </div>
  );
}

export function CopyButton({ text, label = "Copy", className = "" }: { text: string; label?: string; className?: string }) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  async function copy(e: MouseEvent) {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch {
      toast("Copy failed: the browser blocked the clipboard.", "red");
    }
  }
  return (
    <button type="button" className={`btn-ghost ${className}`} onClick={copy} title={`Copy ${text.length > 60 ? "to clipboard" : text}`} aria-label={label}>
      <Icon name={done ? "check" : "copy"} className="h-3.5 w-3.5" />
      {label && <span>{done ? "Copied" : label}</span>}
    </button>
  );
}

/** Address shortened, with copy and Celoscan buttons. */
export function AddressChip({ address, href }: { address: string; href: string }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      <a className="link mono" href={href} target="_blank" rel="noreferrer" title={address}>
        {address.slice(0, 6)}…{address.slice(-4)}
      </a>
      <CopyButton text={address} label="" />
    </span>
  );
}

/** Modal. `persistent` (forms): a click outside does not close it, so typed input is not lost. */
export function Dialog({ title, onClose, children, footer, persistent = false }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; persistent?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title} onClick={persistent ? undefined : onClose}>
      <div ref={ref} tabIndex={-1} className="card toast-in max-h-[90vh] w-full max-w-lg overflow-y-auto outline-none" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button className="btn-ghost" onClick={onClose} aria-label="Close">
            <Icon name="x" className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3 text-sm">{children}</div>
        {footer && <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

export function SectionCard({ title, icon, action, children }: { title: string; icon?: IconName; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card overflow-hidden p-0">
      <div className="card-header pb-3">
        <h2 className="flex items-center gap-2 font-semibold">
          {icon && <Icon name={icon} className="h-4 w-4 text-slate-400" />}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="link inline-flex items-center gap-1 text-sm">
      {children}
      <Icon name="arrow" className="h-3.5 w-3.5" />
    </Link>
  );
}

// ---- Toasts: short confirmations that do not push the page around --------------------------------

type ToastTone = "green" | "red" | "indigo";
interface ToastItem {
  id: number;
  text: ReactNode;
  tone: ToastTone;
}
const ToastCtx = createContext<(text: ReactNode, tone?: ToastTone) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((text: ReactNode, tone: ToastTone = "green") => {
    const id = ++seq.current;
    setItems((xs) => [...xs.slice(-1), { id, text, tone }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 5000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-40 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div
            key={t.id}
            role="status"
            className="toast-in pointer-events-auto flex items-start gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-900"
          >
            <Icon
              name={t.tone === "red" ? "alert" : t.tone === "indigo" ? "info" : "check"}
              className={`mt-0.5 h-4 w-4 shrink-0 ${t.tone === "red" ? "text-red-500" : t.tone === "indigo" ? "text-indigo-500" : "text-emerald-500"}`}
            />
            <div className="flex-1">{t.text}</div>
            <button className="muted" aria-label="Dismiss" onClick={() => setItems((xs) => xs.filter((x) => x.id !== t.id))}>
              <Icon name="x" className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
