// Append-only audit log (PL-AUD-01). appendAudit() is the ONLY writer: no route updates or deletes
// audit rows, and SQLite triggers (init migration) abort any UPDATE/DELETE that tries.
import type { AuditEvent, PrismaClient } from "@prisma/client";
import type { AuditActor } from "./domain.js";
import { requestContext } from "./requestContext.js";

/** Anything with the auditEvent delegate: the client or a $transaction client. */
export type AuditWriter = Pick<PrismaClient, "auditEvent">;

export interface AuditInput {
  actor: AuditActor;
  action: string;
  refType?: string;
  refId?: string | number;
  data?: unknown;
  txHash?: string;
  /** Defaults to true: nothing is a live transaction unless the caller says so. */
  dryRun?: boolean;
}

/** JSON with bigint as decimal strings (money is bigint everywhere). */
export function toJsonText(value: unknown): string {
  return JSON.stringify(value ?? {}, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function appendAudit(db: AuditWriter, e: AuditInput): Promise<AuditEvent> {
  // An owner action taken by a signed-in wallet records that wallet as `by`.
  const by = e.actor === "admin" ? requestContext.getStore()?.by : undefined;
  const data = by && (e.data === undefined || isPlainObject(e.data)) ? { ...(e.data ?? {}), by } : e.data;
  return db.auditEvent.create({
    data: {
      actor: e.actor,
      action: e.action,
      refType: e.refType ?? null,
      refId: e.refId === undefined ? null : String(e.refId),
      data: toJsonText(data),
      txHash: e.txHash ?? null,
      dryRun: e.dryRun ?? true,
    },
  });
}

// ---- Redaction (audit view and export) ------------------------------------------------------------

export const REDACTED = "[REDACTED]";

/** Normalised key names that hold credentials. claimToken is a credential (docs/01 §5). */
const SECRET_KEYS = new Set([
  "claimtoken",
  "xrfqclaim",
  "authorization",
  "apikey",
  "textileapikey",
  "privatekey",
  "sessionkey",
  "sessionprivatekey",
  "adminkey",
  "owneradminkey",
  "password",
  "adminpassword",
  "xadminpassword",
  "secret",
  "mnemonic",
]);

const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Deep copy with credential-named keys replaced and any known secret value scrubbed from strings.
 * `secrets` shorter than 8 characters are ignored (too likely to hit ordinary text).
 */
export function redact(value: unknown, secrets: readonly string[] = []): unknown {
  const live = secrets.filter((s) => s.length >= 8);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return live.reduce((s, sec) => s.split(sec).join(REDACTED), v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SECRET_KEYS.has(norm(k)) ? REDACTED : walk(x)]),
      );
    }
    return v;
  };
  return walk(value);
}

export interface AuditDto {
  id: number;
  ts: string;
  actor: string;
  action: string;
  refType: string | null;
  refId: string | null;
  data: unknown;
  txHash: string | null;
  dryRun: boolean;
}

/** The only shape audit rows leave the server in: data parsed and redacted. */
export function auditDto(row: AuditEvent, secrets: readonly string[]): AuditDto {
  let data: unknown;
  try {
    data = JSON.parse(row.data);
  } catch {
    data = { unparsable: true };
  }
  return {
    id: row.id,
    ts: row.ts.toISOString(),
    actor: row.actor,
    action: row.action,
    refType: row.refType,
    refId: row.refId,
    data: redact(data, secrets),
    txHash: row.txHash,
    dryRun: row.dryRun,
  };
}
