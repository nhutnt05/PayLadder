// Direct mode: plain Celo transactions sent by the wallet's own key, without an Altana session.
//
// Why: the wallet is an Altana account created from a private key, and Altana accounts are EIP-7702,
// so the wallet address IS that key's EOA ("their existing EOA *becomes* the smart account — same
// address", https://docs.altana.network/use-cases/7-onboard-from-browser-wallets). The key can therefore
// send ordinary transactions from the same address, paying only gas. A session grant would first
// register two keys in the Altana KeyStore (≈ 9.78 CELO each on mainnet, docs/03 Q-ALT-12).
//
// What is lost: the session's onchain spend caps and allowlist. In direct mode those limits are
// enforced off-chain, before signing, by the caller (apps/server/src/engine/directWallet.ts).
//
// Every transaction carries the ERC-8021 tag "payladder,<ATTRIBUTION_CODE>":
//   https://docs.altana.network/sdk/attribution — "`attributionTag(["altana", "my_app"])` returns the
//   tag's bytes"; "The tag is a few bytes on the end of one call ... A contract reads only its own
//   arguments, so the call does exactly what it does without the tag."
//   Textile (loops.house/agents-open-for-business FAQ): append your tag to transactions.swap.data before
//   sending. "altana" is not in our codes here: these transactions do not go through Altana.
//
// Safety: send() refuses unless DRY_RUN=false AND MAINNET_ARMED=true (assertArmed), simulates first
// (eth_estimateGas reverts on a failing call), and never logs the key.
import { attributionTag } from "@altananetwork/sdk";
import { concat, createWalletClient, getAddress, http, type Address, type Hash, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { assertArmed, PAYLADDER_APP_CODE } from "./altanaClient.js";
import type { SafetyFlags } from "./env.js";
import { ALTANA_NETWORKS, type PayladderNetwork } from "./network.js";
import { createNetworkPublicClient } from "./publicClient.js";
import { verifyTag } from "./tag.js";

export const NETWORK_CHAIN_IDS: Readonly<Record<PayladderNetwork, number>> = { mainnet: 42220, sepolia: 11142220 };

export interface DirectCall {
  to: Address;
  data?: Hex;
  /** Native value in wei. */
  value?: bigint;
}

export interface DirectSent {
  txHash: Hash;
  codes: string[];
  tagVerified: boolean;
  gasUsed: bigint;
  /** gasUsed × effectiveGasPrice, in wei of the native coin. */
  feeWei: bigint;
  latencyMs: number;
}

export interface DirectEstimate {
  gas: bigint;
  maxFeePerGas: bigint;
  /** Upper bound: gas × maxFeePerGas. */
  maxFeeWei: bigint;
}

export type DirectErrorKind = "NOT_ARMED" | "WRONG_CHAIN" | "SIMULATION_REVERTED" | "REVERTED" | "PENDING" | "UNTAGGED" | "SEND_FAILED";

export class DirectTxError extends Error {
  override name = "DirectTxError";
  constructor(
    readonly kind: DirectErrorKind,
    message: string,
    readonly txHash?: Hash,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/** The reads and the one write the sender needs; a viem public client + wallet client satisfy it. */
export interface DirectSenderIO {
  getChainId(): Promise<number>;
  estimateGas(args: { account: Address; to: Address; data: Hex; value?: bigint }): Promise<bigint>;
  estimateFeesPerGas(): Promise<{ maxFeePerGas?: bigint | undefined; gasPrice?: bigint | undefined }>;
  sendTransaction(args: { to: Address; data: Hex; value?: bigint; gas: bigint }): Promise<Hash>;
  waitForTransactionReceipt(args: { hash: Hash; timeout: number }): Promise<{ status: "success" | "reverted"; gasUsed: bigint; effectiveGasPrice: bigint }>;
  getTransaction(args: { hash: Hash }): Promise<{ input: Hex }>;
}

export interface DirectSender {
  readonly address: Address;
  readonly network: PayladderNetwork;
  readonly codes: readonly string[];
  /** The call as it will be sent: data with the tag appended. */
  tagged(call: DirectCall): { to: Address; data: Hex; value?: bigint };
  /** Simulates the tagged call (eth_estimateGas) and prices it. Sends nothing; no arming needed. */
  estimate(call: DirectCall): Promise<DirectEstimate>;
  /** Simulates, sends, waits for the receipt and checks the tag. Needs DRY_RUN=false AND MAINNET_ARMED=true. */
  send(call: DirectCall): Promise<DirectSent>;
}

export interface DirectSenderOptions {
  address: Address;
  network: PayladderNetwork;
  attributionCode: string;
  flags: () => SafetyFlags;
  io: DirectSenderIO;
  receiptTimeoutMs?: number;
  now?: () => number;
}

/** The testable core. createDirectSender wires it to viem. */
export function directSender(o: DirectSenderOptions): DirectSender {
  const codes = [PAYLADDER_APP_CODE, o.attributionCode];
  const tag = attributionTag(codes);
  const address = getAddress(o.address);
  const now = o.now ?? Date.now;
  let chainChecked = false;

  const tagged = (call: DirectCall) => ({
    to: getAddress(call.to),
    data: concat([call.data ?? "0x", tag]),
    ...(call.value && call.value > 0n ? { value: call.value } : {}),
  });

  const checkChain = async () => {
    if (chainChecked) return;
    const id = await o.io.getChainId();
    if (id !== NETWORK_CHAIN_IDS[o.network]) {
      throw new DirectTxError("WRONG_CHAIN", `RPC is on chain ${id}, expected ${NETWORK_CHAIN_IDS[o.network]} (${o.network})`);
    }
    chainChecked = true;
  };

  const simulate = async (tx: ReturnType<typeof tagged>) => {
    try {
      return await o.io.estimateGas({ account: address, ...tx });
    } catch (e) {
      throw new DirectTxError("SIMULATION_REVERTED", `simulation failed: ${firstLine(e)}`, undefined, { cause: e });
    }
  };

  return {
    address,
    network: o.network,
    codes,
    tagged,
    async estimate(call) {
      await checkChain();
      const tx = tagged(call);
      const gas = await simulate(tx);
      const fees = await o.io.estimateFeesPerGas();
      const maxFeePerGas = fees.maxFeePerGas ?? fees.gasPrice ?? 0n;
      return { gas, maxFeePerGas, maxFeeWei: gas * maxFeePerGas };
    },
    async send(call) {
      try {
        assertArmed(o.flags());
      } catch (e) {
        throw new DirectTxError("NOT_ARMED", (e as Error).message);
      }
      await checkChain();
      const tx = tagged(call);
      const gas = await simulate(tx);
      const started = now();
      let hash: Hash;
      try {
        // 20 % headroom over the estimate; unused gas is not charged.
        hash = await o.io.sendTransaction({ ...tx, gas: (gas * 12n) / 10n });
      } catch (e) {
        throw new DirectTxError("SEND_FAILED", `send failed: ${firstLine(e)}`, undefined, { cause: e });
      }
      let receipt;
      try {
        receipt = await o.io.waitForTransactionReceipt({ hash, timeout: o.receiptTimeoutMs ?? 180_000 });
      } catch (e) {
        // Submitted but not confirmed in time: it may still land. The caller must reconcile, never resend.
        throw new DirectTxError("PENDING", `sent ${hash} but no receipt yet: ${firstLine(e)}`, hash, { cause: e });
      }
      if (receipt.status !== "success") throw new DirectTxError("REVERTED", `transaction ${hash} reverted`, hash);
      const t = await verifyTag(o.io, hash, o.attributionCode);
      return {
        txHash: hash,
        codes: t.codes,
        tagVerified: t.tagVerified,
        gasUsed: receipt.gasUsed,
        feeWei: receipt.gasUsed * receipt.effectiveGasPrice,
        latencyMs: now() - started,
      };
    },
  };
}

/**
 * Direct sender for the wallet's own key. The key is used only to build the viem account; it is never
 * returned, printed or stored. Gas is paid in the native coin (CELO / S-CELO).
 */
export function createDirectSender(o: {
  network: PayladderNetwork;
  privateKey: Hex;
  attributionCode: string;
  flags: () => SafetyFlags;
  rpcUrl?: string;
}): DirectSender {
  const account = privateKeyToAccount(o.privateKey);
  const cfg = ALTANA_NETWORKS[o.network];
  const rpc = o.rpcUrl ?? cfg.publicRpcUrl;
  const pub = createNetworkPublicClient(o.network, rpc);
  const wallet = createWalletClient({ account, chain: cfg.chain, transport: http(rpc, { timeout: 20_000, retryCount: 1 }) });
  return directSender({
    address: account.address,
    network: o.network,
    attributionCode: o.attributionCode,
    flags: o.flags,
    io: {
      getChainId: () => pub.getChainId(),
      estimateGas: (a) => pub.estimateGas(a),
      estimateFeesPerGas: () => pub.estimateFeesPerGas(),
      sendTransaction: (a) => wallet.sendTransaction({ ...a, account, chain: cfg.chain }),
      waitForTransactionReceipt: (a) => pub.waitForTransactionReceipt(a),
      getTransaction: (a) => pub.getTransaction(a),
    },
  });
}

function firstLine(e: unknown): string {
  const m = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
  return m.split("\n")[0]!.slice(0, 300);
}
