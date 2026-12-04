// Direct mode wallet: the executor's SessionWallet, backed by plain tagged transactions from the wallet's
// own key (packages/chain/src/direct.ts) instead of an Altana session. Used when the Altana KeyStore fee
// (≈ 9.78 CELO per key on mainnet, docs/03 Q-ALT-12) is not affordable.
//
// The session's onchain limits are replaced by the same rules checked HERE, before anything is signed:
//   - allowlist: USD₮.approve(reactor, x), any call to the Textile reactor, local-token transfer(to, x);
//   - USD₮ per UTC day: approvals (= what the reactor may pull) ≤ the daily cap minus today's live spend;
//   - no native value on any call.
// A refused batch sends nothing. This is weaker than an onchain session: a stolen key is not limited by
// these checks. The docs say so (README "Direct mode"), and the Altana session is shown on Celo Sepolia.
//
// An EOA cannot batch: the calls go out one by one, in order. The engine runs direct mode with
// SPLIT_EXECUTE semantics (batch 1 = approvals + swap, batch 2 = transfer), so a failed transfer after
// a landed swap is handled by the existing CRITICAL_SPLIT_TRANSFER_FAILED path.
import {
  SessionWalletError,
  type ExecuteOutcome,
  type SessionCall,
  type SessionStatus,
  type SessionWallet,
  type SimulateOutcome,
} from "@payladder/altana";
import { DirectTxError, type DirectSender } from "@payladder/chain";
import { decodeFunctionData, erc20Abi, getAddress, zeroAddress, type Address, type Hex } from "viem";

export interface DirectPolicy {
  usdt: Address;
  reactor: Address;
  localTokens: readonly Address[];
  /** USD₮ base units per UTC day. */
  usdtDailyCap: bigint;
}

export interface DirectWalletOptions {
  sender: DirectSender;
  policy: DirectPolicy;
  /** Live spend today per token address (lower-case keys), e.g. spentTodayFromAudit. */
  spentToday: () => Promise<Map<string, bigint>>;
}

const FAR_FUTURE = new Date("9999-12-31T00:00:00.000Z");

export function createDirectWallet(o: DirectWalletOptions): SessionWallet {
  const usdt = getAddress(o.policy.usdt);
  const reactor = getAddress(o.policy.reactor);
  const locals = new Set(o.policy.localTokens.map((a) => getAddress(a)));

  /** Throws SessionWalletError when any call is outside the policy. Returns the USD₮ approved in the batch. */
  async function check(calls: readonly SessionCall[]): Promise<void> {
    if (calls.length === 0) throw new SessionWalletError("SESSION_NOT_ALLOWED", "direct policy: empty batch");
    let approved = 0n;
    for (const c of calls) {
      const to = getAddress(c.to);
      if (c.value && c.value > 0n) throw new SessionWalletError("SESSION_NOT_ALLOWED", `direct policy: native value to ${to} is not allowed`);
      if (to === reactor) continue;
      const fn = decodeErc20(c.data);
      if (to === usdt && fn?.functionName === "approve") {
        const [spender, amount] = fn.args as readonly [Address, bigint];
        if (getAddress(spender) !== reactor) throw new SessionWalletError("SESSION_NOT_ALLOWED", `direct policy: USD₮ approve only to the reactor, not ${spender}`);
        approved += amount;
        continue;
      }
      if (locals.has(to) && fn?.functionName === "transfer") continue;
      throw new SessionWalletError("SESSION_NOT_ALLOWED", `direct policy: ${fn?.functionName ?? "call"} on ${to} is not on the allowlist`);
    }
    if (approved > 0n) {
      const spent = (await o.spentToday()).get(usdt.toLowerCase()) ?? 0n;
      const left = o.policy.usdtDailyCap > spent ? o.policy.usdtDailyCap - spent : 0n;
      if (approved > left) {
        throw new SessionWalletError("SESSION_LIMIT", `direct policy: USD₮ ${approved} over today's remaining cap ${left} (cap ${o.policy.usdtDailyCap})`);
      }
    }
  }

  return {
    address: o.sender.address,

    async status(): Promise<SessionStatus> {
      return {
        address: o.sender.address,
        expiresAt: FAR_FUTURE,
        expired: false,
        caps: [{ token: usdt, limit: o.policy.usdtDailyCap, period: "day", spentThisPeriod: undefined }],
        revoked: false,
        unknown: [],
        mode: "direct",
      };
    },

    async simulate(calls): Promise<SimulateOutcome> {
      await check(calls);
      // Later calls depend on earlier ones being mined (the swap needs the approval), so only the
      // first call can be simulated now. The policy check above covers the whole batch.
      try {
        const e = await o.sender.estimate(calls[0]!);
        return { fee: e.maxFeeWei, feeToken: zeroAddress, feeTokenDeficit: 0n };
      } catch (e) {
        throw toWalletError(e);
      }
    },

    async execute(calls): Promise<ExecuteOutcome> {
      await check(calls);
      let last;
      let latencyMs = 0;
      let allTagged = true;
      for (const c of calls) {
        try {
          last = await o.sender.send({ to: c.to, ...(c.data ? { data: c.data } : {}), ...(c.value ? { value: c.value } : {}) });
        } catch (e) {
          throw toWalletError(e);
        }
        latencyMs += last.latencyMs;
        allTagged &&= last.tagVerified;
      }
      return { txHash: last!.txHash, callsId: last!.txHash, tagVerified: allTagged, codes: last!.codes, feeToken: zeroAddress, latencyMs };
    },
  };
}

function decodeErc20(data: Hex | undefined) {
  if (!data) return undefined;
  try {
    return decodeFunctionData({ abi: erc20Abi, data });
  } catch {
    return undefined;
  }
}

function toWalletError(e: unknown): SessionWalletError {
  if (e instanceof SessionWalletError) return e;
  if (e instanceof DirectTxError) {
    const kind = e.kind === "PENDING" ? "PENDING" : e.kind === "NOT_ARMED" || e.kind === "WRONG_CHAIN" ? "UNKNOWN" : "RELAY_FAILED";
    return new SessionWalletError(kind, `direct: ${e.message}`, { ...(e.txHash ? { txHash: e.txHash } : {}), cause: e });
  }
  return new SessionWalletError("UNKNOWN", `direct: ${(e as Error).message ?? String(e)}`, { cause: e });
}
