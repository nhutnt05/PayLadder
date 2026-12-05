// /api/v1/payments: stablecoin payments the owner signs in their own browser wallet (EIP-1193). The server
// never signs these; it records them, applies the payment policies before signing, and only marks one
// CONFIRMED after reading the mined receipt (payments/verifier.ts).
//
//   POST /payments                 create   -> PENDING_APPROVAL | AWAITING_SIGNATURE (or 400/409 if blocked)
//   POST /payments/:id/approve     PENDING_APPROVAL -> AWAITING_SIGNATURE
//   POST /payments/:id/reject      PENDING_APPROVAL | AWAITING_SIGNATURE -> REJECTED
//   POST /payments/:id/sign-check  right before the wallet prompt: still AWAITING_SIGNATURE and not paused?
//   POST /payments/:id/submitted   the wallet returned a hash -> PROCESSING
//   POST /payments/:id/verify      read the receipt -> CONFIRMED | FAILED (or stays PROCESSING)
import { TOKENS, type TokenSymbol } from "@payladder/chain";
import type { Prisma, Recipient, WalletPayment } from "@prisma/client";
import type { FastifyPluginAsync } from "fastify";
import { getAddress, isHash, type Address, type Hash } from "viem";
import { z } from "zod";
import { appendAudit } from "../audit.js";
import type { AppDeps } from "../app.js";
import { tokenDecimals, USDT_DECIMALS } from "../domain.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { evaluatePayment } from "../payments/policy.js";
import { reviewDraft } from "../payments/review.js";
import { decimalAmount, evmAddress, idParam, tokenSymbol, toPositiveBase } from "../validation.js";
import { getOrCreateSettings } from "./settings.js";

export const PAYMENT_STATUSES = ["PENDING_APPROVAL", "AWAITING_SIGNATURE", "PROCESSING", "CONFIRMED", "FAILED", "REJECTED"] as const;

const paymentCreate = z.strictObject({
  toAddress: evmAddress,
  token: tokenSymbol,
  /** Whole-token decimal string, e.g. "12.50". */
  amount: decimalAmount,
  memo: z.string().trim().max(200).optional(),
});
const paymentReject = z.strictObject({ reason: z.string().trim().max(300).optional() }).optional();
const paymentSubmitted = z.strictObject({
  txHash: z.string().refine((h) => isHash(h), "not a transaction hash"),
  fromAddress: evmAddress,
});

const DAY_MS = 86_400_000;
const utcDayStart = (d: Date) => new Date(Math.floor(d.getTime() / DAY_MS) * DAY_MS);

type Row = WalletPayment & { recipient: Recipient | null };

export function paymentDto(p: Row) {
  return {
    id: p.id,
    status: p.status,
    recipient: p.recipient ? { id: p.recipient.id, name: p.recipient.name } : null,
    toAddress: p.toAddress,
    token: p.token,
    decimals: TOKENS[p.token as TokenSymbol]?.expectedDecimals ?? null,
    amount: p.amount,
    memo: p.memo,
    policyNotes: JSON.parse(p.policyNotes) as string[],
    fromAddress: p.fromAddress,
    txHash: p.txHash,
    explorerUrl: p.txHash ? `https://celoscan.io/tx/${p.txHash}` : null,
    tagVerified: p.tagVerified,
    tagCodes: JSON.parse(p.tagCodes) as string[],
    error: p.error,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    confirmedAt: p.confirmedAt?.toISOString() ?? null,
  };
}

export const paymentRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { prisma } = deps;
    const load = async (id: number) => {
      const p = await prisma.walletPayment.findUnique({ where: { id }, include: { recipient: true } });
      if (!p) throw notFound(`payment ${id}`);
      return p;
    };
    const move = async (id: number, from: readonly string[], data: Prisma.WalletPaymentUncheckedUpdateInput, action: string, audit: Record<string, unknown> = {}, txHash?: string) => {
      return prisma.$transaction(async (tx) => {
        const r = await tx.walletPayment.updateMany({ where: { id, status: { in: [...from] } }, data });
        if (r.count !== 1) {
          const cur = await tx.walletPayment.findUnique({ where: { id } });
          if (!cur) throw notFound(`payment ${id}`);
          throw conflict(`payment ${id} is ${cur.status}; this action needs ${from.join(" or ")}`);
        }
        await appendAudit(tx, { actor: "admin", action, refType: "WalletPayment", refId: id, data: audit, ...(txHash ? { txHash, dryRun: false } : {}) });
        return tx.walletPayment.findUniqueOrThrow({ where: { id }, include: { recipient: true } });
      });
    };

    app.get("/payments", async () => {
      const rows = await prisma.walletPayment.findMany({ orderBy: { id: "desc" }, include: { recipient: true }, take: 500 });
      return { items: rows.map(paymentDto) };
    });

    app.get("/payments/:id", async (req) => paymentDto(await load(idParam.parse(req.params).id)));

    /** Facts the policy needs for a draft, read fresh from the database (shared by preview and create). */
    const assess = async (body: z.infer<typeof paymentCreate>) => {
      const decimals = body.token === "USDT" ? USDT_DECIMALS : tokenDecimals(body.token);
      const amount = toPositiveBase(body.amount, decimals, "amount");
      const s = await getOrCreateSettings(prisma);
      // Addresses are compared case-insensitively: a lowercase address and its checksummed form are the
      // same account, so a saved recipient must match either way (allowlist).
      const toAddress = getAddress(body.toAddress);
      const recipient = (await prisma.recipient.findMany()).find((r) => r.address.toLowerCase() === toAddress.toLowerCase()) ?? null;
      const today = await prisma.walletPayment.findMany({
        where: { token: "USDT", status: { in: ["PROCESSING", "CONFIRMED"] }, createdAt: { gte: utcDayStart(deps.now()) } },
        select: { amount: true },
      });
      const spentTodayUsdt = today.reduce((sum, r) => sum + BigInt(r.amount), 0n);
      const decision = evaluatePayment({
        paused: s.paused,
        allowlistOnly: s.allowlistOnly,
        dailyLimitEnabled: s.dailyLimitEnabled,
        dailyLimitUsdt: BigInt(s.dailyLimitUsdt),
        perPayoutMaxUsdt: BigInt(s.perPayoutMaxUsdt),
        token: body.token,
        amount: BigInt(amount),
        savedRecipient: recipient !== null,
        spentTodayUsdt,
      });
      return { s, amount, decimals, toAddress, recipient, spentTodayUsdt, decision };
    };

    // AI review of a draft: the same policy decision as POST /payments, explained check by check, plus
    // anomaly signals. Writes nothing and authorises nothing: creating and signing are separate steps.
    app.post("/payments/preview", async (req) => {
      const body = paymentCreate.parse(req.body);
      const a = await assess(body);
      return reviewDraft(prisma, { ...a, token: body.token });
    });

    app.post("/payments", async (req, reply) => {
      const body = paymentCreate.parse(req.body);
      const { s, amount, toAddress, recipient, decision } = await assess(body);
      if (decision.blocked) throw new HttpError(s.paused ? 409 : 400, "policy_blocked", decision.blocked);
      const status = decision.needsApproval.length ? "PENDING_APPROVAL" : "AWAITING_SIGNATURE";
      const created = await prisma.$transaction(async (tx) => {
        const p = await tx.walletPayment.create({
          data: {
            status,
            toAddress,
            token: body.token,
            amount,
            memo: body.memo || null,
            policyNotes: JSON.stringify(decision.needsApproval),
            ...(recipient ? { recipientId: recipient.id } : {}),
          },
          include: { recipient: true },
        });
        await appendAudit(tx, { actor: "admin", action: "WALLET_PAYMENT_CREATED", refType: "WalletPayment", refId: p.id, data: { status, token: body.token, amount, toAddress, policyNotes: decision.needsApproval } });
        return p;
      });
      return reply.code(201).send(paymentDto(created));
    });

    app.post("/payments/:id/approve", async (req) => {
      const { id } = idParam.parse(req.params);
      const s = await getOrCreateSettings(prisma);
      if (s.paused) throw new HttpError(409, "policy_blocked", "Payments are paused. Resume them on the Policies page first.");
      return paymentDto(await move(id, ["PENDING_APPROVAL"], { status: "AWAITING_SIGNATURE" }, "WALLET_PAYMENT_APPROVED"));
    });

    app.post("/payments/:id/reject", async (req) => {
      const { id } = idParam.parse(req.params);
      const reason = paymentReject.parse(req.body)?.reason ?? null;
      return paymentDto(await move(id, ["PENDING_APPROVAL", "AWAITING_SIGNATURE"], { status: "REJECTED", error: reason }, "WALLET_PAYMENT_REJECTED", { reason }));
    });

    app.post("/payments/:id/sign-check", async (req) => {
      const { id } = idParam.parse(req.params);
      const p = await load(id);
      if (p.status !== "AWAITING_SIGNATURE") throw conflict(`payment ${id} is ${p.status}; it cannot be signed`);
      const s = await getOrCreateSettings(prisma);
      if (s.paused) throw new HttpError(409, "policy_blocked", "Payments are paused. Resume them on the Policies page first.");
      return { ok: true, attributionCode: deps.attributionCode, token: TOKENS[p.token as TokenSymbol].address, amount: p.amount, toAddress: p.toAddress };
    });

    app.post("/payments/:id/submitted", async (req) => {
      const { id } = idParam.parse(req.params);
      const body = paymentSubmitted.parse(req.body);
      const txHash = body.txHash.toLowerCase();
      const dup = await prisma.walletPayment.findFirst({ where: { txHash, NOT: { id } } });
      if (dup) throw conflict(`transaction ${txHash} is already recorded for payment ${dup.id}`);
      return paymentDto(await move(id, ["AWAITING_SIGNATURE"], { status: "PROCESSING", txHash, fromAddress: body.fromAddress }, "WALLET_PAYMENT_SUBMITTED", { fromAddress: body.fromAddress }, txHash));
    });

    app.post("/payments/:id/verify", async (req) => {
      const { id } = idParam.parse(req.params);
      const p = await load(id);
      if (p.status !== "PROCESSING") return paymentDto(p);
      if (!deps.verifier) throw new HttpError(503, "verifier_off", "Onchain verification is not configured (CELO_RPC_URL).");
      const r = await deps.verifier.verify(p.txHash as Hash, {
        token: TOKENS[p.token as TokenSymbol].address,
        from: getAddress(p.fromAddress!) as Address,
        to: getAddress(p.toAddress) as Address,
        amount: BigInt(p.amount),
      });
      if (r.state === "pending") return paymentDto(p);
      if (r.state === "failed") {
        return paymentDto(await move(id, ["PROCESSING"], { status: "FAILED", error: r.reason }, "WALLET_PAYMENT_FAILED", { reason: r.reason }, p.txHash!));
      }
      return paymentDto(
        await move(
          id,
          ["PROCESSING"],
          { status: "CONFIRMED", tagVerified: r.tagVerified, tagCodes: JSON.stringify(r.codes), confirmedAt: deps.now() },
          r.tagVerified ? "WALLET_PAYMENT_CONFIRMED" : "WALLET_PAYMENT_CONFIRMED_UNTAGGED",
          { tagVerified: r.tagVerified, codes: r.codes },
          p.txHash!,
        ),
      );
    });
  };
