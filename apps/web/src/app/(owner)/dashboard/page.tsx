"use client";
// Dashboard. Every figure comes from the API or from Celo itself; nothing is sample data:
//   /status        agent treasury wallet (USD₮ read onchain), agent session, upcoming payouts
//   /transactions  wallet payments + agent payouts (counts, chart, recent list)
//   /insights      rule-based findings     /settings  active policies
//   connected wallet balances are read from a public Celo RPC (components/wallet.tsx).
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useApi } from "@/components/auth";
import { Icon, type IconName } from "@/components/icons";
import { InsightItem } from "@/components/insights";
import {
  AddressChip,
  Badge,
  CopyButton,
  Dialog,
  EmptyState,
  ErrorBox,
  errorText,
  Meter,
  ModeBadge,
  PageTitle,
  SectionCard,
  Skeleton,
  StatusBadge,
  TextLink,
  useLoad,
  useNow,
  useToast,
  When,
} from "@/components/ui";
import { tokenBalance, useWallet } from "@/components/wallet";
import { settingsWithMode, type Insights, type Obligation, type Recipient, type Settings, type Status, type TransactionRow, type WalletPayment } from "@/lib/api";
import { attention, type Attention } from "@/lib/attention";
import { capPercent, celoscanAddress, countdown, formatBase, formatBps, formatIct, formatUsdt, shortAddress } from "@/lib/format";
import { agentOffByDesign, engineLabel, receiptText, relative, setupSteps, walletSetupSteps } from "@/lib/ux";

const PENDING = new Set(["PENDING_APPROVAL", "AWAITING_SIGNATURE", "PROCESSING"]);

export default function Dashboard() {
  const { call } = useApi();
  const toast = useToast();
  const wallet = useWallet();
  const { data: s, error, reload } = useLoad<Status>("/status");
  const tx = useLoad<{ items: TransactionRow[] }>("/transactions");
  const insights = useLoad<Insights>("/insights");
  const settings = useLoad<Settings>("/settings");
  const recipients = useLoad<{ items: Recipient[] }>("/recipients");
  const obligations = useLoad<{ items: Obligation[] }>("/obligations");
  const now = useNow();
  const [busy, setBusy] = useState(false);

  const reloadTx = tx.reload;
  const reloadObligations = obligations.reload;
  useEffect(() => {
    const t = setInterval(() => {
      void reload();
      void reloadTx();
      void reloadObligations();
    }, 15_000);
    return () => clearInterval(t);
  }, [reload, reloadTx, reloadObligations]);

  async function tick() {
    setBusy(true);
    try {
      const r = await call<{ steps: { id: number; action: string; result: string; error?: string }[] }>("/engine/tick", { method: "POST" });
      const acted = r.steps.filter((x) => x.result !== "skipped" && x.result !== "waiting");
      toast(
        acted.length ? (
          <ul className="space-y-0.5">
            {acted.map((x, i) => (
              <li key={i}>
                <span className="font-medium">#{x.id}</span> {x.action.toLowerCase().replace(/_/g, " ")}: {x.result}
                {x.error ? <span className="muted"> ({x.error})</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          "The agent ran. Nothing to do right now."
        ),
        acted.some((x) => x.error) ? "red" : "indigo",
      );
      await Promise.all([reload(), tx.reload(), obligations.reload(), insights.reload()]);
    } catch (e) {
      toast(errorText(e), "red");
    } finally {
      setBusy(false);
    }
  }

  const rows = useMemo(() => tx.data?.items ?? [], [tx.data]);
  const k = useMemo(
    () => ({
      total: rows.length,
      pending: rows.filter((r) => PENDING.has(r.status)).length,
      completed: rows.filter((r) => r.status === "CONFIRMED").length,
      failed: rows.filter((r) => r.status === "FAILED").length,
      simulated: rows.filter((r) => r.status === "SIMULATED").length,
    }),
    [rows],
  );
  const awaitingAgent = (obligations.data?.items ?? []).filter((o) => o.status === "AWAITING_APPROVAL").length;
  const eng = s ? engineLabel(s.engine) : null;
  const myUsdt = tokenBalance(wallet.balances, "USDT");

  return (
    <>
      <PageTitle title="Dashboard" subtitle="Your treasury, payments and what needs you. Live data from Celo mainnet and this console's database; refreshes every 15 seconds.">
        {eng && (
          <Badge tone={eng.tone} dot title={eng.hint}>
            {eng.text}
          </Badge>
        )}
        {s?.paused && (
          <Link href="/policies">
            <Badge tone="amber" dot>
              Payments paused
            </Badge>
          </Link>
        )}
        {s && <ModeControl mode={s.mode} onChanged={reload} />}
        {!(s && agentOffByDesign(s.engine)) && (
          <button className="btn" onClick={tick} disabled={busy || !s || s.engine.kind === "off"} title="Run one payout-agent pass now instead of waiting up to 60 s">
            <Icon name={busy ? "refresh" : "play"} className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
            {busy ? "Running…" : "Run agent now"}
          </button>
        )}
        <Link href="/payments" className="btn-primary">
          <Icon name="send" className="h-4 w-4" /> Send payment
        </Link>
      </PageTitle>
      <ErrorBox error={error} />
      {s && <AttentionList items={attention(s, now)} />}
      {s && recipients.data && obligations.data && <GettingStarted recipients={recipients.data.items.length} obligations={obligations.data.items} payouts={s.recentPayouts.length} agentOff={agentOffByDesign(s.engine)} />}

      {/* Balances */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Total treasury balance" icon="wallet">
          {!s ? (
            <span className="skeleton mt-2 h-8 w-32" />
          ) : (
            <>
              <p className="kpi">
                {s.wallet.usdtBalance === null ? "—" : formatUsdt(s.wallet.usdtBalance)}
                <span className="ml-1 text-sm font-normal text-slate-500">USD₮</span>
              </p>
              <div className="mt-auto pt-2 text-xs text-slate-500">
                {s.wallet.address ? (
                  <>
                    Agent treasury <AddressChip address={s.wallet.address} href={celoscanAddress(s.wallet.address)} />
                  </>
                ) : (
                  "No treasury wallet configured."
                )}
                {s.wallet.error && <p className="mt-1 text-red-600">{s.wallet.error}</p>}
              </div>
            </>
          )}
        </Kpi>
        <Kpi label="Available balance" icon="coins">
          {!wallet.address ? (
            <>
              <p className="kpi text-slate-400">—</p>
              <p className="mt-auto pt-2 text-xs text-slate-500">Connect your wallet to see the USD₮ you can send from it.</p>
            </>
          ) : (
            <>
              <p className="kpi">
                {myUsdt === null ? (wallet.balancesLoading ? "…" : "—") : formatBase(myUsdt, 6, 2)}
                <span className="ml-1 text-sm font-normal text-slate-500">USD₮</span>
              </p>
              <p className="mt-auto pt-2 text-xs text-slate-500">
                In your connected wallet {shortAddress(wallet.address)}
                {wallet.balances && ` · ${formatBase(wallet.balances.native, 18, 3)} CELO for fees`}
              </p>
            </>
          )}
        </Kpi>
        <SessionCard s={s} now={now} />
        <Kpi label="Needs your approval" icon="checkCircle">
          {!tx.data || !obligations.data ? (
            <span className="skeleton mt-2 h-8 w-16" />
          ) : (
            <>
              <p className={`kpi ${awaitingAgent + rows.filter((r) => r.status === "PENDING_APPROVAL").length > 0 ? "text-amber-600" : ""}`}>{awaitingAgent + rows.filter((r) => r.status === "PENDING_APPROVAL").length}</p>
              <div className="mt-auto pt-2 text-xs text-slate-500">
                {awaitingAgent} agent payout{awaitingAgent === 1 ? "" : "s"} · {rows.filter((r) => r.status === "PENDING_APPROVAL").length} wallet payment(s)
                <Link href="/approvals" className="link ml-1">
                  Review
                </Link>
              </div>
            </>
          )}
        </Kpi>
      </div>

      {/* Payment counts */}
      <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Count label="Total payments" value={tx.data ? k.total : null} hint={k.simulated ? `incl. ${k.simulated} dry run${k.simulated === 1 ? "" : "s"}` : "wallet + agent"} />
        <Count label="Pending" value={tx.data ? k.pending : null} hint="approval, signature or receipt" tone={k.pending ? "text-sky-700" : ""} />
        <Count label="Completed" value={tx.data ? k.completed : null} hint="confirmed onchain" tone={k.completed ? "text-emerald-700" : ""} />
        <Count label="Failed" value={tx.data ? k.failed : null} hint="reverted or not verified" tone={k.failed ? "text-red-700" : ""} />
      </div>
      <ErrorBox error={tx.error} />

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <section className="card min-w-0 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="section-title">Payment activity · last 14 days</h2>
            <Legend />
          </div>
          {!tx.data ? <div className="skeleton mt-4 h-48" /> : <ActivityChart rows={rows} now={now} />}
        </section>
        <section className="card">
          <div className="flex items-center justify-between">
            <h2 className="section-title flex items-center gap-2">
              <Icon name="bot" className="h-4 w-4 text-brand-600" /> AI insights
            </h2>
            <TextLink href="/assistant">All</TextLink>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">Rule-based checks over your data. No generated text.</p>
          <div className="mt-3">
            {insights.error ? (
              <p className="text-sm text-red-600">{insights.error}</p>
            ) : !insights.data ? (
              <Skeleton rows={3} />
            ) : insights.data.items.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing needs your attention.</p>
            ) : (
              <ul className="space-y-2">
                {insights.data.items.slice(0, 3).map((i) => (
                  <InsightItem key={i.id} i={i} />
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <RecentTransactions rows={rows} loading={!tx.data} />
        </div>
        <ActivePolicies s={settings.data} error={settings.error} />
      </div>

      {s && (
        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          <div className="min-w-0 lg:col-span-3">
            <RecentPayouts s={s} />
          </div>
          <div className="min-w-0 lg:col-span-2">
            <Upcoming s={s} now={now} />
          </div>
        </div>
      )}
    </>
  );
}

function Kpi({ label, icon, children }: { label: string; icon: IconName; children: ReactNode }) {
  return (
    <div className="card flex flex-col">
      <p className="flex items-center gap-2 text-[13px] font-medium text-slate-500">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          <Icon name={icon} className="h-4 w-4" />
        </span>
        {label}
      </p>
      {children}
    </div>
  );
}

function Count({ label, value, hint, tone = "" }: { label: string; value: number | null; hint: string; tone?: string }) {
  return (
    <div className="card p-4">
      <p className="text-[13px] font-medium text-slate-500">{label}</p>
      {value === null ? <span className="skeleton mt-2 block h-7 w-12" /> : <p className={`kpi ${tone}`}>{value}</p>}
      <p className="mt-0.5 text-xs text-slate-400">{hint}</p>
    </div>
  );
}

// Chart colours validated with the dataviz palette checker (brand-600 / sky-500 / red-600 on white):
// lightness, chroma, CVD and normal-vision separation pass; sky-500 is below 3:1 contrast, so the chart
// has a legend, per-bar tooltips and a screen-reader table.
const SERIES = [
  { key: "confirmed", label: "Confirmed", color: "#4453e0" },
  { key: "other", label: "Pending / dry run", color: "#0ea5e9" },
  { key: "failed", label: "Failed", color: "#dc2626" },
] as const;

function Legend() {
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-slate-600">
      {SERIES.map((x) => (
        <li key={x.key} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: x.color }} />
          {x.label}
        </li>
      ))}
    </ul>
  );
}

const DAY = 86_400_000;
function ActivityChart({ rows, now }: { rows: TransactionRow[]; now: number }) {
  const [hover, setHover] = useState<number | null>(null);
  // Recompute when the UTC day changes, not on every clock tick.
  const dayKey = Math.floor(now / DAY);
  const days = useMemo(() => {
    const today = dayKey * DAY;
    const out = Array.from({ length: 14 }, (_, i) => ({ start: today - (13 - i) * DAY, confirmed: 0, other: 0, failed: 0 }));
    for (const r of rows) {
      const t = Date.parse(r.date);
      const idx = Math.floor((t - out[0]!.start) / DAY);
      if (idx < 0 || idx > 13) continue;
      const d = out[idx]!;
      if (r.status === "CONFIRMED") d.confirmed++;
      else if (r.status === "FAILED") d.failed++;
      else if (r.status !== "REJECTED") d.other++;
    }
    return out;
  }, [rows, dayKey]);
  const max = Math.max(1, ...days.map((d) => d.confirmed + d.other + d.failed));
  const total = days.reduce((n, d) => n + d.confirmed + d.other + d.failed, 0);
  const W = 560;
  const H = 180;
  const pad = { l: 28, b: 22, t: 8 };
  const bw = (W - pad.l) / 14;
  const y = (v: number) => ((H - pad.b - pad.t) * v) / max;
  const ticks = max <= 4 ? Array.from({ length: max + 1 }, (_, i) => i) : [0, Math.round(max / 2), max];
  const label = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

  if (total === 0) {
    return (
      <div className="mt-4 flex h-48 flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 text-sm text-slate-500">
        <Icon name="chart" className="mb-2 h-6 w-6 text-slate-300" />
        No payments in the last 14 days.
      </div>
    );
  }
  return (
    <div className="relative mt-4">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-48 w-full" role="img" aria-label={`Payments per day over the last 14 days, ${total} in total`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W} y1={H - pad.b - y(t)} y2={H - pad.b - y(t)} stroke="#e2e8f0" strokeDasharray={t === 0 ? undefined : "3 3"} />
            <text x={pad.l - 6} y={H - pad.b - y(t) + 3} textAnchor="end" fontSize="10" fill="#94a3b8">
              {t}
            </text>
          </g>
        ))}
        {days.map((d, i) => {
          const x = pad.l + i * bw + bw * 0.2;
          const w = bw * 0.6;
          let base = H - pad.b;
          const segs = SERIES.map((sr) => ({ ...sr, v: d[sr.key] })).filter((sg) => sg.v > 0);
          return (
            <g key={d.start} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + i * bw} y={pad.t} width={bw} height={H - pad.b - pad.t} fill={hover === i ? "#f1f5f9" : "transparent"} />
              {segs.map((sg, j) => {
                const h = y(sg.v);
                const top = base - h;
                const isTop = j === segs.length - 1;
                const el = (
                  <path
                    key={sg.key}
                    d={isTop ? `M${x},${base} V${top + Math.min(4, h)} Q${x},${top} ${x + 4},${top} H${x + w - 4} Q${x + w},${top} ${x + w},${top + Math.min(4, h)} V${base} Z` : `M${x},${base} V${top + 1} H${x + w} V${base} Z`}
                    fill={sg.color}
                  />
                );
                base = top - 2;
                return el;
              })}
              {(i % 2 === 1 || i === 13) && (
                <text x={pad.l + i * bw + bw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="#94a3b8">
                  {label(d.start)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-0 z-10 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lift"
          style={{ left: `${Math.min(80, ((pad.l + hover * bw + bw) / W) * 100)}%` }}
        >
          <p className="font-medium text-slate-900">{label(days[hover]!.start)} (UTC)</p>
          {SERIES.map((sr) => (
            <p key={sr.key} className="flex items-center gap-1.5 text-slate-600">
              <span className="h-2 w-2 rounded-sm" style={{ background: sr.color }} />
              {sr.label}: <span className="num font-medium text-slate-900">{days[hover]![sr.key]}</span>
            </p>
          ))}
        </div>
      )}
      <table className="sr-only">
        <caption>Payments per day</caption>
        <thead>
          <tr>
            <th>Date</th>
            {SERIES.map((sr) => (
              <th key={sr.key}>{sr.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.start}>
              <td>{label(d.start)}</td>
              <td>{d.confirmed}</td>
              <td>{d.other}</td>
              <td>{d.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RecentTransactions({ rows, loading }: { rows: TransactionRow[]; loading: boolean }) {
  return (
    <SectionCard title="Recent transactions" icon="list" action={<TextLink href="/transactions">View all</TextLink>}>
      {loading ? (
        <div className="p-5">
          <Skeleton rows={4} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon="send" title="No transactions yet" action={<Link href="/payments" className="btn-primary btn-sm">Send a payment</Link>}>
          Payments you sign and payouts the agent runs appear here.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Recipient</th>
                <th className="text-right">Amount</th>
                <th>Status</th>
                <th className="text-right">Hash</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 6).map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap text-slate-600">{formatIct(r.date)}</td>
                  <td>
                    <span className="block max-w-[11rem] truncate">{r.recipient ?? shortAddress(r.toAddress)}</span>
                    <span className="text-xs text-slate-400">{r.kind === "wallet" ? "Wallet payment" : "Agent payout"}</span>
                  </td>
                  <td className="num whitespace-nowrap text-right font-medium">
                    {formatBase(r.amount, r.decimals, 2)} <span className="font-normal text-slate-500">{r.token === "USDT" ? "USD₮" : r.token}</span>
                  </td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="text-right">
                    {r.explorerUrl ? (
                      <a className="link mono inline-flex items-center gap-1" href={r.explorerUrl} target="_blank" rel="noreferrer">
                        {shortAddress(r.txHash)} <Icon name="external" className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}

function ActivePolicies({ s, error }: { s: Settings | null; error: string | null }) {
  const rows: { label: string; value: string; on: boolean }[] = s
    ? [
        { label: "Payments", value: s.paused ? "Paused" : "Active", on: !s.paused },
        { label: "Max per payment", value: `${formatUsdt(s.perPayoutMaxUsdt)} USD₮`, on: true },
        { label: "Daily limit", value: s.dailyLimitEnabled ? `${formatUsdt(s.dailyLimitUsdt)} USD₮` : "Off", on: s.dailyLimitEnabled },
        { label: "Recipient allowlist", value: s.allowlistOnly ? "Enforced" : "Off", on: s.allowlistOnly },
        { label: "Agent approvals", value: s.mode === "APPROVE" ? "You approve each" : "Automatic within limits", on: s.mode === "APPROVE" },
        { label: "Max rate deviation", value: formatBps(s.maxDeviationBps), on: true },
      ]
    : [];
  return (
    <SectionCard title="Active policies" icon="sliders" action={<TextLink href="/policies">Edit</TextLink>}>
      {error ? (
        <p className="p-5 text-sm text-red-600">{error}</p>
      ) : !s ? (
        <div className="p-5">
          <Skeleton rows={4} />
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
              <span className="flex items-center gap-2 text-slate-600">
                <span className={`h-1.5 w-1.5 rounded-full ${r.on ? "bg-emerald-500" : "bg-amber-500"}`} />
                {r.label}
              </span>
              <span className="font-medium text-slate-900">{r.value}</span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function SessionCard({ s, now }: { s: Status | null; now: number }) {
  const sess = s?.session ?? null;
  const [open, setOpen] = useState(false);
  const pcts = (sess?.caps ?? []).map((c) => capPercent(c.spent, c.limit)).filter((p): p is number => p !== null);
  const top = pcts.length ? Math.max(...pcts) : null;
  const direct = sess?.mode === "direct";
  return (
    <Kpi label="Agent permission" icon="shield">
      {!sess ? (
        <p className="muted mt-2 text-sm">{!s ? "Loading…" : agentOffByDesign(s.engine) ? "Not enabled. Wallet payments work normally." : (s.sessionError ?? "No session loaded.")}</p>
      ) : (
        <>
          <div className="mt-1 flex items-center gap-2">
            <p className="text-lg font-semibold">
              {direct ? "Direct mode" : sess.expired ? "Expired" : sess.revoked ? "Revoked" : `${countdown(Date.parse(sess.expiresAt) - now).replace(/ \d+ s$/, "")} left`}
            </p>
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            {direct ? (
              <Badge tone="amber">limits checked off-chain</Badge>
            ) : sess.revoked ? (
              <Badge tone="red">revoked</Badge>
            ) : sess.revoked === null ? (
              <Badge tone="amber">revocation unknown</Badge>
            ) : (
              <Badge tone="green" dot>active</Badge>
            )}
            <Badge tone="gray">{sess.caps.length} spend caps</Badge>
          </div>
          <div className="mt-auto space-y-2 pt-2">
            {top !== null && (
              <>
                <Meter pct={top} label="Most-used spend cap" />
                <p className="muted text-xs">Most-used cap today: {top}%</p>
              </>
            )}
            <button className="link text-xs" onClick={() => setOpen(true)}>
              See limits and expiry
            </button>
          </div>
          {open && (
            <Dialog title="What the agent may spend" onClose={() => setOpen(false)}>
              {direct ? (
                <p className="muted">
                  Direct mode: there is no Altana session. The wallet&apos;s own key signs each transaction on this computer, and PayLadder checks these limits before signing: USD₮ may only be approved to the Textile
                  reactor, only the reactor and local-token transfers are allowed, and USD₮ per day is capped. These checks are off-chain, so they protect against agent mistakes, not against a stolen key. The
                  onchain session (caps, allowlist, revoke) is demonstrated in the public sandbox on Celo Sepolia.
                </p>
              ) : (
                <p className="muted">
                  The wallet enforces these limits onchain. The agent cannot exceed them, and they cannot be raised: a higher cap needs a new session. Expires{" "}
                  <When iso={sess.expiresAt} />.
                </p>
              )}
              <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {sess.caps.map((c, i) => {
                  const sym = c.symbol ?? shortAddress(c.token);
                  const pct = capPercent(c.spent, c.limit);
                  const approx = c.spentSource === "audit-log" ? "≈ " : "";
                  return (
                    <li key={i} className="py-2.5">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium">{sym}</span>
                        <span className="muted text-xs">
                          limit {formatBase(c.limit, c.decimals)} per {c.period}
                        </span>
                      </div>
                      <p className="muted text-xs">
                        {c.spent === null ? (
                          <>used: unknown (the session cannot report it, Q-ALT-13)</>
                        ) : (
                          <>
                            used {approx}
                            {formatBase(c.spent, c.decimals)} · left {approx}
                            {formatBase(c.remaining, c.decimals)}
                            {c.spentSource === "audit-log" && " (estimate from today's audit log)"}
                          </>
                        )}
                      </p>
                      {pct !== null && (
                        <div className="mt-1.5">
                          <Meter pct={pct} label={`${sym} cap used`} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Dialog>
          )}
        </>
      )}
    </Kpi>
  );
}

function Upcoming({ s, now }: { s: Status; now: number }) {
  return (
    <SectionCard title="Coming up" icon="clock" action={<TextLink href="/obligations">All obligations</TextLink>}>
      {s.nextConversions.length === 0 ? (
        <EmptyState
          icon="list"
          title="Nothing scheduled"
          action={
            <Link href="/obligations?new=1" className="btn-primary btn-sm">
              <Icon name="plus" className="h-3.5 w-3.5" /> New obligation
            </Link>
          }
        >
          Add an obligation; the agent fetches a price when its window opens, 24 h before the due date.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {s.nextConversions.map((c) => {
            const opens = Date.parse(c.opensAt);
            const open = opens <= now && now <= Date.parse(c.closesAt);
            return (
              <li key={c.id} className="flex items-start justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {c.recipient} <span className="muted text-xs font-normal">#{c.id}</span>
                  </p>
                  <p className="text-sm">
                    {formatBase(c.amountLocal, c.decimals)} <span className="muted">{c.token}</span>
                  </p>
                  <p className="muted mt-0.5 text-xs">
                    Due {relative(Date.parse(c.dueAt), now)} ·{" "}
                    {open ? (
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">window open now</span>
                    ) : opens > now ? (
                      `window opens ${relative(opens, now)}`
                    ) : (
                      <span className="text-red-600 dark:text-red-400">window closed</span>
                    )}
                  </p>
                </div>
                <StatusBadge status={c.status} />
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

function RecentPayouts({ s }: { s: Status }) {
  const [receipt, setReceipt] = useState<Status["recentPayouts"][number] | null>(null);
  return (
    <SectionCard title="Last payouts" icon="send" action={<TextLink href="/audit">Full history</TextLink>}>
      {s.recentPayouts.length === 0 ? (
        <EmptyState icon="send" title="No payouts yet">
          Paid and dry-run payouts appear here with their Celoscan link and a receipt you can copy.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {s.recentPayouts.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                <p className="truncate font-medium">
                  {p.recipient} <span className="muted text-xs font-normal">#{p.obligationId}</span>
                </p>
                <p className="text-sm">
                  {formatBase(p.amountLocal, p.decimals)} <span className="muted">{p.token}</span>
                  <span className="muted"> for </span>
                  {formatUsdt(p.takerPays)} <span className="muted">USD₮</span>
                </p>
                <p className="muted text-xs">
                  <When iso={p.at} />
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <StatusBadge status={p.status} />
                {s.engine.kind === "fake" ? (
                  <Badge tone="indigo">simulated</Badge>
                ) : p.dryRun ? (
                  <Badge tone="gray">dry run</Badge>
                ) : p.tagVerified ? (
                  <Badge tone="green">tag verified</Badge>
                ) : (
                  <Badge tone="red">UNTAGGED</Badge>
                )}
              </div>
              <div className="flex items-center gap-1">
                {p.celoscanUrl && p.txHash && s.engine.kind !== "fake" && (
                  <a className="btn-ghost" href={p.celoscanUrl} target="_blank" rel="noreferrer" title={p.txHash}>
                    <Icon name="external" className="h-3.5 w-3.5" /> Celoscan
                  </a>
                )}
                <button className="btn-ghost" onClick={() => setReceipt(p)}>
                  <Icon name="receipt" className="h-3.5 w-3.5" /> Receipt
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {receipt && (
        <Dialog title={`Receipt · obligation #${receipt.obligationId}`} onClose={() => setReceipt(null)} footer={<CopyButton text={receiptText(receipt, s.engine.kind)} label="Copy receipt" className="btn" />}>
          <p className="muted mb-2">Plain text for the recipient or your books. Nothing is sent from here: copy it and share it yourself.</p>
          <pre className="mono whitespace-pre-wrap rounded-lg bg-slate-100 p-3 dark:bg-slate-950">{receiptText(receipt, s.engine.kind)}</pre>
        </Dialog>
      )}
    </SectionCard>
  );
}

/** First-run checklist. Hidden once every step is done, or when the owner dismisses it. */
function GettingStarted(props: { recipients: number; obligations: Obligation[]; payouts: number; agentOff: boolean }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => setHidden(localStorage.getItem("payladder.setup.hidden") === "1"), []);
  const wallet = useWallet();
  const payments = useLoad<{ items: WalletPayment[] }>(props.agentOff ? "/payments" : null);
  if (props.agentOff && !payments.data) return null;
  const steps = props.agentOff
    ? walletSetupSteps({ recipients: props.recipients, walletConnected: !!wallet.address, payments: payments.data?.items ?? [] })
    : setupSteps(props);
  const done = steps.filter((x) => x.done).length;
  if (hidden || done === steps.length) return null;
  const next = steps.find((x) => !x.done);
  return (
    <section className="card mb-6 border-indigo-200 bg-gradient-to-br from-indigo-50 to-white dark:border-indigo-900 dark:from-indigo-950/60 dark:to-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <Icon name="sparkle" className="h-4 w-4 text-indigo-500" /> {props.agentOff ? "Send your first payment" : "Get your first payout out"}
          </h2>
          <p className="muted text-sm">
            {done} of {steps.length} done
          </p>
        </div>
        <button
          className="btn-ghost"
          onClick={() => {
            localStorage.setItem("payladder.setup.hidden", "1");
            setHidden(true);
          }}
        >
          Hide
        </button>
      </div>
      <div className="mt-3">
        <Meter pct={Math.round((done * 100) / steps.length)} label="Setup progress" neutral />
      </div>
      <ol className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((st, i) => (
          <li
            key={st.key}
            className={`rounded-xl border p-3 text-sm ${
              st.done
                ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30"
                : st === next
                  ? "border-indigo-300 bg-white shadow-sm dark:border-indigo-700 dark:bg-slate-900"
                  : "border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/60"
            }`}
          >
            <div className="flex items-center gap-2">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  st.done ? "bg-emerald-500 text-white" : "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                }`}
              >
                {st.done ? <Icon name="check" className="h-3.5 w-3.5" /> : i + 1}
              </span>
              <span className="font-medium">{st.title}</span>
            </div>
            <p className="muted mt-1.5 text-xs">{st.detail}</p>
            {st === next && st.href !== "/dashboard" && (
              <Link href={st.href} className="link mt-2 inline-flex items-center gap-1 text-xs font-medium">
                Do this now <Icon name="arrow" className="h-3 w-3" />
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** APPROVE <-> AUTO, with a confirmation that says exactly what changes. */
function ModeControl({ mode, onChanged }: { mode: Status["mode"]; onChanged: () => Promise<void> | void }) {
  const { call } = useApi();
  const toast = useToast();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);
  const target: Status["mode"] = mode === "AUTO" ? "APPROVE" : "AUTO";

  async function ask() {
    try {
      setSettings(await call<Settings>("/settings"));
    } catch (e) {
      toast(errorText(e), "red");
    }
  }

  async function confirm() {
    if (!settings) return;
    setBusy(true);
    try {
      await call<Settings>("/settings", { method: "PUT", body: settingsWithMode(settings, target) });
      setSettings(null);
      toast(target === "AUTO" ? "Auto-pay is on: payouts inside your limits go out without asking." : "Approve-each is on: every payout waits for you.");
      await onChanged();
    } catch (e) {
      toast(errorText(e), "red");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white py-1 pl-2 pr-1 dark:border-slate-700 dark:bg-slate-900">
        <span className="muted text-xs">Mode</span>
        <ModeBadge mode={mode} />
        <button className="btn-ghost" onClick={ask} disabled={busy} title={`Switch to ${target}`}>
          Switch
        </button>
      </span>
      {settings && (
        <Dialog
          title={target === "AUTO" ? "Turn on auto-pay?" : "Ask before every payout?"}
          onClose={() => setSettings(null)}
          footer={
            <>
              <button className="btn" onClick={() => setSettings(null)} disabled={busy}>
                Cancel
              </button>
              <button className="btn-primary" onClick={confirm} disabled={busy}>
                {busy ? "Saving…" : target === "AUTO" ? "Yes, turn on auto-pay" : "Yes, ask me each time"}
              </button>
            </>
          }
        >
          {target === "AUTO" ? (
            <>
              <p>The agent will pay <strong>without asking you</strong> only when all of these hold:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>the price is at most {formatUsdt(settings.perPayoutMaxUsdt)} USD₮ per payout;</li>
                <li>it is within the obligation&apos;s own ceiling;</li>
                <li>the rate is within {formatBps(settings.maxDeviationBps)} of the reference rate;</li>
                <li>the payout is inside its conversion window.</li>
              </ul>
              <p className="muted mt-2">Anything else still waits for you. A session error or an untagged transaction switches back to approve-each automatically.</p>
            </>
          ) : (
            <p>
              Every payout will wait for your approval. Payouts auto-pay has already approved are held, not executed, until you reject them or turn auto-pay back on.
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}

const ATTENTION_TONE: Record<Attention["tone"], string> = {
  red: "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200",
  amber: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
};

/** What needs the owner now: what happened, and what to do next. */
function AttentionList({ items }: { items: Attention[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mb-6 space-y-3" aria-live="polite">
      {items.map((a) => (
        <div key={a.key} role={a.tone === "red" ? "alert" : "status"} className={`flex gap-3 rounded-xl border px-4 py-3 text-sm [overflow-wrap:anywhere] ${ATTENTION_TONE[a.tone]}`}>
          <Icon name="alert" className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">{a.title}</p>
            <p className="mt-1">{a.detail}</p>
            <p className="mt-1">
              <span className="font-semibold">What to do: </span>
              {a.next}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}
