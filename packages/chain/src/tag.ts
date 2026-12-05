// Post-transaction attribution check (PL-TAG-02).
import { attributionTag, parseAttribution } from "@altananetwork/sdk";
import { concat, isHex, type Hash, type Hex } from "viem";
import { PAYLADDER_APP_CODE } from "./altanaClient.js";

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

const CODE = /^[a-z0-9_]{1,32}$/;

/**
 * Appends the ERC-8021 attribution tag to any calldata before it is signed, e.g. for a Celo mainnet
 * transaction built outside PayLadder's own senders. Codes: ["payladder", attributionCode] by default,
 * the same tag every PayLadder transaction carries (wallet.ts, direct.ts).
 *
 * Docs: https://docs.altana.network/sdk/attribution
 *   "`attributionTag(["altana", "my_app"])` returns the tag's bytes ... append them to the calldata"
 */
export function withAttributionTag(data: Hex, attributionCode: string, codes: readonly string[] = [PAYLADDER_APP_CODE]): Hex {
  if (!isHex(data)) throw new Error("calldata must be 0x-prefixed hex");
  const all = [...codes, attributionCode];
  for (const c of all) if (!CODE.test(c)) throw new Error(`attribution code "${c}" must be 1-32 lowercase letters, digits or underscores`);
  if ((parseAttribution(data)?.codes.length ?? 0) > 0) throw new Error("calldata already carries an ERC-8021 tag");
  return concat([data, attributionTag(all)]);
}

/** The ERC-8021 codes at the end of calldata ([] when untagged). Same decoder as verifyTag. */
export function readAttributionCodes(data: Hex): string[] {
  return parseAttribution(data)?.codes ?? [];
}
