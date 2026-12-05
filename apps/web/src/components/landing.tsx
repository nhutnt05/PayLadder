"use client";
// Interactive pieces of the landing page. LiveChain reads real data from a Celo mainnet RPC; the
// simulator runs on example rules in the browser and sends nothing.
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./icons";

const RPC = process.env.NEXT_PUBLIC_CELO_RPC_URL || "https://forno.celo.org";

// JSON-RPC eth_blockNumber / eth_gasPrice: https://ethereum.org/en/developers/docs/apis/json-rpc/
async function rpc(method: string): Promise<bigint> {
  const r = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: [] }),
  });
  const j = (await r.json()) as { result?: string };
  if (!j.result) throw new Error("no result");
  return BigInt(j.result);
}

/** Wei → gwei with two decimals, bigint only. */
function gwei(wei: bigint): string {
  const hundredths = wei / 10_000_000n;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")}`;
}

const group = (n: bigint) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** Latest Celo mainnet blocks, polled from the public RPC. Real data, never simulated. */
export function LiveChain({ compact = false }: { compact?: boolean }) {
  const [blocks, setBlocks] = useState<bigint[]>([]);
  const [gas, setGas] = useState<bigint | null>(null);
  const [down, setDown] = useState(false);

  useEffect(() => {
    let stop = false;
    async function tick() {
      try {
        const [b, g] = await Promise.all([rpc("eth_blockNumber"), rpc("eth_gasPrice")]);
        if (stop) return;
        setDown(false);
        setGas(g);
        setBlocks((prev) => (prev[0] === b ? prev : [b, ...prev].slice(0, 6)));
      } catch {
        if (!stop) setDown(true);
      }
    }
    void tick();
    const id = setInterval(tick, 4000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  const latest = blocks[0];
  if (compact) {
    return (
      <span className="inline-flex items-center gap-2 font-mono text-xs">
        <span className={`relative flex h-2 w-2 ${down ? "" : "text-emerald-400"}`}>
          {!down && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
          <span className={`relative inline-flex h-2 w-2 rounded-full ${down ? "bg-slate-500" : "bg-emerald-400"}`} />
        </span>
        {down ? "Celo mainnet" : latest !== undefined ? `Celo mainnet · block #${group(latest)}` : "Connecting to Celo…"}
      </span>
    );
  }

  return (
    <div className="glass p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400">Celo mainnet · live</p>
        <p className="font-mono text-[11px] text-slate-400">{gas !== null ? `gas ${gwei(gas)} gwei` : "chain id 42220"}</p>
      </div>
      <div className="mt-3 flex gap-2 overflow-hidden" aria-live="polite">
        {down && <p className="text-xs text-slate-400">The public Celo RPC is not answering right now.</p>}
        {!down && blocks.length === 0 && Array.from({ length: 4 }, (_, i) => <div key={i} className="h-14 flex-1 animate-pulse rounded-lg bg-white/5" />)}
        {blocks.slice(0, 4).map((b, i) => (
          <a
            key={b.toString()}
            href={`https://celoscan.io/block/${b.toString()}`}
            target="_blank"
            rel="noreferrer"
            className={`min-w-0 flex-1 animate-block-in ${i === 3 ? "hidden sm:block" : ""} rounded-lg border px-2.5 py-2 transition hover:border-brand-300/60 ${i === 0 ? "border-emerald-400/40 bg-emerald-400/10" : "border-white/10 bg-white/[0.03]"}`}
          >
            <p className="truncate font-mono text-[10px] text-slate-400">{i === 0 ? "latest" : `-${i}`}</p>
            <p className="truncate font-mono text-xs font-medium text-white">#{group(b)}</p>
          </a>
        ))}
      </div>
    </div>
  );
}

/** Seamless horizontal ticker (content rendered twice, translated by -50%). */
export function Marquee({ items }: { items: string[] }) {
  const row = (hidden: boolean) => (
    <ul className="flex shrink-0 items-center gap-10 pr-10" aria-hidden={hidden || undefined}>
      {items.map((t) => (
        <li key={t} className="flex items-center gap-10 whitespace-nowrap font-mono text-sm text-slate-400">
          {t}
          <span className="h-1 w-1 rounded-full bg-brand-400/60" />
        </li>
      ))}
    </ul>
  );
  return (
    <div className="overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_10%,#000_90%,transparent)]">
      <div className="flex w-max animate-marquee hover:[animation-play-state:paused]">
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}

// ---- Payment simulator (example rules, runs in the browser only) ----

const USDT = 1_000_000n; // USD₮ has 6 decimals: amounts are kept in base units.
// Example values for the rules the real Policies page has (per-payment cap, daily cap, allowlist, max rate deviation).
const RULES = { maxPerPayment: 1_000n * USDT, daily: 2_000n * USDT, spentToday: 1_500n * USDT };
const CURRENCIES = ["USD₮", "cNGN", "IDRX", "wARS", "wBRL", "wMXN", "wCOP"] as const;

type Outcome = "pass" | "block" | "info";
type Step = { icon: IconName; title: string; detail: string; outcome: Outcome };

function plan(amount: bigint, approved: boolean, currency: string): Step[] {
  const steps: Step[] = [];
  if (amount <= 0n) return [{ icon: "alert", title: "Enter an amount", detail: "Use a whole number of USD₮.", outcome: "block" }];
  if (amount > RULES.maxPerPayment) {
    steps.push({ icon: "sliders", title: "Per-payment limit", detail: "Over the 1,000 USD₮ limit. Blocked before anything is signed.", outcome: "block" });
    return steps;
  }
  steps.push({ icon: "sliders", title: "Per-payment limit", detail: "Within 1,000 USD₮.", outcome: "pass" });
  if (!approved) {
    steps.push({ icon: "users", title: "Approved recipients", detail: "This address is not on your list. Blocked.", outcome: "block" });
    return steps;
  }
  steps.push({ icon: "users", title: "Approved recipients", detail: "Recipient is on your list.", outcome: "pass" });
  if (RULES.spentToday + amount > RULES.daily) {
    steps.push({ icon: "clock", title: "Daily spending limit", detail: "1,500 of 2,000 USD₮ already sent today. This would pass the limit. Blocked.", outcome: "block" });
    return steps;
  }
  steps.push({ icon: "clock", title: "Daily spending limit", detail: "Fits in what is left of today's 2,000 USD₮.", outcome: "pass" });
  if (currency !== "USD₮") steps.push({ icon: "globe", title: "Exchange price check", detail: `Textile FX quote USD₮ → ${currency} must sit within 1% of the reference rate.`, outcome: "info" });
  steps.push({ icon: "wallet", title: "Wallet signature", detail: "You confirm in your own wallet. PayLadder never holds the key.", outcome: "pass" });
  steps.push({ icon: "link", title: "Settled on Celo", detail: "Tagged with ERC-8021 attribution and checked against the receipt.", outcome: "pass" });
  return steps;
}

const TONE: Record<Outcome, string> = {
  pass: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
    block: "border-red-400/30 bg-red-400/10 text-red-300",
  info: "border-sky-400/30 bg-sky-400/10 text-sky-300",
};
const LABEL: Record<Outcome, string> = { pass: "Passed", block: "Blocked", info: "Checked" };

export function PaymentSimulator() {
  const [amount, setAmount] = useState("120");
  const [approved, setApproved] = useState(true);
  const [currency, setCurrency] = useState<string>("cNGN");
  const [shown, setShown] = useState(0);
  const [steps, setSteps] = useState<Step[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  function run() {
    if (timer.current) clearInterval(timer.current);
    const s = plan(/^\d{1,9}$/.test(amount) ? BigInt(amount) * USDT : 0n, approved, currency);
    setSteps(s);
    setShown(0);
    let n = 0;
    timer.current = setInterval(() => {
      n += 1;
      setShown(n);
      if (n >= s.length && timer.current) clearInterval(timer.current);
    }, 450);
  }
  useEffect(() => () => void (timer.current && clearInterval(timer.current)), []);

  const done = steps.length > 0 && shown >= steps.length;
  const last = steps[steps.length - 1];
  const verdict = !done || !last ? null : steps.some((s) => s.outcome === "block") ? "block" : "pass";

  return (
    <div className="glass grid grid-cols-1 gap-0 overflow-hidden lg:grid-cols-5">
      <div className="min-w-0 space-y-4 border-b border-white/10 p-6 lg:col-span-2 lg:border-b-0 lg:border-r">
        <p className="index-label">Simulator</p>
        <label className="block">
          <span className="text-sm text-slate-300">Amount (USD₮)</span>
          <input
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/\D/g, "").slice(0, 9))}
            className="mt-1.5 block w-full rounded-lg border border-white/15 bg-navy-950/60 px-3 py-2.5 font-mono text-white outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-500/20"
          />
        </label>
        <div>
          <span className="text-sm text-slate-300">Recipient</span>
          <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-navy-950/60 p-1">
            {[true, false].map((v) => (
              <button
                key={String(v)}
                type="button"
                onClick={() => setApproved(v)}
                className={`rounded-md px-2 py-1.5 text-xs font-medium transition ${approved === v ? "bg-brand-500 text-white shadow" : "text-slate-400 hover:text-white"}`}
              >
                {v ? "Approved recipient" : "Unknown address"}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="text-sm text-slate-300">They receive</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {CURRENCIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCurrency(c)}
                className={`rounded-full border px-2.5 py-1 font-mono text-xs transition ${currency === c ? "border-brand-300 bg-brand-500/20 text-white" : "border-white/10 text-slate-400 hover:border-white/30 hover:text-white"}`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <button type="button" onClick={run} className="btn-primary w-full py-2.5 shadow-glow">
          <Icon name="play" className="h-4 w-4" /> Run the checks
        </button>
        <p className="text-xs text-slate-500">Example rules: 1,000 USD₮ per payment, 2,000 USD₮ a day (1,500 already sent), approved recipients only, 1% max rate deviation. Nothing is sent.</p>
      </div>

      <div className="min-w-0 p-6 lg:col-span-3">
        {steps.length === 0 ? (
          <div className="flex h-full min-h-[16rem] flex-col items-center justify-center text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-brand-300">
              <Icon name="shield" className="h-6 w-6" />
            </span>
            <p className="mt-4 max-w-xs text-sm text-slate-400">Pick an amount and a recipient, then run the checks every payment goes through before money moves.</p>
          </div>
        ) : (
          <ol className="relative space-y-2.5">
            <span className="absolute bottom-3 left-[17px] top-3 w-px bg-white/10" aria-hidden />
            {steps.slice(0, shown).map((s) => (
              <li key={s.title} className="relative flex animate-block-in items-start gap-3">
                <span className={`relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${TONE[s.outcome]}`}>
                  <Icon name={s.icon} className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1 rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-white">{s.title}</p>
                    <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${TONE[s.outcome]}`}>{LABEL[s.outcome]}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">{s.detail}</p>
                </div>
              </li>
            ))}
            {verdict && (
              <li className={`animate-fade-up rounded-lg border px-4 py-3 text-sm font-medium ${TONE[verdict]}`}>
                {verdict === "block" && "Stopped by your rules. No transaction was created."}
                {verdict === "pass" && "Paid and confirmed on Celo, with a public receipt."}
              </li>
            )}
          </ol>
        )}
      </div>
    </div>
  );
}
