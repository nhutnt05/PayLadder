// Network selection for Altana operations. Mainnet is the only network that counts for the
// hackathon; Celo Sepolia is for testing grant/revoke (docs/00 PL-CMP-01).
import { CELO, CELO_SEPOLIA, type NetworkConfig } from "@altananetwork/sdk";
import { getAddress, isAddress, isHash } from "viem";

export type PayladderNetwork = "mainnet" | "sepolia";

/**
 * SDK network configs. Docs: https://docs.celo.org/build/agents/altana.md
 * ("CELO and CELO_SEPOLIA (11142220)", exported from 1.0.0).
 */
export const ALTANA_NETWORKS: Readonly<Record<PayladderNetwork, NetworkConfig>> = {
  mainnet: CELO,
  sepolia: CELO_SEPOLIA,
};

export function parseNetwork(value: string | undefined): PayladderNetwork {
  if (value === "mainnet" || value === "sepolia") return value;
  throw new Error(`network must be "mainnet" or "sepolia" (got ${JSON.stringify(value ?? null)})`);
}

/** Explorer link for a transaction on the given network (celoscan.io / sepolia.celoscan.io). */
export function explorerTx(network: PayladderNetwork, hash: string): string {
  if (!isHash(hash)) throw new Error("explorerTx: not a 32-byte transaction hash");
  return `${ALTANA_NETWORKS[network].explorer}/tx/${hash.toLowerCase()}`;
}

export function explorerAddress(network: PayladderNetwork, address: string): string {
  if (!isAddress(address, { strict: true })) throw new Error("explorerAddress: invalid address or checksum");
  return `${ALTANA_NETWORKS[network].explorer}/address/${getAddress(address)}`;
}
