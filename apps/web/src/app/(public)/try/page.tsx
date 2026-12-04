"use client";
// The public sandbox wizard (Celo Sepolia). Seven steps; the visitor's passkey signs the admin actions
// (create, grant, identity, revoke) in this browser; the server holds only the agent's session key.
// The Altana SDK loads on demand (dynamic import), never during server rendering.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { TxLink, WhySafe } from "@/components/public";
import { CopyButton } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { formatBase, formatRateWad } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";
import {
  ATTACKS,
  DEMO_RECIPIENT,
  loadVisitor,
  saveVisitor,
  sbx,
  type AttackResult,
  type SandboxConfig,
  type SandboxPayout,
  type StoredVisitor,
  type WalletState,
} from "@/lib/sandbox";

type Eth = { request(a: { method: string; params?: unknown[] }): Promise<unknown> };
const eth = (): Eth | undefined => (typeof window === "undefined" ? undefined : (window as unknown as { ethereum?: Eth }).ethereum);
const chainLib = () => import("@payladder/chain/browser");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const IDENTITY_SKIP = "payladder.sandbox.identitySkipped";

function msg(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  const m = e instanceof Error ? e.message : String(e);
  return m.split("\n")[0]!.slice(0, 400);
}

/** POST a confirmation the server checks onchain; the chain may lag a few seconds behind the SDK. */
async function confirmOnchain<T>(path: string, body: unknown, token: string, retryCodes: string[]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await sbx<T>(path, { method: "POST", body, token });
    } catch (e) {
      if (i < 8 && e instanceof ApiError && retryCodes.includes(e.code)) {
        await sleep(3000);
        continue;
      }
      throw e;
    }
  }
}

export default function TryPage() {
  const { t } = useI18n();
  const [cfg, setCfg] = useState<SandboxConfig | null>(null);
  const [off, setOff] = useState<string | null>(null);
  const [visitor, setVisitor] = useState<StoredVisitor | null>(null);
  const [state, setState] = useState<WalletState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<ReactNode>(null);
  const [skipId, setSkipId] = useState(false);
  const [attackResults, setAttackResults] = useState<Record<string, AttackResult>>({});
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("2000");
  const [passkeyOk, setPasskeyOk] = useState(true);

  useEffect(() => {
    setVisitor(loadVisitor());
    setSkipId(localStorage.getItem(IDENTITY_SKIP) === "1");
    setPasskeyOk(typeof window !== "undefined" && "PublicKeyCredential" in window);
    sbx<SandboxConfig>("/sandbox/config").then((c) => (c.enabled ? setCfg(c) : setOff(t("try.off"))), (e) => setOff(e instanceof ApiError && e.code === "unreachable" ? t("common.unreachable") : t("try.off")));
  }, [t]);

  const reload = useCallback(async (v: StoredVisitor | null = visitor) => {
    if (!v) return setState(null);
    try {
      setState(await sbx<WalletState>(`/sandbox/wallets/${v.address}`, { token: v.token }));
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 404)) {
        saveVisitor(null);
        setVisitor(null);
        setState(null);
      } else setErr(msg(e));
    }
  }, [visitor]);

  useEffect(() => {
    void reload();
  }, [reload]);

  async function run(name: string, f: () => Promise<void>) {
    setBusy(name);
    setErr(null);
    setNote(null);
    try {
      await f();
    } catch (e) {
      setErr(msg(e));
    } finally {
      setBusy(null);
      await reload();
    }
  }

  // ---- actions ----
  const createWallet = () =>
    run("create", async () => {
      const m = await chainLib();
      const w = await m.createSandboxPasskeyWallet(cfg!.attributionCode);
      const r = await sbx<{ token: string }>("/sandbox/wallets", { method: "POST", body: { address: w.address, passkeyId: w.passkey.id } });
      const v: StoredVisitor = { address: w.address, token: r.token, passkey: w.passkey };
      saveVisitor(v);
      setVisitor(v);
      localStorage.removeItem(IDENTITY_SKIP);
      setSkipId(false);
      await reload(v);
    });

  const faucet = () =>
    run("faucet", async () => {
      const r = await sbx<{ txs: { hash: string; url: string }[] }>(`/sandbox/wallets/${visitor!.address}/faucet`, { method: "POST", token: visitor!.token });
      setNote(
        <span className="flex flex-wrap gap-3">
          {r.txs.map((x, i) => (
            <TxLink key={x.hash} href={x.url}>{`tx ${i + 1}`}</TxLink>
          ))}
        </span>,
      );
    });

  const fundFromWallet = () =>
    run("fund", async () => {
      const provider = eth();
      if (!provider) throw new Error("No browser wallet (MetaMask, Rabby…) found.");
      const m = await chainLib();
      const hash = await m.fundFromExtensionWallet(provider as never, visitor!.address, BigInt(cfg!.faucet.drop.nativeWei));
      setNote(<TxLink href={`${cfg!.explorer}/tx/${hash}`}>{hash}</TxLink>);
      await sleep(6000);
    });

  const grant = () =>
    run("grant", async () => {
      const v = visitor!;
      const k = await sbx<{ sessionAddress: `0x${string}`; sessionPublicKey: `0x${string}`; expiry: number; permissions: SandboxConfig["permissions"]; feeSpendLimit: string }>(
        `/sandbox/wallets/${v.address}/session-key`,
        { method: "POST", token: v.token },
      );
      const m = await chainLib();
      const r = await m.grantAgentSession({
        attributionCode: cfg!.attributionCode,
        wallet: v.address,
        passkey: v.passkey,
        sessionAddress: k.sessionAddress,
        sessionPublicKey: k.sessionPublicKey,
        permissions: k.permissions as never,
        expiry: k.expiry,
        feeSpendLimit: BigInt(k.feeSpendLimit),
      });
      if (r.status !== "granted") throw new Error(r.failure ?? "The grant did not confirm.");
      await confirmOnchain(`/sandbox/wallets/${v.address}/granted`, { txHash: r.txHash, session: r.session }, v.token, ["not_on_chain"]);
    });

  const identity = () =>
    run("identity", async () => {
      const v = visitor!;
      const m = await chainLib();
      const out = (await m.registerSandboxAgentIdentity({ attributionCode: cfg!.attributionCode, wallet: v.address, passkey: v.passkey })) as {
        status: string;
        agentId?: string;
        transactionHash?: string;
        reason?: string;
      };
      if (out.status === "failed") throw new Error(out.reason ?? "ERC-8004 registration failed.");
      await confirmOnchain(
        `/sandbox/wallets/${v.address}/identity`,
        { ...(out.agentId ? { agentId: out.agentId } : {}), ...(out.transactionHash ? { txHash: out.transactionHash } : {}) },
        v.token,
        ["no_identity"],
      );
    });

  const skipIdentity = () => {
    localStorage.setItem(IDENTITY_SKIP, "1");
    setSkipId(true);
  };

  const quote = () =>
    run("quote", async () => {
      await sbx(`/sandbox/wallets/${visitor!.address}/quote`, { method: "POST", token: visitor!.token, body: { recipient: recipient.trim(), amount: amount.trim() } });
    });

  const decide = (p: SandboxPayout, action: "approve" | "reject") => run(action, async () => void (await sbx(`/sandbox/payouts/${p.id}/${action}`, { method: "POST", token: visitor!.token })));

  const attack = (id: string) =>
    run(`attack:${id}`, async () => {
      const r = await sbx<AttackResult>(`/sandbox/wallets/${visitor!.address}/attack`, { method: "POST", token: visitor!.token, body: { attack: id } });
      setAttackResults((s) => ({ ...s, [id]: r }));
    });

  const revoke = () =>
    run("revoke", async () => {
      const v = visitor!;
      const m = await chainLib();
      const r = await m.revokeAgentSession({ attributionCode: cfg!.attributionCode, wallet: v.address, passkey: v.passkey, sessionPublicKey: state!.session!.publicKey });
      await confirmOnchain(`/sandbox/wallets/${v.address}/revoked`, r.txHash ? { txHash: r.txHash } : {}, v.token, ["still_live"]);
    });

  const useMine = () =>
    run("mine", async () => {
      const a = (await eth()?.request({ method: "eth_requestAccounts" })) as string[] | undefined;
      if (!a?.[0]) throw new Error("No browser wallet (MetaMask, Rabby…) found.");
      setRecipient(a[0]);
    });

  const startOver = () => {
    if (!window.confirm(t("try.resetConfirm"))) return;
    saveVisitor(null);
    localStorage.removeItem(IDENTITY_SKIP);
    setVisitor(null);
    setState(null);
    setAttackResults({});
  };

  // ---- progress ----
  const s = state?.steps;
  const done = useMemo(
    () => [Boolean(visitor), Boolean(s?.funded), Boolean(s?.granted), Boolean(s?.identity) || skipId, Boolean(s?.paid), Boolean(s?.hacked), Boolean(s?.revoked && s?.blockedAfterRevoke)],
    [visitor, s, skipId],
  );
  const current = done.findIndex((d) => !d);
  const pct = Math.round((done.filter(Boolean).length / done.length) * 100);
  const pending = state?.payouts.find((p) => p.status === "AWAITING_APPROVAL");
  const lastPaid = state?.payouts.find((p) => p.status === "PAID");
  const lastFailed = state?.payouts[0]?.status === "FAILED" ? state.payouts[0] : null;

  if (off) {
    return (
      <div className="card flex items-center gap-3 text-sm">
        <Icon name="info" className="h-5 w-5 text-slate-400" /> {off}
      </div>
    );
  }
  if (!cfg) return <p className="muted text-sm">{t("common.loading")}</p>;

  const dec = cfg.tokenDecimals;
  const step = (i: number, title: MessageKey, desc: MessageKey, why: MessageKey, body: ReactNode, summary?: ReactNode) => {
    const isDone = done[i];
    const isCurrent = i === current;
    return (
      <li key={i} className={`card ${isCurrent ? "ring-2 ring-indigo-500/40" : ""} ${!isDone && !isCurrent ? "opacity-50" : ""}`}>
        <div className="flex items-start gap-3">
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
              isDone ? "bg-emerald-500 text-white" : isCurrent ? "bg-indigo-600 text-white" : "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-200"
            }`}
          >
            {isDone ? <Icon name="check" className="h-4 w-4" /> : i + 1}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">{t(title)}</h2>
            <p className="muted text-sm">{t(desc)}</p>
            {isDone && summary && <div className="mt-2 text-sm">{summary}</div>}
            {isCurrent && (
              <div className="mt-3 space-y-3">
                {body}
                <WhySafe>{t(why)}</WhySafe>
              </div>
            )}
          </div>
        </div>
      </li>
    );
  };

  const btn = (name: string, label: MessageKey, onClick: () => void, primary = true, disabled = false) => (
    <button className={primary ? "btn-primary" : "btn"} onClick={onClick} disabled={busy !== null || disabled}>
      {busy === name && <Icon name="refresh" className="h-4 w-4 animate-spin" />} {t(label)}
    </button>
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("try.title")}</h1>
        <p className="muted mt-1 text-sm">{t("try.subtitle")}</p>
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <Icon name="info" className="h-3.5 w-3.5" /> {t("try.label")}
        </p>
      </div>

      <div>
        <div className="flex justify-between text-xs">
          <span className="muted">{t("try.progress")}</span>
          <span className="font-medium tabular-nums">{pct}%</span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div className="h-full rounded-full bg-indigo-600 transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {err && (
        <div role="alert" data-error className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" /> <span className="break-words">{err}</span>
        </div>
      )}
      {note && <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-800 dark:bg-slate-900">{note}</div>}

      <ol className="space-y-3">
        {step(
          0,
          "s1.t",
          "s1.d",
          "s1.why",
          passkeyOk ? btn("create", "s1.btn", createWallet) : <p className="text-sm text-red-600">{t("try.noPasskey")}</p>,
          visitor && (
            <span className="flex flex-wrap items-center gap-2">
              {t("s1.done")}: <TxLink href={`${cfg.explorer}/address/${visitor.address}`}>{visitor.address}</TxLink>
              <CopyButton text={visitor.address} />
            </span>
          ),
        )}

        {step(
          1,
          "s2.t",
          "s2.d",
          "s2.why",
          <div className="flex flex-wrap items-center gap-2">
            {cfg.faucet.enabled && btn("faucet", "s2.btn", faucet)}
            {btn("fund", "s2.fund", fundFromWallet, false)}
            <a className="link text-xs" href="https://faucet.celo.org/celo-sepolia" target="_blank" rel="noreferrer">
              {t("s2.official")}
            </a>
          </div>,
          state?.balances && (
            <span className="muted tabular-nums">
              {t("s2.balances")}: {formatBase(state.balances.native, 18, 4)} S-CELO · {formatBase(state.balances.tusdt, dec)} tUSDT · {formatBase(state.balances.tngn, dec)} tNGN
            </span>
          ),
        )}

        {step(
          2,
          "s3.t",
          "s3.d",
          "s3.why",
          <>
            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="muted text-xs font-semibold uppercase">{t("s3.calls")}</div>
                <ul className="mt-1 space-y-0.5 font-mono text-xs">
                  <li>tUSDT.approve(spender, amount)</li>
                  <li>MockReactor.swap(…)</li>
                  <li>tNGN.transfer(to, amount)</li>
                </ul>
              </div>
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                <div className="muted text-xs font-semibold uppercase">{t("s3.caps")}</div>
                <ul className="mt-1 space-y-0.5 tabular-nums">
                  <li>{formatBase(cfg.limits.tusdtPerDay, dec)} tUSDT</li>
                  <li>{formatBase(cfg.limits.tngnPerDay, dec)} tNGN</li>
                  <li>
                    {formatBase(cfg.limits.feeNativePerDay, 18)} S-CELO <span className="muted text-xs">({t("s3.fees")})</span>
                  </li>
                </ul>
                <div className="muted mt-1 text-xs">
                  {t("s3.expiry")}: {cfg.limits.ttlSeconds / 3600} h
                </div>
              </div>
            </div>
            <p className="muted text-xs">{t("s3.keystore")}</p>
            {btn("grant", "s3.btn", grant)}
          </>,
          state?.session?.grantTx ? <TxLink href={`${cfg.explorer}/tx/${state.session.grantTx}`}>{state.session.grantTx}</TxLink> : null,
        )}

        {step(
          3,
          "s4.t",
          "s4.d",
          "s4.why",
          <div className="flex flex-wrap gap-2">
            {btn("identity", "s4.btn", identity)}
            <button className="btn" onClick={skipIdentity} disabled={busy !== null}>
              {t("s4.skip")}
            </button>
          </div>,
          state?.identity ? (
            <span>
              ERC-8004 {state.identity.agentId && !state.identity.agentId.startsWith("owned:") ? `#${state.identity.agentId}` : "✓"}{" "}
              {state.identity.tx && <TxLink href={`${cfg.explorer}/tx/${state.identity.tx}`}>{t("common.viewTx")}</TxLink>}
            </span>
          ) : (
            <span className="muted">{t("s4.skip")}</span>
          ),
        )}

        {step(
          4,
          "s5.t",
          "s5.d",
          "s5.why",
          pending ? (
            <QuoteCard p={pending} t={t} busy={busy} onApprove={() => decide(pending, "approve")} onReject={() => decide(pending, "reject")} />
          ) : (
            <div className="space-y-2">
              {lastFailed && <p className="text-sm text-red-600">{lastFailed.error}</p>}
              <label className="label">
                {t("s5.recipient")}
                <input className="input mt-1 font-mono" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="0x…" />
              </label>
              <div className="flex flex-wrap gap-2">
                <button className="btn-ghost" onClick={() => setRecipient(DEMO_RECIPIENT)}>
                  {t("s5.demo")}
                </button>
                {eth() && (
                  <button className="btn-ghost" onClick={useMine}>
                    {t("s5.mine")}
                  </button>
                )}
              </div>
              <label className="label">
                {t("s5.amount")}
                <input className="input mt-1 w-40 tabular-nums" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              {btn("quote", "s5.quote", quote, true, !/^0x[0-9a-fA-F]{40}$/.test(recipient.trim()) || !/^[0-9]+(\.[0-9]{1,6})?$/.test(amount.trim()))}
            </div>
          ),
          lastPaid && <PaidSummary p={lastPaid} t={t} />,
        )}

        {step(
          5,
          "s6.t",
          "s6.d",
          "s6.why",
          <div className="space-y-2">
            {ATTACKS.map((id) => (
              <AttackRow key={id} id={id} t={t} result={attackResults[id] ?? fromState(state, id)} busy={busy} onRun={() => attack(id)} />
            ))}
          </div>,
          <span className="text-emerald-700 dark:text-emerald-400">
            {state?.attacks.filter((a) => a.outcome === "refused" && a.attack !== "after_revoke").length} × {t("s6.refused")}
          </span>,
        )}

        {step(
          6,
          "s7.t",
          "s7.d",
          "s7.why",
          !s?.revoked ? (
            btn("revoke", "s7.btn", revoke)
          ) : (
            <AttackRow id="after_revoke" label="s7.try" t={t} result={attackResults["after_revoke"] ?? fromState(state, "after_revoke")} busy={busy} onRun={() => attack("after_revoke")} />
          ),
          <span className="font-medium text-emerald-700 dark:text-emerald-400">{t("s7.done")}</span>,
        )}
      </ol>

      {current === -1 && lastPaid && (
        <div className="card flex flex-wrap items-center justify-between gap-3">
          <span className="font-medium">{t("s7.done")}</span>
          <Link className="btn-primary" href={lastPaid.receiptPath}>
            <Icon name="receipt" className="h-4 w-4" /> {t("s5.receipt")}
          </Link>
        </div>
      )}
      {visitor && (
        <button className="btn-ghost" onClick={startOver}>
          {t("try.reset")}
        </button>
      )}
    </div>
  );
}

type T = (k: MessageKey) => string;

function fromState(state: WalletState | null, id: string): AttackResult | undefined {
  const a = state?.attacks.find((x) => x.attack === id);
  return a ? { attack: id, rule: id === "after_revoke" ? "revoked" : id === "over_cap" ? "spend_cap" : "allowlist", outcome: a.outcome === "succeeded" ? "succeeded" : "refused", detail: a.detail, txHash: a.txHash, txUrl: null } : undefined;
}

function AttackRow({ id, label, t, result, busy, onRun }: { id: string; label?: MessageKey; t: T; result: AttackResult | undefined; busy: string | null; onRun: () => void }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{t(label ?? (`s6.${id}` as MessageKey))}</span>
        <button className="btn btn-sm" onClick={onRun} disabled={busy !== null}>
          {busy === `attack:${id}` ? <Icon name="refresh" className="h-3.5 w-3.5 animate-spin" /> : <Icon name="play" className="h-3.5 w-3.5" />}
        </button>
      </div>
      {result && (
        <div className={`mt-2 text-xs ${result.outcome === "refused" ? "text-emerald-800 dark:text-emerald-300" : "font-semibold text-red-700"}`}>
          <strong>{result.outcome === "refused" ? `✓ ${t("s6.refused")}` : `✗ ${t("s6.succeeded")}`}</strong> · {t(`s6.rule.${result.rule}` as MessageKey)}
          <div className="muted mt-1 break-words font-mono">{result.detail}</div>
          {result.txUrl && <TxLink href={result.txUrl}>{result.txHash}</TxLink>}
        </div>
      )}
    </div>
  );
}

function QuoteCard({ p, t, busy, onApprove, onReject }: { p: SandboxPayout; t: T; busy: string | null; onApprove: () => void; onReject: () => void }) {
  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-sm dark:border-indigo-900 dark:bg-indigo-950/30">
      <dl className="grid grid-cols-[10rem_1fr] gap-1 tabular-nums">
        <dt className="muted">{t("s5.gets")}</dt>
        <dd className="break-all">
          {formatBase(p.buyAmount, 6)} tNGN → <span className="font-mono text-xs">{p.recipient}</span>
        </dd>
        <dt className="muted">{t("s5.pays")}</dt>
        <dd>{formatBase(p.sellAmount, 6)} tUSDT</dd>
        <dt className="muted">{t("s5.rate")}</dt>
        <dd>{formatRateWad(p.rateWad)} tNGN / tUSDT</dd>
        <dt className="muted">{t("s5.ref")}</dt>
        <dd>{formatRateWad(p.referenceRateWad)}</dd>
        <dt className="muted">{t("s5.dev")}</dt>
        <dd>{p.deviationBps} bps</dd>
      </dl>
      <div className="mt-3 flex gap-2">
        <button className="btn-primary" onClick={onApprove} disabled={busy !== null}>
          {busy === "approve" && <Icon name="refresh" className="h-4 w-4 animate-spin" />} {t("s5.approve")}
        </button>
        <button className="btn" onClick={onReject} disabled={busy !== null}>
          {t("s5.reject")}
        </button>
      </div>
    </div>
  );
}

function PaidSummary({ p, t }: { p: SandboxPayout; t: T }) {
  return (
    <div className="space-y-1">
      <div>
        ✓ {t("s5.paid")} {formatBase(p.buyAmount, 6)} tNGN · {formatBase(p.sellAmount, 6)} tUSDT
      </div>
      <div className="flex flex-wrap gap-3 text-xs">
        <TxLink href={p.swapTxUrl}>{t("s5.swapTx")}</TxLink>
        <TxLink href={p.payTxUrl}>{t("s5.payTx")}</TxLink>
        <Link className="link" href={p.receiptPath}>
          {t("s5.receipt")} →
        </Link>
      </div>
      <div className="muted text-xs">
        {t("s5.tag")}: <code>{p.tagCodes.join(",") || "—"}</code>
      </div>
    </div>
  );
}
