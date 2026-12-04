import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

/**
 * apps/server/prisma/dev.db as an absolute file: URL. Same file the Prisma CLI uses
 * (schema url "file:./dev.db" is relative to prisma/), from both src/ (tsx) and dist/.
 */
export const DEFAULT_DATABASE_URL = `file:${fileURLToPath(new URL("../prisma/dev.db", import.meta.url))}`;

/** DATABASE_URL (e.g. a throwaway demo database) overrides the default file. */
export function createPrisma(datasourceUrl: string = process.env["DATABASE_URL"] || DEFAULT_DATABASE_URL): PrismaClient {
  return new PrismaClient({ datasourceUrl });
}
