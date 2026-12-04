// "Spent today" per token, estimated from our own audit log: live PAID entries since 00:00 UTC.
// SDK 1.2.0 documents no read of a session's spent-this-period (Q-ALT-13), so this is an estimate:
// spending made outside PayLadder is not seen. Used by /status (dashboard caps bars) and
// scripts/preflight.ts. Money stays bigint base units (rule 3).
import { TOKENS, type TokenSymbol } from "@payladder/chain";
import type { PrismaClient } from "@prisma/client";

const BASE = /^[0-9]+$/;

/** Start of the UTC day containing `now` (session caps reset at 00:00 UTC). */
export const utcDayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

/**
 * Map of lower-case token address -> base units spent today. USD₮ counts takerPays (the approve);
 * the local token counts buyAmount (the transfer). Reconciled PAID entries carry no token symbol, so
 * their obligation's token is used.
 */
export async function spentTodayFromAudit(prisma: Pick<PrismaClient, "auditEvent" | "obligation">, now: Date): Promise<Map<string, bigint>> {
  const rows = await prisma.auditEvent.findMany({ where: { action: "PAID", dryRun: false, ts: { gte: utcDayStart(now) } } });
  const out = new Map<string, bigint>();
  const bump = (addr: string, v: bigint) => out.set(addr.toLowerCase(), (out.get(addr.toLowerCase()) ?? 0n) + v);
  for (const e of rows) {
    let d: Record<string, unknown>;
    try {
      d = JSON.parse(e.data) as Record<string, unknown>;
    } catch {
      continue;
    }
    const takerPays = d["takerPays"];
    if (typeof takerPays === "string" && BASE.test(takerPays)) bump(TOKENS.USDT.address, BigInt(takerPays));
    let sym = typeof d["token"] === "string" ? (d["token"] as string) : undefined;
    if (!sym && e.refType === "Obligation" && e.refId) {
      sym = (await prisma.obligation.findUnique({ where: { id: Number(e.refId) }, select: { token: true } }))?.token;
    }
    const buyAmount = d["buyAmount"];
    if (sym && sym in TOKENS && typeof buyAmount === "string" && BASE.test(buyAmount)) bump(TOKENS[sym as TokenSymbol].address, BigInt(buyAmount));
  }
  return out;
}
