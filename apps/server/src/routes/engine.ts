// Dashboard reads and the engine trigger:
//   GET  /status      wallet USD₮, runway, session card (caps with spent today), next conversions,
//                     last 5 payouts, alerts (events the owner must act on, last 24 h), mode, tokens
//   GET  /approvals   AWAITING_APPROVAL items with their latest preview
//   POST /engine/tick run one scheduler pass now (instead of waiting up to 60 s)
import { TOKEN_LIST, TOKENS, type TokenSymbol } from "@payladder/chain";
import { conversionWindow, effectiveRate, runwayDays, TERMINAL_STATUSES } from "@payladder/core";
import type { FastifyPluginAsync } from "fastify";
import { getAddress } from "viem";
import type { AppDeps } from "../app.js";
import { tokenDecimals, USDT_DECIMALS } from "../domain.js";
import { HttpError } from "../errors.js";
import { auditDto } from "../audit.js";
import { spentTodayFromAudit } from "../spent.js";
import { getOrCreateSettings } from "./settings.js";

const DAY_MS = 86_400_000;

/** Audit actions that need the owner (dashboard banners with a next step, D4-C1). */
export const ALERT_ACTIONS = [
  "SESSION_REVOKED",
  "SESSION_LIMIT",
  "MODE_FORCED_APPROVE",
  "CRITICAL_UNTAGGED",
  "AUTO_APPROVAL_HELD",
  "RECONCILE_MANUAL",
  "CRITICAL_SPLIT_TRANSFER_FAILED",
  "CRITICAL_RECONCILE_TRANSFER_MISSING",
  "FIRM_INSUFFICIENT_FUNDS",
] as const;

/**
 * Alerts about an obligation that is still waiting: they stop being true once it leaves APPROVED (the
 * owner rejected it, or it was paid), so they are dropped then instead of lingering for 24 h (D5-B1).
 */
const WHILE_APPROVED = new Set<string>(["AUTO_APPROVAL_HELD", "FIRM_INSUFFICIENT_FUNDS"]);
const firstLine = (e: unknown, fallback: string) => (e as Error).message?.split("\n")[0] || fallback;

function capToken(address: string | undefined): { symbol: string | null; decimals: number | null } {
  if (!address) return { symbol: "CELO", decimals: 18 };
  const t = TOKEN_LIST.find((x) => getAddress(x.address) === getAddress(address));
  return t ? { symbol: t.symbol, decimals: t.expectedDecimals } : { symbol: null, decimals: null };
}

export const engineRoutes =
  ({ prisma, now, engine, secrets, attributionCode }: AppDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/status", async () => {
      const t = now();
      const settings = await getOrCreateSettings(prisma);
      const flags = engine.flags();
      const address = engine.wallet?.address ?? engine.walletAddress ?? null;

      let usdtBalance: string | null = null;
      let balanceError: string | null = null;
      if (address && engine.chain) {
        try {
          usdtBalance = (await engine.chain.balanceOf(TOKENS.USDT.address, address)).toString();
        } catch (e) {
          balanceError = firstLine(e, "balance read failed");
        }
      }

      const open = await prisma.obligation.findMany({
        where: { status: { notIn: [...TERMINAL_STATUSES] } },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        include: { recipient: { select: { name: true } } },
      });
      // Runway outflow is an upper bound: each open obligation due within 30 days at its approved max
      // (or maxUsdt before approval). The real cost is known only at execution.
      const horizon = t.getTime() + 30 * DAY_MS;
      let outflow = 0n;
      for (const o of open) if (o.dueAt.getTime() <= horizon) outflow += BigInt(o.approvedMaxUsdt ?? o.maxUsdt);
      const days = usdtBalance === null ? null : runwayDays(BigInt(usdtBalance), outflow);

      let session = null;
      let sessionError: string | null = null;
      if (engine.wallet) {
        try {
          const s = await engine.wallet.status();
          // The real session cannot report spent-this-period (Q-ALT-13): fall back to today's live PAID
          // audit entries. Only for daily caps, since the estimate covers the UTC day.
          const fromAudit = await spentTodayFromAudit(prisma, t);
          session = {
            address: s.address,
            mode: s.mode ?? "session",
            expiresAt: s.expiresAt.toISOString(),
            expired: s.expired,
            revoked: s.revoked ?? null,
            unknown: s.unknown,
            caps: s.caps.map((c) => {
              const est = c.spentThisPeriod === undefined && c.token && c.period === "day" ? (fromAudit.get(c.token.toLowerCase()) ?? 0n) : undefined;
              const spent = c.spentThisPeriod ?? est;
              return {
                token: c.token ?? null,
                ...capToken(c.token),
                period: c.period,
                limit: c.limit.toString(),
                spent: spent === undefined ? null : spent.toString(),
                remaining: spent === undefined ? null : (c.limit > spent ? c.limit - spent : 0n).toString(),
                /** session = read from the wallet; audit-log = estimate from today's live PAID entries. */
                spentSource: c.spentThisPeriod !== undefined ? "session" : est !== undefined ? "audit-log" : null,
              };
            }),
          };
        } catch (e) {
          sessionError = firstLine(e, "session read failed");
        }
      }

      const window = { leadTimeMin: settings.leadTimeMin, safetyMarginMin: settings.safetyMarginMin };
      // Newest event per (action, subject) of the last 24 h, so a repeated alert (SESSION_LIMIT on every
      // retry) cannot push a rarer, earlier one (CRITICAL_UNTAGGED, RECONCILE_MANUAL) out of the list (D5-B1).
      const latest = await prisma.auditEvent.groupBy({
        by: ["action", "refType", "refId"],
        where: { action: { in: [...ALERT_ACTIONS] }, ts: { gte: new Date(t.getTime() - DAY_MS) } },
        _max: { id: true },
      });
      const latestIds = latest.map((g) => g._max.id).filter((id): id is number => id !== null);
      const recentAlerts = await prisma.auditEvent.findMany({ where: { id: { in: latestIds } }, orderBy: { id: "desc" } });
      const waitingIds = [...new Set(recentAlerts.filter((a) => WHILE_APPROVED.has(a.action) && a.refType === "Obligation").map((a) => Number(a.refId)))].filter(Number.isSafeInteger);
      const stillApproved = new Set(
        (await prisma.obligation.findMany({ where: { id: { in: waitingIds }, status: "APPROVED" }, select: { id: true } })).map((o) => String(o.id)),
      );
      const alerts = recentAlerts.filter((a) => !WHILE_APPROVED.has(a.action) || stillApproved.has(String(a.refId))).slice(0, 20);
      const payouts = await prisma.payout.findMany({
        orderBy: { id: "desc" },
        take: 5,
        include: { obligation: { include: { recipient: { select: { name: true } } } }, quote: { select: { takerPays: true } } },
      });
      return {
        now: t.toISOString(),
        mode: settings.mode,
        paused: settings.paused,
        attributionCode,
        engine: {
          kind: engine.kind,
          disabledReason: engine.disabledReason ?? null,
          dryRun: !(flags.DRY_RUN === false && flags.MAINNET_ARMED === true),
          flags,
        },
        wallet: { address, usdtBalance, error: balanceError },
        runway: {
          days: days === null ? null : days.toString(),
          outflow30dUsdt: outflow.toString(),
          basis: "open obligations due within 30 days, at approved max or maxUsdt",
        },
        session,
        sessionError,
        nextConversions: open.slice(0, 10).map((o) => {
          const w = conversionWindow(o.dueAt, window);
          return {
            id: o.id,
            recipient: o.recipient.name,
            token: o.token,
            decimals: tokenDecimals(o.token as TokenSymbol),
            amountLocal: o.amountLocal,
            status: o.status,
            dueAt: o.dueAt.toISOString(),
            opensAt: w.opensAt.toISOString(),
            closesAt: w.closesAt.toISOString(),
          };
        }),
        alerts: alerts.map((a) => auditDto(a, secrets)),
        recentPayouts: payouts.map((p) => ({
          id: p.id,
          obligationId: p.obligationId,
          recipient: p.obligation.recipient.name,
          token: p.obligation.token,
          decimals: tokenDecimals(p.obligation.token as TokenSymbol),
          amountLocal: p.obligation.amountLocal,
          takerPays: p.quote.takerPays,
          status: p.status,
          dryRun: p.dryRun,
          txHash: p.txHash,
          celoscanUrl: p.celoscanUrl,
          tagVerified: p.tagVerified,
          at: p.createdAt.toISOString(),
        })),
        tokens: TOKEN_LIST.map((x) => ({ symbol: x.symbol, address: x.address, decimals: x.expectedDecimals })),
      };
    });

    app.get("/approvals", async () => {
      const rows = await prisma.obligation.findMany({
        where: { status: "AWAITING_APPROVAL" },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        include: {
          recipient: { select: { id: true, name: true, address: true, token: true } },
          quotes: { where: { kind: "PREVIEW" }, orderBy: { id: "desc" }, take: 1 },
        },
      });
      return {
        items: rows.map((o) => {
          const decimals = tokenDecimals(o.token as TokenSymbol);
          const q = o.quotes[0];
          return {
            id: o.id,
            recipient: o.recipient,
            token: o.token,
            decimals,
            amountLocal: o.amountLocal,
            dueAt: o.dueAt.toISOString(),
            maxUsdt: o.maxUsdt,
            suggestedMaxUsdt: o.approvedMaxUsdt,
            preview: q
              ? {
                  quoteId: q.id,
                  at: q.createdAt.toISOString(),
                  takerPays: q.takerPays,
                  feeAmount: q.feeAmount,
                  buyAmount: q.buyAmount,
                  /** All-in local per 1 USD₮, 1e18 fixed point (fee included). */
                  rateWad:
                    BigInt(q.takerPays) > 0n
                      ? effectiveRate(BigInt(q.takerPays), BigInt(q.buyAmount), USDT_DECIMALS, decimals).toString()
                      : null,
                }
              : null,
          };
        }),
      };
    });

    app.post("/engine/tick", async () => {
      if (!engine.scheduler) throw new HttpError(409, "engine_off", `engine is off: ${engine.disabledReason ?? "not configured"}`);
      return engine.scheduler.tick();
    });
  };
