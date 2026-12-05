// Shared plumbing for owner scripts. Runs on the OWNER machine only (PL-WAL-01, PL-WAL-03).
// The admin key comes from .env.owner and is never printed, logged or put in process.env.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { z } from "zod";
import {
  ALTANA_NETWORKS,
  ATTRIBUTION_CODE_PATTERN,
  createPayladderAltanaClient,
  loadSafetyFlags,
  signerFromPrivateKey,
  type AltanaClient,
  type PayladderNetwork,
  type SafetyFlags,
} from "@payladder/chain";

export const OWNER_ENV_PATH = ".env.owner";

const ownerEnvSchema = z.object({
  OWNER_ADMIN_KEY: z.string({ error: "is required" }).regex(/^0x[0-9a-fA-F]{64}$/, {
    error: "must be a 0x-prefixed 32-byte hex private key",
  }),
  ATTRIBUTION_CODE: z.string({ error: "is required" }).regex(ATTRIBUTION_CODE_PATTERN, {
    error: "must be 1-32 chars of lowercase letters, digits or underscores",
  }),
  ALTANA_WALLET_ADDRESS: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/, { error: "must be an address" })
    .optional(),
  CELO_RPC_URL: z.url({ protocol: /^https?$/, error: "must be an http(s) URL" }).optional(),
});

export interface OwnerEnv {
  OWNER_ADMIN_KEY: `0x${string}`;
  ATTRIBUTION_CODE: string;
  ALTANA_WALLET_ADDRESS?: `0x${string}`;
  CELO_RPC_URL?: string;
  flags: SafetyFlags;
}

/**
 * Parses .env.owner text. Errors name the variable, never its value.
 * `overrides` = DRY_RUN / MAINNET_ARMED from the command's own environment: they win over the file for
 * that one run, so arming never needs an edit to .env.owner. Only those two names are taken.
 */
export function parseOwnerEnv(text: string, overrides: Record<string, string | undefined> = {}): OwnerEnv {
  const raw = Object.fromEntries(Object.entries(parseEnv(text)).filter(([, v]) => v !== ""));
  for (const k of ["DRY_RUN", "MAINNET_ARMED"] as const) {
    const v = overrides[k];
    if (v !== undefined && v !== "") raw[k] = v;
  }
  const parsed = ownerEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `Invalid ${OWNER_ENV_PATH}: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
    );
  }
  const d = parsed.data;
  return {
    OWNER_ADMIN_KEY: d.OWNER_ADMIN_KEY as `0x${string}`,
    ATTRIBUTION_CODE: d.ATTRIBUTION_CODE,
    ...(d.ALTANA_WALLET_ADDRESS ? { ALTANA_WALLET_ADDRESS: d.ALTANA_WALLET_ADDRESS as `0x${string}` } : {}),
    ...(d.CELO_RPC_URL ? { CELO_RPC_URL: d.CELO_RPC_URL } : {}),
    flags: loadSafetyFlags(raw),
  };
}

/** Loads .env.owner. Refuses if the admin key has leaked into the agent's .env. */
export function loadOwnerEnv(path = OWNER_ENV_PATH): OwnerEnv {
  if (existsSync(".env") && /^\s*OWNER_ADMIN_KEY\s*=/m.test(readFileSync(".env", "utf8"))) {
    throw new Error("OWNER_ADMIN_KEY found in .env. Remove it: the admin key belongs only in .env.owner.");
  }
  if (!existsSync(path)) {
    throw new Error(`${path} not found. Copy .env.owner.example to ${path} and fill it in (owner machine only).`);
  }
  return parseOwnerEnv(readFileSync(path, "utf8"), { DRY_RUN: process.env["DRY_RUN"], MAINNET_ARMED: process.env["MAINNET_ARMED"] });
}

export interface OwnerContext {
  env: OwnerEnv;
  network: PayladderNetwork;
  client: AltanaClient;
  signer: ReturnType<typeof signerFromPrivateKey>;
  wallet: { address: `0x${string}` };
}

/**
 * Builds the client and loads the owner's wallet. createWallet is counterfactual: it registers the
 * address with the relay and sends no transaction; the address is fixed by the admin key, so
 * calling it again loads the same wallet. Docs: https://docs.altana.network/getting-started/private-key,
 * https://docs.altana.network/sdk/create-wallet ("isn't a smart account onchain until the first execute").
 */
export async function ownerContext(network: PayladderNetwork, env = loadOwnerEnv()): Promise<OwnerContext> {
  const client = createPayladderAltanaClient({ ATTRIBUTION_CODE: env.ATTRIBUTION_CODE }, network);
  const signer = signerFromPrivateKey(env.OWNER_ADMIN_KEY);
  const created = await client.createWallet({ signer });
  const wallet = { address: created.address };
  if (env.ALTANA_WALLET_ADDRESS && env.ALTANA_WALLET_ADDRESS.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new Error(
      `Admin key opens wallet ${wallet.address}, but ALTANA_WALLET_ADDRESS is ${env.ALTANA_WALLET_ADDRESS}. ` +
        "Wrong key or stale address.",
    );
  }
  return { env, network, client, signer, wallet };
}

export const DEFAULT_EXPIRY = "2026-12-31T00:00:00Z";

/** ISO-8601 UTC timestamp -> unix seconds. Must be at least 1 hour in the future. */
export function parseExpiry(iso: string, nowMs = Date.now()): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/.test(iso)) {
    throw new Error(`expiry must be an ISO UTC timestamp like ${DEFAULT_EXPIRY}`);
  }
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`invalid expiry ${iso}`);
  if (ms < nowMs + 3_600_000) throw new Error(`expiry ${iso} is less than 1 hour from now`);
  return Math.floor(ms / 1000);
}

export function chainLabel(network: PayladderNetwork): string {
  const cfg = ALTANA_NETWORKS[network];
  return `${cfg.chain.name} (${cfg.chainId})`;
}

/**
 * One owner transaction as evidence for scripts/gen-evidence.ts: docs/evidence/<stamp>-<kind>-<network>.json.
 * Holds only public data (tx hash, key id, tag result); never a key.
 */
export function saveTxEvidence(
  kind: "grant" | "revoke",
  network: PayladderNetwork,
  data: { wallet: string; keyId: string; tx: string; celoscan: string; tagVerified: boolean; codes: readonly string[] },
): string {
  const dir = join("docs", "evidence");
  mkdirSync(dir, { recursive: true });
  const at = new Date().toISOString();
  const file = join(dir, `${at.replace(/[:.]/g, "-")}-${kind}-${network}.json`);
  writeFileSync(file, `${JSON.stringify({ kind, at, network, ...data }, null, 2)}\n`);
  return file;
}
