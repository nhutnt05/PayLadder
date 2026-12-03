// Entry point: pnpm --filter server dev (tsx watch) or node dist/server.js.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { createPrisma } from "./db.js";
import { loadServerEnv } from "./env.js";
import { createEngineFromEnv } from "./engine/wire.js";
import { Scheduler } from "./engine/scheduler.js";

// Repo-root .env, from src/ and dist/ alike.
const rootEnv = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const env = loadServerEnv();
const prisma = createPrisma();
const app = await buildApp({
  prisma,
  adminPassword: env.adminPassword,
  extraSecrets: env.extraSecrets,
  webOrigin: env.webOrigin,
  logger: {
    level: "info",
    // Request logs carry headers only through these serializers: never the admin password.
    redact: ["req.headers.x-admin-password", "req.headers.authorization"],
  },
});

// Payout engine. Off with ENGINE_ENABLED=false; also off (API still serves) when no agent session or
// chain config is available yet, e.g. before grant-session has run.
let scheduler: Scheduler | undefined;
if (process.env["ENGINE_ENABLED"] !== "false") {
  try {
    const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
    const engine = createEngineFromEnv({ prisma, baseDir: repoRoot, log: (m) => app.log.info(m) });
    scheduler = new Scheduler(engine, prisma, { log: (m) => app.log.info(`engine: ${m}`) });
  } catch (e) {
    app.log.warn(`engine disabled: ${(e as Error).message}`);
  }
}

const close = async () => {
  scheduler?.stop();
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
};
process.once("SIGINT", close);
process.once("SIGTERM", close);

await app.listen({ host: env.host, port: env.port });
// First tick reconciles every EXECUTING obligation before anything new is sent.
scheduler?.start();
if (env.host !== "127.0.0.1" && env.host !== "localhost" && env.host !== "::1") {
  app.log.warn(`listening on ${env.host}: the API is reachable beyond this machine`);
}
