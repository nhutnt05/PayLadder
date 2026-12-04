// Writes docs/EVIDENCE.md (D3-C1): every mainnet transaction we originated, with Celoscan link,
// tagVerified and codes, plus totals. Exits 1 and writes nothing if any row is not tag-verified.
//   pnpm tsx scripts/gen-evidence.ts                          # from the running server (ADMIN_PASSWORD in .env)
//   pnpm tsx scripts/gen-evidence.ts --export audit.json      # from a saved GET /api/v1/audit/export
//   pnpm tsx scripts/gen-evidence.ts --allow-untagged grant,revoke   # Q-TAG-5: owner txs carry no code
//   pnpm tsx scripts/gen-evidence.ts --verify-pages           # also docs/verify/payout-<obligationId>.md (Phase 4)
// Every row is re-checked on Celo mainnet with verifyTag (tx exists, carries our code) unless --no-rpc.
// --verify-pages writes a page only for a payout proven onchain (scripts/evidence/verify.ts); never with --no-rpc.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { agentPageUrl } from "@payladder/erc8004";
import { celoscanTx, createNetworkPublicClient, verifyTag } from "@payladder/chain";
import { getAddress, type Hex } from "viem";
import { fileRows, mergeRows, payoutRows, renderMarkdown, untagged, type Purpose } from "./evidence/build.js";
import { readAgentOwner, readTxFacts } from "./evidence/chainFacts.js";
import { loadAuditExport, loadEvidenceFiles } from "./evidence/source.js";
import { agentIdFromEvidence, payoutCandidates, payoutTxs, renderVerifyIndex, verifyPayoutPage, type TxFacts } from "./evidence/verify.js";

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
    "verify-pages": { type: "boolean", default: false },
    "verify-dir": { type: "string", default: join(repoRoot, "docs", "verify") },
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

const exp = await loadAuditExport({ exportFile: values.export, api: values.api });
const files = loadEvidenceFiles(join(repoRoot, "docs", "evidence"));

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

// Verification pages: written per payout, only when proven onchain. Independent of the EVIDENCE.md gate below.
if (values["verify-pages"]) {
  if (values["no-rpc"]) {
    console.error("--verify-pages needs the chain: not written with --no-rpc.");
  } else {
    const code = process.env["ATTRIBUTION_CODE"]!;
    const walletEnv = process.env["ALTANA_WALLET_ADDRESS"];
    if (!walletEnv) throw new Error("ALTANA_WALLET_ADDRESS is not set: needed to check the payout transfers");
    const wallet = getAddress(walletEnv);
    const pc = createNetworkPublicClient("mainnet", process.env["CELO_RPC_URL"] || undefined);
    const agentId = agentIdFromEvidence(files);
    const agent = agentId === undefined ? null : await readAgentOwner(pc, agentId);
    const facts = new Map<string, TxFacts>();
    const candidates = payoutCandidates(exp);
    for (const c of candidates) {
      if (c.simulated) continue;
      for (const h of payoutTxs(c)) if (!facts.has(h.toLowerCase())) facts.set(h.toLowerCase(), await readTxFacts(pc, h, code));
    }
    const ctx = {
      wallet,
      generatedAt: new Date().toISOString(),
      celoscanTx,
      agentPage: (id: bigint) => agentPageUrl(42220, id) ?? `agent ${id} on the Identity Registry 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`,
    };
    const written: { obligationId: string; file: string }[] = [];
    mkdirSync(values["verify-dir"], { recursive: true });
    for (const c of candidates) {
      const r = verifyPayoutPage(c, facts, agent, ctx);
      if (r.ok) {
        writeFileSync(join(values["verify-dir"], r.file), `${r.markdown}
`);
        written.push(r);
        console.log(`verify page: ${r.file}`);
      } else {
        console.warn(`no verify page for obligation #${r.obligationId} (audit #${r.auditId}): ${r.reasons.join("; ")}`);
      }
    }
    writeFileSync(join(values["verify-dir"], "README.md"), renderVerifyIndex(written, ctx.generatedAt));
    console.log(`${written.length} verify page(s) in ${values["verify-dir"]}`);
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
