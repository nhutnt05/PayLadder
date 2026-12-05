// Each test file gets its own SQLite file built from the committed migrations (triggers included),
// so tests exercise exactly the schema `prisma migrate deploy` creates.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import type { EngineHandle } from "../src/engine/handle.js";
import type { PaymentVerifier } from "../src/payments/verifier.js";
import type { SandboxDeps } from "../src/sandbox/routes.js";

export const ADMIN_PASSWORD = "test-admin-password-123";
export const TEXTILE_KEY = "tx_live_secret_key_for_tests";
export const AUTH = { "x-admin-password": ADMIN_PASSWORD };
export const NOW = new Date("2026-12-02T09:00:00Z");

const migrationsDir = fileURLToPath(new URL("../prisma/migrations", import.meta.url));

export interface TestCtx {
  app: FastifyInstance;
  prisma: PrismaClient;
  close: () => Promise<void>;
}

export async function makeApp(
  opts: {
    engine?: (prisma: PrismaClient) => EngineHandle;
    now?: () => Date;
    ownerAddresses?: string[];
    localOpen?: boolean;
    sandbox?: SandboxDeps;
    verifier?: PaymentVerifier;
    attributionCode?: string;
  } = {},
): Promise<TestCtx> {
  const file = join(tmpdir(), `payladder-test-${randomUUID()}.db`);
  const db = new DatabaseSync(file);
  for (const dir of readdirSync(migrationsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    db.exec(readFileSync(join(migrationsDir, dir, "migration.sql"), "utf8"));
  }
  db.close();

  const prisma = new PrismaClient({ datasourceUrl: `file:${file}` });
  const app = await buildApp({
    prisma,
    adminPassword: ADMIN_PASSWORD,
    extraSecrets: [TEXTILE_KEY],
    ...(opts.ownerAddresses ? { ownerAddresses: opts.ownerAddresses } : {}),
    ...(opts.localOpen ? { localOpen: true } : {}),
    now: opts.now ?? (() => NOW),
    ...(opts.engine ? { engine: opts.engine(prisma) } : {}),
    ...(opts.sandbox ? { sandbox: opts.sandbox } : {}),
    ...(opts.verifier ? { verifier: opts.verifier } : {}),
    ...(opts.attributionCode ? { attributionCode: opts.attributionCode } : {}),
  });
  return {
    app,
    prisma,
    close: async () => {
      await app.close();
      await prisma.$disconnect();
      rmSync(file, { force: true });
    },
  };
}

export const VALID_RECIPIENT = {
  name: "Tunde",
  country: "NG",
  // EIP-55 checksummed (viem getAddress of 0x52908400098527886e0f7030069857d2e4169ee7).
  address: "0x52908400098527886E0F7030069857D2E4169EE7",
  token: "cNGN",
  external: true,
  consentToBeNamed: true,
};

export async function createRecipient(app: FastifyInstance, over: Record<string, unknown> = {}) {
  const res = await app.inject({ method: "POST", url: "/api/v1/recipients", headers: AUTH, payload: { ...VALID_RECIPIENT, ...over } });
  if (res.statusCode !== 201) throw new Error(`createRecipient ${res.statusCode}: ${res.body}`);
  return res.json() as { id: number; address: string; token: string };
}
