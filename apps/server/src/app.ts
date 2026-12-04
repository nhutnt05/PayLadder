// Fastify app factory. No listen() here: tests use app.inject(), server.ts binds the port.
import cors from "@fastify/cors";
import type { PrismaClient } from "@prisma/client";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ADMIN_HEADER, passwordMatches } from "./auth.js";
import { installErrorHandler } from "./errors.js";
import { loadSafetyFlags } from "@payladder/chain";
import type { EngineHandle } from "./engine/handle.js";
import { auditRoutes } from "./routes/audit.js";
import { authRoutes } from "./routes/auth.js";
import { engineRoutes } from "./routes/engine.js";
import { obligationRoutes } from "./routes/obligations.js";
import { recipientRoutes } from "./routes/recipients.js";
import { settingsRoutes } from "./routes/settings.js";
import { bearerToken, WalletAuth } from "./walletAuth.js";

export const API_PREFIX = "/api/v1";

export interface AppDeps {
  prisma: PrismaClient;
  /** Values scrubbed from audit output wherever they appear (admin password, Textile key). */
  secrets: readonly string[];
  now: () => Date;
  engine: EngineHandle;
}

export interface BuildAppOptions {
  prisma: PrismaClient;
  adminPassword: string;
  /** Wallets allowed to sign in to the web console (OWNER_ADDRESSES). Empty: wallet sign-in off. */
  ownerAddresses?: readonly string[];
  /** Extra secret values to scrub from audit output. */
  extraSecrets?: readonly string[];
  webOrigin?: string;
  now?: () => Date;
  /** Payout engine view for /status, /approvals, /engine/tick. Default: off. */
  engine?: EngineHandle;
  logger?: FastifyServerOptions["logger"];
}

export interface RouteEntry {
  method: string;
  url: string;
}

declare module "fastify" {
  interface FastifyInstance {
    /** Every route registered, for the append-only test. */
    routeTable: RouteEntry[];
    /** Owner wallet sign-in (SIWE) state. */
    walletAuth: WalletAuth;
  }
}

export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false });
  const routeTable: RouteEntry[] = [];
  app.decorate("routeTable", routeTable);
  app.addHook("onRoute", (r) => {
    for (const m of [r.method].flat()) routeTable.push({ method: m, url: r.url });
  });

  installErrorHandler(app);
  const now = opts.now ?? (() => new Date());
  const webOrigin = opts.webOrigin ?? "http://localhost:3000";
  const walletAuth = new WalletAuth({ owners: opts.ownerAddresses ?? [], webOrigin, now });
  app.decorate("walletAuth", walletAuth);

  await app.register(cors, {
    origin: webOrigin,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["content-type", "authorization", ADMIN_HEADER],
  });

  // Auth: everything except GET /health, the two sign-in steps and CORS preflights needs either an owner
  // wallet session (web console, "Authorization: Bearer <token>") or the admin password header (scripts).
  const PUBLIC = new Set(["/health", `${API_PREFIX}/auth/challenge`, `${API_PREFIX}/auth/verify`]);
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS") return;
    const path = req.url.split("?")[0]!;
    if (PUBLIC.has(path) && (path === "/health" || req.method === "POST")) return;
    if (walletAuth.session(bearerToken(req.headers.authorization))) return;
    if (!passwordMatches(req.headers[ADMIN_HEADER], opts.adminPassword)) {
      return reply.code(401).send({ error: { code: "unauthorized", message: `sign in with an owner wallet, or send the ${ADMIN_HEADER} header` } });
    }
  });

  app.get("/health", async () => ({ ok: true }));

  const deps: AppDeps = {
    prisma: opts.prisma,
    secrets: [opts.adminPassword, ...(opts.extraSecrets ?? [])],
    now,
    engine: opts.engine ?? { kind: "off", disabledReason: "not started", flags: () => loadSafetyFlags() },
  };
  await app.register(
    async (api) => {
      await api.register(authRoutes(deps, walletAuth));
      await api.register(recipientRoutes(deps));
      await api.register(obligationRoutes(deps));
      await api.register(auditRoutes(deps));
      await api.register(settingsRoutes(deps));
      await api.register(engineRoutes(deps));
    },
    { prefix: API_PREFIX },
  );

  await app.ready();
  return app;
}
