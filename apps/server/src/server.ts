// Entry point: pnpm --filter server dev (tsx watch) or node dist/server.js.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";
import { createPrisma } from "./db.js";
import { loadServerEnv } from "./env.js";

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

const close = async () => {
  await app.close();
  await prisma.$disconnect();
  process.exit(0);
};
process.once("SIGINT", close);
process.once("SIGTERM", close);

await app.listen({ host: env.host, port: env.port });
if (env.host !== "127.0.0.1" && env.host !== "localhost" && env.host !== "::1") {
  app.log.warn(`listening on ${env.host}: the API is reachable beyond this machine`);
}
