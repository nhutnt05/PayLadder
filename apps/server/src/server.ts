// Entry point: pnpm --filter server dev (tsx watch) or node dist/server.js.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { createPrisma } from "./db.js";
import { loadServerEnv } from "./env.js";
import { engineHandleFromEnv } from "./engine/wire.js";
import { createMainnetVerifier } from "./payments/verifier.js";
import { sandboxFromEnv } from "./sandbox/wire.js";

// Repo-root .env, from src/ and dist/ alike.
const rootEnv = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const env = loadServerEnv();
const prisma = createPrisma();

// Payout engine: ENGINE_MODE=real (default) | fake | off. A real engine without an agent session yet
// degrades to "off" and the API still serves (the dashboard shows why).
let app: FastifyInstance | undefined;
const engine = engineHandleFromEnv({
  prisma,
  baseDir: fileURLToPath(new URL("../../../", import.meta.url)),
  log: (m) => app?.log.info(m),
});

// Public sandbox (Celo Sepolia), behind its own flag; it fails alone.
const wiring = sandboxFromEnv(
  process.env,
  fileURLToPath(new URL("../../../", import.meta.url)),
  fileURLToPath(new URL("../prisma/sandbox.db", import.meta.url)),
);

app = await buildApp({
  prisma,
  adminPassword: env.adminPassword,
  ownerAddresses: env.ownerAddresses,
  localOpen: env.localOpen,
  extraSecrets: env.extraSecrets,
  webOrigin: env.webOrigin,
  engine,
  ...(wiring.sandbox ? { sandbox: wiring.sandbox } : {}),
  // Wallet payments: the browser tags them with this code; the server reads their receipts on mainnet.
  attributionCode: process.env["ATTRIBUTION_CODE"] || null,
  verifier: createMainnetVerifier(process.env["CELO_RPC_URL"] || undefined, process.env["ATTRIBUTION_CODE"] || null),
  logger: {
    level: "info",
    // Request logs carry headers only through these serializers: never the admin password.
    redact: ["req.headers.x-admin-password", "req.headers.authorization", "req.headers.x-sandbox-token"],
  },
});
const server = app;

const close = async () => {
  engine.scheduler?.stop();
  await server.close();
  await prisma.$disconnect();
  wiring.sandbox?.store.close();
  process.exit(0);
};
process.once("SIGINT", close);
process.once("SIGTERM", close);

await server.listen({ host: env.host, port: env.port });
if (engine.scheduler) {
  // First tick reconciles every EXECUTING obligation before anything new is sent.
  engine.scheduler.start();
  const f = engine.flags();
  server.log.info(`engine ${engine.kind}: ${!f.DRY_RUN && f.MAINNET_ARMED ? "ARMED" : "dry run"}`);
} else {
  server.log.warn(`engine off: ${engine.disabledReason ?? "not configured"}`);
}
server.log.info(wiring.sandbox ? `sandbox: on (Celo Sepolia, faucet ${wiring.sandbox.faucet.enabled ? "on" : "off"})` : `sandbox: off (${wiring.sandboxOff})`);
if (env.localOpen) server.log.info("console: opens without sign-in (API on this machine only; REQUIRE_SIGN_IN=true to change)");
if (env.host !== "127.0.0.1" && env.host !== "localhost" && env.host !== "::1") {
  server.log.warn(`listening on ${env.host}: the API is reachable beyond this machine`);
}
