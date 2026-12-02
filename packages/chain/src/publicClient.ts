// Read-only viem client for Celo mainnet (42220). Signing clients are created only in altanaClient.ts.
import { createPublicClient, http, type PublicClient, type Transport } from "viem";
import { celo } from "viem/chains";
import { ALTANA_NETWORKS, type PayladderNetwork } from "./network.js";

export const CELO_MAINNET_CHAIN_ID = 42220;

/** Celo's public RPC (forno), from viem's chain definition. For read-only scripts when CELO_RPC_URL is unset. */
export const CELO_PUBLIC_RPC_URL: string = celo.rpcUrls.default.http[0];

/** A Celo-typed client: Celo transactions carry extra fields, so it is not the generic PublicClient. */
export type CeloPublicClient = PublicClient<Transport, typeof celo>;

/** Read-only client. Pass a custom transport in tests; otherwise HTTP to rpcUrl. */
export function createCeloPublicClient(rpcUrl: string, transport?: Transport): CeloPublicClient {
  return createPublicClient({
    chain: celo,
    transport: transport ?? http(rpcUrl, { timeout: 15_000, retryCount: 2 }),
  });
}

/** Guards against a misconfigured or lying RPC (Architecture §4): the endpoint must report 42220. */
export async function assertCeloMainnet(client: Pick<CeloPublicClient, "getChainId">): Promise<void> {
  const id = await client.getChainId();
  if (id !== CELO_MAINNET_CHAIN_ID) {
    throw new Error(`RPC reports chain ${id}, expected Celo mainnet ${CELO_MAINNET_CHAIN_ID}`);
  }
}

/**
 * Read client for an Altana network (mainnet or Sepolia), using the SDK's chain definition.
 * rpcUrl defaults to the network's public RPC from the SDK config.
 */
export function createNetworkPublicClient(network: PayladderNetwork, rpcUrl?: string): PublicClient {
  const cfg = ALTANA_NETWORKS[network];
  return createPublicClient({
    chain: cfg.chain,
    transport: http(rpcUrl ?? cfg.publicRpcUrl, { timeout: 15_000, retryCount: 2 }),
  });
}
