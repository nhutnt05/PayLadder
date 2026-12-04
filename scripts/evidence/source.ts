// Inputs shared by gen-evidence.ts and the recipient-feedback scripts: the audit-log export (from the running
// server or a saved file) and the owner scripts' evidence files. Read-only.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AuditExport, EvidenceFile } from "./build.js";

/** GET /api/v1/audit/export with the admin password from .env, or a saved export file. */
export async function loadAuditExport(o: { exportFile?: string | undefined; api?: string | undefined }): Promise<AuditExport> {
  if (o.exportFile) return JSON.parse(readFileSync(o.exportFile, "utf8")) as AuditExport;
  const host = process.env["SERVER_HOST"] || "127.0.0.1";
  const port = process.env["SERVER_PORT"] || "8787";
  const api = (o.api ?? `http://${host}:${port}`).replace(/\/$/, "");
  const password = process.env["ADMIN_PASSWORD"];
  if (!password) throw new Error("ADMIN_PASSWORD is not set in .env (needed for GET /api/v1/audit/export)");
  const res = await fetch(`${api}/api/v1/audit/export`, { headers: { "x-admin-password": password } });
  if (!res.ok) throw new Error(`GET ${api}/api/v1/audit/export: HTTP ${res.status}`);
  return (await res.json()) as AuditExport;
}

/** docs/evidence/*.json (top level only). */
export function loadEvidenceFiles(dir: string): EvidenceFile[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((n) => n.endsWith(".json"))
        .map((name) => ({ name, json: JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown }))
    : [];
}
