// Recipient feedback on the ERC-8004 Reputation Registry (FEATURE_RECIPIENT_FEEDBACK, Phase 4).
//
// The RECIPIENT sends this transaction from their own wallet. This module only:
//   - builds the exact call for them to review and sign (buildFeedbackRequest), after checking it would not revert;
//   - reads what that needs from the chain (readAgentAuthority);
//   - checks the transaction they sent (verifyFeedbackTx).
// It never holds a key, never signs, never submits, and never appends our attribution tag: the feedback is the
// recipient's own transaction, not one we originate.
//
// Sources:
//   https://docs.celo.org/build/agents/8004.md   ("Give feedback": giveFeedback ABI; Reputation Registry on Celo
//     mainnet 0x8004BAa17C55a88189AE136b182e5fdA19dE9b63; "the agent's owner and operators cannot rate their own
//     agent, and the call reverts with `Self-feedback not allowed`")
//   https://eips.ethereum.org/EIPS/eip-8004       ("New feedback can be added by any clientAddress"; valueDecimals 0..18)
//   Verified source on Sourcify, chain 42220: proxy 0x8004BAa1…9b63 -> ReputationRegistryUpgradeable
//     0x16e0fa7f7c56b9a767e34b192b51f921be31da34: require(valueDecimals <= 18); |value| <= MAX_ABS_VALUE (1e38);
//     require(!identity.isAuthorizedOrOwner(msg.sender, agentId), "Self-feedback not allowed"), which also reverts
//     with ERC721NonexistentToken for an unknown agent; emits NewFeedback(... feedbackIndex ...).
import { decodeEventLog, decodeFunctionData, encodeFunctionData, getAddress, isAddress, isHex, stringToHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";

export const CELO_MAINNET_CHAIN_ID = 42220;
export const REPUTATION_REGISTRY_CELO: Address = getAddress("0x8004BAa17C55a88189AE136b182e5fdA19dE9b63");
export const IDENTITY_REGISTRY_CELO: Address = getAddress("0x8004A169FB4a3325136EB29fA0ceB6D2e539a432");
/** ReputationRegistryUpgradeable: `int128 private constant MAX_ABS_VALUE = 1e38`. */
export const FEEDBACK_MAX_ABS_VALUE = 10n ** 38n;
const UINT256_MAX = 2n ** 256n - 1n;
const ZERO_HASH: Hex = `0x${"0".repeat(64)}`;
/** Our own limits on the free-text fields, so a request stays readable on an explorer's write form. */
const MAX_TAG_CHARS = 64;
const MAX_URI_CHARS = 512;

export const REPUTATION_ABI = [
  {
    type: "function",
    name: "giveFeedback",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agentId", type: "uint256" },
      { name: "value", type: "int128" },
      { name: "valueDecimals", type: "uint8" },
      { name: "tag1", type: "string" },
      { name: "tag2", type: "string" },
      { name: "endpoint", type: "string" },
      { name: "feedbackURI", type: "string" },
      { name: "feedbackHash", type: "bytes32" },
    ],
    outputs: [],
  },
  {
    type: "event",
    name: "NewFeedback",
    anonymous: false,
    inputs: [
      { name: "agentId", type: "uint256", indexed: true },
      { name: "clientAddress", type: "address", indexed: true },
      { name: "feedbackIndex", type: "uint64", indexed: false },
      { name: "value", type: "int128", indexed: false },
      { name: "valueDecimals", type: "uint8", indexed: false },
      { name: "indexedTag1", type: "string", indexed: true },
      { name: "tag1", type: "string", indexed: false },
      { name: "tag2", type: "string", indexed: false },
      { name: "endpoint", type: "string", indexed: false },
      { name: "feedbackURI", type: "string", indexed: false },
      { name: "feedbackHash", type: "bytes32", indexed: false },
    ],
  },
] as const;

/** Identity Registry reads (selectors present in the verified implementation behind 0x8004A169…a432). */
export const IDENTITY_AUTH_ABI = [
  { type: "function", name: "ownerOf", stateMutability: "view", inputs: [{ name: "tokenId", type: "uint256" }], outputs: [{ name: "", type: "address" }] },
  {
    type: "function",
    name: "isAuthorizedOrOwner",
    stateMutability: "view",
    inputs: [
      { name: "spender", type: "address" },
      { name: "agentId", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

export type FeedbackErrorCode = "DISABLED" | "INVALID_AGENT_ID" | "INVALID_RECIPIENT" | "SELF_FEEDBACK" | "INVALID_PARAMS";

export class FeedbackError extends Error {
  override name = "FeedbackError";
  constructor(
    readonly code: FeedbackErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** FEATURE_RECIPIENT_FEEDBACK: off unless exactly "true". */
export function feedbackEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return env["FEATURE_RECIPIENT_FEEDBACK"] === "true";
}

/** agentId as given (CLI string or bigint) -> a positive uint256, or INVALID_AGENT_ID. */
export function parseAgentId(v: string | bigint): bigint {
  const ok = typeof v === "bigint" || /^[0-9]+$/.test(v);
  const id = ok ? BigInt(v) : -1n;
  if (id <= 0n || id > UINT256_MAX) throw new FeedbackError("INVALID_AGENT_ID", `agentId must be a positive integer, got ${String(v)}`);
  return id;
}

/** A checksummed, non-zero address (a lowercase address is refused: it may be a mistyped copy). */
export function parseRecipient(v: string): Address {
  if (!isAddress(v, { strict: false }) || v === zeroAddress) throw new FeedbackError("INVALID_RECIPIENT", `not an address: ${v}`);
  if (getAddress(v) !== v) throw new FeedbackError("INVALID_RECIPIENT", `address is not checksummed: ${v} (expected ${getAddress(v)})`);
  return v as Address;
}

/** What the Identity Registry says about this agent and this recipient. */
export interface AgentAuthority {
  /** ownerOf(agentId) did not revert. */
  exists: boolean;
  /** isAuthorizedOrOwner(recipient, agentId): the registry would refuse with "Self-feedback not allowed". */
  recipientIsOwnerOrOperator: boolean;
}

export interface FeedbackParams {
  agentId: string | bigint;
  recipient: string;
  /** Signed fixed-point score, e.g. 5 with valueDecimals 0, or 45 with 1 = 4.5. */
  value: bigint;
  valueDecimals: number;
  tag1: string;
  tag2: string;
  endpoint: string;
  feedbackURI: string;
  feedbackHash?: Hex;
}

export interface FeedbackRequest {
  chainId: typeof CELO_MAINNET_CHAIN_ID;
  /** The recipient's own address: the transaction must come from it. */
  from: Address;
  to: Address;
  /** Exact calldata. No attribution suffix: this is the recipient's transaction, not ours. */
  data: Hex;
  value: 0n;
  args: {
    agentId: bigint;
    value: bigint;
    valueDecimals: number;
    tag1: string;
    tag2: string;
    endpoint: string;
    feedbackURI: string;
    feedbackHash: Hex;
  };
}

function checkText(name: string, s: string, max: number): void {
  if (s.length > max) throw new FeedbackError("INVALID_PARAMS", `${name} is longer than ${max} characters`);
  if (/[\u0000-\u001f\u007f]/.test(s)) throw new FeedbackError("INVALID_PARAMS", `${name} contains control characters`);
}

/**
 * Builds the call the recipient will review and sign. Refuses anything the registry would revert on, and anything
 * we would not want to ask a recipient to sign. Does not send anything.
 */
export function buildFeedbackRequest(
  p: FeedbackParams,
  authority: AgentAuthority,
  env: Readonly<Record<string, string | undefined>>,
): FeedbackRequest {
  if (!feedbackEnabled(env)) throw new FeedbackError("DISABLED", "FEATURE_RECIPIENT_FEEDBACK is not true");
  const agentId = parseAgentId(p.agentId);
  if (!authority.exists) throw new FeedbackError("INVALID_AGENT_ID", `agent ${agentId} does not exist in the Identity Registry`);
  const from = parseRecipient(p.recipient);
  if (authority.recipientIsOwnerOrOperator) {
    throw new FeedbackError("SELF_FEEDBACK", `${from} owns or operates agent ${agentId}: the registry refuses self-feedback`);
  }
  if (!Number.isInteger(p.valueDecimals) || p.valueDecimals < 0 || p.valueDecimals > 18) {
    throw new FeedbackError("INVALID_PARAMS", `valueDecimals must be an integer 0..18, got ${p.valueDecimals}`);
  }
  if (p.value > FEEDBACK_MAX_ABS_VALUE || p.value < -FEEDBACK_MAX_ABS_VALUE) throw new FeedbackError("INVALID_PARAMS", "value is out of range (|value| <= 1e38)");
  checkText("tag1", p.tag1, MAX_TAG_CHARS);
  checkText("tag2", p.tag2, MAX_TAG_CHARS);
  checkText("endpoint", p.endpoint, MAX_URI_CHARS);
  checkText("feedbackURI", p.feedbackURI, MAX_URI_CHARS);
  for (const [name, u] of [["endpoint", p.endpoint], ["feedbackURI", p.feedbackURI]] as const) {
    if (u !== "" && !/^https:\/\//.test(u)) throw new FeedbackError("INVALID_PARAMS", `${name} must be empty or an https:// URL`);
  }
  const feedbackHash = p.feedbackHash ?? ZERO_HASH;
  if (!isHex(feedbackHash, { strict: true }) || feedbackHash.length !== 66) throw new FeedbackError("INVALID_PARAMS", "feedbackHash must be 32 bytes of hex");

  const args = { agentId, value: p.value, valueDecimals: p.valueDecimals, tag1: p.tag1, tag2: p.tag2, endpoint: p.endpoint, feedbackURI: p.feedbackURI, feedbackHash };
  const data = encodeFunctionData({
    abi: REPUTATION_ABI,
    functionName: "giveFeedback",
    args: [args.agentId, args.value, args.valueDecimals, args.tag1, args.tag2, args.endpoint, args.feedbackURI, args.feedbackHash],
  });
  return { chainId: CELO_MAINNET_CHAIN_ID, from, to: REPUTATION_REGISTRY_CELO, data, value: 0n, args };
}

/** The reads readAgentAuthority needs; any viem public client satisfies it. */
export interface ContractReader {
  readContract(args: { address: Address; abi: typeof IDENTITY_AUTH_ABI; functionName: "ownerOf" | "isAuthorizedOrOwner"; args: readonly unknown[] }): Promise<unknown>;
}

/** Adapts a viem public client to ContractReader (its generic readContract does not fit the narrow type). */
export function identityReader(pc: Pick<PublicClient, "readContract">): ContractReader {
  return {
    readContract: (a) =>
      a.functionName === "ownerOf"
        ? pc.readContract({ address: a.address, abi: IDENTITY_AUTH_ABI, functionName: "ownerOf", args: [a.args[0] as bigint] })
        : pc.readContract({ address: a.address, abi: IDENTITY_AUTH_ABI, functionName: "isAuthorizedOrOwner", args: [a.args[0] as Address, a.args[1] as bigint] }),
  };
}

/** Reads the agent's existence and whether the recipient owns or operates it. Read-only. */
export async function readAgentAuthority(client: ContractReader, agentId: bigint, recipient: Address, registry: Address = IDENTITY_REGISTRY_CELO): Promise<AgentAuthority> {
  try {
    await client.readContract({ address: registry, abi: IDENTITY_AUTH_ABI, functionName: "ownerOf", args: [agentId] });
  } catch {
    return { exists: false, recipientIsOwnerOrOperator: false };
  }
  const authorized = await client.readContract({ address: registry, abi: IDENTITY_AUTH_ABI, functionName: "isAuthorizedOrOwner", args: [recipient, agentId] });
  return { exists: true, recipientIsOwnerOrOperator: authorized === true };
}

/** The mined transaction and its receipt, as read from the chain. */
export interface MinedFeedbackTx {
  hash: Hex;
  from: Address;
  to: Address | null;
  input: Hex;
  status: "success" | "reverted";
  logs: readonly { address: Address; topics: readonly Hex[]; data: Hex }[];
}

export interface VerifiedFeedback {
  ok: true;
  txHash: Hex;
  agentId: bigint;
  feedbackIndex: bigint;
  value: bigint;
  valueDecimals: number;
  tag1: string;
  tag2: string;
  /** Bytes after the ABI-encoded call, e.g. a wallet's own builder suffix. Never ours (checked). */
  trailingBytes: number;
}

/**
 * Checks a feedback transaction the recipient sent: from the expected recipient, to the registry, for the expected
 * agent, successful, with a NewFeedback event, and not carrying our attribution code.
 */
export function verifyFeedbackTx(
  tx: MinedFeedbackTx,
  expected: { agentId: bigint; recipient: Address; ourAttributionCode: string },
): VerifiedFeedback | { ok: false; problems: string[] } {
  const problems: string[] = [];
  if (tx.status !== "success") problems.push("transaction reverted");
  if (!tx.to || getAddress(tx.to) !== REPUTATION_REGISTRY_CELO) problems.push(`sent to ${tx.to ?? "(contract creation)"}, not the Reputation Registry`);
  if (getAddress(tx.from) !== getAddress(expected.recipient)) problems.push("not sent from the payout's recipient address");

  let decoded: ReturnType<typeof decodeFunctionData<typeof REPUTATION_ABI>> | undefined;
  try {
    decoded = decodeFunctionData({ abi: REPUTATION_ABI, data: tx.input });
  } catch {
    problems.push("input is not a giveFeedback call");
  }
  let trailingBytes = 0;
  if (decoded) {
    const exact = encodeFunctionData({ abi: REPUTATION_ABI, functionName: "giveFeedback", args: decoded.args });
    trailingBytes = (tx.input.length - exact.length) / 2;
    if (decoded.args[0] !== expected.agentId) problems.push(`feedback is for agent ${decoded.args[0]}, not ${expected.agentId}`);
  }
  const ourCode = stringToHex(expected.ourAttributionCode).slice(2).toLowerCase();
  if (ourCode.length > 0 && tx.input.toLowerCase().includes(ourCode)) problems.push("carries the project's attribution code: recipient feedback must not be tagged by us");

  let event: { feedbackIndex: bigint; value: bigint; valueDecimals: number; tag1: string; tag2: string } | undefined;
  for (const log of tx.logs) {
    if (getAddress(log.address) !== REPUTATION_REGISTRY_CELO) continue;
    try {
      const e = decodeEventLog({ abi: REPUTATION_ABI, eventName: "NewFeedback", topics: log.topics as [Hex, ...Hex[]], data: log.data });
      if (e.args.agentId === expected.agentId && getAddress(e.args.clientAddress) === getAddress(expected.recipient)) {
        event = { feedbackIndex: e.args.feedbackIndex, value: e.args.value, valueDecimals: e.args.valueDecimals, tag1: e.args.tag1, tag2: e.args.tag2 };
      }
    } catch {
      // another event of the registry
    }
  }
  if (!event) problems.push("no NewFeedback event for this agent and recipient");
  if (problems.length > 0 || !event) return { ok: false, problems };
  return { ok: true, txHash: tx.hash, agentId: expected.agentId, ...event, trailingBytes };
}
