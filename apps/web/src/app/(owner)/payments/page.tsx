"use client";
// Send a stablecoin payment from the owner's own wallet on Celo mainnet.
// Draft (this form) → Review → server policy check → Pending approval or Awaiting signature → the wallet
// signs and broadcasts → Processing → Confirmed / Failed after the server reads the mined receipt.
import { toBase } from "@payladder/core";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useApi } from "@/components/auth";
import { Icon } from "@/components/icons";
import { PaymentActions, PaymentStatus, PaymentTimeline, paymentAmount, usePaymentRunner } from "@/components/payments";
import { Dialog, EmptyState, ErrorBox, errorText, PageTitle, Skeleton, useLoad, useToast } from "@/components/ui";
import { tokenBalance, useWallet, WalletRequirement } from "@/components/wallet";
import { TOKEN_DECIMALS, type PaymentReview, type Recipient, type Settings, type WalletPayment } from "@/lib/api";
import { formatBase, formatIct, shortAddress } from "@/lib/format";

const TOKENS = ["USDT", "cNGN", "IDRX", "wARS", "wBRL", "wMXN", "wCOP"] as const;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const tokenLabel = (t: string) => (t === "USDT" ? "USD₮" : t);

interface Draft {
  recipientId: string;
  toAddress: string;
  token: string;
  amount: string;
  memo: string;
}
const EMPTY: Draft = { recipientId: "", toAddress: "", token: "USDT", amount: "", memo: "" };

/** Client-side checks before the server's own (which are authoritative). Amounts never go through floats. */
function validate(d: Draft): { errors: Partial<Record<keyof Draft, string>>; base: bigint | null } {
  const errors: Partial<Record<keyof Draft, string>> = {};
  if (!ADDRESS.test(d.toAddress.trim())) errors.toAddress = "Enter a 0x address with 40 hex characters.";
  else if (/^0x0{40}$/i.test(d.toAddress.trim())) errors.toAddress = "The zero address cannot receive payments.";
  const decimals = TOKEN_DECIMALS[d.token];
  let base: bigint | null = null;
  if (decimals === undefined) errors.token = "Choose a supported token.";
  else if (!/^\d+(\.\d+)?$/.test(d.amount.trim())) errors.amount = "Enter an amount such as 25 or 12.50.";
  else {
    const frac = d.amount.trim().split(".")[1] ?? "";
    if (frac.length > decimals) errors.amount = `${tokenLabel(d.token)} has ${decimals} decimals; use at most ${decimals} digits after the point.`;
    else {
      base = toBase(d.amount.trim(), decimals);
      if (base <= 0n) errors.amount = "The amount must be greater than zero.";
    }
  }
  if (d.memo.length > 200) errors.memo = "At most 200 characters.";
  return { errors, base };
}

export default function PaymentsPage() {
  const { call } = useApi();
  const toast = useToast();
  const wallet = useWallet();
  const recipients = useLoad<{ items: Recipient[] }>("/recipients");
  const settings = useLoad<Settings>("/settings");
  const list = useLoad<{ items: WalletPayment[] }>("/payments");
  const [items, setItems] = useState<WalletPayment[] | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [touched, setTouched] = useState(false);
  const [review, setReview] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [preview, setPreview] = useState<PaymentReview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    if (list.data) setItems(list.data.items);
  }, [list.data]);

  const onUpdate = useCallback((p: WalletPayment) => setItems((xs) => (xs ? (xs.some((x) => x.id === p.id) ? xs.map((x) => (x.id === p.id ? p : x)) : [p, ...xs]) : [p])), []);
  const runner = usePaymentRunner(onUpdate);

  const { errors, base } = useMemo(() => validate(draft), [draft]);
  const valid = Object.keys(errors).length === 0 && base !== null;
  const saved = recipients.data?.items ?? [];
  const matchedRecipient = saved.find((r) => r.address.toLowerCase() === draft.toAddress.trim().toLowerCase()) ?? null;
  const balance = tokenBalance(wallet.balances, draft.token);
  const overBalance = base !== null && balance !== null && base > balance;

  const s = settings.data;
  const policyHints: string[] = [];
  if (s && base !== null) {
    if (s.paused) policyHints.push("Payments are paused: the server will refuse this payment until you resume on the Policies page.");
    if (s.allowlistOnly && !matchedRecipient) policyHints.push("The recipient allowlist is on and this address is not a saved recipient: it will be refused.");
    if (draft.token === "USDT" && base > BigInt(s.perPayoutMaxUsdt)) policyHints.push(`Above the ${formatBase(s.perPayoutMaxUsdt, 6)} USD₮ per-payment maximum: it will need your approval first.`);
    if (draft.token !== "USDT") policyHints.push("Payments in local stablecoins always need an explicit approval (no USD₮ limit applies to them).");
  }

  function pickRecipient(id: string) {
    const r = saved.find((x) => String(x.id) === id);
    setDraft((d) => ({ ...d, recipientId: id, ...(r ? { toAddress: r.address, token: r.token in TOKEN_DECIMALS ? r.token : d.token } : {}) }));
  }

  // AI review: the server explains what its policy check will decide for this draft (nothing is saved).
  useEffect(() => {
    if (!review) return;
    let live = true;
    setPreview(null);
    setPreviewError(null);
    call<PaymentReview>("/payments/preview", {
      method: "POST",
      body: { toAddress: draft.toAddress.trim(), token: draft.token, amount: draft.amount.trim(), ...(draft.memo.trim() ? { memo: draft.memo.trim() } : {}) },
    })
      .then((r) => live && setPreview(r))
      .catch((e) => live && setPreviewError(errorText(e)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [review]);

  async function create() {
    if (!valid || creating) return;
    setCreating(true);
    setCreateError(null);
    try {
      const p = await call<WalletPayment>("/payments", {
        method: "POST",
        body: { toAddress: draft.toAddress.trim(), token: draft.token, amount: draft.amount.trim(), ...(draft.memo.trim() ? { memo: draft.memo.trim() } : {}) },
      });
      onUpdate(p);
      setReview(false);
      setDraft(EMPTY);
      setTouched(false);
      setFilter("open");
      toast(p.status === "PENDING_APPROVAL" ? `Payment #${p.id} created. A policy asks for your approval before signing.` : `Payment #${p.id} created. Sign it in your wallet to send it.`);
    } catch (e) {
      setCreateError(errorText(e));
    } finally {
      setCreating(false);
    }
  }

  const shown = (items ?? []).filter((p) => filter === "all" || ["PENDING_APPROVAL", "AWAITING_SIGNATURE", "PROCESSING"].includes(p.status));
  const show = (k: keyof Draft) => (touched || draft[k] !== "") && errors[k];

  return (
    <div className="space-y-6">
      <PageTitle title="Send payment" subtitle="Pay a recipient in USD₮ or a local stablecoin from your own wallet on Celo. Your policies are checked before you sign, and a payment is only confirmed once its receipt is mined and verified." />
      <WalletRequirement />

      <div className="grid gap-6 xl:grid-cols-5">
        {/* Create */}
        <section className="card xl:col-span-2">
          <h2 className="section-title">New payment</h2>
          <form
            className="mt-4 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              setTouched(true);
              if (valid) setReview(true);
            }}
            noValidate
          >
            <label className="label">
              Saved recipient
              <select className="input mt-1" value={draft.recipientId} onChange={(e) => pickRecipient(e.target.value)} disabled={recipients.loading && !recipients.data}>
                <option value="">— Enter an address manually —</option>
                {saved.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.country} · {shortAddress(r.address)}
                  </option>
                ))}
              </select>
              {recipients.error && <span className="field-error">{recipients.error}</span>}
            </label>

            <label className="label">
              Recipient address
              <input
                className={`input mono mt-1 ${show("toAddress") ? "input-error" : ""}`}
                placeholder="0x…"
                value={draft.toAddress}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setDraft((d) => ({ ...d, toAddress: e.target.value, recipientId: "" }))}
              />
              {show("toAddress") ? <span className="field-error">{errors.toAddress}</span> : matchedRecipient ? <span className="help">Saved recipient: {matchedRecipient.name}</span> : null}
            </label>

            <div className="grid grid-cols-5 gap-3">
              <label className="label col-span-3">
                Amount
                <input
                  className={`input num mt-1 ${show("amount") ? "input-error" : ""}`}
                  inputMode="decimal"
                  placeholder="0.00"
                  value={draft.amount}
                  onChange={(e) => setDraft((d) => ({ ...d, amount: e.target.value.replace(",", ".") }))}
                />
              </label>
              <label className="label col-span-2">
                Stablecoin
                <select className="input mt-1" value={draft.token} onChange={(e) => setDraft((d) => ({ ...d, token: e.target.value }))}>
                  {TOKENS.map((t) => (
                    <option key={t} value={t}>
                      {tokenLabel(t)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {show("amount") && <span className="field-error -mt-2">{errors.amount}</span>}
            {wallet.address && (
              <p className="-mt-2 text-xs text-slate-500">
                Wallet balance: {balance === null ? (wallet.balancesLoading ? "loading…" : "unavailable") : `${formatBase(balance, TOKEN_DECIMALS[draft.token], 6)} ${tokenLabel(draft.token)}`}
                {overBalance && <span className="ml-1 font-medium text-red-600">· more than your balance</span>}
              </p>
            )}

            <label className="label">
              Description <span className="font-normal text-slate-400">(optional)</span>
              <input className={`input mt-1 ${show("memo") ? "input-error" : ""}`} maxLength={200} placeholder="e.g. Invoice 2026-11, design work" value={draft.memo} onChange={(e) => setDraft((d) => ({ ...d, memo: e.target.value }))} />
              {show("memo") && <span className="field-error">{errors.memo}</span>}
            </label>

            {policyHints.length > 0 && (
              <ul className="space-y-1.5 rounded-lg bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                {policyHints.map((h) => (
                  <li key={h} className="flex gap-1.5">
                    <Icon name="info" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {h}
                  </li>
                ))}
              </ul>
            )}

            <div className="flex gap-2 pt-1">
              <button type="submit" className="btn-primary flex-1" disabled={touched && !valid}>
                Review payment <Icon name="arrow" className="h-4 w-4" />
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDraft(EMPTY);
                  setTouched(false);
                }}
              >
                Clear
              </button>
            </div>
            <p className="text-xs text-slate-500">Reviewing saves nothing. After you create it, the payment is sent only when you sign it in your wallet.</p>
          </form>
        </section>

        {/* Queue */}
        <section className="card-flush xl:col-span-3">
          <div className="card-header">
            <h2 className="section-title">Your payments</h2>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-xs" role="tablist">
              {(["open", "all"] as const).map((f) => (
                <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`rounded-md px-2.5 py-1 font-medium ${filter === f ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>
                  {f === "open" ? "In progress" : "All"}
                </button>
              ))}
            </div>
          </div>
          <div className="p-5">
            <ErrorBox error={list.error} />
            {items === null && !list.error ? (
              <Skeleton rows={4} />
            ) : shown.length === 0 ? (
              <EmptyState icon="send" title={filter === "open" ? "No payments in progress" : "No payments yet"}>
                {filter === "open" ? "Payments waiting for approval, a signature or confirmation appear here." : "Create your first payment with the form."}
              </EmptyState>
            ) : (
              <ul className="space-y-3">
                {shown.map((p) => (
                  <li key={p.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="num text-base font-semibold text-slate-900">{paymentAmount(p)}</span>
                          <PaymentStatus p={p} />
                        </p>
                        <p className="mt-0.5 text-sm text-slate-600">
                          <Link href={`/payments/${p.id}`} className="link">
                            #{p.id}
                          </Link>{" "}
                          · to {p.recipient?.name ?? <span className="mono">{shortAddress(p.toAddress)}</span>} · {formatIct(p.createdAt)}
                        </p>
                        {p.memo && <p className="mt-0.5 text-xs text-slate-500">{p.memo}</p>}
                      </div>
                      <PaymentTimeline p={p} />
                    </div>
                    {p.status === "PENDING_APPROVAL" && p.policyNotes.length > 0 && (
                      <ul className="mt-3 space-y-1 text-xs text-amber-800">
                        {p.policyNotes.map((n) => (
                          <li key={n} className="flex gap-1.5">
                            <Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            {n}
                          </li>
                        ))}
                      </ul>
                    )}
                    {p.status === "FAILED" && p.error && <p className="mt-2 text-xs text-red-700">{p.error}</p>}
                    {p.txHash && (
                      <p className="mono mt-2 truncate text-slate-500" title={p.txHash}>
                        tx {p.txHash}
                      </p>
                    )}
                    <div className="mt-3">
                      <PaymentActions p={p} runner={runner} onUpdate={onUpdate} compact />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {review && base !== null && (
        <Dialog
          title="Review payment"
          onClose={() => !creating && setReview(false)}
          persistent
          footer={
            <>
              <button className="btn" onClick={() => setReview(false)} disabled={creating}>
                Edit
              </button>
              <button className="btn-primary" onClick={() => void create()} disabled={creating || preview?.decision === "blocked"} title={preview?.decision === "blocked" ? "A policy refuses this payment" : undefined}>
                {creating ? "Creating…" : preview?.decision === "needs_approval" ? "Create and request approval" : "Create payment"}
              </button>
            </>
          }
        >
          <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
            <div className="flex gap-4 px-3 py-2">
              <dt className="w-24 shrink-0 text-slate-500">Amount</dt>
              <dd className="num font-semibold">
                {formatBase(base, TOKEN_DECIMALS[draft.token], 18)} {tokenLabel(draft.token)}
              </dd>
            </div>
            <div className="flex gap-4 px-3 py-2">
              <dt className="w-24 shrink-0 text-slate-500">To</dt>
              <dd className="mono min-w-0 break-all">{draft.toAddress.trim()}</dd>
            </div>
            <div className="flex gap-4 px-3 py-2">
              <dt className="w-24 shrink-0 text-slate-500">Recipient</dt>
              <dd>{matchedRecipient ? matchedRecipient.name : <span className="text-amber-700">Not a saved recipient</span>}</dd>
            </div>
            <div className="flex gap-4 px-3 py-2">
              <dt className="w-24 shrink-0 text-slate-500">Network</dt>
              <dd>Celo Mainnet (42220)</dd>
            </div>
            {draft.memo.trim() && (
              <div className="flex gap-4 px-3 py-2">
                <dt className="w-24 shrink-0 text-slate-500">Description</dt>
                <dd>{draft.memo.trim()}</dd>
              </div>
            )}
          </dl>
          <AiReview preview={preview} error={previewError} />
          {overBalance && <p className="mt-3 text-xs font-medium text-red-700">This is more than the {tokenLabel(draft.token)} balance of the connected wallet. The transfer would fail when signed.</p>}
          <p className="mt-3 text-xs text-slate-500">Creating the payment runs the server&apos;s policy checks and records it. Nothing is sent until you sign it in your wallet.</p>
          <ErrorBox error={createError} />
        </Dialog>
      )}
    </div>
  );
}

const CHECK_STYLE = {
  pass: { icon: "check", cls: "text-emerald-600" },
  warn: { icon: "alert", cls: "text-amber-600" },
  fail: { icon: "x", cls: "text-red-600" },
} as const;

/** The server's rule-based review of the draft: same decision the create call enforces. */
function AiReview({ preview, error }: { preview: PaymentReview | null; error: string | null }) {
  if (error) return <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">Review unavailable: {error}</p>;
  if (!preview) return <div className="skeleton mt-3 h-24" aria-label="Reviewing the payment" />;
  const tone = preview.decision === "blocked" ? "border-red-200 bg-red-50" : preview.decision === "needs_approval" ? "border-amber-200 bg-amber-50" : "border-emerald-200 bg-emerald-50";
  return (
    <div className={`mt-3 rounded-lg border p-3 ${tone}`}>
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600">
        <Icon name="bot" className="h-3.5 w-3.5" /> AI review
      </p>
      <p className="mt-1 text-sm font-medium text-slate-900">{preview.summary}</p>
      <ul className="mt-2 space-y-1">
        {[...preview.checks, ...preview.signals].map((c) => (
          <li key={c.id} className="flex gap-1.5 text-xs text-slate-700">
            <Icon name={CHECK_STYLE[c.status].icon} className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${CHECK_STYLE[c.status].cls}`} />
            <span>
              <span className="font-medium">{c.label}:</span> {c.detail}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-slate-500">Rule-based checks by the server. The review never approves or sends anything.</p>
    </div>
  );
}
