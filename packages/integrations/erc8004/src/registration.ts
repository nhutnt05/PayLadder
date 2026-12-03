// ERC-8004 registration calls for an Altana wallet. Pure: builds calls and reads receipts; sending
// happens through the PayLadder Altana client (packages/chain), so the register transaction carries
// our ERC-8021 tag like every other execute (docs.altana.network/sdk/attribution).
//
// Docs: https://docs.altana.network/sdk/erc8004 (SDK helpers, two-phase registration, data: URI record)
//       https://docs.celo.org/build/agents/8004.md (registry address, Registered event, "the address
//       you register from owns the identity")
import {
  agentPageUrl,
  buildErc8004RegisterCall,
  buildErc8004SetAgentUriCall,
  decodeErc8004AgentUri,
  encodeErc8004AgentUri,
  erc8004AgentCount,
  erc8004Registry,
  withErc8004Registration,
  type Erc8004RegistrationFile,
} from "@altananetwork/sdk";
import { decodeEventLog, getAddress, type Address, type Hex } from "viem";

export type RegistryCall = { to: Address; data?: Hex; value?: bigint };

/**
 * `Registered(uint256 indexed agentId, string agentURI, address indexed owner)`, as given on
 * https://docs.celo.org/build/agents/8004.md (and the same event the SDK reads).
 */
export const REGISTERED_EVENT_ABI = [
  {
    type: "event",
    name: "Registered",
    inputs: [
      { name: "agentId", type: "uint256", indexed: true },
      { name: "agentURI", type: "string", indexed: false },
      { name: "owner", type: "address", indexed: true },
    ],
  },
] as const;

// erc8004AgentCount(network, owner): the registry has no owner -> id lookup, but counts tokens.
export { agentPageUrl, decodeErc8004AgentUri, encodeErc8004AgentUri, erc8004AgentCount, erc8004Registry };

/** Phase 1: `register(agentURI, [])` on the chain's registry. Mints to msg.sender = the wallet. */
export function buildRegisterCall(chainId: number, card: Erc8004RegistrationFile): RegistryCall {
  if (card.registrations.length !== 0) throw new Error("phase-1 card must have registrations: [] (the id is not known yet)");
  return buildErc8004RegisterCall(chainId, encodeErc8004AgentUri(card));
}

/**
 * `register(url, [])` with an https URL pointing at the hosted card (GitHub raw). The hosted file can
 * then be updated with its agentId without a second transaction.
 */
export function buildRegisterUrlCall(chainId: number, url: string): RegistryCall {
  if (!/^https:\/\/\S+$/.test(url)) throw new Error(`agent URI must be https: ${url}`);
  return buildErc8004RegisterCall(chainId, url);
}

/** Phase 2: the record with this chain's registration filled in. */
export function completeCard(card: Erc8004RegistrationFile, agentId: bigint, chainId: number): Erc8004RegistrationFile {
  return withErc8004Registration(card, agentId, chainId);
}

/** Phase 2: `setAgentURI(agentId, completedURI)`. */
export function buildSetUriCall(chainId: number, agentId: bigint, card: Erc8004RegistrationFile): RegistryCall {
  return buildErc8004SetAgentUriCall(chainId, agentId, encodeErc8004AgentUri(card));
}

/**
 * The agentId minted to `owner`, from a transaction receipt's logs. Both filters matter: the relay
 * bundles intents, so another wallet's `Registered` can sit in the same receipt (owner topic), and
 * another contract can emit the same topic0 (log address). The value `register()` returns in a
 * simulation is not reliable (docs.celo.org/build/agents/8004.md); the event is.
 */
export interface ReceiptLog {
  address: Address;
  topics: readonly Hex[];
  data: Hex;
}

export function findAgentId(
  logs: readonly ReceiptLog[],
  registry: Address,
  owner: Address,
): bigint | undefined {
  const reg = getAddress(registry);
  const own = getAddress(owner);
  for (const log of logs) {
    if (getAddress(log.address) !== reg) continue;
    try {
      const ev = decodeEventLog({ abi: REGISTERED_EVENT_ABI, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
      if (ev.eventName === "Registered" && getAddress(ev.args.owner) === own) return ev.args.agentId;
    } catch {
      // Not a Registered event (e.g. the ERC-721 Transfer emitted by the same mint).
    }
  }
  return undefined;
}
