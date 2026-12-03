// /api/v1/obligations (PL-OBL-01). Amounts arrive as decimal strings in whole-token units and are
// stored as base units: amountLocal with the token's decimals, maxUsdt with USD₮'s 6.
import type { TokenSymbol } from "@payladder/chain";
import { assertTransition, fromBase, type ObligationStatus } from "@payladder/core";
import type { Obligation, Prisma, Recipient } from "@prisma/client";
import type { FastifyPluginAsync } from "fastify";
import { appendAudit } from "../audit.js";
import { tokenDecimals, USDT_DECIMALS } from "../domain.js";
import { conflict, notFound } from "../errors.js";
import type { AppDeps } from "../app.js";
import {
  assertBaseUnits,
  idParam,
  obligationApprove,
  obligationCreate,
  obligationPatch,
  obligationQuery,
  obligationReject,
  toPositiveBase,
  ValidationError,
} from "../validation.js";

type WithRecipient = Obligation & { recipient: Pick<Recipient, "id" | "name" | "token" | "address"> };

const recipientSelect = { select: { id: true, name: true, token: true, address: true } } as const;

export function obligationDto(o: WithRecipient) {
  const dec = tokenDecimals(o.token as TokenSymbol);
  const usd = (s: string) => fromBase(BigInt(assertBaseUnits(s, "usdt")), USDT_DECIMALS);
  return {
    id: o.id,
    recipientId: o.recipientId,
    recipient: o.recipient,
    token: o.token,
    decimals: dec,
    /** Base units. */
    amountLocal: o.amountLocal,
    amountLocalDecimal: fromBase(BigInt(assertBaseUnits(o.amountLocal, "amountLocal")), dec),
    dueAt: o.dueAt.toISOString(),
    kind: o.kind,
    memo: o.memo,
    /** USD₮ base units. */
    maxUsdt: o.maxUsdt,
    maxUsdtDecimal: usd(o.maxUsdt),
    status: o.status,
    approvedMaxUsdt: o.approvedMaxUsdt,
    approvedMaxUsdtDecimal: o.approvedMaxUsdt === null ? null : usd(o.approvedMaxUsdt),
    lockedAt: o.lockedAt?.toISOString() ?? null,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

function assertFuture(dueAt: Date, now: Date): void {
  if (dueAt.getTime() <= now.getTime()) throw new ValidationError("dueAt must be in the future", ["dueAt"]);
}

export const obligationRoutes =
  ({ prisma, now }: AppDeps): FastifyPluginAsync =>
  async (app) => {
    app.get("/obligations", async (req) => {
      const { status } = obligationQuery.parse(req.query);
      const rows = await prisma.obligation.findMany({
        where: status ? { status } : {},
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
        include: { recipient: recipientSelect },
      });
      return { items: rows.map(obligationDto) };
    });

    app.get("/obligations/:id", async (req) => {
      const { id } = idParam.parse(req.params);
      const o = await prisma.obligation.findUnique({ where: { id }, include: { recipient: recipientSelect } });
      if (!o) throw notFound(`obligation ${id}`);
      return obligationDto(o);
    });

    app.post("/obligations", async (req, reply) => {
      const body = obligationCreate.parse(req.body);
      assertFuture(body.dueAt, now());
      const amountLocal = toPositiveBase(body.amountLocal, tokenDecimals(body.token), "amountLocal");
      const maxUsdt = toPositiveBase(body.maxUsdt, USDT_DECIMALS, "maxUsdt");

      const created = await prisma.$transaction(async (tx) => {
        const r = await tx.recipient.findUnique({ where: { id: body.recipientId } });
        if (!r) throw new ValidationError(`recipient ${body.recipientId} does not exist`, ["recipientId"]);
        // Forced-conversion guard (00 §4): pay each recipient in the token they chose.
        if (r.token !== body.token) {
          throw new ValidationError(`recipient ${r.id} is paid in ${r.token}, not ${body.token}`, ["token"]);
        }
        const o = await tx.obligation.create({
          data: {
            recipientId: r.id,
            token: body.token,
            amountLocal,
            dueAt: body.dueAt,
            kind: body.kind,
            memo: body.memo ?? null,
            maxUsdt,
            status: "SCHEDULED",
          },
          include: { recipient: recipientSelect },
        });
        await appendAudit(tx, {
          actor: "admin",
          action: "OBLIGATION_CREATED",
          refType: "Obligation",
          refId: o.id,
          data: { recipientId: r.id, token: o.token, amountLocal, dueAt: o.dueAt.toISOString(), kind: o.kind, maxUsdt },
        });
        return o;
      });
      return reply.code(201).send(obligationDto(created));
    });

    // Edits only while SCHEDULED: once a preview is shown or approved, the numbers are committed;
    // cancel and recreate instead. Recipient and token never change (cancel and recreate).
    app.patch("/obligations/:id", async (req) => {
      const { id } = idParam.parse(req.params);
      const patch = obligationPatch.parse(req.body);
      if (patch.dueAt) assertFuture(patch.dueAt, now());

      const updated = await prisma.$transaction(async (tx) => {
        const old = await tx.obligation.findUnique({ where: { id } });
        if (!old) throw notFound(`obligation ${id}`);
        if (old.status !== "SCHEDULED") throw conflict(`obligation ${id} is ${old.status}; only SCHEDULED obligations can be edited`);

        const data: Prisma.ObligationUpdateInput = {};
        if (patch.amountLocal !== undefined) {
          data.amountLocal = toPositiveBase(patch.amountLocal, tokenDecimals(old.token as TokenSymbol), "amountLocal");
        }
        if (patch.maxUsdt !== undefined) data.maxUsdt = toPositiveBase(patch.maxUsdt, USDT_DECIMALS, "maxUsdt");
        if (patch.dueAt !== undefined) data.dueAt = patch.dueAt;
        if (patch.kind !== undefined) data.kind = patch.kind;
        if (patch.memo !== undefined) data.memo = patch.memo;

        const o = await tx.obligation.update({ where: { id }, data, include: { recipient: recipientSelect } });
        const changes: Record<string, { old: unknown; new: unknown }> = {};
        for (const k of ["amountLocal", "maxUsdt", "dueAt", "kind", "memo"] as const) {
          const a = old[k] instanceof Date ? old[k].toISOString() : old[k];
          const b = o[k] instanceof Date ? o[k].toISOString() : o[k];
          if (a !== b) changes[k] = { old: a, new: b };
        }
        await appendAudit(tx, { actor: "admin", action: "OBLIGATION_UPDATED", refType: "Obligation", refId: id, data: { changes } });
        return o;
      });
      return obligationDto(updated);
    });

    // Owner approval of a previewed payout (APPROVE mode, docs/01 §3). The approved max is a hard
    // ceiling the executor checks against the firm quote; it can never exceed the obligation's maxUsdt.
    app.post("/obligations/:id/approve", async (req) => {
      const { id } = idParam.parse(req.params);
      const body = obligationApprove.parse(req.body ?? undefined);
      const approved = await prisma.$transaction(async (tx) => {
        const old = await tx.obligation.findUnique({ where: { id } });
        if (!old) throw notFound(`obligation ${id}`);
        if (old.status !== "AWAITING_APPROVAL") throw conflict(`obligation ${id} is ${old.status}; only AWAITING_APPROVAL can be approved`);
        const value =
          body?.approvedMaxUsdt !== undefined ? toPositiveBase(body.approvedMaxUsdt, USDT_DECIMALS, "approvedMaxUsdt") : old.approvedMaxUsdt;
        if (value === null) throw new ValidationError("approvedMaxUsdt is required (no suggestion yet)", ["approvedMaxUsdt"]);
        if (BigInt(value) > BigInt(old.maxUsdt)) {
          throw new ValidationError(`approvedMaxUsdt exceeds the obligation's maxUsdt (${old.maxUsdt} base units)`, ["approvedMaxUsdt"]);
        }
        const r = await tx.obligation.updateMany({ where: { id, status: "AWAITING_APPROVAL" }, data: { status: "APPROVED", approvedMaxUsdt: value } });
        if (r.count !== 1) throw conflict(`obligation ${id} changed concurrently; retry`);
        await appendAudit(tx, {
          actor: "admin",
          action: "OBLIGATION_APPROVED",
          refType: "Obligation",
          refId: id,
          data: { approvedMaxUsdt: value, suggested: old.approvedMaxUsdt },
        });
        return tx.obligation.findUniqueOrThrow({ where: { id }, include: { recipient: recipientSelect } });
      });
      return obligationDto(approved);
    });

    // Reject = cancel a payout the owner does not want at this price (before execution starts).
    app.post("/obligations/:id/reject", async (req) => {
      const { id } = idParam.parse(req.params);
      const body = obligationReject.parse(req.body ?? undefined);
      const rejected = await prisma.$transaction(async (tx) => {
        const old = await tx.obligation.findUnique({ where: { id } });
        if (!old) throw notFound(`obligation ${id}`);
        if (old.status !== "AWAITING_APPROVAL" && old.status !== "APPROVED") {
          throw conflict(`obligation ${id} is ${old.status}; only AWAITING_APPROVAL or APPROVED can be rejected`);
        }
        const r = await tx.obligation.updateMany({ where: { id, status: old.status }, data: { status: "CANCELLED" } });
        if (r.count !== 1) throw conflict(`obligation ${id} changed concurrently; retry`);
        await appendAudit(tx, {
          actor: "admin",
          action: "OBLIGATION_REJECTED",
          refType: "Obligation",
          refId: id,
          data: { from: old.status, reason: body?.reason ?? null },
        });
        return tx.obligation.findUniqueOrThrow({ where: { id }, include: { recipient: recipientSelect } });
      });
      return obligationDto(rejected);
    });

    // "Delete" = cancel: obligations are never removed, the audit trail references them.
    app.delete("/obligations/:id", async (req) => {
      const { id } = idParam.parse(req.params);
      const cancelled = await prisma.$transaction(async (tx) => {
        const old = await tx.obligation.findUnique({ where: { id } });
        if (!old) throw notFound(`obligation ${id}`);
        assertTransition(old.status as ObligationStatus, "CANCELLED"); // EXECUTING and terminal -> 409
        // Conditional update: a scheduler that moved the row meanwhile makes this match nothing.
        const r = await tx.obligation.updateMany({ where: { id, status: old.status }, data: { status: "CANCELLED" } });
        if (r.count !== 1) throw conflict(`obligation ${id} changed concurrently; retry`);
        await appendAudit(tx, { actor: "admin", action: "OBLIGATION_CANCELLED", refType: "Obligation", refId: id, data: { from: old.status } });
        return tx.obligation.findUniqueOrThrow({ where: { id }, include: { recipient: recipientSelect } });
      });
      return obligationDto(cancelled);
    });
  };
