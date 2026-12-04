"use client";
// How the console gets in. GET /auth/mode first: when the API runs on this machine only (loopback), the
// console opens with no sign-in and marks requests "x-payladder-local: 1" (the server also checks origin,
// Host and peer). Otherwise: owner sign-in with a browser wallet (Sign-In with Ethereum, EIP-4361). The server writes the message;
// the wallet signs it with personal_sign: no transaction, no gas, and the key never leaves the wallet.
// Only addresses in the server's OWNER_ADDRESSES can sign in. The session token lives in sessionStorage,
// so a reload keeps you signed in and closing the tab signs you out.
// EIP-1193 provider API: https://eips.ethereum.org/EIPS/eip-1193
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { apiFetch, ApiError, API_BASE } from "@/lib/api";
import { Icon, Logo } from "./icons";

interface AuthCtx {
  /** The signed-in owner wallet, or null in local console mode (no sign-in). */
  address: string | null;
  call: <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;
  signOut: () => void;
}

const Ctx = createContext<AuthCtx | null>(null);
const STORE = "payladder.session";

export function useApi(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useApi outside AuthGate");
  return c;
}

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
const provider = (): Eip1193 | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { ethereum?: Eip1193 }).ethereum);

/** UTF-8 text -> 0x hex, the personal_sign form every wallet accepts. */
function toHex(text: string): string {
  return `0x${Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function walletError(e: unknown): string {
  const err = e as { code?: number; message?: string };
  if (err?.code === 4001) return "You cancelled the request in your wallet. Nothing was signed.";
  if (err?.code === -32002) return "Your wallet already has a pending request: open it and finish or cancel that first.";
  if (e instanceof ApiError) {
    if (e.code === "not_owner") return `${e.message}. Switch to the owner account in your wallet and try again.`;
    return e.message;
  }
  return err?.message ?? String(e);
}

type Session = { token: string; address: string } | { local: true };

export function AuthGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<null | "connect" | "sign" | "verify">(null);
  const [hasWallet, setHasWallet] = useState(true);

  const [unreachable, setUnreachable] = useState<string | null>(null);

  // Local console mode needs no sign-in; otherwise resume a wallet session from this tab after a reload.
  useEffect(() => {
    setHasWallet(Boolean(provider()));
    (async () => {
      try {
        const mode = await apiFetch<{ localOpen: boolean; wallet: boolean }>(null, "/auth/mode");
        if (mode.localOpen) return setSession({ local: true });
      } catch (e) {
        if (e instanceof ApiError && e.code === "unreachable") return setUnreachable(e.message);
      }
      const raw = sessionStorage.getItem(STORE);
      if (!raw) return;
      const s = JSON.parse(raw) as { token: string; address: string };
      const me = await apiFetch<{ address: string | null }>({ token: s.token }, "/auth/me").catch(() => null);
      if (me?.address) setSession({ token: s.token, address: me.address });
      else sessionStorage.removeItem(STORE);
    })().finally(() => setChecking(false));
  }, []);

  const drop = useCallback(() => {
    sessionStorage.removeItem(STORE);
    setSession(null);
  }, []);

  const signOut = useCallback(() => {
    if (session && "token" in session) void apiFetch({ token: session.token }, "/auth/logout", { method: "POST" }).catch(() => {});
    drop();
  }, [session, drop]);

  const call = useCallback(
    async <T,>(path: string, init?: { method?: string; body?: unknown }) => {
      if (session === null) throw new ApiError(401, "unauthorized", "signed out");
      try {
        return await apiFetch<T>("local" in session ? "local" : { token: session.token }, path, init);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401 && !("local" in session)) drop();
        throw e;
      }
    },
    [session, drop],
  );

  async function signIn() {
    const eth = provider();
    if (!eth) return setHasWallet(false);
    setError(null);
    try {
      setStep("connect");
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      const address = accounts[0];
      if (!address) throw new Error("The wallet returned no account.");
      const ch = await apiFetch<{ nonce: string; message: string }>(null, "/auth/challenge", { method: "POST", body: { address } });
      setStep("sign");
      const signature = (await eth.request({ method: "personal_sign", params: [toHex(ch.message), address] })) as string;
      setStep("verify");
      const s = await apiFetch<{ token: string; address: string }>(null, "/auth/verify", { method: "POST", body: { nonce: ch.nonce, signature } });
      sessionStorage.setItem(STORE, JSON.stringify({ token: s.token, address: s.address }));
      setSession({ token: s.token, address: s.address });
    } catch (e) {
      setError(walletError(e));
    } finally {
      setStep(null);
    }
  }

  if (checking) return null;
  if (unreachable && session === null) {
    return (
      <div className="mx-auto mt-20 max-w-md px-4">
        <div className="card space-y-3 p-6">
          <div className="flex items-center gap-3">
            <Logo className="h-10 w-10" />
            <h1 className="text-lg font-semibold tracking-tight">PayLadder</h1>
          </div>
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {unreachable}
          </p>
          <button className="btn w-full" onClick={() => window.location.reload()}>
            <Icon name="refresh" className="h-4 w-4" /> Try again
          </button>
        </div>
      </div>
    );
  }
  if (session === null) {
    const label = step === "connect" ? "Connecting wallet…" : step === "sign" ? "Sign the message in your wallet…" : step === "verify" ? "Checking signature…" : "Connect wallet & sign in";
    return (
      <div className="mx-auto mt-20 max-w-sm px-4">
        <div className="card space-y-5 p-6 shadow-lg">
          <div className="flex items-center gap-3">
            <Logo className="h-10 w-10" />
            <div>
              <h1 className="text-lg font-semibold tracking-tight">PayLadder</h1>
              <p className="muted text-sm">Owner console</p>
            </div>
          </div>
          <p className="muted text-sm">Pay people in their local stablecoin from one USD₮ wallet, with a price ceiling you approve.</p>
          {hasWallet ? (
            <button className="btn-primary w-full py-2.5" onClick={signIn} disabled={step !== null}>
              <Icon name="wallet" className="h-4 w-4" />
              {label}
            </button>
          ) : (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              No browser wallet found. Install MetaMask or Rabby (or open this page in a wallet&apos;s browser), import the owner account, then reload.
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <ul className="muted space-y-1 text-xs">
            <li className="flex gap-2">
              <Icon name="shield" className="mt-0.5 h-3.5 w-3.5 shrink-0" /> You sign a message, not a transaction: no gas, no funds move.
            </li>
            <li className="flex gap-2">
              <Icon name="checkCircle" className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Only owner wallets set on the server can sign in.
            </li>
            <li className="flex gap-2">
              <Icon name="clock" className="mt-0.5 h-3.5 w-3.5 shrink-0" /> The session lasts 12 h in this tab.
            </li>
            <li className="flex gap-2">
              <Icon name="globe" className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>
                Server <span className="mono">{API_BASE}</span>
              </span>
            </li>
          </ul>
        </div>
      </div>
    );
  }
  return <Ctx.Provider value={{ address: "local" in session ? null : session.address, call, signOut }}>{children}</Ctx.Provider>;
}
