// Signing guard: the last check in front of whatever signs agent transactions (an Altana session key or,
// on the owner's machine only, the wallet's own key). It trusts neither the executor nor the AI assistant:
// it re-reads the owner's settings and recipients from the database and validates every batch itself.
//
// For each execute(), strictly one at a time (one in-flight signature, so an EOA's nonces never race):
//   1. signer      the wallet must be the registered agent wallet (checked once, at construction);
//   2. armed       DRY_RUN=false AND MAINNET_ARMED=true, else nothing is signed;
//   3. pause       Settings.paused (owner's "Pause all payments") refuses everything;
//   4. allowlist   only USD₮.approve(reactor), the reactor, local-token transfer (agentPolicy.ts);
//   5. recipients  every transfer goes to a saved recipient;
//   6. amount      USD₮ approved ≤ per-payout maximum + approve tolerance;
//   7. daily cap   USD₮ approved ≤ the agent's daily cap minus today's live spend;
//   8. replay      the same batch (same calls, same bytes) is refused while an earlier one is in flight
//                  or was sent in the last window, even across restarts (read from the audit log);
//   9. audit       AGENT_SIGN_REQUEST / _SENT / _PENDING / _FAILED / _REFUSED, with the batch fingerprint.
// Simulation, gas estimation, the ERC-8021 tag and receipt checks stay in the signer (packages/chain
// direct.ts, packages/integrations/altana real.ts), which run them before and after sending.
// Nothing here holds or logs a key: the guard only sees calls and outcomes.
import { SessionWalletError, type ExecuteOutcome, type SessionCall, type SessionStatus, type SessionWallet, type SimulateOutcome } from "@payladder/altana";
import type { SafetyFlags } from "@payladder/chain";
import type { PrismaClient } from "@prisma/client";
import { getAddress, keccak256, stringToHex, type Address, type Hex } from "viem";
import { appendAudit } from "../audit.js";
import { getOrCreateSettings } from "../routes/settings.js";
import { checkAgentCalls, type AgentCallPolicy } from "./agentPolicy.js";
import { Mutex } from "./scheduler.js";

/** The agent wallet registered for the Celo hackathon (public address, no key). */
export const REGISTERED_AGENT_WALLET: Address = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";

export const SIGN_ACTIONS = {
  request: "AGENT_SIGN_REQUEST",
  sent: "AGENT_SIGN_SENT",
  pending: "AGENT_SIGN_PENDING",
  failed: "AGENT_SIGN_FAILED",
  refused: "AGENT_SIGN_REFUSED",
} as const;

/** Default replay window: an identical batch within 15 minutes of a sent one is refused. */
export const DEFAULT_REPLAY_WINDOW_MS = 15 * 60_000;

export class SignerMismatchError extends Error {
  override name = "SignerMismatchError";
}

export interface SigningGuardOptions {
  inner: SessionWallet;
  prisma: Pick<PrismaClient, "settings" | "recipient" | "auditEvent">;
  policy: AgentCallPolicy;
  /** USD₮ base units per UTC day the agent may approve. */
  usdtDailyCap: bigint;
  /** Live spend today per token address (lower-case keys). */
  spentToday: () => Promise<Map<string, bigint>>;
  flags: () => SafetyFlags;
  /** The only wallet allowed to sign. */
  expectedSigner: Address;
  replayWindowMs?: number;
  now?: () => Date;
}

/** keccak256 over the canonical batch: same calls in the same order ⇒ same fingerprint. */
export function batchFingerprint(calls: readonly SessionCall[]): Hex {
  const canon = calls.map((c) => [getAddress(c.to), (c.data ?? "0x").toLowerCase(), (c.value ?? 0n).toString()]);
  return keccak256(stringToHex(JSON.stringify(canon)));
}

export function createSigningGuard(o: SigningGuardOptions): SessionWallet {
  if (getAddress(o.inner.address) !== getAddress(o.expectedSigner)) {
    throw new SignerMismatchError(`Signer mismatch: the agent signer acts for ${o.inner.address}, but only ${getAddress(o.expectedSigner)} is authorized. Nothing will be signed.`);
  }
  const mutex = new Mutex();
  const now = o.now ?? (() => new Date());
  const windowMs = o.replayWindowMs ?? DEFAULT_REPLAY_WINDOW_MS;
  const usdt = getAddress(o.policy.usdt);
  const refuse = (kind: "SESSION_NOT_ALLOWED" | "SESSION_LIMIT" | "RELAY_FAILED" | "PENDING", msg: string) => new SessionWalletError(kind, `signing guard: ${msg}`);

  async function validate(calls: readonly SessionCall[]): Promise<void> {
    const s = await getOrCreateSettings(o.prisma);
    if (s.paused) throw refuse("SESSION_NOT_ALLOWED", "payments are paused by the owner");
    const batch = checkAgentCalls(calls, o.policy, "signing guard");
    if (batch.transfers.length > 0) {
      const saved = new Set((await o.prisma.recipient.findMany({ select: { address: true } })).map((r) => r.address.toLowerCase()));
      for (const t of batch.transfers) {
        if (!saved.has(t.to.toLowerCase())) throw refuse("SESSION_NOT_ALLOWED", `${t.to} is not a saved recipient`);
      }
    }
    if (batch.usdtApproved > 0n) {
      const perPayout = BigInt(s.perPayoutMaxUsdt);
      const maxApprove = (perPayout * BigInt(10_000 + s.approveToleranceBps)) / 10_000n;
      if (batch.usdtApproved > maxApprove) throw refuse("SESSION_LIMIT", `USD₮ ${batch.usdtApproved} is over the per-payout maximum ${maxApprove} (incl. tolerance)`);
      const spent = (await o.spentToday()).get(usdt.toLowerCase()) ?? 0n;
      const left = o.usdtDailyCap > spent ? o.usdtDailyCap - spent : 0n;
      if (batch.usdtApproved > left) throw refuse("SESSION_LIMIT", `USD₮ ${batch.usdtApproved} is over today's remaining agent cap ${left} (cap ${o.usdtDailyCap})`);
    }
  }

  /**
   * The latest request/outcome for this fingerprint inside the window, if any. Refusals are ignored: a
   * refused replay must not hide the send before it. `at` is the guard's clock, stored with each event.
   */
  async function lastEvent(fp: Hex): Promise<string | undefined> {
    const row = await o.prisma.auditEvent.findFirst({
      where: { action: { in: [SIGN_ACTIONS.request, SIGN_ACTIONS.sent, SIGN_ACTIONS.pending, SIGN_ACTIONS.failed] }, data: { contains: fp } },
      orderBy: { id: "desc" },
      select: { action: true, data: true },
    });
    if (!row) return undefined;
    const at = Date.parse((JSON.parse(row.data) as { at?: string }).at ?? "");
    return Number.isFinite(at) && now().getTime() - at < windowMs ? row.action : undefined;
  }

  const audit = (action: string, data: Record<string, unknown>, txHash?: Hex) =>
    appendAudit(o.prisma, { actor: "agent", action, refType: "Signer", data, dryRun: false, ...(txHash ? { txHash } : {}) });

  return {
    address: o.inner.address,
    status: (): Promise<SessionStatus> => o.inner.status(),

    async simulate(calls): Promise<SimulateOutcome> {
      await validate(calls);
      if (!o.inner.simulate) throw refuse("RELAY_FAILED", "the signer cannot simulate");
      return o.inner.simulate(calls);
    },

    execute(calls): Promise<ExecuteOutcome> {
      return mutex.run(async () => {
        const fingerprint = batchFingerprint(calls);
        const base = { fingerprint, calls: calls.length, signer: o.inner.address, at: now().toISOString() };
        try {
          const f = o.flags();
          if (f.DRY_RUN || !f.MAINNET_ARMED) throw refuse("RELAY_FAILED", "not armed (needs DRY_RUN=false and MAINNET_ARMED=true); nothing signed");
          await validate(calls);
          const last = await lastEvent(fingerprint);
          if (last === SIGN_ACTIONS.request || last === SIGN_ACTIONS.sent || last === SIGN_ACTIONS.pending) {
            // May already be on chain: the executor reconciles from the chain instead of resending.
            throw refuse("PENDING", `the same batch was already ${last === SIGN_ACTIONS.sent ? "sent" : "submitted"} recently; refusing a replay`);
          }
        } catch (e) {
          // Best effort: nothing was signed, so a failed audit write must not hide the real reason.
          // (The REQUEST entry below is NOT best effort: if it cannot be written, nothing is signed.)
          await audit(SIGN_ACTIONS.refused, { ...base, reason: (e as Error).message }).catch(() => undefined);
          throw e;
        }
        await audit(SIGN_ACTIONS.request, base);
        let out: ExecuteOutcome;
        try {
          out = await o.inner.execute(calls);
        } catch (e) {
          const se = e instanceof SessionWalletError ? e : undefined;
          const uncertain = !se || se.kind === "PENDING" || se.kind === "UNKNOWN";
          await audit(uncertain ? SIGN_ACTIONS.pending : SIGN_ACTIONS.failed, { ...base, kind: se?.kind ?? "UNKNOWN", error: (e as Error).message }, se?.txHash);
          throw e;
        }
        await audit(SIGN_ACTIONS.sent, { ...base, tagVerified: out.tagVerified, codes: out.codes, latencyMs: out.latencyMs }, out.txHash);
        return out;
      });
    },
  };
}
