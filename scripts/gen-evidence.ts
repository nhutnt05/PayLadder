// Writes docs/EVIDENCE.md (D3-C1): every mainnet transaction we originated, with Celoscan link,
// tagVerified and codes, plus totals. Exits 1 and writes nothing if any row is not tag-verified.
//   pnpm tsx scripts/gen-evidence.ts                          # from the running server (ADMIN_PASSWORD in .env)
//   pnpm tsx scripts/gen-evidence.ts --export audit.json      # from a saved GET /api/v1/audit/export
//   pnpm tsx scripts/gen-evidence.ts --allow-untagged grant,revoke   # Q-TAG-5: owner txs carry no code
// Every row is re-checked on Celo mainnet with verifyTag (tx exists, carries our code) unless --no-rpc.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { celoscanTx, createNetworkPublicClient, verifyTag } from "@payladder/chain";
import type { Hex } from "viem";
import { fileRows, mergeRows, payoutRows, renderMarkdown, untagged, type AuditExport, type EvidenceFile, type Purpose } from "./evidence/build.js";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
if (existsSync(`${repoRoot}.env`)) process.loadEnvFile(`${repoRoot}.env`);

const PURPOSES: readonly Purpose[] = ["payout", "grant", "revoke", "register", "set agent URI", "attack", "session ping"];
const { values } = parseArgs({
  options: {
    api: { type: "string" },
    export: { type: "string" },
    out: { type: "string", default: join(repoRoot, "docs", "EVIDENCE.md") },
    "allow-untagged": { type: "string", default: "" },
    "no-rpc": { type: "boolean", default: false },
  },
  strict: true,
});
const allow = new Set(
  values["allow-untagged"]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean) as Purpose[],
);
for (const p of allow) {
  if (!PURPOSES.includes(p)) throw new Error(`--allow-untagged: unknown purpose "${p}" (one of ${PURPOSES.join(", ")})`);
  if (p === "payout") throw new Error("--allow-untagged payout is not allowed: every payout must carry the tag");
}

async function loadExport(): Promise<AuditExport> {
  if (values.export) return JSON.parse(readFileSync(values.export, "utf8")) as AuditExport;
  const host = process.env["SERVER_HOST"] || "127.0.0.1";
  const port = process.env["SERVER_PORT"] || "8787";
  const api = (values.api ?? `http://${host}:${port}`).replace(/\/$/, "");
  const password = process.env["ADMIN_PASSWORD"];
  if (!password) throw new Error("ADMIN_PASSWORD is not set in .env (needed for GET /api/v1/audit/export)");
  const res = await fetch(`${api}/api/v1/audit/export`, { headers: { "x-admin-password": password } });
  if (!res.ok) throw new Error(`GET ${api}/api/v1/audit/export: HTTP ${res.status}`);
  return (await res.json()) as AuditExport;
}

const exp = await loadExport();
const dir = join(repoRoot, "docs", "evidence");
const files: EvidenceFile[] = existsSync(dir)
  ? readdirSync(dir)
      .filter((n) => n.endsWith(".json"))
      .map((name) => ({ name, json: JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown }))
  : [];

const fromFiles = fileRows(files, celoscanTx);
const rows = mergeRows(payoutRows(exp, celoscanTx), fromFiles.rows);

// Re-check every row on Celo mainnet: the tx must exist and carry our code. This also keeps
// fake-engine payouts (ENGINE_MODE=fake writes live-looking PAID rows) out of the evidence.
if (values["no-rpc"]) {
  console.warn("--no-rpc: tags are taken from the records, not re-checked onchain.");
} else {
  const code = process.env["ATTRIBUTION_CODE"];
  if (!code) throw new Error("ATTRIBUTION_CODE is not set: cannot verify tags onchain (or pass --no-rpc)");
  const pc = createNetworkPublicClient("mainnet", process.env["CELO_RPC_URL"] || undefined);
  for (const r of rows) {
    try {
      const t = await verifyTag(pc, r.txHash as Hex, code);
      if (r.tagVerified !== null && r.tagVerified !== t.tagVerified) console.error(`${r.txHash}: recorded tagVerified=${r.tagVerified}, chain says ${t.tagVerified}`);
      r.tagVerified = t.tagVerified;
      r.codes = t.codes;
    } catch (e) {
      console.error(`${r.txHash} (${r.source}): not readable on Celo mainnet: ${(e as Error).message.split(/\r?\n/)[0]}`);
      r.tagVerified = false;
    }
  }
}

const bad = untagged(rows, allow);
console.log(`${rows.length} mainnet transaction(s): ${rows.filter((r) => r.purpose === "payout").length} payout(s); ${fromFiles.attacks.length} attack attempt(s).`);
if (bad.length) {
  console.error(`\nNOT WRITTEN: ${bad.length} row(s) are not tag-verified:`);
  for (const r of bad) console.error(`  ${r.at}  ${r.purpose.padEnd(13)} ${r.txHash}  tagVerified=${r.tagVerified}  (${r.source})`);
  console.error("Fix or explain them first. Owner grant/revoke txs are untagged by SDK design (Q-TAG-5): --allow-untagged grant,revoke lists them with a note.");
  process.exit(1);
}
if (!rows.some((r) => r.purpose === "payout")) console.warn("Note: no live payout in the audit log yet.");
writeFileSync(values.out, renderMarkdown(rows, fromFiles.attacks, { generatedAt: new Date().toISOString(), exportedAt: exp.exportedAt, allowed: allow }));
console.log(`Wrote ${values.out}`);
