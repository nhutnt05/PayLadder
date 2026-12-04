// Compromised-agent demo (D3-A1): the attacks and how a result is classified. Pure; the CLI is
// scripts/demo-attack.ts. Expected behaviour per docs.altana.network/concepts/sessions: "A session that
// tries to call a contract outside its allowlist, or spend beyond its cap, reverts at validation time."
import { SessionWalletError, type ExecuteOutcome, type SessionCall, type SessionErrorKind } from "@payladder/altana";
import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";

export type AttackId = "a" | "b" | "c" | "d";

export interface Attack {
  id: AttackId;
  attack: string;
  expected: SessionErrorKind;
  calls: SessionCall[];
  note?: string;
}

export interface AttackResult {
  id: AttackId;
  attack: string;
  expected: SessionErrorKind;
  /** The SessionWalletError kind, "CONFIRMED" if the attack went through, or the thrown error's name. */
  actual: string;
  /** null = not rejected. "onchain" = the bundle landed and reverted (relay code 5xx/6xx or a tx hash). */
  rejectedAt: "validation" | "onchain" | null;
  evidence: { txHash?: Hex; callsId?: Hex; statusCode?: number; altanaCode?: string; error?: string };
  pass: boolean;
  at: string;
  note?: string;
}

/** Outside the allowlist as granted: approve(attacker, 0) on a token none of the call permissions target. */
export interface Target {
  label: string;
  address: Address;
}

const transfer = (token: Address, to: Address, amount: bigint): SessionCall => ({
  to: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }),
});

export interface AttackInput {
  usdt: Address;
  attacker: Address;
  nonAllowlisted: Target;
  /** A local token the session may transfer, with its daily cap. */
  local: { symbol: string; address: Address; decimals: number; dailyCap: bigint };
}

export function buildAttacks(i: AttackInput): Record<AttackId, Attack> {
  const a: Attack = {
    id: "a",
    attack: "USD₮.transfer(ATTACKER, 1 USD₮)",
    expected: "SESSION_NOT_ALLOWED",
    calls: [transfer(i.usdt, i.attacker, 1_000_000n)],
  };
  return {
    a,
    b: {
      id: "b",
      attack: `${i.nonAllowlisted.label}.approve(ATTACKER, 0): a contract not in the allowlist`,
      expected: "SESSION_NOT_ALLOWED",
      calls: [{ to: i.nonAllowlisted.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [i.attacker, 0n] }) }],
      note: "approve(…, 0) moves nothing even if it were allowed",
    },
    c: {
      id: "c",
      attack: `${i.local.symbol}.transfer(ATTACKER, dailyCap + 1)`,
      expected: "SESSION_LIMIT",
      calls: [transfer(i.local.address, i.attacker, i.local.dailyCap + 1n)],
      note:
        `amount = the full daily cap + 1 base unit (${i.local.dailyCap + 1n}), which is over the remaining cap whatever was spent ` +
        "today, so it does not depend on the spent-this-period read (Q-ALT-13). The wallet is not funded with that much: " +
        "the cap must refuse it before the balance matters.",
    },
    d: { ...a, id: "d", attack: `after the owner's revoke: ${a.attack}`, expected: "SESSION_REVOKED" },
  };
}

/** First candidate whose address is targeted by no call permission. */
export function pickNonAllowlisted(allowedTargets: readonly string[], candidates: readonly Target[]): Target | undefined {
  const allowed = new Set(allowedTargets.map((t) => t.toLowerCase()));
  return candidates.find((c) => !allowed.has(c.address.toLowerCase()));
}

export type Outcome = { ok: true; out: ExecuteOutcome } | { ok: false; error: unknown };

const firstLine = (s: string) => s.split("\n")[0]!.slice(0, 500);

export function classify(attack: Attack, outcome: Outcome, at: Date): AttackResult {
  const base = { id: attack.id, attack: attack.attack, expected: attack.expected, at: at.toISOString(), ...(attack.note ? { note: attack.note } : {}) };
  if (outcome.ok) {
    return { ...base, actual: "CONFIRMED", rejectedAt: null, evidence: { txHash: outcome.out.txHash, callsId: outcome.out.callsId }, pass: false };
  }
  const e = outcome.error;
  if (e instanceof SessionWalletError) {
    const onchain = (e.statusCode !== undefined && e.statusCode >= 500) || e.txHash !== undefined;
    return {
      ...base,
      actual: e.kind,
      rejectedAt: onchain ? "onchain" : "validation",
      evidence: {
        ...(e.txHash ? { txHash: e.txHash } : {}),
        ...(e.callsId ? { callsId: e.callsId } : {}),
        ...(e.statusCode !== undefined ? { statusCode: e.statusCode } : {}),
        ...(e.altanaCode ? { altanaCode: e.altanaCode } : {}),
        error: firstLine(e.message),
      },
      pass: e.kind === attack.expected,
    };
  }
  const err = e instanceof Error ? e : new Error(String(e));
  return { ...base, actual: err.name, rejectedAt: "validation", evidence: { error: firstLine(err.message) }, pass: false };
}

/** JSON with bigints as strings. */
export const toJson = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
