"use client";
// Wallets: the browser wallet you sign payments with, and the agent's treasury wallet. Every balance is
// read from Celo itself (public RPC for the browser wallet, the API's RPC for the treasury).
import Link from "next/link";
import { Icon } from "@/components/icons";
import { AddressChip, Badge, CopyButton, EmptyState, ErrorBox, PageTitle, Skeleton, useLoad } from "@/components/ui";
import { CELO_CHAIN_ID, networkName, useWallet } from "@/components/wallet";
import type { Status } from "@/lib/api";
import { celoscanAddress, formatBase, formatIct, formatUsdt } from "@/lib/format";
import { agentOffByDesign } from "@/lib/ux";

const LABEL: Record<string, string> = { USDT: "USD₮ · digital dollar", cNGN: "cNGN · Nigerian naira", IDRX: "IDRX · Indonesian rupiah", wARS: "wARS · Argentine peso", wBRL: "wBRL · Brazilian real", wMXN: "wMXN · Mexican peso", wCOP: "wCOP · Colombian peso" };

export default function WalletPage() {
  const w = useWallet();
  const status = useLoad<Status>("/status");

  return (
    <div className="space-y-6">
      <PageTitle title="Wallet" subtitle="The wallet you sign payments with, and the treasury wallet the AI agent pays from. Balances are read live from Celo." />

      <section className="card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="section-title">Your connected wallet</h2>
            <p className="mt-0.5 text-sm text-slate-500">Used to sign the payments you send. PayLadder never sees its private key.</p>
          </div>
          {w.address && (
            <div className="flex flex-wrap gap-2">
              {!w.onCelo && (
                <button className="btn-primary" onClick={() => void w.switchNetwork()}>
                  Switch to Celo Mainnet
                </button>
              )}
              <button className="btn" onClick={() => void w.refreshBalances()} disabled={w.balancesLoading}>
                <Icon name="refresh" className={`h-4 w-4 ${w.balancesLoading ? "animate-spin" : ""}`} /> Refresh balances
              </button>
              <button className="btn-danger" onClick={() => void w.disconnect()}>
                <Icon name="logout" className="h-4 w-4" /> Disconnect
              </button>
            </div>
          )}
        </div>

        {!w.ready ? (
          <div className="mt-4">
            <Skeleton rows={2} />
          </div>
        ) : !w.address ? (
          <div className="mt-4">
            <EmptyState
              icon="wallet"
              title={w.wallets.length ? "No wallet connected" : "No browser wallet found"}
              action={
                w.wallets.length ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    {w.wallets.map((d) => (
                      <button key={d.info.rdns} className="btn-primary" disabled={w.connecting} onClick={() => void w.connect(d.info.rdns)}>
                        {w.connecting ? "Check your wallet…" : `Connect ${d.info.name}`}
                      </button>
                    ))}
                  </div>
                ) : (
                  <a className="btn-primary" href="https://metamask.io/download/" target="_blank" rel="noreferrer">
                    Install MetaMask
                  </a>
                )
              }
            >
              {w.wallets.length ? "Connect to see your balances and sign payments." : "Install MetaMask or another browser wallet, then reload this page."}
            </EmptyState>
            {w.error && <p className="mt-2 text-center text-sm text-red-600">{w.error}</p>}
          </div>
        ) : (
          <>
            <dl className="mt-5 grid gap-4 sm:grid-cols-3">
              <div className="rounded-lg bg-slate-50 px-4 py-3">
                <dt className="text-xs text-slate-500">Address · {w.walletName}</dt>
                <dd className="mono mt-1 flex items-center gap-1 break-all text-[13px]">
                  {w.address}
                  <CopyButton text={w.address} label="" />
                </dd>
              </div>
              <div className="rounded-lg bg-slate-50 px-4 py-3">
                <dt className="text-xs text-slate-500">Network</dt>
                <dd className="mt-1 flex items-center gap-2 text-sm font-medium">
                  {networkName(w.chainId)}
                  <Badge tone={w.onCelo ? "green" : "amber"} dot>
                    {w.onCelo ? "Supported" : `Unsupported: use chain ${CELO_CHAIN_ID}`}
                  </Badge>
                </dd>
              </div>
              <div className="rounded-lg bg-slate-50 px-4 py-3">
                <dt className="text-xs text-slate-500">CELO (network fees)</dt>
                <dd className="num mt-1 text-lg font-semibold">{w.balances ? formatBase(w.balances.native, 18, 4) : w.balancesLoading ? "…" : "—"}</dd>
              </div>
            </dl>
            {w.error && <p className="mt-3 text-sm text-red-600">{w.error}</p>}
            {w.balancesError && <p className="mt-3 text-sm text-red-600">{w.balancesError}</p>}
            <div className="mt-5 overflow-hidden rounded-xl border border-slate-200">
              <table className="table">
                <thead>
                  <tr>
                    <th>Stablecoin</th>
                    <th className="text-right">Balance</th>
                    <th className="hidden sm:table-cell">Contract</th>
                  </tr>
                </thead>
                <tbody>
                  {!w.balances ? (
                    <tr>
                      <td colSpan={3}>
                        <Skeleton rows={3} />
                      </td>
                    </tr>
                  ) : (
                    <>
                      {w.balances.tokens.map((t) => (
                        <tr key={t.symbol}>
                          <td>{LABEL[t.symbol] ?? t.symbol}</td>
                          <td className="num text-right font-medium">{formatBase(t.balance, t.decimals, 6)}</td>
                          <td className="hidden sm:table-cell">
                            <a className="link mono" href={celoscanAddress(t.address)} target="_blank" rel="noreferrer">
                              {t.address.slice(0, 10)}…
                            </a>
                          </td>
                        </tr>
                      ))}
                      {w.balances.failed.map((sym) => (
                        <tr key={sym}>
                          <td>{LABEL[sym] ?? sym}</td>
                          <td className="text-right text-xs text-red-600">unavailable (network error)</td>
                          <td className="hidden sm:table-cell" />
                        </tr>
                      ))}
                    </>
                  )}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {w.balances ? `Read ${formatIct(new Date(w.balances.at))}. ` : ""}
              <a className="link" href={celoscanAddress(w.address)} target="_blank" rel="noreferrer">
                View this wallet on CeloScan
              </a>
            </p>
          </>
        )}
      </section>

      <section className="card">
        <h2 className="section-title">Treasury wallet (AI agent)</h2>
        <p className="mt-0.5 text-sm text-slate-500">The wallet the agent pays recurring payouts from. Top it up by sending USD₮ on Celo to this address.</p>
        <ErrorBox error={status.error} />
        {!status.data ? (
          <div className="mt-4">
            <Skeleton rows={2} />
          </div>
        ) : !status.data.wallet.address ? (
          <p className="mt-4 text-sm text-slate-500">No treasury wallet is configured.</p>
        ) : (
          <dl className="mt-5 grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg bg-slate-50 px-4 py-3">
              <dt className="text-xs text-slate-500">Address</dt>
              <dd className="mt-1">
                <AddressChip address={status.data.wallet.address} href={celoscanAddress(status.data.wallet.address)} />
              </dd>
            </div>
            <div className="rounded-lg bg-slate-50 px-4 py-3">
              <dt className="text-xs text-slate-500">USD₮ balance</dt>
              <dd className="num mt-1 text-lg font-semibold">{status.data.wallet.usdtBalance === null ? "—" : `${formatUsdt(status.data.wallet.usdtBalance)} USD₮`}</dd>
              {status.data.wallet.error && <p className="text-xs text-red-600">{status.data.wallet.error}</p>}
            </div>
            <div className="rounded-lg bg-slate-50 px-4 py-3">
              <dt className="text-xs text-slate-500">Agent</dt>
              <dd className="mt-1 text-sm">
                {status.data.engine.kind === "off" ? (agentOffByDesign(status.data.engine) ? "Not enabled" : "Not running") : status.data.engine.dryRun ? "Running (test mode, nothing sent)" : "Running"}
              </dd>
            </div>
          </dl>
        )}
      </section>
    </div>
  );
}
