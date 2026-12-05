"use client";
// Wallet payments: the signing flow and the actions shared by the Payments and Approvals pages.
//
// Order of a payment (server statuses in apps/server routes/payments.ts):
//   PENDING_APPROVAL ─approve→ AWAITING_SIGNATURE ─(wallet broadcasts, hash recorded)→ PROCESSING
//   PROCESSING ─(receipt mined and the Transfer log matches)→ CONFIRMED, or → FAILED
//   PENDING_APPROVAL / AWAITING_SIGNATURE ─reject→ REJECTED
// A hash from the wallet is never shown as success: the server marks CONFIRMED only after it reads the
// mined receipt and finds the exact ERC-20 Transfer (token, from, to, amount).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { SignCheck, WalletPayment } from "@/lib/api";
import { CELO_RPC_URL } from "@/lib/chainConfig";
import { formatBase, shortAddress } from "@/lib/format";
import { useApi } from "./auth";
import { Icon } from "./icons";
import { Dialog, errorText, StatusBadge, useToast } from "./ui";
import { asViemProvider, useWallet, walletErrorText } from "./wallet";

const walletLib = () => import("@payladder/chain/wallet");
const PENDING_STORE = "payladder.unrecorded.v1";

/** Hashes the wallet broadcast but the server has not recorded yet (API down at that moment). */
type Unrecorded = Record<string, { hash: `0x${string}`; from: `0x${string}` }>;
const readUnrecorded = (): Unrecorded => {
  try {
    return JSON.parse(localStorage.getItem(PENDING_STORE) ?? "{}") as Unrecorded;
  } catch {
    return {};
  }
};
const writeUnrecorded = (u: Unrecorded) => localStorage.setItem(PENDING_STORE, JSON.stringify(u));

export type Stage = "checking" | "switching" | "balance" | "wallet" | "recording" | "mining" | "verifying";
export const STAGE_TEXT: Record<Stage, string> = {
  checking: "Checking the payment against your policies…",
  switching: "Asking your wallet to switch to Celo…",
  balance: "Checking your balance and network fee…",
  wallet: "Confirm the transfer in your wallet…",
  recording: "Recording the transaction hash…",
  mining: "Waiting for the transaction to be mined on Celo…",
  verifying: "Verifying the receipt and the token transfer…",
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const paymentAmount = (p: Pick<WalletPayment, "amount" | "decimals" | "token">) => `${formatBase(p.amount, p.decimals, 6)} ${p.token === "USDT" ? "USD₮" : p.token}`;

/**
 * Runs one payment through signing → broadcast → receipt → verification. One run at a time per page
 * (`busy`), so a double click cannot open two wallet prompts.
 */
export function usePaymentRunner(onUpdate: (p: WalletPayment) => void) {
  const { call } = useApi();
  const wallet = useWallet();
  const toast = useToast();
  const [busy, setBusy] = useState<{ id: number; stage: Stage } | null>(null);
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  const running = useRef(false);

  /** Polls /verify until the server leaves PROCESSING (or we give up; the user can check again later). */
  const verify = useCallback(
    async (id: number, hash?: `0x${string}`) => {
      setBusy({ id, stage: "mining" });
      if (hash) {
        try {
          const { waitForPaymentReceipt } = await walletLib();
          await waitForPaymentReceipt(hash, CELO_RPC_URL, 120_000);
        } catch {
          /* timeout or RPC hiccup: the server check below decides */
        }
      }
      setBusy({ id, stage: "verifying" });
      for (let i = 0; i < 30; i++) {
        const p = await call<WalletPayment>(`/payments/${id}/verify`, { method: "POST" });
        onUpdate(p);
        if (p.status === "CONFIRMED") {
          toast(`Payment #${id} confirmed on Celo${p.tagVerified ? " with the attribution tag" : ""}.`);
          return p;
        }
        if (p.status === "FAILED") {
          setError({ id, text: p.error ?? "The transaction failed onchain." });
          return p;
        }
        await sleep(i < 5 ? 3000 : 6000);
      }
      setError({ id, text: "Still not mined after several minutes. It may still land: use “Check status” later." });
      return null;
    },
    [call, onUpdate, toast],
  );

  const sign = useCallback(
    async (p: WalletPayment) => {
      if (running.current) return;
      running.current = true;
      setError(null);
      try {
        if (!wallet.provider || !wallet.address) throw new Error("Connect your wallet first.");
        if (!wallet.onCelo) {
          setBusy({ id: p.id, stage: "switching" });
          if (!(await wallet.switchNetwork())) throw new Error("Your wallet must be on Celo Mainnet (42220) to sign this payment.");
        }
        setBusy({ id: p.id, stage: "checking" });
        const chk = await call<SignCheck>(`/payments/${p.id}/sign-check`, { method: "POST" });
        const { sendTaggedTokenTransfer, readWalletBalances } = await walletLib();
        const from = wallet.address;
        // Fresh balances before the wallet prompt: a payment that cannot succeed never asks for a signature.
        setBusy({ id: p.id, stage: "balance" });
        const bal = await readWalletBalances(from, CELO_RPC_URL).catch(() => null);
        if (bal) {
          const have = bal.tokens.find((t) => t.symbol === p.token)?.balance;
          if (have !== undefined && have < BigInt(chk.amount)) {
            throw new Error(`Not enough ${p.token === "USDT" ? "USD₮" : p.token}: this wallet holds ${formatBase(have, p.decimals, 6)} and the payment needs ${formatBase(chk.amount, p.decimals, 6)}.`);
          }
          if (bal.native === 0n) throw new Error("This wallet has no CELO to pay the network fee. Add a little CELO and try again.");
        }
        setBusy({ id: p.id, stage: "wallet" });
        const hash = await sendTaggedTokenTransfer({
          provider: asViemProvider(wallet.provider),
          account: from,
          token: chk.token as `0x${string}`,
          to: chk.toAddress as `0x${string}`,
          amount: BigInt(chk.amount),
          attributionCode: chk.attributionCode,
        });
        // Keep the hash locally until the server has it, so it is never lost.
        writeUnrecorded({ ...readUnrecorded(), [p.id]: { hash, from } });
        setBusy({ id: p.id, stage: "recording" });
        const rec = await call<WalletPayment>(`/payments/${p.id}/submitted`, { method: "POST", body: { txHash: hash, fromAddress: from } });
        const u = readUnrecorded();
        delete u[p.id];
        writeUnrecorded(u);
        onUpdate(rec);
        await verify(p.id, hash);
        void wallet.refreshBalances();
      } catch (e) {
        const code = (e as { code?: number; cause?: { code?: number } }).code ?? (e as { cause?: { code?: number } }).cause?.code;
        setError({ id: p.id, text: code !== undefined || (e as Error).name === "WrongNetworkError" ? walletErrorText(e) : errorText(e) });
      } finally {
        setBusy(null);
        running.current = false;
      }
    },
    [wallet, call, onUpdate, verify],
  );

  /** Re-sends a hash the wallet broadcast but the server never recorded. */
  const recordUnrecorded = useCallback(
    async (id: number) => {
      const u = readUnrecorded()[id];
      if (!u || running.current) return;
      running.current = true;
      setError(null);
      try {
        setBusy({ id, stage: "recording" });
        const rec = await call<WalletPayment>(`/payments/${id}/submitted`, { method: "POST", body: { txHash: u.hash, fromAddress: u.from } });
        const all = readUnrecorded();
        delete all[id];
        writeUnrecorded(all);
        onUpdate(rec);
        await verify(id, u.hash);
      } catch (e) {
        setError({ id, text: errorText(e) });
      } finally {
        setBusy(null);
        running.current = false;
      }
    },
    [call, onUpdate, verify],
  );

  const check = useCallback(
    async (id: number) => {
      if (running.current) return;
      running.current = true;
      setError(null);
      try {
        await verify(id);
      } catch (e) {
        setError({ id, text: errorText(e) });
      } finally {
        setBusy(null);
        running.current = false;
      }
    },
    [verify],
  );

  return { busy, error, sign, check, recordUnrecorded, unrecorded: readUnrecordedSafe };
}

function readUnrecordedSafe(id: number): string | null {
  if (typeof window === "undefined") return null;
  return readUnrecorded()[id]?.hash ?? null;
}

const STEPS: { key: string; label: string }[] = [
  { key: "created", label: "Created" },
  { key: "approved", label: "Approved" },
  { key: "signed", label: "Signed & broadcast" },
  { key: "confirmed", label: "Confirmed onchain" },
];

/** Four-step progress line for one payment. */
export function PaymentTimeline({ p }: { p: WalletPayment }) {
  const reached = p.status === "CONFIRMED" ? 4 : p.status === "PROCESSING" || p.status === "FAILED" ? 3 : p.status === "AWAITING_SIGNATURE" ? 2 : 1;
  const bad = p.status === "FAILED" || p.status === "REJECTED";
  return (
    <ol className="flex items-center gap-2 text-xs">
      {STEPS.map((s, i) => {
        const failedHere = bad && i === (p.status === "REJECTED" ? 1 : 3);
        const done = i < reached && !failedHere;
        return (
          <li key={s.key} className="flex items-center gap-2">
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold ${
                failedHere ? "bg-red-100 text-red-700" : done ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-500"
              }`}
            >
              {failedHere ? <Icon name="x" className="h-3 w-3" /> : done ? <Icon name="check" className="h-3 w-3" /> : i + 1}
            </span>
            <span className={failedHere ? "font-medium text-red-700" : done ? "text-slate-800" : "text-slate-400"}>{failedHere ? (p.status === "REJECTED" ? "Rejected" : "Failed") : s.label}</span>
            {i < STEPS.length - 1 && <span className="h-px w-4 bg-slate-300 sm:w-8" />}
          </li>
        );
      })}
    </ol>
  );
}

/** Approve / reject / sign / check buttons for one payment, with confirmation for rejection. */
export function PaymentActions({
  p,
  runner,
  onUpdate,
  compact = false,
}: {
  p: WalletPayment;
  runner: ReturnType<typeof usePaymentRunner>;
  onUpdate: (p: WalletPayment) => void;
  compact?: boolean;
}) {
  const { call } = useApi();
  const toast = useToast();
  const wallet = useWallet();
  const [acting, setActing] = useState<null | "approve" | "reject">(null);
  const [confirmReject, setConfirmReject] = useState(false);
  const [confirmSign, setConfirmSign] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [unrecorded, setUnrecorded] = useState<string | null>(null);
  const busyHere = runner.busy?.id === p.id;
  const anyBusy = runner.busy !== null || acting !== null;

  useEffect(() => setUnrecorded(p.status === "AWAITING_SIGNATURE" ? runner.unrecorded(p.id) : null), [p.status, p.id, runner, runner.busy]);

  async function act(kind: "approve" | "reject") {
    setActing(kind);
    setErr(null);
    try {
      const r = await call<WalletPayment>(`/payments/${p.id}/${kind}`, { method: "POST", ...(kind === "reject" ? { body: reason.trim() ? { reason: reason.trim() } : {} } : {}) });
      onUpdate(r);
      toast(kind === "approve" ? `Payment #${p.id} approved. It is ready to sign.` : `Payment #${p.id} rejected. Nothing was sent.`, kind === "approve" ? "green" : "indigo");
      setConfirmReject(false);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setActing(null);
    }
  }

  const sz = compact ? "btn-sm" : "";
  const rowError = err ?? (runner.error?.id === p.id ? runner.error.text : null);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {p.status === "PENDING_APPROVAL" && (
          <button className={`btn-primary ${sz}`} disabled={anyBusy} onClick={() => void act("approve")}>
            <Icon name="check" className="h-3.5 w-3.5" /> {acting === "approve" ? "Approving…" : "Approve"}
          </button>
        )}
        {p.status === "AWAITING_SIGNATURE" && !unrecorded && (
          <button className={`btn-primary ${sz}`} disabled={anyBusy || !wallet.address} title={!wallet.address ? "Connect your wallet first" : undefined} onClick={() => setConfirmSign(true)}>
            <Icon name="wallet" className="h-3.5 w-3.5" /> {busyHere ? "Signing…" : "Sign in wallet"}
          </button>
        )}
        {p.status === "AWAITING_SIGNATURE" && unrecorded && (
          <button className={`btn-primary ${sz}`} disabled={anyBusy} onClick={() => void runner.recordUnrecorded(p.id)} title={`Your wallet already broadcast ${unrecorded}`}>
            <Icon name="refresh" className="h-3.5 w-3.5" /> Record broadcast transaction
          </button>
        )}
        {(p.status === "PENDING_APPROVAL" || (p.status === "AWAITING_SIGNATURE" && !unrecorded)) && (
          <button className={`btn-danger ${sz}`} disabled={anyBusy} onClick={() => setConfirmReject(true)}>
            Reject
          </button>
        )}
        {p.status === "PROCESSING" && (
          <button className={`btn ${sz}`} disabled={anyBusy} onClick={() => void runner.check(p.id)}>
            <Icon name="refresh" className={`h-3.5 w-3.5 ${busyHere ? "animate-spin" : ""}`} /> {busyHere ? "Checking…" : "Check status"}
          </button>
        )}
        {p.explorerUrl && (
          <a className={`btn ${sz}`} href={p.explorerUrl} target="_blank" rel="noreferrer">
            CeloScan <Icon name="external" className="h-3 w-3" />
          </a>
        )}
      </div>
      {busyHere && runner.busy && (
        <p className="flex items-center gap-2 text-xs text-brand-700" role="status">
          <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
          {STAGE_TEXT[runner.busy.stage]}
        </p>
      )}
      {rowError && (
        <p className="flex items-start gap-1.5 text-xs text-red-700" role="alert">
          <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {rowError}
        </p>
      )}

      {confirmReject && (
        <Dialog
          title={`Reject payment #${p.id}?`}
          onClose={() => setConfirmReject(false)}
          persistent
          footer={
            <>
              <button className="btn" onClick={() => setConfirmReject(false)} disabled={acting !== null}>
                Keep it
              </button>
              <button className="btn-danger" onClick={() => void act("reject")} disabled={acting !== null}>
                {acting === "reject" ? "Rejecting…" : "Reject payment"}
              </button>
            </>
          }
        >
          <p className="text-slate-600">
            {paymentAmount(p)} to {p.recipient?.name ?? shortAddress(p.toAddress)} will not be sent. This cannot be undone; you can create a new payment later.
          </p>
          <label className="label mt-4">
            Reason (optional, saved in the audit log)
            <input className="input mt-1" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </label>
        </Dialog>
      )}

      {confirmSign && (
        <Dialog
          title="Sign a real payment on Celo Mainnet"
          onClose={() => setConfirmSign(false)}
          persistent
          footer={
            <>
              <button className="btn" onClick={() => setConfirmSign(false)}>
                Cancel
              </button>
              <button
                className="btn-primary"
                onClick={() => {
                  setConfirmSign(false);
                  void runner.sign(p);
                }}
              >
                <Icon name="wallet" className="h-4 w-4" /> Open my wallet
              </button>
            </>
          }
        >
          <SignSummary p={p} />
        </Dialog>
      )}
    </div>
  );
}

/** What the wallet is about to be asked to sign. */
export function SignSummary({ p }: { p: WalletPayment }) {
  const wallet = useWallet();
  return (
    <div className="space-y-3">
      <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
        <Row k="Amount" v={<span className="num font-semibold">{paymentAmount(p)}</span>} />
        <Row k="To" v={<span className="mono break-all">{p.toAddress}</span>} />
        {p.recipient && <Row k="Recipient" v={p.recipient.name} />}
        <Row k="From" v={<span className="mono break-all">{wallet.address ?? "Connect a wallet"}</span>} />
        <Row k="Network" v="Celo Mainnet (42220)" />
        {p.memo && <Row k="Description" v={p.memo} />}
      </dl>
      <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        This moves real funds and cannot be reversed. Your wallet shows the final transaction and the network fee (paid in CELO) before you confirm. Check the recipient address there.
      </p>
    </div>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex gap-4 px-3 py-2">
      <dt className="w-24 shrink-0 text-slate-500">{k}</dt>
      <dd className="min-w-0 flex-1 text-slate-900">{v}</dd>
    </div>
  );
}

export function PaymentStatus({ p }: { p: WalletPayment }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusBadge status={p.status} />
      {p.status === "CONFIRMED" && p.tagVerified && (
        <span className="badge bg-brand-50 text-brand-700 ring-brand-200" title={`ERC-8021 tag found onchain: ${p.tagCodes.join(", ")}`}>
          tagged
        </span>
      )}
    </span>
  );
}
