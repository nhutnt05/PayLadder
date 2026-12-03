// Read-only chain access the executor needs. ViemChainReader is the real one (public client only:
// rule 4, no signing here); tests use a fake built from FakeSessionWallet's executed batches.
import { verifyTag, type TagResult } from "@payladder/chain";
import { erc20Abi, getAddress, parseAbiItem, type Address, type Hex, type PublicClient } from "viem";

export interface TransferQuery {
  token: Address;
  from: Address;
  to: Address;
  amount: bigint;
  /** Only transfers in blocks with timestamp >= since. */
  since: Date;
}

export interface FoundTransfer {
  txHash: Hex;
  blockTime: Date;
}

export interface ChainReader {
  allowance(token: Address, owner: Address, spender: Address): Promise<bigint>;
  balanceOf(token: Address, owner: Address): Promise<bigint>;
  /** ERC-20 Transfer(from, to, amount) logs since a time, oldest first. */
  findTransfers(q: TransferQuery): Promise<FoundTransfer[]>;
  verifyTag(txHash: Hex): Promise<TagResult>;
}

const TRANSFER_EVENT = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

export interface ViemChainReaderOptions {
  attributionCode: string;
  /**
   * Seconds per block used to estimate where to start the log search. Celo L2 targets 1 s blocks;
   * the estimate is doubled plus a margin so it starts early, then blocks are filtered by timestamp.
   */
  blockTimeSec?: number;
  /** Max blocks per eth_getLogs call (public RPCs cap the range). */
  chunk?: bigint;
  now?: () => Date;
}

export class ViemChainReader implements ChainReader {
  readonly #pc: PublicClient;
  readonly #o: Required<ViemChainReaderOptions>;

  constructor(publicClient: PublicClient, opts: ViemChainReaderOptions) {
    this.#pc = publicClient;
    this.#o = { blockTimeSec: 1, chunk: 5_000n, now: () => new Date(), ...opts };
  }

  allowance(token: Address, owner: Address, spender: Address): Promise<bigint> {
    return this.#pc.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [owner, spender] });
  }

  balanceOf(token: Address, owner: Address): Promise<bigint> {
    return this.#pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
  }

  async findTransfers(q: TransferQuery): Promise<FoundTransfer[]> {
    const latest = await this.#pc.getBlockNumber();
    const elapsedSec = BigInt(Math.max(0, Math.ceil((this.#o.now().getTime() - q.since.getTime()) / 1000)));
    const back = (elapsedSec * 2n) / BigInt(this.#o.blockTimeSec) + 600n;
    let from = latest > back ? latest - back : 0n;
    const out: FoundTransfer[] = [];
    const times = new Map<bigint, Date>();
    while (from <= latest) {
      const to = from + this.#o.chunk - 1n < latest ? from + this.#o.chunk - 1n : latest;
      const logs = await this.#pc.getLogs({
        address: q.token,
        event: TRANSFER_EVENT,
        args: { from: q.from, to: q.to },
        fromBlock: from,
        toBlock: to,
      });
      for (const log of logs) {
        if (log.args.value !== q.amount || log.blockNumber === null || log.transactionHash === null) continue;
        if (getAddress(log.args.from!) !== getAddress(q.from) || getAddress(log.args.to!) !== getAddress(q.to)) continue;
        let t = times.get(log.blockNumber);
        if (!t) {
          const b = await this.#pc.getBlock({ blockNumber: log.blockNumber });
          t = new Date(Number(b.timestamp) * 1000);
          times.set(log.blockNumber, t);
        }
        if (t.getTime() >= q.since.getTime()) out.push({ txHash: log.transactionHash, blockTime: t });
      }
      from = to + 1n;
    }
    return out;
  }

  verifyTag(txHash: Hex): Promise<TagResult> {
    return verifyTag(this.#pc, txHash, this.#o.attributionCode);
  }
}
