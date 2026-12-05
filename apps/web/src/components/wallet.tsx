"use client";
// Browser wallet connection for the owner console (MetaMask, Rabby, Coinbase Wallet or any injected
// EVM wallet). The console never sees a private key or seed phrase: it asks the wallet for accounts and
// for signatures, and the wallet shows every request to the user.
//   - Discovery: EIP-6963 (https://eips.ethereum.org/EIPS/eip-6963), so several installed wallets can be
//     told apart; window.ethereum (EIP-1193, https://eips.ethereum.org/EIPS/eip-1193) as the fallback.
//   - Connect: eth_requestAccounts. On reload we only call eth_accounts, which never opens a prompt.
//   - Disconnect: wallet_revokePermissions (EIP-2255) when the wallet supports it; we always forget the
//     connection locally, because some wallets do not implement revocation.
//   - accountsChanged / chainChanged events keep the UI in step with the wallet.
//   - Balances are read from a public Celo mainnet RPC (packages/chain/wallet), not from the wallet.
// WalletConnect is not configured in this project, so it is not offered.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CELO_RPC_URL } from "@/lib/chainConfig";
import { formatBase, shortAddress } from "@/lib/format";
import { Icon } from "./icons";
import { CopyButton, useToast } from "./ui";

export const CELO_CHAIN_ID = 42220;
const STORE = "payladder.wallet.v1";
const walletLib = () => import("@payladder/chain/wallet");

/** The EIP-1193 surface we use. Passed to packages/chain, which types it with viem. */
export interface EIP1193Provider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}
/** packages/chain takes viem's provider type; ours is the same EIP-1193 object. */
export const asViemProvider = (p: EIP1193Provider) => p as unknown as Parameters<Awaited<ReturnType<typeof walletLib>>["switchToCelo"]>[0];

interface Eip6963Info {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}
interface Discovered {
  info: Eip6963Info;
  provider: EIP1193Provider;
}

export interface Balances {
  native: bigint;
  tokens: { symbol: string; address: string; decimals: number; balance: bigint }[];
  failed: string[];
  at: number;
}

interface WalletCtx {
  /** False until the first discovery pass ran (avoids flashing "no wallet" during hydration). */
  ready: boolean;
  wallets: Discovered[];
  provider: EIP1193Provider | null;
  walletName: string | null;
  address: `0x${string}` | null;
  chainId: number | null;
  onCelo: boolean;
  connecting: boolean;
  error: string | null;
  connect: (rdns?: string) => Promise<void>;
  disconnect: () => Promise<void>;
  switchNetwork: () => Promise<boolean>;
  balances: Balances | null;
  balancesLoading: boolean;
  balancesError: string | null;
  refreshBalances: () => Promise<void>;
}

const Ctx = createContext<WalletCtx | null>(null);

export function useWallet(): WalletCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet outside WalletProvider");
  return c;
}

/** Plain-language text for the errors wallets return (EIP-1193 codes, plus the network check in packages/chain). */
export function walletErrorText(e: unknown): string {
  const err = e as { code?: number; message?: string; name?: string; shortMessage?: string; cause?: { code?: number } };
  const code = err?.code ?? err?.cause?.code;
  if (code === 4001) return "You rejected the request in your wallet. Nothing was signed or sent.";
  if (code === -32002) return "Your wallet already has a request open. Open the wallet and finish or cancel it first.";
  if (code === 4100) return "The wallet has not authorised this site. Connect the wallet again.";
  if (code === 4900 || code === 4901) return "The wallet is not connected to a network. Open it and select Celo.";
  if (code === 4902) return "Your wallet does not know the Celo network yet. Approve adding it, then try again.";
  if (err?.name === "WrongNetworkError") return err.message ?? "Switch your wallet to Celo and try again.";
  const msg = `${err?.shortMessage ?? ""} ${err?.message ?? ""}`;
  if (/insufficient funds|exceeds balance|gas required exceeds/i.test(msg)) return "Not enough funds: the wallet needs enough of the token for the amount and some CELO for the network fee.";
  if (/transfer amount exceeds balance|ERC20: transfer amount/i.test(msg)) return "The wallet does not hold enough of this token for the amount.";
  if (/execution reverted|reverted/i.test(msg)) return "The network would reject this transfer (the token contract refused it). Nothing was sent. Check the balance and the recipient.";
  if (/timed? ?out|timeout|took too long/i.test(msg)) return "The network did not answer in time. Check your connection and try again; if a transaction was sent, use “Check status”.";
  if (/failed to fetch|network error|HTTP request failed|fetch failed/i.test(msg)) return "Could not reach the Celo network. Check your internet connection and try again.";
  return err?.shortMessage ?? err?.message ?? String(e);
}

const parseChain = (v: unknown): number | null => {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const n = v.startsWith("0x") ? parseInt(v, 16) : parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

export function WalletProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [wallets, setWallets] = useState<Discovered[]>([]);
  const [active, setActive] = useState<Discovered | null>(null);
  const [address, setAddress] = useState<`0x${string}` | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [balancesLoading, setBalancesLoading] = useState(false);
  const [balancesError, setBalancesError] = useState<string | null>(null);
  const discovered = useRef(new Map<string, Discovered>());

  // Discovery: EIP-6963 announcements, plus window.ethereum when no wallet announces itself.
  useEffect(() => {
    const onAnnounce = (ev: Event) => {
      const d = (ev as CustomEvent<Discovered>).detail;
      if (!d?.info?.rdns || !d.provider) return;
      discovered.current.set(d.info.rdns, d);
      setWallets([...discovered.current.values()]);
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    const t = setTimeout(() => {
      const injected = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
      if (discovered.current.size === 0 && injected) {
        discovered.current.set("injected", { info: { uuid: "injected", name: "Browser wallet", icon: "", rdns: "injected" }, provider: injected });
        setWallets([...discovered.current.values()]);
      }
      setReady(true);
    }, 250);
    return () => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
      clearTimeout(t);
    };
  }, []);

  // Silent reconnect: only if the owner connected this wallet before and did not disconnect.
  useEffect(() => {
    if (!ready || active) return;
    const rdns = localStorage.getItem(STORE);
    const d = rdns ? discovered.current.get(rdns) : undefined;
    if (!d) return;
    void (async () => {
      try {
        const accounts = (await d.provider.request({ method: "eth_accounts" })) as string[];
        if (!accounts[0]) return;
        const cid = parseChain(await d.provider.request({ method: "eth_chainId" }));
        setActive(d);
        setAddress(accounts[0] as `0x${string}`);
        setChainId(cid);
      } catch {
        /* the wallet is locked or gone: stay disconnected */
      }
    })();
  }, [ready, active, wallets]);

  // Follow the wallet: account switches, locks and network changes.
  useEffect(() => {
    const p = active?.provider;
    if (!p?.on) return;
    const onAccounts = (...a: unknown[]) => {
      const accounts = a[0] as string[];
      if (!accounts?.[0]) {
        setAddress(null);
        setActive(null);
        setBalances(null);
        localStorage.removeItem(STORE);
        toast("Your wallet disconnected or locked.", "indigo");
      } else {
        setAddress(accounts[0] as `0x${string}`);
        setBalances(null);
        toast(`Wallet account changed to ${shortAddress(accounts[0])}.`, "indigo");
      }
    };
    const onChain = (...a: unknown[]) => setChainId(parseChain(a[0]));
    p.on("accountsChanged", onAccounts);
    p.on("chainChanged", onChain);
    return () => {
      p.removeListener?.("accountsChanged", onAccounts);
      p.removeListener?.("chainChanged", onChain);
    };
  }, [active, toast]);

  const refreshBalances = useCallback(async () => {
    if (!address) return;
    setBalancesLoading(true);
    try {
      const { readWalletBalances } = await walletLib();
      const b = await readWalletBalances(address, CELO_RPC_URL);
      setBalances({ ...b, at: Date.now() });
      setBalancesError(null);
    } catch (e) {
      setBalancesError(`Could not read balances from Celo: ${(e as Error).message ?? e}`);
    } finally {
      setBalancesLoading(false);
    }
  }, [address]);

  useEffect(() => {
    if (address) void refreshBalances();
  }, [address, refreshBalances]);

  const connect = useCallback(
    async (rdns?: string) => {
      const d = rdns ? discovered.current.get(rdns) : wallets[0];
      if (!d) {
        setError("No browser wallet found. Install MetaMask (or another EVM wallet) and reload this page.");
        return;
      }
      setConnecting(true);
      setError(null);
      try {
        const accounts = (await d.provider.request({ method: "eth_requestAccounts" })) as string[];
        if (!accounts[0]) throw new Error("The wallet returned no account.");
        const cid = parseChain(await d.provider.request({ method: "eth_chainId" }));
        setActive(d);
        setAddress(accounts[0] as `0x${string}`);
        setChainId(cid);
        localStorage.setItem(STORE, d.info.rdns);
        toast(`Connected ${shortAddress(accounts[0])}.`);
      } catch (e) {
        setError(walletErrorText(e));
      } finally {
        setConnecting(false);
      }
    },
    [wallets, toast],
  );

  const disconnect = useCallback(async () => {
    const p = active?.provider;
    localStorage.removeItem(STORE);
    setActive(null);
    setAddress(null);
    setChainId(null);
    setBalances(null);
    setError(null);
    if (p) {
      // EIP-2255. Wallets without it just keep the site authorised; we have forgotten it either way.
      await p.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => {});
    }
    toast("Wallet disconnected.", "indigo");
  }, [active, toast]);

  const switchNetwork = useCallback(async () => {
    if (!active) return false;
    setError(null);
    try {
      const { switchToCelo } = await walletLib();
      await switchToCelo(asViemProvider(active.provider));
      setChainId(parseChain(await active.provider.request({ method: "eth_chainId" })));
      return true;
    } catch (e) {
      setError(walletErrorText(e));
      return false;
    }
  }, [active]);

  const value = useMemo<WalletCtx>(
    () => ({
      ready,
      wallets,
      provider: active?.provider ?? null,
      walletName: active?.info.name ?? null,
      address,
      chainId,
      onCelo: chainId === CELO_CHAIN_ID,
      connecting,
      error,
      connect,
      disconnect,
      switchNetwork,
      balances,
      balancesLoading,
      balancesError,
      refreshBalances,
    }),
    [ready, wallets, active, address, chainId, connecting, error, connect, disconnect, switchNetwork, balances, balancesLoading, balancesError, refreshBalances],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const networkName = (id: number | null) => (id === CELO_CHAIN_ID ? "Celo" : id === 11142220 ? "Celo Sepolia (testnet)" : id === null ? "Unknown network" : `Chain ${id}`);

export function tokenBalance(b: Balances | null, symbol: string): bigint | null {
  return b?.tokens.find((t) => t.symbol === symbol)?.balance ?? null;
}

/** Top-bar control: connect, or show the connected account with network, balances and actions. */
export function WalletButton() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  if (!w.ready) return <span className="skeleton h-9 w-36" aria-hidden />;

  if (!w.address) {
    if (w.wallets.length === 0) {
      return (
        <a className="btn" href="https://metamask.io/download/" target="_blank" rel="noreferrer" title="No browser wallet was found in this browser.">
          <Icon name="wallet" className="h-4 w-4" /> Install a wallet
        </a>
      );
    }
    return (
      <div className="relative" ref={box}>
        <button className="btn-primary" disabled={w.connecting} onClick={() => (w.wallets.length > 1 ? setOpen((o) => !o) : void w.connect(w.wallets[0]!.info.rdns))}>
          <Icon name="wallet" className="h-4 w-4" />
          {w.connecting ? "Check your wallet…" : "Connect wallet"}
        </button>
        {open && (
          <div className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lift">
            <p className="px-2.5 py-1.5 text-xs text-slate-500">Choose a wallet</p>
            {w.wallets.map((d) => (
              <button
                key={d.info.rdns}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-slate-50"
                onClick={() => {
                  setOpen(false);
                  void w.connect(d.info.rdns);
                }}
              >
                {d.info.icon ? <img src={d.info.icon} alt="" className="h-5 w-5 rounded" /> : <Icon name="wallet" className="h-5 w-5 text-slate-400" />}
                {d.info.name}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const usdt = tokenBalance(w.balances, "USDT");
  return (
    <div className="relative" ref={box}>
      <button
        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium shadow-sm transition ${w.onCelo ? "border-slate-300 bg-white hover:bg-slate-50" : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <span className={`h-2 w-2 rounded-full ${w.onCelo ? "bg-emerald-500" : "bg-amber-500"}`} />
        <span className="mono text-[13px]">{shortAddress(w.address)}</span>
        <span className="hidden text-xs text-slate-500 lg:inline">{w.onCelo ? "Celo" : "Wrong network"}</span>
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-4 shadow-lift" role="dialog" aria-label="Wallet">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs text-slate-500">{w.walletName ?? "Wallet"}</p>
              <p className="mono mt-0.5 break-all text-[13px] text-slate-900">{w.address}</p>
            </div>
            <CopyButton text={w.address} label="" />
          </div>
          <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span className="text-slate-500">Network</span>
            <span className={`font-medium ${w.onCelo ? "text-emerald-700" : "text-amber-700"}`}>{networkName(w.chainId)}</span>
          </div>
          {!w.onCelo && (
            <button className="btn-primary mt-2 w-full" onClick={() => void w.switchNetwork()}>
              Switch to Celo Mainnet
            </button>
          )}
          <div className="mt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wider text-slate-500">Balances on Celo</span>
              <button className="btn-ghost" onClick={() => void w.refreshBalances()} disabled={w.balancesLoading} aria-label="Refresh balances">
                <Icon name="refresh" className={`h-3.5 w-3.5 ${w.balancesLoading ? "animate-spin" : ""}`} />
              </button>
            </div>
            {w.balancesError && <p className="mt-1 text-xs text-red-600">{w.balancesError}</p>}
            {!w.balances && w.balancesLoading && <div className="skeleton mt-2 h-16" />}
            {w.balances && (
              <dl className="mt-1.5 space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">CELO</dt>
                  <dd className="num font-medium">{formatBase(w.balances.native, 18, 4)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">USD₮</dt>
                  <dd className="num font-medium">{usdt === null ? "unavailable" : formatBase(usdt, 6, 6)}</dd>
                </div>
                {w.balances.tokens
                  .filter((t) => t.symbol !== "USDT" && t.balance > 0n)
                  .map((t) => (
                    <div key={t.symbol} className="flex justify-between">
                      <dt className="text-slate-500">{t.symbol}</dt>
                      <dd className="num font-medium">{formatBase(t.balance, t.decimals, 4)}</dd>
                    </div>
                  ))}
              </dl>
            )}
          </div>
          {w.error && <p className="mt-2 text-xs text-red-600">{w.error}</p>}
          <div className="mt-4 flex gap-2">
            <a className="btn btn-sm flex-1" href={`https://celoscan.io/address/${w.address}`} target="_blank" rel="noreferrer">
              CeloScan <Icon name="external" className="h-3 w-3" />
            </a>
            <button
              className="btn-danger btn-sm flex-1"
              onClick={() => {
                setOpen(false);
                void w.disconnect();
              }}
            >
              <Icon name="logout" className="h-3.5 w-3.5" /> Disconnect
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Inline notice used by pages that need a wallet on Celo (payments). */
export function WalletRequirement() {
  const w = useWallet();
  if (!w.ready) return null;
  if (!w.address) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
        <span className="flex items-center gap-2">
          <Icon name="wallet" className="h-4 w-4" /> Connect your wallet to sign payments. PayLadder never asks for your private key or seed phrase.
        </span>
        {w.wallets.length > 0 ? (
          <button className="btn-primary btn-sm" disabled={w.connecting} onClick={() => void w.connect()}>
            {w.connecting ? "Check your wallet…" : "Connect wallet"}
          </button>
        ) : (
          <a className="btn btn-sm" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
            Install MetaMask
          </a>
        )}
      </div>
    );
  }
  if (!w.onCelo) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <span className="flex items-center gap-2">
          <Icon name="alert" className="h-4 w-4" /> Your wallet is on {networkName(w.chainId)}. Payments are only supported on Celo Mainnet (chain 42220).
        </span>
        <button className="btn-primary btn-sm" onClick={() => void w.switchNetwork()}>
          Switch to Celo
        </button>
      </div>
    );
  }
  return null;
}
