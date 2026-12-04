// Owner wallet sign-in for the web console (see walletAuth.ts):
//   GET  /auth/mode                           -> { localOpen, wallet }  (public: how the console gets in)
//   POST /auth/challenge { address }          -> { nonce, message, expiresAt }   (public)
//   POST /auth/verify    { nonce, signature } -> { token, address, expiresAt }   (public)
//   GET  /auth/me                             -> { address, expiresAt } | { address: null } for the password header
//   POST /auth/logout                         -> 204
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { appendAudit } from "../audit.js";
import { HttpError } from "../errors.js";
import { bearerToken, WalletAuthError, type WalletAuth } from "../walletAuth.js";

const STATUS: Record<WalletAuthError["code"], number> = {
  not_configured: 503,
  invalid_address: 400,
  not_owner: 403,
  unknown_challenge: 401,
  expired_challenge: 401,
  bad_signature: 401,
};

const toHttp = (e: unknown) => (e instanceof WalletAuthError ? new HttpError(STATUS[e.code], e.code, e.message) : e);

export const authRoutes =
  ({ prisma }: AppDeps, auth: WalletAuth, localOpen = false): FastifyPluginAsync =>
  async (app) => {
    app.get("/auth/mode", async () => ({ localOpen, wallet: auth.enabled }));

    app.post("/auth/challenge", async (req) => {
      const { address } = z.object({ address: z.string().min(1).max(64) }).parse(req.body);
      try {
        return auth.challenge(address);
      } catch (e) {
        throw toHttp(e);
      }
    });

    app.post("/auth/verify", async (req) => {
      const { nonce, signature } = z.object({ nonce: z.string().min(8).max(128), signature: z.string().min(4).max(2000) }).parse(req.body);
      try {
        const s = await auth.verify(nonce, signature);
        await appendAudit(prisma, { actor: "admin", action: "OWNER_SIGNED_IN", data: { address: s.address, method: "siwe" } });
        return s;
      } catch (e) {
        throw toHttp(e);
      }
    });

    app.get("/auth/me", async (req) => {
      const s = auth.session(bearerToken(req.headers.authorization));
      return s ? { address: s.address, expiresAt: s.expiresAt } : { address: null, expiresAt: null };
    });

    app.post("/auth/logout", async (req, reply) => {
      auth.signOut(bearerToken(req.headers.authorization));
      return reply.code(204).send();
    });
  };
