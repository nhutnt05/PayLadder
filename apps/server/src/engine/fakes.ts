// In-memory engine for local demos and UI work (ENGINE_MODE=fake): FakeFxProvider per local token,
// FakeSessionWallet with the mainnet policy shape, and a chain view derived from what it executed.
// Nothing here touches a network or a key.
import { FakeSessionWallet, type ExecuteOutcome, type SessionCall, type SessionWallet } from "@payladder/altana";
import { TOKENS, type SafetyFlags, type TokenSymbol } from "@payladder/chain";
import { WAD } from "@payladder/core";
import {
  FakeFxProvider,
  type CancelResult,
  type FxProvider,
  type PreviewParams,
  type PreviewResult,
  type ReferenceRate,
  type RequestParams,
  type RequestResult,
  type RfqStatus,
} from "@payladder/textile";
import type { PrismaClient } from "@prisma/client";
import { decodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";
import type { ChainReader, FoundTransfer, TransferQuery } from "./chainReader.js";
import { Executor } from "./executor.js";

export const FAKE_WALLET: Address = "0x00000000000000000000000000000000FA4E0001";
export const FAKE_REACTOR: Address = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";
const SWAP_SELECTOR: Hex = "0x12345678";

/** Demo rates, local per 1 USD₮ (whole units, 1e18). Illustrative only. */
const DEMO_RATES: Partial<Record<TokenSymbol, bigint>> = {
  cNGN: 1500n * WAD,
  IDRX: 16_000n * WAD,
  wARS: 1200n * WAD,
  wBRL: (54n * WAD) / 10n,
  wMXN: 18n * WAD,
  wCOP: 4000n * WAD,
};
const TICKERS: Record<string, TokenSymbol> = { USDT_NGN: "cNGN", USDT_WARS: "wARS", USDT_WBRL: "wBRL" };

/** One FakeFxProvider per buy token (each has its own decimals); RFQ ids are prefixed with the symbol. */
export class MultiTokenFakeFx implements FxProvider {
  readonly #by = new Map<string, { symbol: TokenSymbol; fx: FakeFxProvider }>();
  constructor(now: () => Date) {
    for (const [symbol, rateWad] of Object.entries(DEMO_RATES) as [TokenSymbol, bigint][]) {
      const fx = new FakeFxProvider({
        rateWad,
        referenceRateWad: rateWad,
        buyDecimals: TOKENS[symbol].expectedDecimals ?? 18,
        reactor: FAKE_REACTOR,
        swapSelector: SWAP_SELECTOR,
        now,
      });
      this.#by.set(getAddress(TOKENS[symbol].address), { symbol, fx });
    }
  }
  #for(buyToken: Address) {
    const e = this.#by.get(getAddress(buyToken));
    if (!e) throw new Error(`fake FX has no market for ${buyToken}`);
    return e;
  }
  #bySymbol(rfqId: string) {
    const [symbol, inner] = rfqId.split(":");
    const e = [...this.#by.values()].find((x) => x.symbol === symbol);
    if (!e || !inner) throw new Error(`unknown fake rfq ${rfqId}`);
    return { fx: e.fx, inner };
  }
  preview(p: PreviewParams): Promise<PreviewResult> {
    return this.#for(p.buyToken).fx.preview(p);
  }
  async request(p: RequestParams): Promise<RequestResult> {
    const { symbol, fx } = this.#for(p.buyToken);
    const r = await fx.request(p);
    return r.rfqId === undefined ? r : { ...r, rfqId: `${symbol}:${r.rfqId}` };
  }
  submit(rfqId: string, claimToken: string, txHash: Hex) {
    const { fx, inner } = this.#bySymbol(rfqId);
    return fx.submit(inner, claimToken, txHash);
  }
  async status(rfqId: string, claimToken: string): Promise<RfqStatus> {
    const { fx, inner } = this.#bySymbol(rfqId);
    return { ...(await fx.status(inner, claimToken)), rfqId };
  }
  async cancel(rfqId: string, claimToken: string): Promise<CancelResult> {
    const { fx, inner } = this.#bySymbol(rfqId);
    return { ...(await fx.cancel(inner, claimToken)), rfqId };
  }
  referenceRate(tickerId: string): Promise<ReferenceRate> {
    const symbol = TICKERS[tickerId];
    if (!symbol) throw new Error(`fake FX has no ticker ${tickerId}`);
    return this.#by.get(getAddress(TOKENS[symbol].address))!.fx.referenceRate(tickerId);
  }
}

/** FakeSessionWallet that remembers each outcome so the chain view can answer verifyTag. */
export class RecordingWallet implements SessionWallet {
  readonly outcomes = new Map<Hex, ExecuteOutcome>();
  constructor(readonly inner: FakeSessionWallet) {}
  get address() {
    return this.inner.address;
  }
  status() {
    return this.inner.status();
  }
  simulate(calls: readonly SessionCall[]) {
    return this.inner.simulate(calls);
  }
  async execute(calls: readonly SessionCall[]) {
    const out = await this.inner.execute(calls);
    this.outcomes.set(out.txHash, out);
    return out;
  }
}

/** Balances = a starting USD₮ float minus what executed batches approved, plus nothing else. */
export class MemoryChainReader implements ChainReader {
  readonly balances = new Map<string, bigint>();
  readonly allowances = new Map<string, bigint>();
  constructor(
    readonly wallet: RecordingWallet,
    readonly startUsdt: bigint,
  ) {}
  async allowance(token: Address) {
    return this.allowances.get(getAddress(token)) ?? 0n;
  }
  async balanceOf(token: Address): Promise<bigint> {
    const t = getAddress(token);
    if (t !== getAddress(TOKENS.USDT.address)) return this.balances.get(t) ?? 0n;
    let spent = 0n;
    for (const b of this.wallet.inner.executed) {
      for (const c of b.calls) {
        if (getAddress(c.to) !== t || !c.data) continue;
        const d = decodeFunctionData({ abi: erc20Abi, data: c.data });
        if (d.functionName === "approve" || d.functionName === "transfer") spent += d.args[1];
      }
    }
    return this.startUsdt > spent ? this.startUsdt - spent : 0n;
  }
  async findTransfers(q: TransferQuery): Promise<FoundTransfer[]> {
    const out: FoundTransfer[] = [];
    for (const b of this.wallet.inner.executed) {
      for (const c of b.calls) {
        if (getAddress(c.to) !== getAddress(q.token) || !c.data) continue;
        const d = decodeFunctionData({ abi: erc20Abi, data: c.data });
        if (d.functionName === "transfer" && getAddress(d.args[0]) === getAddress(q.to) && d.args[1] === q.amount) {
          out.push({ txHash: b.txHash, blockTime: q.since });
        }
      }
    }
    return out;
  }
  async verifyTag(txHash: Hex) {
    const o = this.wallet.outcomes.get(txHash);
    return { tagVerified: o?.tagVerified ?? false, codes: o?.codes ?? [] };
  }
}

export interface FakeEngineOptions {
  prisma: PrismaClient;
  /** Fake mode never broadcasts; FAKE_ARMED=true lets the fake wallet "execute" to show PAID. */
  armed: boolean;
  now?: () => Date;
  log?: (msg: string) => void;
}

export function createFakeEngine(o: FakeEngineOptions) {
  const now = o.now ?? (() => new Date());
  const locals = (Object.keys(DEMO_RATES) as TokenSymbol[]).map((s) => TOKENS[s].address);
  const wallet = new RecordingWallet(
    new FakeSessionWallet({
      address: FAKE_WALLET,
      expiry: Math.floor(Date.UTC(2026, 11, 31) / 1000),
      calls: [
        { to: TOKENS.USDT.address, signature: "approve(address,uint256)" },
        { to: FAKE_REACTOR, signature: SWAP_SELECTOR },
        ...locals.map((to) => ({ to, signature: "transfer(address,uint256)" })),
      ],
      spend: [
        { token: TOKENS.USDT.address, limit: 40_000_000n, period: "day" },
        // Sized like the mainnet policy (docs/01 §6): ceil(40 USD₮ x rate x 1.1) per token per day.
        ...(Object.entries(DEMO_RATES) as [TokenSymbol, bigint][]).map(([symbol, rateWad]) => ({
          token: TOKENS[symbol].address,
          limit: (44n * rateWad * 10n ** BigInt(TOKENS[symbol].expectedDecimals ?? 18) + WAD - 1n) / WAD,
          period: "day" as const,
        })),
      ],
      fee: { token: TOKENS.USDT.address, amount: 20_000n },
      attributionCode: "celo_fake",
      now,
    }),
  );
  const chain = new MemoryChainReader(wallet, 100_000_000n);
  const flags: SafetyFlags = o.armed ? { DRY_RUN: false, MAINNET_ARMED: true } : { DRY_RUN: true, MAINNET_ARMED: false };
  const executor = new Executor({
    prisma: o.prisma,
    fx: new MultiTokenFakeFx(now),
    wallet,
    chain,
    flags: () => flags,
    reactor: FAKE_REACTOR,
    now,
    ...(o.log ? { log: o.log } : {}),
  });
  return { executor, chain, wallet, flags };
}
