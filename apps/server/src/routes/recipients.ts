// /api/v1/recipients. Only the admin can add or change an address; every change is audited (PL-OBL-02).
import type { Prisma, Recipient } from "@prisma/client";
import type { FastifyPluginAsync } from "fastify";
import { appendAudit } from "../audit.js";
import { conflict, notFound } from "../errors.js";
import type { AppDeps } from "../app.js";
import { idParam, recipientCreate, recipientPatch } from "../validation.js";

/** Statuses during which the payout address or token is already committed. */
const ADDRESS_LOCKED_STATUSES = ["APPROVED", "EXECUTING"];
const OPEN_STATUSES = ["SCHEDULED", "AWAITING_APPROVAL", "APPROVED", "EXECUTING"];

export const recipientDto = (r: Recipient) => ({
  id: r.id,
  name: r.name,
  country: r.country,
  address: r.address,
  token: r.token,
  external: r.external,
  consentToBeNamed: r.consentToBeNamed,
  fundedByTeam: r.fundedByTeam,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

export const recipientRoutes =
  ({ prisma }: AppDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/recipients", async () => {
      const rows = await prisma.recipient.findMany({ orderBy: { id: "asc" } });
      return { items: rows.map(recipientDto) };
    });

    app.get("/recipients/:id", async (req) => {
      const { id } = idParam.parse(req.params);
      const r = await prisma.recipient.findUnique({ where: { id } });
      if (!r) throw notFound(`recipient ${id}`);
      return recipientDto(r);
    });

    app.post("/recipients", async (req, reply) => {
      const body = recipientCreate.parse(req.body);
      const created = await prisma.$transaction(async (tx) => {
        const r = await tx.recipient.create({ data: body });
        await appendAudit(tx, { actor: "admin", action: "RECIPIENT_CREATED", refType: "Recipient", refId: r.id, data: recipientDto(r) });
        return r;
      });
      return reply.code(201).send(recipientDto(created));
    });

    app.patch("/recipients/:id", async (req) => {
      const { id } = idParam.parse(req.params);
      const patch = recipientPatch.parse(req.body);
      const updated = await prisma.$transaction(async (tx) => {
        const old = await tx.recipient.findUnique({ where: { id } });
        if (!old) throw notFound(`recipient ${id}`);

        const addressChanged = patch.address !== undefined && patch.address !== old.address;
        const tokenChanged = patch.token !== undefined && patch.token !== old.token;
        if (addressChanged || tokenChanged) {
          // Approved/executing payouts were approved for the old address: changing it under them
          // would redirect money the owner never approved for that wallet.
          const locked = await tx.obligation.count({
            where: { recipientId: id, status: { in: addressChanged ? ADDRESS_LOCKED_STATUSES : OPEN_STATUSES } },
          });
          if (locked > 0) {
            throw conflict(
              addressChanged
                ? `recipient ${id} has ${locked} approved or executing obligation(s); cancel them before changing the address`
                : `recipient ${id} has ${locked} open obligation(s) in ${old.token}; cancel them before changing the token`,
            );
          }
        }

        const data = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Prisma.RecipientUpdateInput;
        const r = await tx.recipient.update({ where: { id }, data });
        if (addressChanged) {
          await appendAudit(tx, {
            actor: "admin",
            action: "RECIPIENT_ADDRESS_CHANGED",
            refType: "Recipient",
            refId: id,
            data: { old: old.address, new: r.address },
          });
        }
        const changes: Record<string, { old: unknown; new: unknown }> = {};
        for (const k of Object.keys(patch) as (keyof typeof patch)[]) {
          if (k === "address") continue;
          if (old[k] !== r[k]) changes[k] = { old: old[k], new: r[k] };
        }
        if (Object.keys(changes).length > 0) {
          await appendAudit(tx, { actor: "admin", action: "RECIPIENT_UPDATED", refType: "Recipient", refId: id, data: { changes } });
        }
        return r;
      });
      return recipientDto(updated);
    });

    // Hard delete only for a recipient never used by an obligation; otherwise the history must stay.
    app.delete("/recipients/:id", async (req, reply) => {
      const { id } = idParam.parse(req.params);
      await prisma.$transaction(async (tx) => {
        const r = await tx.recipient.findUnique({ where: { id } });
        if (!r) throw notFound(`recipient ${id}`);
        const used = await tx.obligation.count({ where: { recipientId: id } });
        if (used > 0) throw conflict(`recipient ${id} has ${used} obligation(s) and cannot be deleted`);
        await tx.recipient.delete({ where: { id } });
        await appendAudit(tx, { actor: "admin", action: "RECIPIENT_DELETED", refType: "Recipient", refId: id, data: recipientDto(r) });
      });
      return reply.code(204).send();
    });
  };
