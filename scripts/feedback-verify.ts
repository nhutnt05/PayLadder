// Checks a recipient's ERC-8004 feedback transaction and saves evidence (FEATURE_RECIPIENT_FEEDBACK). Read-only.
//   FEATURE_RECIPIENT_FEEDBACK=true pnpm tsx scripts/feedback-verify.ts --obligation 7 --tx 0x… [--agent-id N] [--export audit.json]
// Valid when: sent from the address the payout went to, to the Reputation Registry, for our agent, successful,
// with a NewFeedback event, and not carrying our attribution code. Evidence goes to
// docs/evidence/recipient-feedback/ without the recipient's address (the tx hash is the public proof).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { celoscanTx, createNetworkPublicClient } from "@payladder/chain";
import { feedbackEnabled, parseAgentId, parseRecipient, verifyFeedbackTx } from "@payladder/erc8004";
import { getAddress, type Hex } from "viem";
import { loadAuditExport, loadEvidenceFiles } from "./evidence/source.js";
import { agentIdFromEvidence, payoutCandidates } from "./evidence/verify.js";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
if (existsSync(`${repoRoot}.env`)) process.loadEnvFile(`${repoRoot}.env`);

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

if (!feedbackEnabled(process.env)) die("FEATURE_RECIPIENT_FEEDBACK is not true: recipient feedback is switched off.");

const { values } = parseArgs({
  options: {
    obligation: { type: "string" },
    tx: { type: "string" },
    "agent-id": { type: "string" },
    export: { type: "string" },
    api: { type: "string" },
  },
  strict: true,
});
if (!values.obligation || !/^[0-9]+$/.test(values.obligation)) die("--obligation <id> is required");
if (!values.tx || !/^0x[0-9a-fA-F]{64}$/.test(values.tx)) die("--tx <transaction hash> is required");
const hash = values.tx as Hex;

const exp = await loadAuditExport({ exportFile: values.export, api: values.api });
const live = payoutCandidates(exp).filter((c) => !c.simulated && c.obligationId === values.obligation);
const payout = live[live.length - 1];
if (!payout || !payout.txHash || !payout.recipient) die(`obligation #${values.obligation} has no live PAID payout in the audit log`);
const agentId = parseAgentId(values["agent-id"] ?? agentIdFromEvidence(loadEvidenceFiles(join(repoRoot, "docs", "evidence"))) ?? die("no ERC-8004 agent ID: pass --agent-id"));
const recipient = parseRecipient(payout!.recipient!);
const code = process.env["ATTRIBUTION_CODE"] ?? die("ATTRIBUTION_CODE is not set in .env");

const pc = createNetworkPublicClient("mainnet", process.env["CELO_RPC_URL"] || undefined);
const [tx, receipt] = await Promise.all([pc.getTransaction({ hash }), pc.getTransactionReceipt({ hash })]).catch((e: unknown) =>
  die(`${hash} is not readable on Celo mainnet: ${(e as Error).message.split(/\r?\n/)[0]}`),
);
const v = verifyFeedbackTx(
  { hash, from: getAddress(tx.from), to: tx.to ? getAddress(tx.to) : null, input: tx.input, status: receipt.status, logs: receipt.logs },
  { agentId, recipient, ourAttributionCode: code },
);
if (!v.ok) die(`Feedback NOT verified:\n  ${v.problems.join("\n  ")}`);

const at = new Date().toISOString();
const dir = join(repoRoot, "docs", "evidence", "recipient-feedback");
mkdirSync(dir, { recursive: true });
const file = join(dir, `${at.replace(/[:.]/g, "-")}-obligation-${values.obligation}.json`);
const evidence = {
  kind: "recipient-feedback",
  network: "mainnet",
  at,
  obligationId: values.obligation,
  payoutTx: payout!.txHash,
  agentId: v.agentId.toString(),
  feedbackTx: hash,
  celoscan: celoscanTx(hash),
  feedbackIndex: v.feedbackIndex.toString(),
  value: v.value.toString(),
  valueDecimals: v.valueDecimals,
  tag1: v.tag1,
  tag2: v.tag2,
  sentFromPayoutRecipient: true,
  taggedByUs: false,
  walletSuffixBytes: v.trailingBytes,
};
writeFileSync(file, `${JSON.stringify(evidence, null, 2)}\n`);
console.log(`Feedback verified: agent ${v.agentId}, index ${v.feedbackIndex}, value ${v.value} (decimals ${v.valueDecimals}).`);
console.log(`Evidence: ${file} (no recipient address; the transaction is the public proof).`);
