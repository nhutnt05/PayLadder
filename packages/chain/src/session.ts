// Agent session persistence (PL-WAL-03, F7).
// The session is stored in two halves, per https://docs.altana.network/sdk/grant-session:
//   - .session/agent.session.json: serializeSession() output (no secret) inside our envelope;
//   - .session/agent.key:          the session private key, file mode 600, never logged.
// Never JSON.stringify a Session: it would write the private key (docs, same page).
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  deserializeSession,
  signerFromPrivateKey,
  type SerializedSession,
  type Session,
} from "@altananetwork/sdk";
import { generatePrivateKey } from "viem/accounts";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { z } from "zod";
import { ALTANA_NETWORKS, type PayladderNetwork } from "./network.js";

export const DEFAULT_SESSION_JSON_PATH = ".session/agent.session.json";
export const DEFAULT_SESSION_KEY_PATH = ".session/agent.key";

/** What grant-session.ts writes. `session` is exactly serializeSession()'s output. */
export interface SessionEnvelope {
  version: 1;
  network: PayladderNetwork;
  chainId: number;
  walletAddress: Address;
  keyId: Hex;
  transactionHash?: Hex;
  grantedAt: string;
  session: SerializedSession;
}

const hex = (bytes?: number) =>
  z.string().regex(bytes === undefined ? /^0x[0-9a-fA-F]*$/ : new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`));
const address = z.string().refine((v) => isAddress(v, { strict: false }), "invalid address");

const envelopeSchema = z.object({
  version: z.literal(1),
  network: z.enum(["mainnet", "sepolia"]),
  chainId: z.number().int(),
  walletAddress: address,
  keyId: hex(32),
  transactionHash: hex(32).optional(),
  grantedAt: z.string(),
  session: z.looseObject({
    walletAddress: address,
    publicKey: hex(),
    permissions: z.looseObject({}),
    expiry: z.number().int().positive(),
  }),
});

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/;

export class SessionLoadError extends Error {
  override name = "SessionLoadError";
}

/** Validates a parsed envelope. `label` names the source in errors (a path or a variable name), never its contents. */
export function parseSessionEnvelope(raw: unknown, label: string): SessionEnvelope {
  const parsed = envelopeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SessionLoadError(`Session in ${label} has the wrong shape (${parsed.error.issues.map((i) => i.path.join(".")).join(", ")})`);
  }
  const env = parsed.data as unknown as SessionEnvelope;
  if (env.chainId !== ALTANA_NETWORKS[env.network].chainId) {
    throw new SessionLoadError(`Session in ${label}: chainId ${env.chainId} does not match network ${env.network}`);
  }
  return env;
}

/** Reads and validates the session envelope. Needs no key (revoke uses only the public key). */
export function readSessionEnvelope(jsonPath: string = DEFAULT_SESSION_JSON_PATH): SessionEnvelope {
  if (!existsSync(jsonPath)) throw new SessionLoadError(`Session file not found: ${jsonPath}`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(jsonPath, "utf8"));
  } catch {
    throw new SessionLoadError(`Session file is not valid JSON: ${jsonPath}`);
  }
  return parseSessionEnvelope(raw, jsonPath);
}

/** Reads the session private key. The error never contains file contents. */
export function readSessionKey(keyPath: string = DEFAULT_SESSION_KEY_PATH): Hex {
  if (!existsSync(keyPath)) throw new SessionLoadError(`Session key file not found: ${keyPath}`);
  const key = readFileSync(keyPath, "utf8").trim();
  if (!PRIVATE_KEY.test(key)) throw new SessionLoadError(`Session key file is malformed: ${keyPath}`);
  return key as Hex;
}

export interface LoadAgentSessionOptions {
  jsonPath?: string;
  keyPath?: string;
  /** Refuse a session for another wallet (e.g. ALTANA_WALLET_ADDRESS). */
  expectedWallet?: Address;
  /** Refuse a session granted on another network. Default "mainnet". */
  expectedNetwork?: PayladderNetwork;
  /** Seconds since epoch; injectable for tests. */
  nowSeconds?: number;
}

export interface LoadedAgentSession {
  session: Session;
  envelope: SessionEnvelope;
}

/**
 * Restores the agent session for the server: deserializeSession(json, signerFromPrivateKey(key)).
 * Docs: https://docs.altana.network/sdk/grant-session (serializeSession / deserializeSession).
 * Throws SessionLoadError, so the server refuses to start, when the file or key is missing or
 * malformed, the key does not match the session's public key, the wallet or network is wrong,
 * or the session has expired.
 */
export function loadAgentSession(opts: LoadAgentSessionOptions = {}): LoadedAgentSession {
  const envelope = readSessionEnvelope(opts.jsonPath ?? DEFAULT_SESSION_JSON_PATH);
  const key = readSessionKey(opts.keyPath ?? DEFAULT_SESSION_KEY_PATH);
  return restoreAgentSession(envelope, key, opts);
}

/**
 * Hosted servers keep the session in two secret environment variables instead of files:
 *   AGENT_SESSION_JSON_B64: base64 of the whole .session/agent.session.json (public data: no key inside);
 *   AGENT_SESSION_KEY:      the session private key (the content of .session/agent.key). Secret.
 * Set them in the host's secret store (e.g. Render environment), never in git.
 */
export const SESSION_SECRET_VARS = { json: "AGENT_SESSION_JSON_B64", key: "AGENT_SESSION_KEY" } as const;

/** True when either session variable is set: the caller must then use loadAgentSessionFromSecrets. */
export function hasSessionSecrets(source: Record<string, string | undefined>): boolean {
  return Boolean(source[SESSION_SECRET_VARS.json] || source[SESSION_SECRET_VARS.key]);
}

/** loadAgentSession from AGENT_SESSION_JSON_B64 + AGENT_SESSION_KEY. Errors name the variable, never its value. */
export function loadAgentSessionFromSecrets(
  source: Record<string, string | undefined>,
  opts: Omit<LoadAgentSessionOptions, "jsonPath" | "keyPath"> = {},
): LoadedAgentSession {
  const b64 = source[SESSION_SECRET_VARS.json]?.trim();
  const key = source[SESSION_SECRET_VARS.key]?.trim();
  if (!b64) throw new SessionLoadError(`${SESSION_SECRET_VARS.json} is not set (the agent session is incomplete)`);
  if (!key) throw new SessionLoadError(`${SESSION_SECRET_VARS.key} is not set (the agent session is incomplete)`);
  if (!PRIVATE_KEY.test(key)) throw new SessionLoadError(`${SESSION_SECRET_VARS.key} is not a 32-byte hex key`);
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  } catch {
    throw new SessionLoadError(`${SESSION_SECRET_VARS.json} is not base64-encoded JSON`);
  }
  return restoreAgentSession(parseSessionEnvelope(raw, SESSION_SECRET_VARS.json), key as Hex, opts);
}

/** The checks shared by both sources: network, wallet, expiry, and key ↔ public key. */
export function restoreAgentSession(envelope: SessionEnvelope, key: Hex, opts: LoadAgentSessionOptions = {}): LoadedAgentSession {
  const expectedNetwork = opts.expectedNetwork ?? "mainnet";
  if (envelope.network !== expectedNetwork) {
    throw new SessionLoadError(`Session was granted on ${envelope.network}, expected ${expectedNetwork}`);
  }
  if (opts.expectedWallet && getAddress(envelope.session.walletAddress) !== getAddress(opts.expectedWallet)) {
    throw new SessionLoadError(
      `Session is for wallet ${envelope.session.walletAddress}, expected ${opts.expectedWallet}`,
    );
  }
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (envelope.session.expiry <= now) {
    throw new SessionLoadError(`Session expired at ${new Date(envelope.session.expiry * 1000).toISOString()}`);
  }

  let session: Session;
  try {
    // deserializeSession refuses a signer that does not match the stored publicKey.
    session = deserializeSession(envelope.session, signerFromPrivateKey(key));
  } catch {
    throw new SessionLoadError("Session key does not match the session's public key");
  }
  return { session, envelope };
}

/** A fresh secp256k1 session private key (viem generatePrivateKey, as in the grant-session docs). */
export function newSessionPrivateKey(): Hex {
  return generatePrivateKey();
}

/** Writes the session key with mode 600. Never overwrites: a lost key makes a live grant unusable. */
export function writeSessionKeyFile(keyPath: string, key: Hex): void {
  if (!PRIVATE_KEY.test(key)) throw new Error("writeSessionKeyFile: malformed key");
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  writeFileSync(keyPath, `${key}\n`, { mode: 0o600, flag: "wx" });
  chmodSync(keyPath, 0o600); // no-op on Windows; see scripts/owner/README.md
}

/** Writes the envelope. Never overwrites an existing session file. */
export function writeSessionEnvelope(jsonPath: string, envelope: SessionEnvelope): void {
  envelopeSchema.parse(envelope);
  mkdirSync(dirname(jsonPath), { recursive: true, mode: 0o700 });
  writeFileSync(jsonPath, `${JSON.stringify(envelope, null, 2)}\n`, { flag: "wx" });
}
