// /api/v1/settings: singleton row id = 1, created with schema defaults on first read.
import { fromBase } from "@payladder/core";
import type { PrismaClient, Settings } from "@prisma/client";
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
      const data = { ...body, perPayoutMaxUsdt: toPositiveBase(body.perPayoutMaxUsdt, USDT_DECIMALS, "perPayoutMaxUsdt") };
      const updated = await prisma.$transaction(async (tx) => {
        const old = settingsDto(await getOrCreateSettings(tx));
        const s = await tx.settings.update({ where: { id: 1 }, data });
        const next = settingsDto(s);
        const changes: Record<string, { old: unknown; new: unknown }> = {};
        for (const k of Object.keys(body) as (keyof typeof body)[]) {
          if (old[k] !== next[k]) changes[k] = { old: old[k], new: next[k] };
        }
        await appendAudit(tx, { actor: "admin", action: "SETTINGS_UPDATED", refType: "Settings", refId: 1, data: { changes } });
        return s;
      });
      return settingsDto(updated);
    });
  };
