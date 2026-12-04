// Server side of the public sandbox (Celo Sepolia 11142220 ONLY). Two kinds of signing happen here:
//  1. The faucet key (team, testnet): sends S-CELO and mints test tokens; deploys the mock contracts.
//     Every call is pinned to chain 11142220, so this key can never send on mainnet.
//  2. Each visitor's agent session key (generated here, stored encrypted by apps/server): runs the
//     payouts and the "Hack the agent" attempts through Altana's execute, inside the session the
//     visitor granted from their own passkey wallet.
// Mainnet code paths never import this file's clients.
import {
  CELO_SEPOLIA,
  NATIVE_TOKEN,
  accountHasKey,
  createClient,
  erc8004AgentCount,
  parseAttribution,
  deserializeSession,
  keyHashForSessionOrKey,
  signerFromPrivateKey,
  type ExecuteResult,
  type SerializedSession,
} from "@altananetwork/sdk";
import {
  createPublicClient,
  createWalletClient,
  http,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { celoSepolia } from "viem/chains";
import { payladderAppCodes } from "./altanaClient.js";

export const SANDBOX_CHAIN_ID = 11142220;

export function sandboxPublicClient(rpcUrl?: string): PublicClient {
  return createPublicClient({
    chain: celoSepolia,
    transport: http(rpcUrl ?? CELO_SEPOLIA.publicRpcUrl, { timeout: 20_000, retryCount: 2 }),
  }) as PublicClient;
}

// ---- 1. faucet / deployer ---------------------------------------------------------------------------

export interface FaucetSigner {
  address: Address;
  sendNative(to: Address, value: bigint): Promise<Hex>;
  /** A contract call from the faucet key (e.g. MockToken.mint). */
  call(to: Address, data: Hex): Promise<Hex>;
  deploy(abi: Abi, bytecode: Hex, args: readonly unknown[]): Promise<{ hash: Hex; address: Address }>;
  waitFor(hash: Hex): Promise<{ status: "success" | "reverted"; contractAddress?: Address | null }>;
}

export function createFaucetSigner(privateKey: Hex, rpcUrl?: string): FaucetSigner {
  const account = privateKeyToAccount(privateKey);
  const transport = http(rpcUrl ?? CELO_SEPOLIA.publicRpcUrl, { timeout: 20_000, retryCount: 2 });
  const wallet = createWalletClient({ account, chain: celoSepolia, transport });
  const pub = sandboxPublicClient(rpcUrl);
  const waitFor = async (hash: Hex) => {
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 90_000 });
    return { status: r.status, contractAddress: r.contractAddress ?? null };
  };
  return {
    address: account.address,
    sendNative: (to, value) => wallet.sendTransaction({ to, value, chain: celoSepolia }),
    call: (to, data) => wallet.sendTransaction({ to, data, chain: celoSepolia }),
    async deploy(abi, bytecode, args) {
      const hash = await wallet.deployContract({ abi, bytecode, args, chain: celoSepolia });
      const r = await waitFor(hash);
      if (r.status !== "success" || !r.contractAddress) throw new Error(`deploy failed: ${hash}`);
      return { hash, address: r.contractAddress };
    },
    waitFor,
  };
}

// ---- 2. per-visitor agent session --------------------------------------------------------------------

/** A fresh secp256k1 session key for one visitor's agent. Only the public half leaves the server. */
export function newSessionKey(): { privateKey: Hex; address: Address; publicKey: Hex } {
  const privateKey = generatePrivateKey();
  const signer = signerFromPrivateKey(privateKey);
  return { privateKey, address: signer.address, publicKey: signer.publicKey };
}

/**
 * Altana client for sandbox executes, tagged like mainnet ("altana,payladder,<celo_ code>").
 * Docs: https://docs.altana.network/sdk/execute ("client.execute accepts … a `session`, plus the calls").
 */
function sandboxClient(attributionCode: string) {
  return createClient({ chains: [CELO_SEPOLIA], appCode: payladderAppCodes(attributionCode), agentIdentity: false });
}

export interface SandboxCallInput {
  to: Address;
  data: Hex;
  value: bigint;
}

/**
 * Runs calls with a visitor's session. Fees in S-CELO (the grant gave the session a native fee cap).
 * The wallet itself enforces the session's allowlist, caps and expiry: a call outside them is refused
 * (docs.altana.network/concepts/sessions). Errors are thrown as the SDK raises them.
 */
export async function executeWithSandboxSession(args: {
  attributionCode: string;
  session: SerializedSession;
  privateKey: Hex;
  calls: readonly SandboxCallInput[];
}): Promise<ExecuteResult> {
  const session = deserializeSession(args.session, signerFromPrivateKey(args.privateKey));
  return sandboxClient(args.attributionCode).execute({ session, calls: args.calls, feeToken: NATIVE_TOKEN, chainId: SANDBOX_CHAIN_ID });
}

/** True when the visitor's wallet holds this session key onchain (granted and not revoked). */
export async function sandboxSessionLive(pub: PublicClient, wallet: Address, sessionPublicKey: Hex): Promise<boolean> {
  return accountHasKey(pub, wallet, keyHashForSessionOrKey(sessionPublicKey));
}

/** ERC-8004 identities the visitor's wallet owns on Celo Sepolia (registry 0x8004A818…BD9e, SDK ERC8004_ADDRESSES). */
export function sandboxAgentCount(wallet: Address): Promise<bigint> {
  return erc8004AgentCount(CELO_SEPOLIA, wallet);
}

/** Decoded ERC-8021 codes of a mined sandbox transaction ([] when untagged). docs.altana.network/sdk/attribution */
export async function sandboxTagCodes(pub: PublicClient, hash: Hex): Promise<string[]> {
  const tx = await pub.getTransaction({ hash });
  return parseAttribution(tx.input)?.codes ?? [];
}
