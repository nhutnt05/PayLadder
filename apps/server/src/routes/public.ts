// Public, read-only API for judges and visitors (/api/v1/public/*). Reads the MAINNET database only:
// sandbox payouts live in their own file and can never appear here.
//   GET /public/proof   live mainnet payouts: tx, decoded tag, rate, fee bps
//   GET /public/judges  Celo requirements read live: agent wallet, tagged txs, ERC-8004 identity
import { ALTANA_NETWORKS, explorerAddress, explorerTx } from "@payladder/chain";
import { BPS, effectiveRate, fromBase } from "@payladder/core";
import { erc8004AgentCount, erc8004Registry } from "@payladder/erc8004";
import type { FastifyInstance } from "fastify";
import type { Address } from "viem";
import type { AppDeps } from "../app.js";

export interface PublicInfo {
  /** The Altana wallet on file with the hackathon (ALTANA_WALLET_ADDRESS). */
  agentWallet: Address | null;
  attributionCode: string | null;
  repoUrl: string;
  videoUrl: string | null;
  /** How the agent signs on mainnet: "session" (Altana session key) or "direct" (the wallet's own key). */
  walletMode?: "session" | "direct";
  /** Live ERC-8004 read; injectable for tests. */
  agentCount?: (wallet: Address) => Promise<bigint>;
  /** Sandbox counters, when the sandbox runs. */
  sandboxStats?: () => { wallets: number; paid: number; refused: number };
}

const TOKEN_DECIMALS: Record<string, number> = { cNGN: 6, IDRX: 2, wARS: 18, wBRL: 18, wMXN: 18, wCOP: 18 };
const CACHE_MS = 5 * 60 * 1000;

export function publicRoutes(deps: AppDeps, info: PublicInfo) {
  let idCache: { at: number; count: string | null; error: string | null } | null = null;
  const agentCount = info.agentCount ?? ((w: Address) => erc8004AgentCount(ALTANA_NETWORKS.mainnet, w));

  async function proofRows() {
    const payouts = await deps.prisma.payout.findMany({
      where: { dryRun: false, txHash: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { quote: true, obligation: { include: { recipient: true } } },
    });
    return payouts.map((p) => {
      const r = p.obligation.recipient;
      const dec = TOKEN_DECIMALS[p.obligation.token] ?? 18;
      const takerPays = BigInt(p.quote.takerPays);
      const buy = BigInt(p.quote.buyAmount);
      const fee = BigInt(p.quote.feeAmount);
      return {
        id: p.id,
        at: p.createdAt.toISOString(),
        status: p.status,
        txHash: p.txHash,
        txUrl: p.txHash ? explorerTx("mainnet", p.txHash) : null,
        tagVerified: p.tagVerified,
        tagCodes: JSON.parse(p.tagCodes) as string[],
        // A recipient is named only with consent; otherwise a neutral label.
        recipient: r.consentToBeNamed && r.external ? r.name : `Recipient #${r.id}`,
        independent: r.external,
        country: r.country,
        token: p.obligation.token,
        amountLocal: fromBase(buy, dec),
        paidUsdt: fromBase(takerPays, 6),
        rateLocalPerUsdt: takerPays > 0n ? fromBase(effectiveRate(takerPays, buy, 6, dec), 18) : null,
        feeBps: takerPays > 0n ? ((fee * BPS) / takerPays).toString() : null,
      };
    });
  }

  return async function routes(api: FastifyInstance): Promise<void> {
    api.get("/public/proof", async () => ({ network: "Celo mainnet (42220)", payouts: await proofRows() }));

    api.get("/public/judges", async () => {
      const wallet = info.agentWallet;
      if (wallet && (!idCache || Date.now() - idCache.at > CACHE_MS)) {
        try {
          idCache = { at: Date.now(), count: (await agentCount(wallet)).toString(), error: null };
        } catch (e) {
          idCache = { at: Date.now(), count: null, error: "could not read the registry right now" };
          void e;
        }
      }
      const rows = await proofRows();
      const tagged = rows.filter((r) => r.tagVerified);
      return {
        project: { name: "PayLadder", repoUrl: info.repoUrl, videoUrl: info.videoUrl },
        agentWallet: wallet ? { address: wallet, url: explorerAddress("mainnet", wallet) } : null,
        attributionCode: info.attributionCode,
        walletMode: info.walletMode ?? "session",
        checks: {
          taggedTransactions: { count: tagged.length, latest: tagged[0]?.txUrl ?? null },
          erc8004: {
            registry: erc8004Registry(42220),
            identitiesOwned: idCache?.count ?? null,
            error: idCache?.error ?? null,
          },
        },
        payouts: { live: rows.length, toIndependentRecipients: rows.filter((r) => r.independent).length },
        sandbox: info.sandboxStats?.() ?? null,
      };
    });
  };
}
