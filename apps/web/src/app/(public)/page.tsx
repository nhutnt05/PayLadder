// Landing page for businesses and their teams. Plain language only; no customer logos, testimonials or
// volume figures, because PayLadder has none to show yet.
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";

const STEPS: { icon: IconName; title: string; text: string }[] = [
  { icon: "wallet", title: "Connect your wallet", text: "Sign in with the crypto wallet you already use. PayLadder never sees your private key or recovery phrase." },
  { icon: "sliders", title: "Set your rules", text: "Choose a maximum per payment, a daily limit and who may be paid. Pause everything with one click." },
  { icon: "send", title: "Create and approve", text: "Enter who to pay, how much and in which currency, review it, then confirm in your wallet." },
  { icon: "check", title: "Confirmed and recorded", text: "You see a payment as complete only once the network has settled it, with a public receipt link." },
];

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: "globe", title: "Local-currency payouts", text: "Pay in digital dollars, or have people paid in their own currency: Nigerian naira, Indonesian rupiah, Argentine peso, Brazilian real, Mexican peso or Colombian peso." },
  { icon: "bot", title: "AI payout agent", text: "Handles recurring payroll and invoices: it gets the exchange price a day before each due date and pays on time once you approve." },
  { icon: "shield", title: "Spending controls", text: "Every payment is checked against your limits and approved recipients first. Anything unusual waits for your approval." },
  { icon: "sparkle", title: "AI payment assistant", text: "Flags first payments to new recipients, unusually large amounts, failed payments and gaps in your controls." },
  { icon: "list", title: "Complete payment history", text: "Every payment in one place with search, filters, export to spreadsheet and a public receipt for each." },
  { icon: "log", title: "Full audit trail", text: "Every approval, rule change and payment is recorded, so you can show exactly who did what and when." },
];

const LIFECYCLE = ["Draft", "Pending approval", "Awaiting your confirmation", "Processing", "Confirmed"];

const SECURITY: { icon: IconName; title: string; text: string }[] = [
  { icon: "lock", title: "Your funds stay yours", text: "Money stays in your own wallet. You approve each payment yourself; PayLadder only prepares it." },
  { icon: "shield", title: "Limits come first", text: "Your rules are checked before any payment can be approved, and the AI agent can only spend within the limits you set." },
  { icon: "check", title: "No false confirmations", text: "A payment is marked complete only after the network confirms the exact amount reached the right recipient." },
  { icon: "pause", title: "One-click pause", text: "Stop every new payment and every agent payout at once. Resume when you are ready." },
];

export default function Home() {
  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden bg-navy-950 text-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_30rem_at_70%_-10%,rgba(91,108,240,0.35),transparent),radial-gradient(40rem_24rem_at_0%_100%,rgba(14,165,233,0.15),transparent)]" />
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-brand-200">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Live on Celo
            </span>
            <h1 className="mt-6 text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl">
              Global Payments.
              <br />
              <span className="bg-gradient-to-r from-brand-300 to-sky-300 bg-clip-text text-transparent">Automated with AI.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg text-slate-300">
              Pay freelancers, contractors and suppliers abroad in minutes, in the currency they use. You stay in control of every payment, and an AI agent handles the conversion, the timing and the checks.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/dashboard" className="btn-primary btn-lg">
                <Icon name="wallet" className="h-4 w-4" /> Connect Wallet / Launch Dashboard
              </Link>
              <a href="#features" className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-5 py-2.5 text-[15px] font-medium text-white transition hover:bg-white/10">
                Explore Features <Icon name="arrow" className="h-4 w-4" />
              </a>
            </div>

          </div>

          {/* Illustration of the flow (no figures: this is a diagram, not data). */}
          <div className="relative" aria-label="Illustration of a payment flow">
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 shadow-2xl backdrop-blur">
              <p className="text-xs font-medium uppercase tracking-wider text-slate-400">How a payment moves</p>
              <ol className="mt-5 space-y-3">
                {[
                  { icon: "wallet" as IconName, t: "Your wallet", d: "Digital dollars" },
                  { icon: "shield" as IconName, t: "Your rules", d: "Limits · approved recipients" },
                  { icon: "globe" as IconName, t: "Currency conversion", d: "Exchange price fixed before paying" },
                  { icon: "users" as IconName, t: "Recipient", d: "Paid in naira, rupiah, reais…" },
                ].map((s, i, all) => (
                  <li key={s.t}>
                    <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-navy-900/80 px-4 py-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500/20 text-brand-200">
                        <Icon name={s.icon} className="h-4 w-4" />
                      </span>
                      <div>
                        <p className="text-sm font-medium">{s.t}</p>
                        <p className="text-xs text-slate-400">{s.d}</p>
                      </div>
                      <Icon name="check" className="ml-auto h-4 w-4 text-emerald-400" />
                    </div>
                    {i < all.length - 1 && <div className="ml-8 h-3 w-px bg-white/15" />}
                  </li>
                ))}
              </ol>
              <p className="mt-5 flex items-center gap-2 text-xs text-slate-400">
                <Icon name="receipt" className="h-3.5 w-3.5" /> Every payment comes with a public receipt.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="scroll-mt-20 bg-slate-50">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <p className="eyebrow">How it works</p>
          <h2 className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight text-slate-900">From invoice to verified payment in four steps</h2>
          <ol className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="card relative">
                <span className="absolute right-5 top-5 text-sm font-semibold text-slate-300">0{i + 1}</span>
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-600 text-white">
                  <Icon name={s.icon} className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-semibold text-slate-900">{s.title}</h3>
                <p className="mt-1.5 text-sm text-slate-600">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="scroll-mt-20 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <p className="eyebrow">Features</p>
          <h2 className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight text-slate-900">Payment controls for teams that pay across borders</h2>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-xl border border-slate-200 p-6 transition hover:border-brand-200 hover:shadow-lift">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                  <Icon name={f.icon} className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-semibold text-slate-900">{f.title}</h3>
                <p className="mt-1.5 text-sm text-slate-600">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Workflow */}
      <section className="bg-slate-50">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="grid items-center gap-10 lg:grid-cols-2">
            <div>
              <p className="eyebrow">Payment workflow</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900">Every state is explicit</h2>
              <p className="mt-4 text-slate-600">
                Every payment moves through clear steps, each recorded in the audit trail. Your rules can hold a payment for approval, you can reject it before it is sent, and it is marked complete only when the network confirms it.
              </p>
              <ul className="mt-6 space-y-2 text-sm text-slate-600">
                <li className="flex gap-2"><Icon name="check" className="mt-0.5 h-4 w-4 text-brand-600" /> Rejected or failed payments keep their reason.</li>
                <li className="flex gap-2"><Icon name="check" className="mt-0.5 h-4 w-4 text-brand-600" /> Accidental double payments are blocked.</li>
                <li className="flex gap-2"><Icon name="check" className="mt-0.5 h-4 w-4 text-brand-600" /> Nothing is lost if your connection drops mid-payment.</li>
              </ul>
            </div>
            <ol className="card space-y-1 p-6">
              {LIFECYCLE.map((s, i) => (
                <li key={s} className="flex items-center gap-3">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${i === LIFECYCLE.length - 1 ? "bg-emerald-500 text-white" : "bg-brand-50 text-brand-700"}`}>
                    {i === LIFECYCLE.length - 1 ? <Icon name="check" className="h-4 w-4" /> : i + 1}
                  </span>
                  <div className="flex-1 border-b border-slate-100 py-3">
                    <p className="font-medium text-slate-900">{s}</p>
                  </div>
                </li>
              ))}
              <li className="pl-11 pt-2 text-xs text-slate-500">Or: Rejected (before sending) · Failed (with the reason shown)</li>
            </ol>
          </div>
        </div>
      </section>

      {/* Security */}
      <section id="security" className="scroll-mt-20 bg-navy-950 text-white">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-300">Security</p>
          <h2 className="mt-2 max-w-2xl text-3xl font-semibold tracking-tight">Your keys stay yours. Your rules come first.</h2>
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {SECURITY.map((s) => (
              <div key={s.title} className="rounded-xl border border-white/10 bg-white/[0.03] p-6">
                <Icon name={s.icon} className="h-6 w-6 text-brand-300" />
                <h3 className="mt-4 font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-slate-400">{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="bg-white">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 px-8 py-14 text-center text-white shadow-lift">
            <h2 className="text-3xl font-semibold tracking-tight">Ready to send your first payment?</h2>
            <p className="mx-auto mt-3 max-w-xl text-brand-100">Open the dashboard, connect your wallet and set your rules. It takes a few minutes.</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link href="/dashboard" className="inline-flex items-center gap-1.5 rounded-lg bg-white px-5 py-2.5 text-[15px] font-medium text-brand-700 shadow-sm transition hover:bg-brand-50">
                Launch Dashboard <Icon name="arrow" className="h-4 w-4" />
              </Link>

            </div>
          </div>
        </div>
      </section>
    </>
  );
}
