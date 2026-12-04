// Everything the sandbox routes need from the outside world, behind one interface so tests use a fake.
// The real implementation talks to Celo Sepolia (faucet, sessions, ERC-8004) and reads Textile's
// mainnet Rates feed (GET /tickers, read-only, no key) for the reference rate.
import type { SerializedSession } from "@payladder/chain";
import {
  createFaucetSigner,
  executeWithSandboxSession,
  sandboxAgentCount,
  sandboxPublicClient,
  sandboxSessionLive,
  sandboxTagCodes,
} from "@payladder/chain/sandbox";
import { FAUCET_DROP, MockTokenAbi, type SandboxCall, type SandboxDeployment } from "@payladder/sandbox";
import { TextileFxProvider } from "@payladder/textile";
import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";

export interface SandboxIO {
  deployment: SandboxDeployment;
  faucetAddress: Address;
  attributionCode: string;
  /** Textile USDT_NGN bid, tNGN per tUSDT, 1e18 fixed point. */
  referenceRateWad(): Promise<bigint>;
  faucetBalance(): Promise<bigint>;
  /** Sends the drop (S-CELO, tUSDT, tNGN) and waits for the receipts. */
  drip(to: Address): Promise<Hex[]>;
  balances(wallet: Address): Promise<{ native: bigint; tusdt: bigint; tngn: bigint }>;
  sessionLive(wallet: Address, sessionPublicKey: Hex): Promise<boolean>;
  agentCount(wallet: Address): Promise<bigint>;
  execute(session: SerializedSession, privateKey: Hex, calls: readonly SandboxCall[]): Promise<{ transactionHash?: Hex; status: string }>;
  tagCodes(hash: Hex): Promise<string[]>;
}

export function createSandboxIO(o: { deployment: SandboxDeployment; faucetKey: Hex; attributionCode: string; rpcUrl?: string }): SandboxIO {
  const pub = sandboxPublicClient(o.rpcUrl);
  const faucet = createFaucetSigner(o.faucetKey, o.rpcUrl);
  const textile = new TextileFxProvider({});
  const d = o.deployment;
  const mint = (token: Address, to: Address, amount: bigint) =>
    faucet.call(token, encodeFunctionData({ abi: MockTokenAbi, functionName: "mint", args: [to, amount] }));
  return {
    deployment: d,
    faucetAddress: faucet.address,
    attributionCode: o.attributionCode,
    async referenceRateWad() {
      return (await textile.referenceRate("USDT_NGN")).rateWad;
    },
    faucetBalance: () => pub.getBalance({ address: faucet.address }),
    async drip(to) {
      // One at a time: the faucet key's nonce must not race.
      const hashes: Hex[] = [];
      for (const send of [
        () => faucet.sendNative(to, FAUCET_DROP.nativeWei),
        () => mint(d.tusdt, to, FAUCET_DROP.tusdt),
        () => mint(d.tngn, to, FAUCET_DROP.tngn),
      ]) {
        const h = await send();
        const r = await faucet.waitFor(h);
        if (r.status !== "success") throw new Error(`faucet transaction reverted: ${h}`);
        hashes.push(h);
      }
      return hashes;
    },
    async balances(wallet) {
      const [native, tusdt, tngn] = await Promise.all([
        pub.getBalance({ address: wallet }),
        pub.readContract({ address: d.tusdt, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }),
        pub.readContract({ address: d.tngn, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }),
      ]);
      return { native, tusdt, tngn };
    },
    sessionLive: (wallet, key) => sandboxSessionLive(pub, wallet, key),
    agentCount: (wallet) => sandboxAgentCount(wallet),
    execute: (session, privateKey, calls) => executeWithSandboxSession({ attributionCode: o.attributionCode, session, privateKey, calls }),
    tagCodes: (hash) => sandboxTagCodes(pub, hash),
  };
}
