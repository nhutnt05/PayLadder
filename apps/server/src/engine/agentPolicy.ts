// The agent's call allowlist, shared by direct mode (directWallet.ts, the only limit there) and the
// signing guard (signingGuard.ts, a second check in front of every signer, including an Altana session
// whose own limits are onchain). Pure: no I/O, no keys.
//
// Allowed:
//   - USD₮.approve(reactor, x)        what the Textile reactor may pull for a swap (counted as spend);
//   - any call to the Textile reactor (the swap itself; it can only pull what was approved);
//   - <local token>.transfer(to, x)   paying the recipient their local currency.
// Refused: everything else, including USD₮.transfer, approve to another spender, native value.
import { SessionWalletError, type SessionCall } from "@payladder/altana";
import { decodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";

export interface AgentCallPolicy {
  usdt: Address;
  reactor: Address;
  localTokens: readonly Address[];
}

export interface CheckedBatch {
  /** USD₮ approved to the reactor in this batch (base units): the most this batch can spend. */
  usdtApproved: bigint;
  /** Recipients of local-token transfers, checksummed. */
  transfers: { token: Address; to: Address; amount: bigint }[];
}

/** Throws SessionWalletError("SESSION_NOT_ALLOWED") on the first call outside the allowlist. */
export function checkAgentCalls(calls: readonly SessionCall[], policy: AgentCallPolicy, label = "policy"): CheckedBatch {
  if (calls.length === 0) throw new SessionWalletError("SESSION_NOT_ALLOWED", `${label}: empty batch`);
  const usdt = getAddress(policy.usdt);
  const reactor = getAddress(policy.reactor);
  const locals = new Set(policy.localTokens.map((a) => getAddress(a)));
  const out: CheckedBatch = { usdtApproved: 0n, transfers: [] };
  for (const c of calls) {
    const to = getAddress(c.to);
    if (c.value && c.value > 0n) throw new SessionWalletError("SESSION_NOT_ALLOWED", `${label}: native value to ${to} is not allowed`);
    if (to === reactor) continue;
    const fn = decodeErc20(c.data);
    if (to === usdt && fn?.functionName === "approve") {
      const [spender, amount] = fn.args as readonly [Address, bigint];
      if (getAddress(spender) !== reactor) throw new SessionWalletError("SESSION_NOT_ALLOWED", `${label}: USD₮ approve only to the reactor, not ${spender}`);
      out.usdtApproved += amount;
      continue;
    }
    if (locals.has(to) && fn?.functionName === "transfer") {
      const [recipient, amount] = fn.args as readonly [Address, bigint];
      out.transfers.push({ token: to, to: getAddress(recipient), amount });
      continue;
    }
    throw new SessionWalletError("SESSION_NOT_ALLOWED", `${label}: ${fn?.functionName ?? "call"} on ${to} is not on the allowlist`);
  }
  return out;
}

function decodeErc20(data: Hex | undefined) {
  if (!data) return undefined;
  try {
    return decodeFunctionData({ abi: erc20Abi, data });
  } catch {
    return undefined;
  }
}
