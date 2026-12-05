// /api/v1/transactions: one history for both ways money leaves the treasury.
//   kind "wallet": payments the owner signed in their browser wallet (WalletPayment).
//   kind "agent":  payouts the agent executed after a Textile FX conversion (Payout). Dry runs are listed
//                  as SIMULATED and never carry a transaction hash.
import { TOKENS, type TokenSymbol } from "@payladder/chain";
import type { FastifyPluginAsync } from "fastify";
import type { AppDeps } from "../app.js";

export interface TransactionRow {
  id: string;
  kind: "wallet" | "agent";
  refId: number;
  date: string;
  recipient: string | null;
  toAddress: string;
  token: string;
  decimals: number | null;
  amount: string;
  /** USD₮ that left the wallet for an agent payout (Textile takerPays), base units. */
  usdtCost: string | null;
  network: "Celo mainnet";
  status: string;
  txHash: string | null;
  explorerUrl: string | null;
  tagVerified: boolean;
  memo: string | null;
  error: string | null;
}

const AGENT_STATUS: Record<string, string> = { PAID: "CONFIRMED", SKIPPED_DRY_RUN: "SIMULATED", FAILED: "FAILED" };

export async function listTransactions(prisma: AppDeps["prisma"]): Promise<TransactionRow[]> {
  const [wallet, agent] = await Promise.all([
    prisma.walletPayment.findMany({ include: { recipient: true }, orderBy: { id: "desc" }, take: 1000 }),
    prisma.payout.findMany({ include: { obligation: { include: { recipient: true } }, quote: true }, orderBy: { id: "desc" }, take: 1000 }),
  ]);
  const rows: TransactionRow[] = [
    ...wallet.map((p) => ({
      id: `w-${p.id}`,
      kind: "wallet" as const,
      refId: p.id,
      date: (p.confirmedAt ?? p.createdAt).toISOString(),
      recipient: p.recipient?.name ?? null,
      toAddress: p.toAddress,
      token: p.token,
      decimals: TOKENS[p.token as TokenSymbol]?.expectedDecimals ?? null,
      amount: p.amount,
      usdtCost: null,
      network: "Celo mainnet" as const,
      status: p.status,
      txHash: p.txHash,
      explorerUrl: p.txHash ? `https://celoscan.io/tx/${p.txHash}` : null,
      tagVerified: p.tagVerified,
      memo: p.memo,
      error: p.error,
    })),
    ...agent.map((p) => ({
      id: `a-${p.id}`,
      kind: "agent" as const,
      refId: p.obligationId,
      date: p.createdAt.toISOString(),
      recipient: p.obligation.recipient.name,
      toAddress: p.obligation.recipient.address,
      token: p.obligation.token,
      decimals: TOKENS[p.obligation.token as TokenSymbol]?.expectedDecimals ?? null,
      amount: p.obligation.amountLocal,
      usdtCost: p.quote.takerPays,
      network: "Celo mainnet" as const,
      status: AGENT_STATUS[p.status] ?? p.status,
      txHash: p.dryRun ? null : p.txHash,
      explorerUrl: !p.dryRun && p.txHash ? `https://celoscan.io/tx/${p.txHash}` : null,
      tagVerified: p.tagVerified,
      memo: p.obligation.memo,
      error: null,
    })),
  ];
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

export const transactionRoutes =
  ({ prisma }: AppDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/transactions", async () => ({ items: await listTransactions(prisma) }));
  };
