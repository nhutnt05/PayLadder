// Fastify app factory. No listen() here: tests use app.inject(), server.ts binds the port.
import cors from "@fastify/cors";
import { requestContext } from "./requestContext.js";
import type { PrismaClient } from "@prisma/client";
import Fastify, { type FastifyInstance, type FastifyServerOptions } from "fastify";
import { ADMIN_HEADER, passwordMatches } from "./auth.js";
import { installErrorHandler } from "./errors.js";
import { LOCAL_HEADER, localRequestAllowed, webOrigins } from "./localAccess.js";
import { loadSafetyFlags } from "@payladder/chain";
import type { EngineHandle } from "./engine/handle.js";
import { auditRoutes } from "./routes/audit.js";
import { authRoutes } from "./routes/auth.js";
import { engineRoutes } from "./routes/engine.js";
import { obligationRoutes } from "./routes/obligations.js";
import { recipientRoutes } from "./routes/recipients.js";
import { insightRoutes } from "./routes/insights.js";
import { paymentRoutes } from "./routes/payments.js";
import { settingsRoutes } from "./routes/settings.js";
import { transactionRoutes } from "./routes/transactions.js";
import type { PaymentVerifier } from "./payments/verifier.js";
import { SANDBOX_TOKEN_HEADER, sandboxRoutes, type SandboxDeps } from "./sandbox/routes.js";
import { bearerToken, WalletAuth } from "./walletAuth.js";

export const API_PREFIX = "/api/v1";

export interface AppDeps {
  prisma: PrismaClient;
  /** Values scrubbed from audit output wherever they appear (admin password, Textile key). */
  secrets: readonly string[];
  now: () => Date;
  engine: EngineHandle;
  /** Hackathon ERC-8021 code (celo_…). Public: the browser appends it to wallet payments it signs. */
  attributionCode: string | null;
  /** Reads wallet-payment receipts on Celo mainnet. Absent: /payments/:id/verify answers 503. */
  verifier?: PaymentVerifier;
}

export interface BuildAppOptions {
  prisma: PrismaClient;
  adminPassword: string;
  /** Wallets allowed to sign in to the web console (OWNER_ADDRESSES). Empty: wallet sign-in off. */
  ownerAddresses?: readonly string[];
  /**
   * Local console mode: the API listens on loopback only, so the console needs no sign-in. Requests must
   * still pass localRequestAllowed() (custom header, same origin, loopback Host and peer). Default false.
   */
  localOpen?: boolean;
  /** Extra secret values to scrub from audit output. */
  extraSecrets?: readonly string[];
  webOrigin?: string;
  now?: () => Date;
  /** Payout engine view for /status, /approvals, /engine/tick. Default: off. */
  engine?: EngineHandle;
  logger?: FastifyServerOptions["logger"];
  /** Public sandbox (Celo Sepolia). Absent: FEATURE_SANDBOX off or not deployed; its routes 404. */
  sandbox?: SandboxDeps;
  attributionCode?: string | null;
  verifier?: PaymentVerifier;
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
    origin: webOrigins(webOrigin),
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["content-type", "authorization", ADMIN_HEADER, LOCAL_HEADER, SANDBOX_TOKEN_HEADER],
  });

  // Auth: everything except GET /health, GET /auth/mode, the two sign-in steps and CORS preflights needs
  // one of: a local-console request (localOpen only), an owner wallet session ("Authorization: Bearer"),
  // or the admin password header (scripts).
  const localOpen = opts.localOpen ?? false;
  const PUBLIC_GET = new Set(["/health", `${API_PREFIX}/auth/mode`]);
  const PUBLIC_POST = new Set([`${API_PREFIX}/auth/challenge`, `${API_PREFIX}/auth/verify`]);
  // The public sandbox carries its own rules (visitor token, rate limits) and never reaches owner data.
  const PUBLIC_PREFIXES = [`${API_PREFIX}/sandbox/`];
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "OPTIONS") return;
    const path = req.url.split("?")[0]!;
    // No dot segments or encoded dots: the public prefix must be the real path, not a way around auth.
    if (PUBLIC_PREFIXES.some((p) => path.startsWith(p)) && !/\/\.|%2e|%2f|%5c|\\/i.test(path)) return;
    if ((req.method === "GET" && PUBLIC_GET.has(path)) || (req.method === "POST" && PUBLIC_POST.has(path))) return;
    if (localOpen && localRequestAllowed(req, webOrigin)) return;
    if (walletAuth.session(bearerToken(req.headers.authorization))) return;
    if (!passwordMatches(req.headers[ADMIN_HEADER], opts.adminPassword)) {
      return reply.code(401).send({ error: { code: "unauthorized", message: `sign in with an owner wallet, or send the ${ADMIN_HEADER} header` } });
    }
  });

  // Runs after the auth hook: the rest of the request (routes, appendAudit) sees the signed-in wallet.
  app.addHook("onRequest", (req, _reply, done) => {
    const s = walletAuth.session(bearerToken(req.headers.authorization));
    if (s) requestContext.run({ by: s.address }, done);
    else done();
  });

  app.get("/health", async () => ({ ok: true }));

  const deps: AppDeps = {
    prisma: opts.prisma,
    secrets: [opts.adminPassword, ...(opts.extraSecrets ?? [])],
    now,
    engine: opts.engine ?? { kind: "off", disabledReason: "not started", flags: () => loadSafetyFlags() },
    attributionCode: opts.attributionCode ?? null,
    ...(opts.verifier ? { verifier: opts.verifier } : {}),
  };
  await app.register(
    async (api) => {
      await api.register(authRoutes(deps, walletAuth, localOpen));
      await api.register(recipientRoutes(deps));
      await api.register(obligationRoutes(deps));
      await api.register(auditRoutes(deps));
      await api.register(settingsRoutes(deps));
      await api.register(engineRoutes(deps));
      await api.register(paymentRoutes(deps));
      await api.register(transactionRoutes(deps));
      await api.register(insightRoutes(deps));
      if (opts.sandbox) await api.register(sandboxRoutes(opts.sandbox));
      // Sandbox off: say so (200) instead of a 404, so the wizard can explain it.
      else api.get("/sandbox/config", async () => ({ enabled: false }));
    },
    { prefix: API_PREFIX },
  );

  await app.ready();
  return app;
}
