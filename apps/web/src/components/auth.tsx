"use client";
// Admin password gate. The password lives only in this React state: a reload asks again.
import { createContext, useCallback, useContext, useState, type FormEvent, type ReactNode } from "react";
import { apiFetch, ApiError, API_BASE } from "@/lib/api";
import { Logo } from "./icons";

interface AuthCtx {
  password: string;
  call: <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
  signOut: () => void;
}

const Ctx = createContext<AuthCtx | null>(null);

export function useApi(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApi outside AuthGate");
  return c;
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [password, setPassword] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const signOut = useCallback(() => setPassword(null), []);
  const call = useCallback(
    async <T,>(path: string, init?: { method?: string; body?: unknown }) => {
      if (password === null) throw new ApiError(401, "unauthorized", "signed out");
      try {
        return await apiFetch<T>(password, path, init);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) setPassword(null);
        throw e;
      }
    },
    [password],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch(draft, "/settings");
      setPassword(draft);
      setDraft("");
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? "Wrong password." : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (password === null) {
    return (
      <div className="mx-auto mt-20 max-w-sm px-4">
        <form onSubmit={submit} className="card space-y-5 p-6 shadow-lg">
          <div className="flex items-center gap-3">
            <Logo className="h-10 w-10" />
            <div>
              <h1 className="text-lg font-semibold tracking-tight">PayLadder</h1>
              <p className="muted text-sm">Owner console</p>
            </div>
          </div>
          <p className="muted text-sm">Pay people in their local stablecoin from one USD₮ wallet, with a price ceiling you approve.</p>
          <label className="label">
            Admin password
            <input
              type="password"
              autoFocus
              autoComplete="current-password"
              className="input mt-1"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button className="btn-primary w-full" disabled={busy || draft.length === 0}>
            {busy ? "Checking…" : "Sign in"}
          </button>
          <p className="muted text-xs">
            Kept in memory only: reloading the page signs you out. Server: <span className="mono">{API_BASE}</span>
          </p>
        </form>
      </div>
    );
  }
  return <Ctx.Provider value={{ password, call, signOut }}>{children}</Ctx.Provider>;
}
