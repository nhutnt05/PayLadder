// Pre-flight checks for one live payout (D3). Pure: the CLI (scripts/preflight.ts) gathers the facts,
// this decides pass / warn / fail. Money is bigint base units throughout (rule 3).
import { conversionWindow, deviationBps as devBps, effectiveRate, fromBase } from "@payladder/core";
import { getAddress, isAddress, type Address } from "viem";

export type Verdict = "pass" | "warn" | "fail";
export interface Check {
  name: string;
  verdict: Verdict;
  detail: string;
}

export interface PreflightFacts {
  now: Date;
  flags: { DRY_RUN: boolean; MAINNET_ARMED: boolean };
  settings: { mode: string; maxDeviationBps: number; perPayoutMaxUsdt: bigint; leadTimeMin: number; safetyMarginMin: number };
  obligation: {
    id: number;
    status: string;
    token: string;
    decimals: number;
    amountLocal: bigint;
    maxUsdt: bigint;
    approvedMaxUsdt: bigint | null;
    dueAt: Date;
  };
  recipient: { name: string; address: string; token: string; external: boolean; consentToBeNamed: boolean; fundedByTeam: boolean };
  tokens: { usdt: Address; local: Address };
  /** Session read, or why it could not be read. */
  session:
    | {
        ok: true;
        expiresAt: Date;
        expired: boolean;
        revoked: boolean | undefined;
        caps: { token: Address | undefined; limit: bigint; period: string }[];
        /** "direct": no session; the wallet's own key signs, caps are the off-chain direct policy. */
        mode?: "session" | "direct";
      }
    | { ok: false; error: string };
  /**
   * Spent today per token (lower-case address), estimated from our own audit log (live PAID entries
   * since 00:00 UTC). SDK 1.2.0 has no read for spent-this-period (Q-ALT-13).
   */
  spentToday: ReadonlyMap<string, bigint>;
  preview:
    | { ok: true; takerPays: bigint; feeAmount: bigint; buyAmount: bigint; referenceWad: bigint | undefined; noReference: string | undefined; hasTicker: boolean }
    | { ok: false; error: string };
  /** Relay quote for a no-op session call: proves the session is usable and prices the fee. */
  relay: { ok: true; fee: bigint; feeToken: Address; feeTokenDeficit: bigint } | { ok: false; error: string };
  balances: { usdt: bigint | undefined; local: bigint | undefined; celo: bigint | undefined };
}

const ZERO = "0x0000000000000000000000000000000000000000";
const PAYABLE = ["SCHEDULED", "AWAITING_APPROVAL", "APPROVED"];
const usd = (v: bigint) => `${fromBase(v, 6)} USD₮`;

export function evaluatePreflight(f: PreflightFacts): Check[] {
  const out: Check[] = [];
  const add = (name: string, verdict: Verdict, detail: string) => out.push({ name, verdict, detail });
  const pf = (cond: boolean) => (cond ? "pass" : "fail");
  const o = f.obligation;
  const local = (v: bigint) => `${fromBase(v, o.decimals)} ${o.token}`;

  // Arming (rule 5): the live payout needs both switches.
  add("DRY_RUN=false", pf(!f.flags.DRY_RUN), `DRY_RUN=${f.flags.DRY_RUN}`);
  add("MAINNET_ARMED=true", pf(f.flags.MAINNET_ARMED), `MAINNET_ARMED=${f.flags.MAINNET_ARMED}`);

  // Obligation.
  add("obligation is payable", pf(PAYABLE.includes(o.status)), `#${o.id} is ${o.status}`);
  const w = conversionWindow(o.dueAt, f.settings);
  const t = f.now.getTime();
  const inWindow = t >= w.opensAt.getTime() && t <= w.closesAt.getTime();
  add(
    "conversion window",
    inWindow ? "pass" : t > w.closesAt.getTime() ? "fail" : "warn",
    `${w.opensAt.toISOString()} → ${w.closesAt.toISOString()} (${inWindow ? "open now" : t > w.closesAt.getTime() ? "closed" : "not open yet"})`,
  );

  // Recipient (F16, 00 §4).
  const r = f.recipient;
  add("recipient external=true", pf(r.external), `${r.name}: external=${r.external}`);
  add("recipient consentToBeNamed=true", pf(r.consentToBeNamed), `consentToBeNamed=${r.consentToBeNamed}`);
  add("recipient fundedByTeam=false", pf(!r.fundedByTeam), `fundedByTeam=${r.fundedByTeam}`);
  add("recipient token matches obligation", pf(r.token === o.token), `recipient ${r.token}, obligation ${o.token}`);
  const strict = isAddress(r.address, { strict: true });
  const checksummed = strict && getAddress(r.address) === r.address;
  add("address EIP-55 checksum", pf(checksummed), checksummed ? "valid, stored checksummed" : `invalid or not checksummed: ${r.address}`);

  // Session.
  const s = f.session;
  if (!s.ok) {
    add("session readable", "fail", s.error);
  } else {
    add("session not expired", pf(!s.expired), `expires ${s.expiresAt.toISOString()}`);
    add("session not revoked", s.revoked === false ? "pass" : "fail", s.revoked === undefined ? "revocation state unreadable (RPC)" : `revoked=${s.revoked}`);
    if (s.expiresAt.getTime() < w.closesAt.getTime()) add("session outlives the window", "warn", "the session expires before the window closes");
  }
  add("relay quote for the session", f.relay.ok ? "pass" : "fail", f.relay.ok ? `max relay fee ${feeText(f.relay.fee, f.relay.feeToken, f.tokens.usdt)}` : f.relay.error);

  // Preview, rate, deviation.
  const p = f.preview;
  if (!p.ok) {
    add("fresh preview", "fail", p.error);
  } else {
    add("preview is exact output", pf(p.buyAmount === o.amountLocal), `buyAmount ${local(p.buyAmount)}, obligation ${local(o.amountLocal)}`);
    const rate = effectiveRate(p.takerPays, p.buyAmount, 6, o.decimals);
    add("preview cost and rate", "pass", `takerPays ${usd(p.takerPays)} (fee ${usd(p.feeAmount)}), all-in rate ${fromBase(rate, 18)} ${o.token}/USD₮`);
    add("preview ≤ obligation maxUsdt", pf(p.takerPays <= o.maxUsdt), `${usd(p.takerPays)} vs ${usd(o.maxUsdt)}`);
    if (o.approvedMaxUsdt !== null && o.status === "APPROVED") {
      add("preview ≤ approved max", pf(p.takerPays <= o.approvedMaxUsdt), `${usd(p.takerPays)} vs ${usd(o.approvedMaxUsdt)}`);
    }
    if (f.settings.mode === "AUTO" && p.takerPays > f.settings.perPayoutMaxUsdt) {
      add("AUTO per-payout cap", "warn", `${usd(p.takerPays)} > ${usd(f.settings.perPayoutMaxUsdt)}: this one will wait for approval`);
    }
    if (p.referenceWad !== undefined) {
      const d = devBps(rate, p.referenceWad);
      add("rate deviation vs reference", pf(d <= BigInt(f.settings.maxDeviationBps)), `${d} bps (max ${f.settings.maxDeviationBps}), reference ${fromBase(p.referenceWad, 18)}`);
    } else {
      // No ticker at all (IDRX, wMXN, wCOP): the owner's approved max is the price guard. A ticker that
      // failed to load would make the executor refuse the quote, so it fails here too.
      add("rate deviation vs reference", p.hasTicker ? "fail" : "warn", p.noReference ?? "no reference");
    }

    // Caps: remaining = limit − spent today (estimate), must cover this payout. Approve(takerPays) and
    // the relay fee both count against the USD₮ cap (Q-ALT-9).
    if (s.ok) {
      const fee = f.relay.ok && f.relay.feeToken.toLowerCase() === f.tokens.usdt.toLowerCase() ? f.relay.fee : 0n;
      capCheck(add, s.caps, f.tokens.usdt, "USD₮", p.takerPays + fee, f.spentToday, (v) => usd(v));
      if (s.mode === "direct") add(`${o.token} spend cap`, "pass", "direct mode: local tokens have no daily cap; the transfer amount is exactly the obligation");
      else capCheck(add, s.caps, f.tokens.local, o.token, o.amountLocal, f.spentToday, local);
    }

    // Funds actually in the wallet.
    const relayUsdt = f.relay.ok && f.relay.feeToken.toLowerCase() === f.tokens.usdt.toLowerCase() ? f.relay.fee : 0n;
    if (f.balances.usdt === undefined) add("wallet USD₮ balance", "fail", "could not read");
    else add("wallet USD₮ balance", pf(f.balances.usdt >= p.takerPays + relayUsdt), `${usd(f.balances.usdt)}, needs ${usd(p.takerPays + relayUsdt)}`);
  }
  if (f.relay.ok && f.relay.feeTokenDeficit > 0n) add("relay fee-token shortfall", "fail", `short by ${f.relay.feeTokenDeficit} base units`);

  // CELO, only if the relay charges fees in native CELO; otherwise informational.
  if (f.relay.ok && f.relay.feeToken.toLowerCase() === ZERO) {
    add("CELO for relay fees", pf((f.balances.celo ?? 0n) >= f.relay.fee), `${fromBase(f.balances.celo ?? 0n, 18)} CELO, needs ${fromBase(f.relay.fee, 18)}`);
  } else {
    add("CELO balance (fees are paid in USD₮)", "pass", f.balances.celo === undefined ? "unread" : `${fromBase(f.balances.celo, 18)} CELO`);
  }
  if (f.balances.local !== undefined && f.balances.local > 0n) {
    add("local token already in wallet", "warn", `${local(f.balances.local)} (will be reported as LOCAL_DUST, never converted back)`);
  }
  return out;
}

function capCheck(
  add: (n: string, v: Verdict, d: string) => void,
  caps: { token: Address | undefined; limit: bigint; period: string }[],
  token: Address,
  label: string,
  need: bigint,
  spentToday: ReadonlyMap<string, bigint>,
  fmt: (v: bigint) => string,
) {
  const mine = caps.filter((c) => c.token !== undefined && c.token.toLowerCase() === token.toLowerCase());
  if (mine.length === 0) {
    add(`${label} spend cap`, "fail", `the session has no spend permission for ${label}`);
    return;
  }
  const spent = spentToday.get(token.toLowerCase()) ?? 0n;
  for (const c of mine) {
    // Only the daily figure is estimated from today's audit; longer periods use the same estimate as a floor.
    const remaining = c.limit > spent ? c.limit - spent : 0n;
    add(
      `${label} cap remaining (${c.period})`,
      remaining >= need ? "pass" : "fail",
      `≈ ${fmt(remaining)} left of ${fmt(c.limit)} (spent today per audit log ≈ ${fmt(spent)}), needs ${fmt(need)}`,
    );
  }
}

function feeText(fee: bigint, feeToken: Address, usdt: Address): string {
  if (feeToken.toLowerCase() === usdt.toLowerCase()) return usd(fee);
  if (feeToken.toLowerCase() === ZERO) return `${fromBase(fee, 18)} CELO`;
  return `${fee} base units of ${feeToken}`;
}

/** "0x5290 8400 0985 …": groups of 4 after 0x, for reading aloud. */
export function addressForReading(address: string): string {
  const body = address.slice(2);
  return `0x ${body.match(/.{1,4}/g)!.join(" ")}`;
}

export const exitCode = (checks: readonly Check[]) => (checks.some((c) => c.verdict === "fail") ? 1 : 0);
