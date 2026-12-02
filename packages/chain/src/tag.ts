// Post-transaction attribution check (PL-TAG-02).
import { parseAttribution } from "@altananetwork/sdk";
import type { Hash, Hex } from "viem";

/** The one read verifyTag needs; satisfied by any viem public client (mainnet or Sepolia). */
export interface TxReader {
  getTransaction(args: { hash: Hash }): Promise<{ input: Hex }>;
}

export interface TagResult {
  /** True when the decoded codes include our hackathon ATTRIBUTION_CODE. */
  tagVerified: boolean;
  /** Every code in the tag, e.g. ["altana", "payladder", "celo_..."]; [] when untagged. */
  codes: string[];
}

/**
 * Reads a mined transaction and decodes its ERC-8021 tag.
 *
 * Docs: https://docs.altana.network/sdk/attribution
 *   "const tx = await publicClient.getTransaction({ hash }); parseAttribution(tx.input);
 *    // { codes: ["altana", "my_app"] }"
 * parseAttribution returns undefined when there is no tag (SDK 1.2.0 attribution.d.ts).
 * Throws if the RPC does not know the transaction (viem TransactionNotFoundError).
 */
export async function verifyTag(
  client: TxReader,
  hash: Hash,
  attributionCode: string,
): Promise<TagResult> {
  const tx = await client.getTransaction({ hash });
  const codes = parseAttribution(tx.input)?.codes ?? [];
  return { tagVerified: codes.includes(attributionCode), codes };
}
