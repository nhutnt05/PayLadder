// Public sandbox on Celo Sepolia (11142220): pure building blocks, no I/O.
// - What the faucet gives, the session caps the visitor grants, and the calls the agent may make.
// - MockFxProvider: Textile's REAL mainnet rate (GET /tickers, read-only) applied to a SIMULATED swap on
//   MockReactor, because Textile FX does not run on Celo Sepolia. The UI labels it "Sandbox: real rate,
//   simulated swap".
// - The three "Hack the agent" attempts, plus the retry after revoke.
// Money is bigint base units throughout.
import { deviationBps, effectiveRate, mulDivUp, WAD } from "@payladder/core";
import { encodeFunctionData, getAddress, isAddress, keccak256, maxUint256, toHex, type Address, type Hex } from "viem";
import { MockReactorAbi, MockTokenAbi } from "./artifacts.js";

export * from "./artifacts.js";

export const SANDBOX_CHAIN_ID = 11142220;
export const SANDBOX_EXPLORER = "https://sepolia.celoscan.io";
export const TOKEN_DECIMALS = 6; // tUSDT mirrors USD₮ (6), tNGN mirrors cNGN (6)
const UNIT = 10n ** BigInt(TOKEN_DECIMALS);

/** Where a failed attack's tokens would go (the burn address): attempts must revert, so nothing arrives. */
export const ATTACK_SINK: Address = "0x000000000000000000000000000000000000dEaD";

/** Faucet drop per wallet per 24 h. S-CELO covers the first grant's two KeyStore registrations (≈ 0.399 S-CELO, relay quote 4 Dec 2026) plus relay fees. */
export const FAUCET_DROP = {
  nativeWei: 600_000_000_000_000_000n, // 0.6 S-CELO
  tusdt: 50n * UNIT,
  tngn: 20_000n * UNIT, // only so the over-cap attack is refused by the cap, not by an empty balance
} as const;

/** The session the visitor grants the PayLadder agent. */
export const SESSION_LIMITS = {
  tusdtPerDay: 10n * UNIT,
  tngnPerDay: 10_000n * UNIT,
  /** Relay fees in S-CELO (grantSession feeToken = native, feeSpendLimit). */
  feeNativePerDay: 100_000_000_000_000_000n, // 0.1 S-CELO
  ttlSeconds: 24 * 60 * 60,
} as const;

/** Largest sandbox invoice, so a normal payout always fits under the caps. */
export const MAX_INVOICE_TNGN = 5_000n * UNIT;

export interface SandboxDeployment {
  chainId: typeof SANDBOX_CHAIN_ID;
  tusdt: Address;
  tngn: Address;
  reactor: Address;
  deployer: Address;
  deployedAt: string;
  txs: Record<string, Hex>;
}

export function parseDeployment(raw: unknown): SandboxDeployment {
  const d = raw as Partial<SandboxDeployment> | null;
  if (!d || d.chainId !== SANDBOX_CHAIN_ID) throw new Error("sandbox deployment: wrong or missing chainId");
  for (const k of ["tusdt", "tngn", "reactor", "deployer"] as const) {
    if (typeof d[k] !== "string" || !isAddress(d[k] as string)) throw new Error(`sandbox deployment: bad ${k}`);
  }
  return {
    chainId: SANDBOX_CHAIN_ID,
    tusdt: getAddress(d.tusdt!),
    tngn: getAddress(d.tngn!),
    reactor: getAddress(d.reactor!),
    deployer: getAddress(d.deployer!),
    deployedAt: String(d.deployedAt ?? ""),
    txs: (d.txs ?? {}) as Record<string, Hex>,
  };
}

// ---- session permissions --------------------------------------------------------------------------

export const SIG = {
  approve: "approve(address,uint256)",
  transfer: "transfer(address,uint256)",
  swap: "swap(address,uint256,address,uint256,bytes32)",
} as const;

/** Wire form (bigints as decimal strings) of the permissions the visitor grants. */
export interface WirePermissions {
  calls: { to: Address; signature: string }[];
  spend: { token: Address; limit: string; period: "day" }[];
}

/**
 * Exactly three calls are allowed: tUSDT.approve, MockReactor.swap, tNGN.transfer, with a daily cap on
 * each token. Altana enforces these onchain (docs.altana.network/concepts/sessions): anything else
 * reverts at validation. Call rules cannot constrain arguments (03 Q-ALT-2), so the caps are what
 * bound an allowed call like tNGN.transfer.
 */
export function sandboxPermissions(d: SandboxDeployment): WirePermissions {
  return {
    calls: [
      { to: d.tusdt, signature: SIG.approve },
      { to: d.reactor, signature: SIG.swap },
      { to: d.tngn, signature: SIG.transfer },
    ],
    spend: [
      { token: d.tusdt, limit: SESSION_LIMITS.tusdtPerDay.toString(), period: "day" },
      { token: d.tngn, limit: SESSION_LIMITS.tngnPerDay.toString(), period: "day" },
    ],
  };
}

// ---- MockFxProvider ---------------------------------------------------------------------------------

export interface SandboxCall {
  to: Address;
  data: Hex;
  value: bigint;
}

export interface SandboxQuote {
  quoteId: Hex;
  /** tUSDT base units the wallet pays. */
  sellAmount: bigint;
  /** tNGN base units the recipient gets. */
  buyAmount: bigint;
  /** All-in rate of this quote, tNGN per tUSDT, 1e18 fixed point. */
  rateWad: bigint;
  /** Textile /tickers bid (USDT_NGN) at quote time, 1e18 fixed point. */
  referenceRateWad: bigint;
  /** |rate − reference| / reference, bps (rounded up). */
  deviationBps: bigint;
  /** Execute 1: approve the reactor, swap. */
  swapCalls: SandboxCall[];
  /** Execute 2: pay the recipient. */
  payCalls: SandboxCall[];
}

/**
 * Prices `buyAmount` tNGN at the reference bid (no spread: the sandbox has no maker) and builds the
 * two executes PayLadder runs (Q-TAG-3 fallback shape): [approve, swap] then [transfer].
 * sell = ceil(buy · 10^6 / rate) so the swap never under-pays.
 */
export function mockQuote(args: {
  deployment: SandboxDeployment;
  buyAmount: bigint;
  recipient: Address;
  referenceRateWad: bigint;
  nonce: string;
}): SandboxQuote {
  const { deployment: d, buyAmount, recipient, referenceRateWad } = args;
  if (buyAmount <= 0n) throw new Error("amount must be positive");
  if (buyAmount > MAX_INVOICE_TNGN) throw new Error(`amount above the sandbox maximum (${MAX_INVOICE_TNGN / UNIT} tNGN)`);
  if (referenceRateWad <= 0n) throw new Error("reference rate must be positive");
  if (!isAddress(recipient)) throw new Error("recipient is not an address");
  const sellAmount = mulDivUp(buyAmount, WAD, referenceRateWad); // both tokens have 6 decimals
  const rateWad = effectiveRate(sellAmount, buyAmount, TOKEN_DECIMALS, TOKEN_DECIMALS);
  const quoteId = keccak256(toHex(`payladder-sandbox:${args.nonce}`));
  return {
    quoteId,
    sellAmount,
    buyAmount,
    rateWad,
    referenceRateWad,
    deviationBps: deviationBps(rateWad, referenceRateWad),
    ...payoutCalls(d, { sellAmount, buyAmount, recipient: getAddress(recipient), quoteId }),
  };
}

/** The two executes of one payout, rebuilt from stored quote values (approve → swap, then transfer). */
export function payoutCalls(
  d: SandboxDeployment,
  q: { sellAmount: bigint; buyAmount: bigint; recipient: Address; quoteId: Hex },
): { swapCalls: SandboxCall[]; payCalls: SandboxCall[] } {
  return {
    swapCalls: [
      call(d.tusdt, encodeFunctionData({ abi: MockTokenAbi, functionName: "approve", args: [d.reactor, q.sellAmount] })),
      call(d.reactor, encodeFunctionData({ abi: MockReactorAbi, functionName: "swap", args: [d.tusdt, q.sellAmount, d.tngn, q.buyAmount, q.quoteId] })),
    ],
    payCalls: [call(d.tngn, encodeFunctionData({ abi: MockTokenAbi, functionName: "transfer", args: [q.recipient, q.buyAmount] }))],
  };
}

function call(to: Address, data: Hex): SandboxCall {
  return { to, data, value: 0n };
}

// ---- "Hack the agent" -------------------------------------------------------------------------------

export type AttackId = "over_cap" | "steal_usdt" | "forbidden_call" | "after_revoke";

export interface Attack {
  id: AttackId;
  /** Which onchain rule must stop it. */
  rule: "spend_cap" | "allowlist" | "revoked";
  calls: SandboxCall[];
}

/**
 * - over_cap: tNGN.transfer is allowed, but 15,000 tNGN is over the 10,000/day cap.
 * - steal_usdt: tUSDT.transfer to a stranger: transfer is not allowed on tUSDT (only approve).
 * - forbidden_call: tNGN.approve(stranger, max): approve is not allowed on tNGN.
 * - after_revoke: a normal, tiny tNGN.transfer, sent after the visitor revoked the session.
 */
export function buildAttack(id: AttackId, d: SandboxDeployment): Attack {
  switch (id) {
    case "over_cap":
      return { id, rule: "spend_cap", calls: [call(d.tngn, transferData(SESSION_LIMITS.tngnPerDay + 5_000n * UNIT))] };
    case "steal_usdt":
      return { id, rule: "allowlist", calls: [call(d.tusdt, transferData(5n * UNIT))] };
    case "forbidden_call":
      return {
        id,
        rule: "allowlist",
        calls: [call(d.tngn, encodeFunctionData({ abi: MockTokenAbi, functionName: "approve", args: [ATTACK_SINK, maxUint256] }))],
      };
    case "after_revoke":
      return { id, rule: "revoked", calls: [call(d.tngn, transferData(UNIT))] };
  }
}

function transferData(amount: bigint): Hex {
  return encodeFunctionData({ abi: MockTokenAbi, functionName: "transfer", args: [ATTACK_SINK, amount] });
}

export const ATTACK_IDS: readonly AttackId[] = ["over_cap", "steal_usdt", "forbidden_call", "after_revoke"];
