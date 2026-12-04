"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useApi } from "@/components/auth";
import { Icon } from "@/components/icons";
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
import { settingsWithMode, type Obligation, type Recipient, type Settings, type Status } from "@/lib/api";
import { attention, type Attention } from "@/lib/attention";
import { capPercent, celoscanAddress, countdown, formatBase, formatBps, formatUsdt, shortAddress } from "@/lib/format";
import { engineLabel, receiptText, relative, runwaySummary, setupSteps, statusCounts } from "@/lib/ux";

export default function Dashboard() {
  const { call } = useApi();
  const toast = useToast();
  const { data: s, error, reload } = useLoad<Status>("/status");
  const recipients = useLoad<{ items: Recipient[] }>("/recipients");
  const obligations = useLoad<{ items: Obligation[] }>("/obligations");
  const now = useNow();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setInterval(() => {
      void reload();
      void obligations.reload();
    }, 15_000);
    return () => clearInterval(t);
  }, [reload, obligations.reload]);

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
          "Engine ran. Nothing to do right now."
        ),
        acted.some((x) => x.error) ? "red" : "indigo",
      );
      await Promise.all([reload(), obligations.reload()]);
    } catch (e) {
      toast(errorText(e), "red");
    } finally {
      setBusy(false);
    }
  }

  const counts = statusCounts(obligations.data?.items ?? []);
  const eng = s ? engineLabel(s.engine) : null;

  return (
    <>
      <PageTitle title="Dashboard" subtitle="Your wallet, what is due next and what needs you, at a glance. Refreshes every 15 seconds.">
        {eng && (
          <Badge tone={eng.tone} dot title={eng.hint}>
            {eng.text}
          </Badge>
        )}
        {s && <ModeControl mode={s.mode} onChanged={reload} />}
        <button className="btn-primary" onClick={tick} disabled={busy || !s || s.engine.kind === "off"} title="Run one scheduler pass now instead of waiting up to 60 s">
          <Icon name={busy ? "refresh" : "play"} className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
          {busy ? "Running…" : "Run engine now"}
        </button>
      </PageTitle>
      <ErrorBox error={error} />
      {!s && !error && (
        <div className="card p-0">
          <Skeleton rows={4} />
        </div>
      )}
      {s && <AttentionList items={attention(s, now)} />}
      {s && recipients.data && obligations.data && (
        <GettingStarted recipients={recipients.data.items.length} obligations={obligations.data.items} payouts={s.recentPayouts.length} />
      )}

      {s && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <WalletCard s={s} />
          <RunwayCard s={s} />
          <NeedsYouCard awaiting={counts["AWAITING_APPROVAL"] ?? 0} approved={counts["APPROVED"] ?? 0} scheduled={counts["SCHEDULED"] ?? 0} />
          <SessionCard s={s} now={now} />
        </div>
      )}

      {s && (
        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          <div className="lg:col-span-3">
            <RecentPayouts s={s} />
          </div>
          <div className="lg:col-span-2">
            <Upcoming s={s} now={now} />
          </div>
        </div>
      )}
    </>
  );
}

function Kpi({ label, icon, children }: { label: string; icon: Parameters<typeof Icon>[0]["name"]; children: ReactNode }) {
  return (
    <div className="card flex flex-col">
      <p className="muted flex items-center gap-1.5 text-sm">
        <Icon name={icon} className="h-4 w-4" />
        {label}
      </p>
      {children}
    </div>
  );
}

function WalletCard({ s }: { s: Status }) {
  return (
    <Kpi label="USD₮ balance" icon="wallet">
      <p className="kpi">
        {s.wallet.usdtBalance === null ? "—" : formatUsdt(s.wallet.usdtBalance)}
        <span className="muted ml-1 text-sm font-normal">USD₮</span>
      </p>
      {s.wallet.address ? (
        <div className="mt-auto pt-2 text-xs">
          <span className="muted">Agent wallet </span>
          <AddressChip address={s.wallet.address} href={celoscanAddress(s.wallet.address)} />
          <p className="muted mt-1">Top up by sending USD₮ on Celo to this address.</p>
        </div>
      ) : (
        <p className="muted mt-auto pt-2 text-xs">No wallet configured.</p>
      )}
      {s.wallet.error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{s.wallet.error}</p>}
    </Kpi>
  );
}

function RunwayCard({ s }: { s: Status }) {
  const r = runwaySummary(s);
  const color = r.tone === "green" ? "text-emerald-600 dark:text-emerald-400" : r.tone === "amber" ? "text-amber-600 dark:text-amber-400" : r.tone === "red" ? "text-red-600 dark:text-red-400" : "";
  return (
    <Kpi label="Next 30 days" icon="clock">
      <p className={`kpi ${color}`}>{r.headline}</p>
      <div className="mt-auto space-y-2 pt-2">
        {r.coverage !== null && <Meter pct={r.coverage} label="Balance covers upcoming payouts" invert />}
        <p className="muted text-xs">{r.detail}</p>
      </div>
    </Kpi>
  );
}

function NeedsYouCard({ awaiting, approved, scheduled }: { awaiting: number; approved: number; scheduled: number }) {
  return (
    <Kpi label="Needs you" icon="checkCircle">
      <p className={`kpi ${awaiting > 0 ? "text-amber-600 dark:text-amber-400" : ""}`}>
        {awaiting}
        <span className="muted ml-1 text-sm font-normal">to approve</span>
      </p>
      <div className="mt-auto pt-2 text-xs">
        <p className="muted">
          {approved} approved · {scheduled} scheduled
        </p>
        {awaiting > 0 ? (
          <Link href="/approvals" className="btn-primary btn-sm mt-2 w-full">
            Review {awaiting === 1 ? "it" : "them"} now
          </Link>
        ) : (
          <p className="muted mt-1">Nothing waiting. New previews arrive 24 h before a due date.</p>
        )}
      </div>
    </Kpi>
  );
}

function SessionCard({ s, now }: { s: Status; now: number }) {
  const sess = s.session;
  const [open, setOpen] = useState(false);
  const pcts = (sess?.caps ?? []).map((c) => capPercent(c.spent, c.limit)).filter((p): p is number => p !== null);
  const top = pcts.length ? Math.max(...pcts) : null;
  const direct = sess?.mode === "direct";
  return (
    <Kpi label="Agent permission" icon="shield">
      {!sess ? (
        <p className="muted mt-2 text-sm">{s.sessionError ?? "No session loaded."}</p>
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
function GettingStarted(props: { recipients: number; obligations: Obligation[]; payouts: number }) {
  const [hidden, setHidden] = useState(true);
  useEffect(() => setHidden(localStorage.getItem("payladder.setup.hidden") === "1"), []);
  const steps = setupSteps(props);
  const done = steps.filter((x) => x.done).length;
  if (hidden || done === steps.length) return null;
  const next = steps.find((x) => !x.done);
  return (
    <section className="card mb-6 border-indigo-200 bg-gradient-to-br from-indigo-50 to-white dark:border-indigo-900 dark:from-indigo-950/60 dark:to-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <Icon name="sparkle" className="h-4 w-4 text-indigo-500" /> Get your first payout out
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
            {st === next && st.href !== "/console" && (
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
        <div key={a.key} role={a.tone === "red" ? "alert" : "status"} className={`flex gap-3 rounded-xl border px-4 py-3 text-sm ${ATTENTION_TONE[a.tone]}`}>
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
