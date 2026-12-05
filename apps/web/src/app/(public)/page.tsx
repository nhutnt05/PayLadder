// Landing page for businesses and their teams. Plain language only; no customer logos, testimonials or
// volume figures, because PayLadder has none to show yet. The only live numbers are Celo blocks read
// from a public RPC (LiveChain); the simulator says it uses example rules.
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { LiveChain, Marquee, PaymentSimulator } from "@/components/landing";

const TICKER = [
  "USD₮ → cNGN · Nigerian naira",
  "USD₮ → IDRX · Indonesian rupiah",
  "USD₮ → wARS · Argentine peso",
  "USD₮ → wBRL · Brazilian real",
  "USD₮ → wMXN · Mexican peso",
  "USD₮ → wCOP · Colombian peso",
  "ERC-8021 tagged transactions",
  "Sign-In with Ethereum",
  "Non-custodial",
];

const RUNGS: { icon: IconName; t: string; d: string }[] = [
  { icon: "wallet", t: "Your wallet", d: "USD₮ on Celo · your key" },
  { icon: "shield", t: "Your rules", d: "Limits · allowlist · pause" },
  { icon: "globe", t: "Textile FX", d: "Quote fixed before paying" },
  { icon: "users", t: "Recipient", d: "Paid in naira, rupiah, reais…" },
];

const STEPS: { icon: IconName; title: string; text: string; tag: string }[] = [
  { icon: "wallet", title: "Connect your wallet", text: "Sign in with the wallet you already use. A signature, not a transaction: no gas, no funds move.", tag: "SIWE · EIP-4361" },
  { icon: "sliders", title: "Set your rules", text: "A maximum per payment, a daily limit and who may be paid. Pause everything with one click.", tag: "Policy engine" },
  { icon: "send", title: "Create and sign", text: "Enter who to pay, how much and in which currency, review it, then confirm in your own wallet.", tag: "Your signature" },
  { icon: "check", title: "Confirmed onchain", text: "Marked complete only after Celo settles it and the receipt matches, with a public receipt link.", tag: "Receipt verified" },
];

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: "globe", title: "Local-currency payouts", text: "Pay in digital dollars, or have people paid in naira, rupiah, pesos or reais, converted on Textile FX." },
  { icon: "bot", title: "AI payout agent", text: "Handles recurring payroll and invoices: fixes the exchange price before each due date and pays on time once you approve." },
  { icon: "shield", title: "Spending controls", text: "Every payment is checked against your limits and approved recipients before it can be signed." },
  { icon: "sparkle", title: "AI payment assistant", text: "Flags first payments to new recipients, unusually large amounts, failed payments and gaps in your controls." },
  { icon: "list", title: "Complete payment history", text: "Every payment in one place with search, filters, spreadsheet export and a Celoscan link for each." },
  { icon: "log", title: "Append-only audit trail", text: "Every approval, rule change and payment is recorded with the wallet that did it. Records cannot be edited." },
];

const LIFECYCLE = ["Draft", "Pending approval", "Awaiting your signature", "Processing on Celo", "Confirmed"];

const SECURITY: { icon: IconName; title: string; text: string }[] = [
  { icon: "lock", title: "Non-custodial", text: "Money stays in your own wallet. PayLadder prepares a payment; only your wallet can sign it." },
  { icon: "shield", title: "Rules before signatures", text: "Your limits are checked before any payment can be signed, and the agent can only spend within them." },
  { icon: "check", title: "No false confirmations", text: "Complete means the chain confirmed the exact amount reached the right recipient." },
  { icon: "pause", title: "One-click pause", text: "Stop every new payment and every agent payout at once. Resume when you are ready." },
];

function SectionHead({ index, label, title, text }: { index: string; label: string; title: string; text?: string }) {
  return (
    <div className="max-w-2xl">
      <p className="index-label">
        {index} / {label}
      </p>
      <h2 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">{title}</h2>
      {text && <p className="mt-4 text-slate-400">{text}</p>}
    </div>
  );
}

export default function Home() {
  return (
    <div className="bg-navy-950 text-white">
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="ledger-grid pointer-events-none absolute inset-0" />
        <div className="pointer-events-none absolute -top-40 right-0 h-[36rem] w-[36rem] rounded-full bg-brand-500/25 blur-[120px]" />
        <div className="pointer-events-none absolute -left-40 top-60 h-[28rem] w-[28rem] rounded-full bg-emerald-400/10 blur-[120px]" />
        <div className="relative mx-auto grid max-w-6xl grid-cols-1 items-center gap-14 px-4 pb-20 pt-16 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pb-28 lg:pt-24">
          <div className="min-w-0 animate-rise">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-slate-300 backdrop-blur">
              <LiveChain compact />
            </span>
            <h1 className="mt-6 text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl lg:text-[3.6rem]">
              Global Payments.
              <br />
              <span className="text-slate-400">Settled onchain.</span>
              <br />
              <span className="text-gradient">Automated with AI.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg text-slate-300">
              Pay freelancers, contractors and suppliers abroad in the currency they use. Your rules run before every payment, your wallet signs it, and Celo settles it in seconds.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/dashboard" className="btn-primary btn-lg shadow-glow">
                <Icon name="wallet" className="h-4 w-4" /> Connect Wallet / Launch Dashboard
              </Link>
              <a href="#simulator" className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-5 py-2.5 text-[15px] font-medium text-white transition hover:border-white/40 hover:bg-white/10">
                Try the checks <Icon name="arrow" className="h-4 w-4" />
              </a>
            </div>
            <dl className="mt-10 grid max-w-md grid-cols-3 gap-4 border-t border-white/10 pt-6 font-mono text-xs">
              <div>
                <dt className="text-slate-500">network</dt>
                <dd className="mt-1 text-slate-200">Celo · 42220</dd>
              </div>
              <div>
                <dt className="text-slate-500">custody</dt>
                <dd className="mt-1 text-slate-200">yours</dd>
              </div>
              <div>
                <dt className="text-slate-500">tagging</dt>
                <dd className="mt-1 text-slate-200">ERC-8021</dd>
              </div>
            </dl>
          </div>

          {/* The "ladder": how a payment climbs from your wallet to the recipient (a diagram, not data). */}
          <div className="min-w-0 animate-rise space-y-4 [animation-delay:150ms]" aria-label="Illustration of a payment flow">
            <div className="glass relative p-6 shadow-2xl">
              <div className="flex items-center justify-between">
                <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400">payment path</p>
                <span className="rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">non-custodial</span>
              </div>
              <ol className="relative mt-5 space-y-3">
                <span className="absolute bottom-6 left-[27px] top-6 w-px overflow-hidden bg-white/10" aria-hidden>
                  <span className="block h-1/4 w-px animate-beam bg-gradient-to-b from-transparent via-brand-300 to-transparent" />
                </span>
                {RUNGS.map((s, i) => (
                  <li key={s.t} className="relative flex items-center gap-3 rounded-xl border border-white/10 bg-navy-900/80 px-4 py-3">
                    <span className="relative z-10 flex h-6 w-6 items-center justify-center rounded-md bg-brand-500/20 font-mono text-[10px] text-brand-200 ring-1 ring-brand-400/30">{i + 1}</span>
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/5 text-brand-200">
                      <Icon name={s.icon} className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{s.t}</p>
                      <p className="truncate text-xs text-slate-400">{s.d}</p>
                    </div>
                    <Icon name="checkCircle" className="ml-auto h-4 w-4 shrink-0 text-emerald-400" />
                  </li>
                ))}
              </ol>
              <div className="mt-5 rounded-lg border border-dashed border-white/15 bg-navy-950/60 p-3 font-mono text-[11px] leading-relaxed text-slate-400 [overflow-wrap:anywhere]">
                <span className="text-sky-300">transfer</span>(recipient, amount)
                <span className="text-slate-600"> + </span>
                <span className="rounded bg-brand-500/20 px-1 text-brand-200">ERC-8021 tag: payladder</span>
              </div>
            </div>
            <LiveChain />
          </div>
        </div>
        <div className="relative border-y border-white/10 bg-white/[0.02] py-4">
          <Marquee items={TICKER} />
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="scroll-mt-20">
        <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
          <SectionHead index="01" label="How it works" title="From invoice to verified payment in four steps" />
          <ol className="relative mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            <span className="absolute left-0 right-0 top-[38px] hidden h-px bg-gradient-to-r from-transparent via-brand-400/40 to-transparent lg:block" aria-hidden />
            {STEPS.map((s, i) => (
              <li key={s.title} className="glass glass-hover relative p-6">
                <div className="flex items-center justify-between">
                  <span className="relative flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-glow">
                    <Icon name={s.icon} className="h-5 w-5" />
                  </span>
                  <span className="font-mono text-sm text-slate-600">0{i + 1}</span>
                </div>
                <h3 className="mt-5 font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-slate-400">{s.text}</p>
                <span className="mt-4 inline-block rounded-full border border-white/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">{s.tag}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Simulator */}
      <section id="simulator" className="scroll-mt-20 border-y border-white/10 bg-gradient-to-b from-navy-900/60 to-navy-950">
        <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
          <SectionHead
            index="02"
            label="Try it"
            title="Watch your rules stop a bad payment"
            text="Every payment passes the same checks before your wallet is even asked to sign. Change the amount or the recipient and run them."
          />
          <div className="mt-12">
            <PaymentSimulator />
          </div>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="scroll-mt-20">
        <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
          <SectionHead index="03" label="Features" title="Payment controls for teams that pay across borders" />
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="glass glass-hover group p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-brand-400/20 bg-brand-500/10 text-brand-300 transition group-hover:bg-brand-500/20">
                  <Icon name={f.icon} className="h-5 w-5" />
                </span>
                <h3 className="mt-5 font-semibold">{f.title}</h3>
                <p className="mt-1.5 text-sm text-slate-400">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Onchain lifecycle */}
      <section className="border-y border-white/10 bg-navy-900/40">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-4 py-24 sm:px-6 lg:grid-cols-2">
          <div>
            <SectionHead
              index="04"
              label="Verifiable"
              title="Every state is explicit. Every payment is provable."
              text="Each step is written to an append-only audit trail. A payment is marked complete only when the receipt on Celo shows the exact amount reached the right address."
            />
            <ul className="mt-6 space-y-2.5 text-sm text-slate-300">
              {["Every transaction carries an ERC-8021 attribution tag.", "Rejected or failed payments keep their reason.", "Accidental double payments are blocked.", "Nothing is lost if your connection drops mid-payment."].map((t) => (
                <li key={t} className="flex gap-2.5">
                  <Icon name="checkCircle" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <ol className="glass space-y-1 p-6">
            {LIFECYCLE.map((s, i) => {
              const last = i === LIFECYCLE.length - 1;
              return (
                <li key={s} className="flex items-center gap-3">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-xs ${last ? "bg-emerald-400 text-navy-950 shadow-[0_0_24px_rgb(52_211_153/0.5)]" : "border border-brand-400/30 bg-brand-500/10 text-brand-200"}`}>
                    {last ? <Icon name="check" className="h-4 w-4" /> : i + 1}
                  </span>
                  <div className="flex flex-1 items-center justify-between border-b border-white/5 py-3">
                    <p className="font-medium">{s}</p>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">{last ? "on Celo" : "audit"}</span>
                  </div>
                </li>
              );
            })}
            <li className="pl-11 pt-2 text-xs text-slate-500">Or: Rejected (before sending) · Failed (with the reason shown)</li>
          </ol>
        </div>
      </section>

      {/* Security */}
      <section id="security" className="scroll-mt-20">
        <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
          <SectionHead index="05" label="Security" title="Your keys stay yours. Your rules come first." />
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {SECURITY.map((s) => (
              <div key={s.title} className="glass glass-hover p-6">
                <Icon name={s.icon} className="h-6 w-6 text-emerald-300" />
                <h3 className="mt-5 font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-slate-400">{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="px-4 pb-24 sm:px-6">
        <div className="relative mx-auto max-w-6xl overflow-hidden rounded-3xl border border-brand-400/30 bg-gradient-to-br from-brand-600 via-brand-700 to-navy-900 px-8 py-16 text-center shadow-glow">
          <div className="ledger-grid pointer-events-none absolute inset-0 opacity-60" />
          <div className="relative">
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Ready to send your first payment?</h2>
            <p className="mx-auto mt-3 max-w-xl text-brand-100">Open the dashboard, connect your wallet and set your rules. It takes a few minutes.</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link href="/dashboard" className="inline-flex items-center gap-1.5 rounded-lg bg-white px-5 py-2.5 text-[15px] font-medium text-brand-700 shadow-sm transition hover:bg-brand-50">
                Launch Dashboard <Icon name="arrow" className="h-4 w-4" />
              </Link>
              <Link href="/docs" className="inline-flex items-center gap-1.5 rounded-lg border border-white/30 px-5 py-2.5 text-[15px] font-medium text-white transition hover:bg-white/10">
                Read the guide
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
