// Read-only Celo mainnet reads for the verification pages: receipt status, ERC-20 transfers and our tag for a
// transaction, and the owner of an ERC-8004 agent. Thin I/O around scripts/evidence/verify.ts (which is tested).
import { verifyTag } from "@payladder/chain";
import { IDENTITY_AUTH_ABI, IDENTITY_REGISTRY_CELO } from "@payladder/erc8004";
import { erc20Abi, getAddress, parseEventLogs, type Address, type Hex, type PublicClient } from "viem";
import type { AgentFacts, TxFacts } from "./verify.js";

export async function readTxFacts(pc: PublicClient, hash: Hex, attributionCode: string): Promise<TxFacts> {
  let receipt;
  try {
    receipt = await pc.getTransactionReceipt({ hash });
  } catch {
    return { found: false, transfers: [] };
  }
  const tag = await verifyTag(pc, hash, attributionCode);
  const transfers = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs }).map((l) => ({
    token: getAddress(l.address),
    from: getAddress(l.args.from),
    to: getAddress(l.args.to),
    value: l.args.value,
  }));
  return { found: true, status: receipt.status, tagVerified: tag.tagVerified, codes: tag.codes, transfers };
}

export async function readAgentOwner(pc: PublicClient, agentId: bigint): Promise<AgentFacts> {
  try {
    const owner = (await pc.readContract({ address: IDENTITY_REGISTRY_CELO, abi: IDENTITY_AUTH_ABI, functionName: "ownerOf", args: [agentId] })) as Address;
    return { agentId, owner: getAddress(owner) };
  } catch {
    return { agentId, owner: null };
  }
}
