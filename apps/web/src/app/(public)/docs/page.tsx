// User guide: how to use PayLadder, written for business users (no developer setup here; that lives in
// the README). Every step described matches what the console does today.
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";

export const metadata: Metadata = {
  title: "Docs · PayLadder",
  description: "How to use PayLadder: connect your wallet, set your payment rules, send and approve payments, and read your history.",
};

const SECTIONS: { id: string; title: string }[] = [
  { id: "overview", title: "What PayLadder does" },
  { id: "before-you-start", title: "Before you start" },
  { id: "connect-wallet", title: "1. Connect your wallet" },
  { id: "recipients", title: "2. Add recipients" },
  { id: "policies", title: "3. Set your rules" },
  { id: "send-payment", title: "4. Send a payment" },
  { id: "statuses", title: "Payment statuses" },
  { id: "approvals", title: "Approvals" },
  { id: "agent-payouts", title: "Recurring payouts (AI agent)" },
  { id: "dashboard", title: "Dashboard" },
  { id: "history", title: "History and Excel export" },
  { id: "assistant", title: "AI Payment Assistant" },
  { id: "security", title: "Security" },
  { id: "troubleshooting", title: "Troubleshooting" },
  { id: "faq", title: "FAQ" },
];

const STATUSES: { name: string; tone: string; meaning: string }[] = [
  { name: "Pending approval", tone: "bg-amber-50 text-amber-800 ring-amber-200", meaning: "One of your rules held the payment (for example, it is above your per-payment maximum). Approve or reject it." },
  { name: "Awaiting signature", tone: "bg-sky-50 text-sky-700 ring-sky-200", meaning: "Ready to send. Nothing has moved yet. Click “Sign in wallet” and confirm in your wallet." },
  { name: "Processing", tone: "bg-brand-50 text-brand-700 ring-brand-200", meaning: "Your wallet sent the payment and the network is settling it. This usually takes a few seconds." },
  { name: "Confirmed", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200", meaning: "Settled. PayLadder checked that the exact amount reached the right recipient. A public receipt link is available." },
  { name: "Failed", tone: "bg-red-50 text-red-700 ring-red-200", meaning: "The network did not complete the payment. The reason is shown; you can create a new payment." },
  { name: "Rejected", tone: "bg-slate-50 text-slate-700 ring-slate-200", meaning: "You (or a team member) rejected it before it was sent. No money moved." },
];

function H2({ id, icon, children }: { id: string; icon?: IconName; children: ReactNode }) {
  return (
    <h2 id={id} className="flex scroll-mt-24 items-center gap-2 border-t border-slate-200 pt-10 text-2xl font-semibold tracking-tight text-slate-900 first:border-t-0 first:pt-0">
      {icon && (
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          <Icon name={icon} className="h-4 w-4" />
        </span>
      )}
      {children}
    </h2>
  );
}

function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="mt-4 space-y-3">
      {items.map((it, i) => (
        <li key={i} className="flex gap-3">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">{i + 1}</span>
          <span className="text-slate-700">{it}</span>
        </li>
      ))}
    </ol>
  );
}

function Note({ tone = "info", children }: { tone?: "info" | "warn"; children: ReactNode }) {
  return (
    <p className={`mt-4 flex gap-2 rounded-lg px-4 py-3 text-sm ${tone === "warn" ? "bg-amber-50 text-amber-900" : "bg-brand-50 text-brand-900"}`}>
      <Icon name={tone === "warn" ? "alert" : "info"} className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

const P = ({ children }: { children: ReactNode }) => <p className="mt-3 leading-7 text-slate-700">{children}</p>;
const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold text-slate-900">{children}</strong>;

export default function DocsPage() {
  return (
    <div className="bg-white">
      <div className="border-b border-slate-200 bg-slate-50">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <p className="eyebrow">Documentation</p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight text-slate-900">PayLadder user guide</h1>
          <p className="mt-3 max-w-2xl text-lg text-slate-600">Everything you need to pay people abroad with PayLadder: connecting your wallet, setting your rules, sending and approving payments, and keeping records.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href="#connect-wallet" className="btn-primary">
              Get started <Icon name="arrow" className="h-4 w-4" />
            </a>
            <Link href="/dashboard" className="btn">
              Open the dashboard
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[14rem_1fr]">
        <nav aria-label="On this page" className="hidden lg:block">
          <div className="sticky top-24">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">On this page</p>
            <ul className="mt-3 space-y-1 border-l border-slate-200 text-sm">
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="-ml-px block border-l border-transparent py-1 pl-4 text-slate-600 hover:border-brand-500 hover:text-slate-900">
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>

        <article className="min-w-0 max-w-3xl space-y-10">
          {/* Mobile table of contents */}
          <details className="rounded-lg border border-slate-200 px-4 py-3 lg:hidden">
            <summary className="cursor-pointer text-sm font-medium text-slate-700">On this page</summary>
            <ul className="mt-2 space-y-1 text-sm">
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="text-brand-700">
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </details>

          <section>
            <H2 id="overview" icon="globe">
              What PayLadder does
            </H2>
            <P>
              PayLadder helps businesses pay freelancers, contractors and suppliers in other countries. You pay from your own crypto wallet in digital dollars (USD₮), and recipients can be paid in digital dollars or in their own currency: Nigerian naira, Indonesian rupiah,
              Argentine peso, Brazilian real, Mexican peso or Colombian peso.
            </P>
            <P>Two ways to pay:</P>
            <ul className="mt-2 list-disc space-y-1 pl-6 text-slate-700">
              <li>
                <B>Send payment</B>: a one-off payment you create and confirm in your wallet.
              </li>
              <li>
                <B>Recurring payouts</B>: payroll or invoices the AI agent pays on their due dates, after you approve the price.
              </li>
            </ul>
            <P>Your rules (limits, approved recipients, pause) are checked before any money moves, and every action is recorded.</P>
          </section>

          <section>
            <H2 id="before-you-start" icon="check">
              Before you start
            </H2>
            <ul className="mt-4 space-y-2 text-slate-700">
              <li className="flex gap-2">
                <Icon name="check" className="mt-1 h-4 w-4 shrink-0 text-brand-600" />
                <span>
                  A browser wallet such as <B>MetaMask</B> (Chrome, Edge, Brave or Firefox).
                </span>
              </li>
              <li className="flex gap-2">
                <Icon name="check" className="mt-1 h-4 w-4 shrink-0 text-brand-600" />
                <span>
                  Access to your organisation&apos;s workspace: the owner adds your wallet address to the list of authorized wallets.
                </span>
              </li>
              <li className="flex gap-2">
                <Icon name="check" className="mt-1 h-4 w-4 shrink-0 text-brand-600" />
                <span>
                  <B>USD₮ on Celo</B> in that wallet for the payments you plan to make.
                </span>
              </li>
              <li className="flex gap-2">
                <Icon name="check" className="mt-1 h-4 w-4 shrink-0 text-brand-600" />
                <span>
                  A little <B>CELO</B> for network fees. Fees on Celo are typically a fraction of a cent per payment; your wallet shows the exact fee before you confirm.
                </span>
              </li>
              <li className="flex gap-2">
                <Icon name="check" className="mt-1 h-4 w-4 shrink-0 text-brand-600" />
                <span>The wallet address of each person or business you want to pay, received directly from them.</span>
              </li>
            </ul>
          </section>

          <section>
            <H2 id="connect-wallet" icon="wallet">
              1. Connect your wallet
            </H2>
            <Steps
              items={[
                <>
                  Open the <Link href="/dashboard" className="link">dashboard</Link> and click <B>Connect wallet &amp; sign in</B>. Your wallet asks you to sign a message: this proves the address is yours. It is not a transaction, costs no fee and moves no funds.
                </>,
                <>
                  Click <B>Connect wallet</B> in the top-right corner. If you have several wallets installed, choose one.
                </>,
                <>Approve the connection in your wallet.</>,
                <>
                  If your wallet is on another network, click <B>Switch to Celo Mainnet</B> and approve. If Celo is not in your wallet yet, it asks you to add it first.
                </>,
              ]}
            />
            <P>
              Click your address in the top bar at any time to see your network, your CELO and USD₮ balances, a link to your wallet on CeloScan, and <B>Disconnect</B>. If you switch accounts in your wallet, PayLadder follows automatically.
            </P>
            <Note>PayLadder never asks for your private key or recovery phrase. If anyone asks you for them, it is a scam.</Note>
          </section>

          <section>
            <H2 id="recipients" icon="users">
              2. Add recipients
            </H2>
            <P>
              Go to <B>Recipients</B> and click <B>Add recipient</B>. Enter the person&apos;s or company&apos;s name, country, the currency they want to receive and their wallet address. Saved recipients appear in a list when you create a payment, so you do not
              have to paste addresses each time.
            </P>
            <Note tone="warn">Always get the address from the recipient themselves and confirm it through a second channel (for example a call). Payments sent to a wrong address cannot be reversed.</Note>
          </section>

          <section>
            <H2 id="policies" icon="sliders">
              3. Set your rules
            </H2>
            <P>
              Open <B>Policies</B>. Rules are checked by PayLadder before a payment can be confirmed, and every change is recorded in the audit log.
            </P>
            <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
              <table className="table">
                <thead>
                  <tr>
                    <th>Rule</th>
                    <th>What it does</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="font-medium">Maximum per payment</td>
                    <td>A USD₮ payment above this amount waits for an explicit approval. The AI agent never pays more than this for one payout.</td>
                  </tr>
                  <tr>
                    <td className="font-medium">Daily spending limit</td>
                    <td>Total USD₮ you can send per day. A payment that would go over it waits for approval.</td>
                  </tr>
                  <tr>
                    <td className="font-medium">Recipient allowlist</td>
                    <td>When on, only saved recipients can be paid. Payments to any other address are refused.</td>
                  </tr>
                  <tr>
                    <td className="font-medium">Agent approval mode</td>
                    <td>“I approve” (you approve every recurring payout) or “Automatic” (the agent pays by itself when the price is within your limits).</td>
                  </tr>
                  <tr>
                    <td className="font-medium">Pause all payments</td>
                    <td>Stops every new payment and every agent payout at once until you resume. Payments already sent cannot be stopped.</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <P>
              Change a value and click <B>Save policies</B>. <B>Discard</B> undoes unsaved edits.
            </P>
          </section>

          <section>
            <H2 id="send-payment" icon="send">
              4. Send a payment
            </H2>
            <Steps
              items={[
                <>
                  Open <B>Send payment</B> (or click <B>New payment</B> in the top bar).
                </>,
                <>Pick a saved recipient, or paste a wallet address.</>,
                <>Enter the amount, choose the currency and, if you like, a description such as an invoice number. Your wallet balance is shown under the amount.</>,
                <>
                  Click <B>Review payment</B>, check the details, then <B>Create payment</B>. Creating saves the payment and checks your rules; nothing is sent yet.
                </>,
                <>
                  If it needs approval, approve it (see <a href="#approvals" className="link">Approvals</a>). Otherwise click <B>Sign in wallet</B>, check the amount and recipient again in your wallet, and confirm.
                </>,
                <>PayLadder waits until the network settles the payment and checks it. The status changes to Confirmed, with a link to the public receipt.</>,
              ]}
            />
            <Note tone="warn">Payments are real and final. Your wallet shows the final amount, the recipient and the network fee before you confirm: check them there.</Note>
          </section>

          <section>
            <H2 id="statuses" icon="layers">
              Payment statuses
            </H2>
            <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
              {STATUSES.map((s) => (
                <li key={s.name} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start">
                  <span className="shrink-0 sm:w-44">
                    <span className={`badge ${s.tone}`}>{s.name}</span>
                  </span>
                  <span className="text-sm text-slate-700">{s.meaning}</span>
                </li>
              ))}
            </ul>
            <P>A payment is never shown as Confirmed just because it was sent: PayLadder waits for the network&apos;s confirmation and checks the amount and the recipient.</P>
          </section>

          <section>
            <H2 id="approvals" icon="checkCircle">
              Approvals
            </H2>
            <P>
              The <B>Approvals</B> page lists everything waiting for you; the number next to it in the menu shows how many.
            </P>
            <ul className="mt-2 list-disc space-y-1 pl-6 text-slate-700">
              <li>
                <B>Wallet payments</B>: payments held by a rule. Each one says why. <B>Approve</B> makes it ready to sign; <B>Reject</B> cancels it (you can add a reason).
              </li>
              <li>
                <B>Agent payouts</B>: recurring payouts with a price preview. You set the most it may cost in USD₮; the agent pays only if the final price is within it.
              </li>
            </ul>
          </section>

          <section>
            <H2 id="agent-payouts" icon="bot">
              Recurring payouts (AI agent)
            </H2>
            <P>
              Use <B>Agent payouts</B> for payroll and invoices that are due on a date. Add the recipient, the exact amount they should receive in their currency, the due date and the most it may cost you in USD₮ (button <B>New obligation</B>).
            </P>
            <Steps
              items={[
                <>About 24 hours before the due date, the agent gets an exchange price.</>,
                <>You approve it on the Approvals page (or the agent approves it by itself in Automatic mode, within your limits).</>,
                <>Before the due date the agent converts the USD₮ and pays the recipient, then records the payment and its receipt.</>,
              ]}
            />
            <P>
              If the dashboard says <B>“Engine off”</B>, the agent is not running. Send payment, Policies, Approvals and History still work normally.
            </P>
          </section>

          <section>
            <H2 id="dashboard" icon="home">
              Dashboard
            </H2>
            <ul className="mt-4 list-disc space-y-1 pl-6 text-slate-700">
              <li>
                <B>Total treasury balance</B>: USD₮ in the agent&apos;s payout wallet.
              </li>
              <li>
                <B>Available balance</B>: USD₮ in the wallet you connected, which you can send now.
              </li>
              <li>
                <B>Total / Pending / Completed / Failed</B>: counts across all your payments.
              </li>
              <li>
                <B>Payment activity</B>: payments per day for the last 14 days. Hover a bar for the numbers.
              </li>
              <li>
                <B>AI insights</B>, <B>Recent transactions</B> and <B>Active policies</B>: the latest of each, with links to the full pages.
              </li>
            </ul>
            <P>The dashboard refreshes by itself every 15 seconds.</P>
          </section>

          <section>
            <H2 id="history" icon="list">
              History and Excel export
            </H2>
            <P>
              <B>Transactions</B> lists every payment you sent and every agent payout. Search by recipient, address or description; filter by status, currency or type; click a column title to sort; click a row for details and the public receipt link.
            </P>
            <P>
              Click <B>Export to Excel</B> to download the rows you are viewing as an .xlsx file, ready for your accounting. The <B>Audit log</B> page has the same button for the full record of who did what and when.
            </P>
          </section>

          <section>
            <H2 id="assistant" icon="sparkle">
              AI Payment Assistant
            </H2>
            <P>The assistant reviews your payments, approvals and rules and tells you what needs attention, for example:</P>
            <ul className="mt-2 list-disc space-y-1 pl-6 text-slate-700">
              <li>a payment above your limits, and why it is waiting;</li>
              <li>the first payment to a new address (confirm it with the recipient);</li>
              <li>an amount much larger than your usual payments;</li>
              <li>failed payments in the last 7 days;</li>
              <li>rules that are off, such as no daily limit or no allowlist.</li>
            </ul>
            <P>
              Findings are ranked Critical, Warning, Info and OK, and each links to the page where you can act. The assistant only reads your data: it never sends or approves anything. Click <B>Run checks again</B> to refresh.
            </P>
          </section>

          <section>
            <H2 id="security" icon="shield">
              Security
            </H2>
            <ul className="mt-4 space-y-2 text-slate-700">
              <li className="flex gap-2">
                <Icon name="lock" className="mt-1 h-4 w-4 shrink-0 text-brand-600" /> Your funds stay in your wallet. PayLadder prepares payments; only you can confirm them.
              </li>
              <li className="flex gap-2">
                <Icon name="lock" className="mt-1 h-4 w-4 shrink-0 text-brand-600" /> PayLadder never asks for your private key or recovery phrase.
              </li>
              <li className="flex gap-2">
                <Icon name="lock" className="mt-1 h-4 w-4 shrink-0 text-brand-600" /> Your rules are checked before every payment, and the AI agent can only spend within its limits.
              </li>
              <li className="flex gap-2">
                <Icon name="lock" className="mt-1 h-4 w-4 shrink-0 text-brand-600" /> Every approval, rule change and payment is recorded in the audit log.
              </li>
              <li className="flex gap-2">
                <Icon name="lock" className="mt-1 h-4 w-4 shrink-0 text-brand-600" /> One click on <B>Pause all payments</B> stops everything new.
              </li>
            </ul>
          </section>

          <section>
            <H2 id="troubleshooting" icon="alert">
              Troubleshooting
            </H2>
            <dl className="mt-4 space-y-4">
              {(
                [
                  ["“No browser wallet found” / “Install a wallet”", "Install MetaMask (or another browser wallet), then reload the page."],
                  ["“Your wallet is on another network”", "Click Switch to Celo Mainnet in the banner or in the wallet menu, and approve in your wallet."],
                  ["“You rejected the request in your wallet”", "You cancelled in the wallet. Nothing was sent. Click Sign in wallet again when ready."],
                  ["“Your wallet already has a request open”", "Open your wallet and finish or cancel the pending request, then try again."],
                  ["“Not a saved recipient” / payment refused", "The recipient allowlist is on. Save the address on the Recipients page, or turn the allowlist off in Policies."],
                  ["“Payments are paused”", "Someone paused payments. Resume them on the Policies page."],
                  ["Stuck on Processing", "The network may be slow. Click Check status after a minute. If it was not settled, it will change to Failed with the reason."],
                  ["“Not enough CELO / funds”", "Add a little CELO for fees, or enough USD₮ for the amount, to the connected wallet."],
                  ["“Cannot reach the server”", "The PayLadder service is not running. Ask your administrator to start it, then click Try again."],
                ] as const
              ).map(([q, a]) => (
                <div key={q} className="rounded-lg border border-slate-200 px-4 py-3">
                  <dt className="font-medium text-slate-900">{q}</dt>
                  <dd className="mt-1 text-sm text-slate-600">{a}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section>
            <H2 id="faq" icon="info">
              FAQ
            </H2>
            <div className="mt-4 space-y-3">
              {(
                [
                  ["Can I cancel a payment?", "Yes, until it is sent: use Reject while it is Pending approval or Awaiting signature. After you confirm it in your wallet, it cannot be reversed."],
                  ["How long does a payment take?", "Usually a few seconds after you confirm in your wallet."],
                  ["What does it cost?", "Only the network fee, paid in CELO and shown by your wallet before you confirm. For local-currency payouts, the exchange price is shown before you approve."],
                  ["Can the AI agent spend more than I allow?", "No. It works within your per-payment maximum and the limits of its own wallet, and in “I approve” mode it waits for you on every payout."],
                  ["Where do I find a receipt?", "Every sent payment has a public receipt link (CeloScan) in Send payment, Transactions and its detail view."],
                  ["Can I use it on my phone?", "Yes, the dashboard works on mobile browsers with a wallet app that supports browser connections."],
                ] as const
              ).map(([q, a]) => (
                <details key={q} className="group rounded-lg border border-slate-200 px-4 py-3">
                  <summary className="flex cursor-pointer items-center justify-between font-medium text-slate-900">
                    {q}
                    <Icon name="chevron" className="h-4 w-4 text-slate-400 transition group-open:rotate-90" />
                  </summary>
                  <p className="mt-2 text-sm text-slate-600">{a}</p>
                </details>
              ))}
            </div>
          </section>

          <div className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 px-6 py-8 text-white">
            <h2 className="text-xl font-semibold">Ready to start?</h2>
            <p className="mt-1 text-brand-100">Open the dashboard and connect your wallet.</p>
            <Link href="/dashboard" className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50">
              Launch Dashboard <Icon name="arrow" className="h-4 w-4" />
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
}
