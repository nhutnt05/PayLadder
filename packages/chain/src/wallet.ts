// Browser wallet (EIP-1193: MetaMask, Rabby, any injected EVM wallet) on Celo mainnet, for the owner console.
// The key never leaves the wallet: this module asks the wallet to sign; it never sees a private key.
//   - readWalletBalances: CELO and every PayLadder stablecoin, read from a public RPC.
//   - switchToCelo: wallet_switchEthereumChain, adding Celo first when the wallet does not know it (4902).
//   - sendTaggedTokenTransfer: ERC-20 transfer(to, amount) with the ERC-8021 tag "payladder,<code>" appended
//     (https://docs.altana.network/sdk/attribution: "`attributionTag([...])` returns the tag's bytes ... a
//     contract reads only its own arguments"). Refuses unless the wallet is on chain 42220.
//   - waitForPaymentReceipt: waits for the mined receipt; a hash alone is never treated as success.
// EIP-1193: https://eips.ethereum.org/EIPS/eip-1193 · EIP-3326 (switch chain) · EIP-3085 (add chain).
import { attributionTag } from "@altananetwork/sdk";
import { concat, createPublicClient, createWalletClient, custom, encodeFunctionData, erc20Abi, http, numberToHex, type Address, type EIP1193Provider, type Hash } from "viem";
import { celo } from "viem/chains";
import { PAYLADDER_APP_CODE } from "./altanaClient.js";
import { TOKEN_LIST, type TokenSymbol } from "./tokens.mainnet.js";

export const CELO_CHAIN_ID = 42220;
export const CELO_EXPLORER = "https://celoscan.io";

const publicClient = (rpcUrl?: string) => createPublicClient({ chain: celo, transport: http(rpcUrl ?? celo.rpcUrls.default.http[0], { timeout: 20_000, retryCount: 2 }) });

export interface TokenBalance {
  symbol: TokenSymbol;
  address: Address;
  decimals: number;
  /** Base units. */
  balance: bigint;
}

export interface WalletBalances {
  /** CELO, 18 decimals, base units. */
  native: bigint;
  tokens: TokenBalance[];
  /** Tokens whose balance could not be read (RPC error), so the UI can say "unavailable" instead of 0. */
  failed: TokenSymbol[];
}

export async function readWalletBalances(address: Address, rpcUrl?: string): Promise<WalletBalances> {
  const pub = publicClient(rpcUrl);
  const native = await pub.getBalance({ address });
  const tokens: TokenBalance[] = [];
  const failed: TokenSymbol[] = [];
  await Promise.all(
    TOKEN_LIST.map(async (t) => {
      if (t.expectedDecimals === null) return;
      try {
        const balance = await pub.readContract({ address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [address] });
        tokens.push({ symbol: t.symbol, address: t.address, decimals: t.expectedDecimals, balance });
      } catch {
        failed.push(t.symbol);
      }
    }),
  );
  const order = TOKEN_LIST.map((t) => t.symbol);
  tokens.sort((a, b) => order.indexOf(a.symbol) - order.indexOf(b.symbol));
  return { native, tokens, failed };
}

/** Asks the wallet to switch to Celo mainnet, adding the network first if the wallet does not have it. */
export async function switchToCelo(provider: EIP1193Provider): Promise<void> {
  const chainId = numberToHex(CELO_CHAIN_ID);
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (e) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId,
          chainName: "Celo",
          nativeCurrency: celo.nativeCurrency,
          rpcUrls: [...celo.rpcUrls.default.http],
          blockExplorerUrls: [CELO_EXPLORER],
        },
      ],
    });
  }
}

export class WrongNetworkError extends Error {
  override name = "WrongNetworkError";
}

/** The calldata the wallet will be asked to sign: transfer(to, amount) followed by our ERC-8021 tag. */
export function taggedTransferData(to: Address, amount: bigint, attributionCode: string | null) {
  const call = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
  return attributionCode ? concat([call, attributionTag([PAYLADDER_APP_CODE, attributionCode])]) : call;
}

/**
 * Opens the wallet's confirmation for an ERC-20 transfer on Celo mainnet. Resolves with the hash once the
 * wallet has broadcast it (not yet mined: call waitForPaymentReceipt). Rejects with the wallet's error
 * (code 4001 when the user declines).
 */
export async function sendTaggedTokenTransfer(a: {
  provider: EIP1193Provider;
  account: Address;
  token: Address;
  to: Address;
  amount: bigint;
  attributionCode: string | null;
}): Promise<Hash> {
  const wallet = createWalletClient({ account: a.account, chain: celo, transport: custom(a.provider) });
  const chainId = await wallet.getChainId();
  if (chainId !== CELO_CHAIN_ID) throw new WrongNetworkError(`Your wallet is on network ${chainId}. Switch to Celo (${CELO_CHAIN_ID}) and try again.`);
  return wallet.sendTransaction({ account: a.account, chain: celo, to: a.token, data: taggedTransferData(a.to, a.amount, a.attributionCode) });
}

export interface PaymentReceipt {
  status: "success" | "reverted";
  blockNumber: bigint;
}

/** Waits until the transaction is mined (default up to 3 minutes). Throws on timeout: it may still land. */
export async function waitForPaymentReceipt(hash: Hash, rpcUrl?: string, timeoutMs = 180_000): Promise<PaymentReceipt> {
  const r = await publicClient(rpcUrl).waitForTransactionReceipt({ hash, timeout: timeoutMs });
  return { status: r.status, blockNumber: r.blockNumber };
}
