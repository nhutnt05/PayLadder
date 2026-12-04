// Server configuration. Secrets come from .env (docs/01 §7) and are never echoed in errors.
import { z } from "zod";
import { parseOwners } from "./walletAuth.js";

export class ServerEnvError extends Error {
  override name = "ServerEnvError";
}

export interface ServerEnv {
  adminPassword: string;
  /** Wallets that may sign in to the web console (SIWE). Empty: wallet sign-in off. */
  ownerAddresses: string[];
  host: string;
  port: number;
  /** Origin allowed by CORS (apps/web dev server). */
  webOrigin: string;
  /** Extra secret values to scrub from audit exports (e.g. TEXTILE_API_KEY). */
  extraSecrets: string[];
}

export const MIN_ADMIN_PASSWORD_LENGTH = 12;

const schema = z.object({
  ADMIN_PASSWORD: z.string().min(MIN_ADMIN_PASSWORD_LENGTH),
  // Loopback by default: the API holds the payout controls and must not face the network.
  SERVER_HOST: z.string().min(1).default("127.0.0.1"),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  WEB_ORIGIN: z.url().default("http://localhost:3000"),
  TEXTILE_API_KEY: z.string().optional(),
  OWNER_ADDRESSES: z.string().optional(),
});

export function loadServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  // Empty strings mean "unset", as in .env.example.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== ""));
  const r = schema.safeParse(cleaned);
  if (!r.success) {
    const names = [...new Set(r.error.issues.map((i) => String(i.path[0])))];
    const hint = names.includes("ADMIN_PASSWORD") ? ` (ADMIN_PASSWORD needs at least ${MIN_ADMIN_PASSWORD_LENGTH} characters)` : "";
    throw new ServerEnvError(`invalid or missing: ${names.join(", ")}${hint}`);
  }
  const e = r.data;
  let ownerAddresses: string[];
  try {
    ownerAddresses = parseOwners(e.OWNER_ADDRESSES);
  } catch (err) {
    throw new ServerEnvError((err as Error).message);
  }
  return {
    adminPassword: e.ADMIN_PASSWORD,
    ownerAddresses,
    host: e.SERVER_HOST,
    port: e.SERVER_PORT,
    webOrigin: e.WEB_ORIGIN,
    extraSecrets: e.TEXTILE_API_KEY ? [e.TEXTILE_API_KEY] : [],
  };
}
