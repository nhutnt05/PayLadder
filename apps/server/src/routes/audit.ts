// /api/v1/audit: read-only. There is deliberately no PUT, PATCH or DELETE here (test/audit.test.ts).
import type { FastifyPluginAsync } from "fastify";
import { auditDto } from "../audit.js";
import type { AppDeps } from "../app.js";
import { auditQuery } from "../validation.js";

export const auditRoutes =
  ({ prisma, secrets, now }: AppDeps): FastifyPluginAsync =>
  async (app) => {
    // Newest first, cursor = id. nextBefore is null on the last page.
    app.get("/audit", async (req) => {
      const { limit, before, refType, refId } = auditQuery.parse(req.query);
      const rows = await prisma.auditEvent.findMany({
        where: { ...(before ? { id: { lt: before } } : {}), ...(refType ? { refType } : {}), ...(refId ? { refId } : {}) },
        orderBy: { id: "desc" },
        take: limit + 1,
      });
      const page = rows.slice(0, limit);
      return {
        items: page.map((r) => auditDto(r, secrets)),
        nextBefore: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });

    // Full log, oldest first, claimTokens and secrets stripped (PL-AUD-02; EVIDENCE.md is built from it).
    app.get("/audit/export", async (_req, reply) => {
      const rows = await prisma.auditEvent.findMany({ orderBy: { id: "asc" } });
      const exportedAt = now().toISOString();
      reply.header("content-disposition", `attachment; filename="payladder-audit-${exportedAt.replace(/[:.]/g, "-")}.json"`);
      return { exportedAt, count: rows.length, events: rows.map((r) => auditDto(r, secrets)) };
    });
  };
