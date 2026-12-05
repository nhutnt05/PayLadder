// /api/v1/settings: singleton row id = 1, created with schema defaults on first read.
import { fromBase } from "@payladder/core";
import type { Prisma, PrismaClient, Settings } from "@prisma/client";
import type { FastifyPluginAsync } from "fastify";
import { appendAudit } from "../audit.js";
import { USDT_DECIMALS } from "../domain.js";
import type { AppDeps } from "../app.js";
import { assertBaseUnits, settingsPut, toPositiveBase } from "../validation.js";

export const settingsDto = (s: Settings) => ({
  mode: s.mode,
  leadTimeMin: s.leadTimeMin,
  safetyMarginMin: s.safetyMarginMin,
  maxDeviationBps: s.maxDeviationBps,
  /** USD₮ base units. */
  perPayoutMaxUsdt: s.perPayoutMaxUsdt,
  perPayoutMaxUsdtDecimal: fromBase(BigInt(assertBaseUnits(s.perPayoutMaxUsdt, "perPayoutMaxUsdt")), USDT_DECIMALS),
  approveToleranceBps: s.approveToleranceBps,
  paused: s.paused,
  dailyLimitEnabled: s.dailyLimitEnabled,
  /** USD₮ base units. */
  dailyLimitUsdt: s.dailyLimitUsdt,
  dailyLimitUsdtDecimal: fromBase(BigInt(assertBaseUnits(s.dailyLimitUsdt, "dailyLimitUsdt")), USDT_DECIMALS),
  allowlistOnly: s.allowlistOnly,
  updatedAt: s.updatedAt.toISOString(),
});

export function getOrCreateSettings(db: Pick<PrismaClient, "settings">): Promise<Settings> {
  return db.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
}

export const settingsRoutes =
  ({ prisma }: AppDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/settings", async () => settingsDto(await getOrCreateSettings(prisma)));

    app.put("/settings", async (req) => {
      const body = settingsPut.parse(req.body);
      const { dailyLimitUsdt, ...given } = body;
      // Drop optional fields that were not sent (exactOptionalPropertyTypes: undefined is not "no change").
      const rest = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as Prisma.SettingsUpdateInput;
      const data = {
        ...rest,
        perPayoutMaxUsdt: toPositiveBase(body.perPayoutMaxUsdt, USDT_DECIMALS, "perPayoutMaxUsdt"),
        ...(dailyLimitUsdt !== undefined ? { dailyLimitUsdt: toPositiveBase(dailyLimitUsdt, USDT_DECIMALS, "dailyLimitUsdt") } : {}),
      };
      const updated = await prisma.$transaction(async (tx) => {
        const old = settingsDto(await getOrCreateSettings(tx));
        const s = await tx.settings.update({ where: { id: 1 }, data });
        const next = settingsDto(s);
        const changes: Record<string, { old: unknown; new: unknown }> = {};
        for (const k of Object.keys(body) as (keyof typeof body)[]) {
          const key = k === "dailyLimitUsdt" ? "dailyLimitUsdtDecimal" : k;
          if (old[key] !== next[key]) changes[k] = { old: old[key], new: next[key] };
        }
        await appendAudit(tx, { actor: "admin", action: "SETTINGS_UPDATED", refType: "Settings", refId: 1, data: { changes } });
        return s;
      });
      return settingsDto(updated);
    });
  };
