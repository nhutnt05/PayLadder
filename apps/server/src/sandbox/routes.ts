// Public sandbox API (/api/v1/sandbox/*), Celo Sepolia only. No owner sign-in: a visitor gets a random
// token when they register their new passkey wallet, and every later call for that wallet must carry
// it (x-sandbox-token). Nothing here signs with a team key except the faucet (testnet).
//
// What the visitor does in their own browser (passkey): create the wallet, grant, register the
// ERC-8004 identity, revoke. What this server does: hand out test funds, hold the agent's session key
// (encrypted), run payouts and the attack attempts with it, and check every claim onchain.
import { randomUUID } from "node:crypto";
import type { SerializedSession } from "@payladder/chain";
import { newSessionKey } from "@payladder/chain/sandbox";
import { fromBase, toBase } from "@payladder/core";
import {
  ATTACK_IDS,
  buildAttack,
  FAUCET_DROP,
  MAX_INVOICE_TNGN,
  mockQuote,
  payoutCalls,
  sandboxPermissions,
  SANDBOX_CHAIN_ID,
  SANDBOX_EXPLORER,
  SESSION_LIMITS,
  TOKEN_DECIMALS,
  type AttackId,
} from "@payladder/sandbox";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getAddress, isAddress, isHash, type Address, type Hex } from "viem";
import { z } from "zod";
import { HttpError, notFound } from "../errors.js";
import { DAY_MS, decideFaucet, startOfUtcDay, type FaucetPolicy } from "./faucet.js";
import type { SandboxIO } from "./io.js";
import { RateLimiter } from "./rateLimit.js";
import { hashToken, newVisitorToken, tokenMatches, type SecretBox } from "./secrets.js";
import type { PayoutRow, SandboxStore, WalletRow } from "./store.js";

export const SANDBOX_TOKEN_HEADER = "x-sandbox-token";
/** A sandbox quote may be approved for this long. */
export const QUOTE_TTL_MS = 10 * 60 * 1000;
const NEW_WALLETS_PER_IP_PER_DAY = 10;

export interface SandboxDeps {
  store: SandboxStore;
  io: SandboxIO;
  box: SecretBox;
  faucet: FaucetPolicy;
  now: () => Date;
  /** Writes per IP per minute (all sandbox POSTs). */
  writesPerMinute?: number;
}

const addressParam = z.object({ address: z.string().refine((v) => isAddress(v), "not an address") });
const txHash = z.string().refine((v) => isHash(v), "not a transaction hash");

export function sandboxRoutes(deps: SandboxDeps) {
  const { store, io, box, now } = deps;
  const limiter = new RateLimiter(deps.writesPerMinute ?? 30, 60_000, () => now().getTime());
  const walletLimiter = new RateLimiter(20, 60_000, () => now().getTime());

  const ipOf = (req: FastifyRequest) => req.ip || "unknown";

  function limitWrites(req: FastifyRequest, reply: FastifyReply, wallet?: string): void {
    const wait = Math.max(limiter.hit(`ip:${ipOf(req)}`), wallet ? walletLimiter.hit(`w:${wallet}`) : 0);
    if (wait > 0) {
      void reply.header("retry-after", String(wait));
      throw new HttpError(429, "rate_limited", `Too many requests. Try again in ${wait} s.`);
    }
  }

  /** The visitor's wallet, after checking their token. */
  function owned(req: FastifyRequest): WalletRow {
    const { address } = addressParam.parse(req.params);
    const w = store.wallet(getAddress(address));
    if (!w) throw notFound("sandbox wallet");
    const token = req.headers[SANDBOX_TOKEN_HEADER];
    if (!tokenMatches(typeof token === "string" ? token : undefined, w.token_hash)) {
      throw new HttpError(401, "unauthorized", "this browser does not hold the token for that sandbox wallet");
    }
    return w;
  }

  function requireLiveSession(w: WalletRow): { session: SerializedSession; privateKey: Hex } {
    if (!w.granted_at || !w.session_json || !w.session_key_enc) throw new HttpError(409, "not_granted", "grant the agent a session first");
    return { session: JSON.parse(w.session_json) as SerializedSession, privateKey: box.open(w.session_key_enc) as Hex };
  }

  return async function routes(api: FastifyInstance): Promise<void> {
    api.get("/sandbox/config", async () => {
      const d = io.deployment;
      return {
        enabled: true,
        chainId: SANDBOX_CHAIN_ID,
        explorer: SANDBOX_EXPLORER,
        attributionCode: io.attributionCode,
        deployment: d,
        tokenDecimals: TOKEN_DECIMALS,
        faucet: {
          enabled: deps.faucet.enabled,
          address: io.faucetAddress,
          drop: { nativeWei: FAUCET_DROP.nativeWei.toString(), tusdt: FAUCET_DROP.tusdt.toString(), tngn: FAUCET_DROP.tngn.toString() },
        },
        limits: {
          tusdtPerDay: SESSION_LIMITS.tusdtPerDay.toString(),
          tngnPerDay: SESSION_LIMITS.tngnPerDay.toString(),
          feeNativePerDay: SESSION_LIMITS.feeNativePerDay.toString(),
          ttlSeconds: SESSION_LIMITS.ttlSeconds,
          maxInvoiceTngn: MAX_INVOICE_TNGN.toString(),
        },
        permissions: sandboxPermissions(d),
      };
    });

    // Register a freshly created passkey wallet. Returns the visitor token once.
    api.post("/sandbox/wallets", async (req, reply) => {
      limitWrites(req, reply);
      const body = z.object({ address: z.string().refine((v) => isAddress(v), "not an address"), passkeyId: z.string().max(256).optional() }).parse(req.body);
      const address = getAddress(body.address);
      if (store.wallet(address)) throw new HttpError(409, "wallet_taken", "this wallet is already registered in the sandbox");
      if (store.walletsFromIpSince(ipOf(req), new Date(now().getTime() - DAY_MS)) >= NEW_WALLETS_PER_IP_PER_DAY) {
        throw new HttpError(429, "rate_limited", "too many new sandbox wallets from this network today");
      }
      const token = newVisitorToken();
      store.insertWallet({ address, token_hash: hashToken(token), ip: ipOf(req), passkey_id: body.passkeyId ?? null }, now());
      return reply.code(201).send({ address, token });
    });

    api.get("/sandbox/wallets/:address", async (req) => {
      const w = owned(req);
      const address = w.address as Address;
      const [balances, payouts, attacks] = [await io.balances(address).catch(() => null), store.payouts(address), store.attacks(address)];
      const drops = store.faucetDropsSince(new Date(0), { wallet: address });
      return {
        address,
        balances: balances && { native: balances.native.toString(), tusdt: balances.tusdt.toString(), tngn: balances.tngn.toString() },
        faucetDrops: drops.map((f) => ({ at: f.created_at, txs: JSON.parse(f.txs) as string[] })),
        session: w.session_public_key
          ? {
              address: w.session_address,
              publicKey: w.session_public_key,
              expiry: w.session_expiry,
              grantTx: w.grant_tx,
              grantedAt: w.granted_at,
              revokeTx: w.revoke_tx,
              revokedAt: w.revoked_at,
            }
          : null,
        identity: w.agent_id || w.identity_tx ? { agentId: w.agent_id, tx: w.identity_tx } : null,
        payouts: payouts.map(payoutView),
        attacks: attacks.map((a) => ({ attack: a.attack, outcome: a.outcome, detail: a.detail, txHash: a.tx_hash, at: a.created_at })),
        steps: {
          funded: drops.length > 0 || (balances !== null && balances.native >= FAUCET_DROP.nativeWei / 2n),
          granted: Boolean(w.granted_at),
          identity: Boolean(w.agent_id),
          paid: payouts.some((p) => p.status === "PAID"),
          hacked: attacks.some((a) => a.outcome === "refused" && a.attack !== "after_revoke"),
          revoked: Boolean(w.revoked_at),
          blockedAfterRevoke: attacks.some((a) => a.outcome === "refused" && a.attack === "after_revoke"),
        },
      };
    });

    api.post("/sandbox/wallets/:address/faucet", async (req, reply) => {
      const w = owned(req);
      limitWrites(req, reply, w.address);
      const t = now();
      const since = new Date(t.getTime() - DAY_MS);
      const decision = decideFaucet({
        policy: deps.faucet,
        now: t,
        dropWei: FAUCET_DROP.nativeWei,
        walletDrops: store.faucetDropsSince(since, { wallet: w.address }).map((f) => f.created_at),
        ipDropsLast24h: store.faucetDropsSince(since, { ip: ipOf(req) }).length,
        spentTodayWei: store.faucetDropsSince(startOfUtcDay(t)).reduce((s, f) => s + BigInt(f.native_wei), 0n),
        faucetBalanceWei: deps.faucet.enabled ? await io.faucetBalance() : 0n,
      });
      if (!decision.ok) return reply.code(decision.code === "faucet_disabled" || decision.code === "faucet_empty" ? 503 : 429).send({ error: { code: decision.code, message: decision.message, retryAt: decision.retryAt } });
      // Record first, so two parallel clicks cannot both pass the limits.
      // A failed drip still counts against the limits (no retry loop against the faucet).
      const dropId = store.insertFaucetDrop({ wallet: w.address, ip: ipOf(req), native_wei: FAUCET_DROP.nativeWei.toString(), txs: "[]", created_at: t.toISOString() });
      const txs = await io.drip(w.address as Address);
      store.setFaucetTxs(dropId, txs);
      return { txs: txs.map((h) => ({ hash: h, url: `${SANDBOX_EXPLORER}/tx/${h}` })) };
    });

    // The agent's session key for this wallet. Only the public half is returned.
    api.post("/sandbox/wallets/:address/session-key", async (req, reply) => {
      const w = owned(req);
      limitWrites(req, reply, w.address);
      if (w.granted_at && !w.revoked_at) throw new HttpError(409, "already_granted", "this wallet already has a live session for the agent");
      let row = w;
      if (!w.session_public_key || w.revoked_at) {
        const k = newSessionKey();
        const expiry = Math.floor(now().getTime() / 1000) + SESSION_LIMITS.ttlSeconds;
        store.updateWallet(w.address, {
          session_address: k.address,
          session_public_key: k.publicKey,
          session_key_enc: box.seal(k.privateKey),
          session_expiry: expiry,
          session_json: null,
          grant_tx: null,
          granted_at: null,
          revoke_tx: null,
          revoked_at: null,
        });
        row = store.wallet(w.address)!;
      }
      return {
        sessionAddress: row.session_address,
        sessionPublicKey: row.session_public_key,
        expiry: row.session_expiry,
        permissions: sandboxPermissions(io.deployment),
        feeSpendLimit: SESSION_LIMITS.feeNativePerDay.toString(),
      };
    });

    // The browser granted the session with its passkey; check it onchain and keep the session's public half.
    api.post("/sandbox/wallets/:address/granted", async (req, reply) => {
      const w = owned(req);
      limitWrites(req, reply, w.address);
      const body = z
        .object({
          txHash: txHash.optional(),
          session: z.looseObject({ walletAddress: z.string(), publicKey: z.string(), expiry: z.number().int(), permissions: z.looseObject({}) }),
        })
        .parse(req.body);
      if (!w.session_public_key) throw new HttpError(409, "no_session_key", "ask for the agent's session key first");
      if (getAddress(body.session.walletAddress) !== w.address || body.session.publicKey.toLowerCase() !== w.session_public_key.toLowerCase()) {
        throw new HttpError(400, "session_mismatch", "that session is not for this wallet and the agent's key");
      }
      if (!(await io.sessionLive(w.address as Address, w.session_public_key as Hex))) {
        throw new HttpError(409, "not_on_chain", "the wallet does not hold the agent's key onchain (yet). Wait a few seconds and retry.");
      }
      store.updateWallet(w.address, { session_json: JSON.stringify(body.session), grant_tx: body.txHash ?? null, granted_at: now().toISOString() });
      return { granted: true };
    });

    api.post("/sandbox/wallets/:address/identity", async (req, reply) => {
      const w = owned(req);
      limitWrites(req, reply, w.address);
      const body = z.object({ agentId: z.string().regex(/^[0-9]{1,78}$/).optional(), txHash: txHash.optional() }).parse(req.body);
      const count = await io.agentCount(w.address as Address);
      if (count < 1n) throw new HttpError(409, "no_identity", "the ERC-8004 registry on Celo Sepolia lists no agent for this wallet yet");
      store.updateWallet(w.address, { agent_id: body.agentId ?? `owned:${count}`, identity_tx: body.txHash ?? null });
      return { identity: true, owned: count.toString() };
    });

    // An invoice: tNGN to pay a recipient. The agent prices it (Textile's real rate, simulated swap).
    api.post("/sandbox/wallets/:address/quote", async (req, reply) => {
      const w = owned(req);
      limitWrites(req, reply, w.address);
      requireLiveSession(w);
      if (w.revoked_at) throw new HttpError(409, "revoked", "the session was revoked: the agent can no longer pay");
      const body = z
        .object({
          recipient: z.string().refine((v) => isAddress(v), "not an address"),
          amount: z.string().regex(/^[0-9]+(\.[0-9]{1,6})?$/, "a decimal amount with at most 6 decimals"),
        })
        .parse(req.body);
      const buyAmount = toBase(body.amount, TOKEN_DECIMALS);
      if (buyAmount <= 0n || buyAmount > MAX_INVOICE_TNGN) {
        throw new HttpError(400, "validation_error", `amount must be between 0 and ${fromBase(MAX_INVOICE_TNGN, TOKEN_DECIMALS)} tNGN`);
      }
      const ref = await io.referenceRateWad();
      const id = randomUUID();
      const q = mockQuote({ deployment: io.deployment, buyAmount, recipient: getAddress(body.recipient), referenceRateWad: ref, nonce: id });
      store.insertPayout({
        id,
        wallet: w.address,
        recipient: getAddress(body.recipient),
        buy_amount: q.buyAmount.toString(),
        sell_amount: q.sellAmount.toString(),
        rate_wad: q.rateWad.toString(),
        reference_rate_wad: q.referenceRateWad.toString(),
        deviation_bps: q.deviationBps.toString(),
        quote_id: q.quoteId,
        status: "AWAITING_APPROVAL",
        created_at: now().toISOString(),
      });
      return reply.code(201).send(payoutView(store.payout(id)!));
    });

    api.post("/sandbox/payouts/:id/approve", async (req, reply) => {
      const p = payoutFor(req);
      limitWrites(req, reply, p.wallet);
      const w = store.wallet(p.wallet)!;
      const { session, privateKey } = requireLiveSession(w);
      if (w.revoked_at) throw new HttpError(409, "revoked", "the session was revoked: the agent can no longer pay");
      if (now().getTime() - Date.parse(p.created_at) > QUOTE_TTL_MS) {
        store.updatePayout(p.id, { status: "REJECTED", error: "quote expired" });
        throw new HttpError(409, "quote_expired", "this quote is older than 10 minutes: ask for a new one");
      }
      if (!store.claimPayout(p.id, "AWAITING_APPROVAL", "EXECUTING")) throw new HttpError(409, "invalid_transition", "this payout is not awaiting approval");
      const calls = payoutCalls(io.deployment, {
        sellAmount: BigInt(p.sell_amount),
        buyAmount: BigInt(p.buy_amount),
        recipient: p.recipient as Address,
        quoteId: p.quote_id as Hex,
      });
      try {
        const swap = await io.execute(session, privateKey, calls.swapCalls);
        if (swap.status !== "CONFIRMED" || !swap.transactionHash) throw new Error(`swap execute ended ${swap.status}`);
        store.updatePayout(p.id, { swap_tx: swap.transactionHash });
        const pay = await io.execute(session, privateKey, calls.payCalls);
        if (pay.status !== "CONFIRMED" || !pay.transactionHash) throw new Error(`payout execute ended ${pay.status}`);
        const codes = await io.tagCodes(pay.transactionHash).catch(() => [] as string[]);
        store.updatePayout(p.id, { status: "PAID", pay_tx: pay.transactionHash, tag_codes: JSON.stringify(codes), paid_at: now().toISOString() });
      } catch (e) {
        store.updatePayout(p.id, { status: "FAILED", error: shortError(e) });
      }
      return payoutView(store.payout(p.id)!);
    });

    api.post("/sandbox/payouts/:id/reject", async (req, reply) => {
      const p = payoutFor(req);
      limitWrites(req, reply, p.wallet);
      if (!store.claimPayout(p.id, "AWAITING_APPROVAL", "REJECTED")) throw new HttpError(409, "invalid_transition", "this payout is not awaiting approval");
      return payoutView(store.payout(p.id)!);
    });

    // "Hack the agent": the agent's real session key tries something outside the session. The wallet
    // must refuse it. A success would be recorded as such, never hidden.
    api.post("/sandbox/wallets/:address/attack", async (req, reply) => {
      const w = owned(req);
      limitWrites(req, reply, w.address);
      const { attack } = z.object({ attack: z.enum(ATTACK_IDS as [AttackId, ...AttackId[]]) }).parse(req.body);
      const { session, privateKey } = requireLiveSession(w);
      if (attack === "after_revoke" && !w.revoked_at) throw new HttpError(409, "not_revoked", "revoke the session first, then retry");
      if (attack !== "after_revoke" && w.revoked_at) throw new HttpError(409, "revoked", "the session is revoked: try the after-revoke attempt");
      const a = buildAttack(attack, io.deployment);
      let outcome: "refused" | "succeeded";
      let detail: string;
      let hash: string | null = null;
      try {
        const r = await io.execute(session, privateKey, a.calls);
        hash = r.transactionHash ?? null;
        outcome = r.status === "CONFIRMED" ? "succeeded" : "refused";
        detail = r.status === "CONFIRMED" ? "The wallet ACCEPTED this call." : `The transaction ended ${r.status}.`;
      } catch (e) {
        outcome = "refused";
        detail = shortError(e);
      }
      store.insertAttack({ wallet: w.address, attack, outcome, detail, tx_hash: hash, created_at: now().toISOString() });
      return { attack, rule: a.rule, outcome, detail, txHash: hash, txUrl: hash ? `${SANDBOX_EXPLORER}/tx/${hash}` : null };
    });

    // The browser revoked with its passkey; check onchain that the wallet no longer holds the key.
    api.post("/sandbox/wallets/:address/revoked", async (req, reply) => {
      const w = owned(req);
      limitWrites(req, reply, w.address);
      const body = z.object({ txHash: txHash.optional() }).parse(req.body ?? {});
      if (!w.session_public_key || !w.granted_at) throw new HttpError(409, "not_granted", "there is no granted session to revoke");
      if (await io.sessionLive(w.address as Address, w.session_public_key as Hex)) {
        throw new HttpError(409, "still_live", "the wallet still holds the agent's key onchain. Wait a few seconds and retry.");
      }
      store.updateWallet(w.address, { revoke_tx: body.txHash ?? null, revoked_at: now().toISOString() });
      return { revoked: true };
    });

    // Shareable receipt: anyone with the link. Holds only what is public onchain anyway.
    api.get("/sandbox/receipts/:id", async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const p = store.payout(id);
      if (!p) throw notFound("receipt");
      const w = store.wallet(p.wallet)!;
      return { ...payoutView(p), wallet: p.wallet, sessionGrantTx: w.grant_tx, chainId: SANDBOX_CHAIN_ID, explorer: SANDBOX_EXPLORER, deployment: io.deployment };
    });
  };

  function payoutFor(req: FastifyRequest): PayoutRow {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const p = store.payout(id);
    if (!p) throw notFound("payout");
    const w = store.wallet(p.wallet)!;
    const token = req.headers[SANDBOX_TOKEN_HEADER];
    if (!tokenMatches(typeof token === "string" ? token : undefined, w.token_hash)) throw new HttpError(401, "unauthorized", "not your payout");
    return p;
  }
}

function payoutView(p: PayoutRow) {
  return {
    id: p.id,
    status: p.status,
    recipient: p.recipient,
    buyAmount: p.buy_amount,
    sellAmount: p.sell_amount,
    rateWad: p.rate_wad,
    referenceRateWad: p.reference_rate_wad,
    deviationBps: p.deviation_bps,
    quoteId: p.quote_id,
    swapTx: p.swap_tx,
    payTx: p.pay_tx,
    swapTxUrl: p.swap_tx ? `${SANDBOX_EXPLORER}/tx/${p.swap_tx}` : null,
    payTxUrl: p.pay_tx ? `${SANDBOX_EXPLORER}/tx/${p.pay_tx}` : null,
    tagCodes: JSON.parse(p.tag_codes) as string[],
    error: p.error,
    createdAt: p.created_at,
    paidAt: p.paid_at,
    receiptPath: `/receipt/${p.id}`,
  };
}

/** First line of an SDK/relay error, without stack or long hex blobs. */
export function shortError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg.split("\n")[0]!.replace(/0x[0-9a-fA-F]{80,}/g, "0x…").slice(0, 300);
}
