// Prepares the ERC-8004 feedback call a RECIPIENT can send after being paid (FEATURE_RECIPIENT_FEEDBACK).
// Read-only: checks the payout is real and tagged on Celo mainnet, that the agent exists and that the recipient
// does not own or operate it, then prints the exact giveFeedback values for the recipient to review and sign in
// their own wallet. It signs nothing, sends nothing, contacts nobody, and adds no attribution tag.
//   FEATURE_RECIPIENT_FEEDBACK=true pnpm tsx scripts/feedback-request.ts --obligation 7 [--score 5] [--decimals 0]
//     [--tag1 payout] [--tag2 <token>] [--endpoint https://…] [--feedback-uri https://…] [--agent-id N] [--export audit.json]
// The request (it contains the recipient's address) is written to .feedback/ (gitignored), never to docs/.
// Docs: https://docs.celo.org/build/agents/8004.md ("Give feedback"; self-feedback reverts), https://eips.ethereum.org/EIPS/eip-8004
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createNetworkPublicClient } from "@payladder/chain";
import { buildFeedbackRequest, FeedbackError, feedbackEnabled, identityReader, parseAgentId, parseRecipient, readAgentAuthority, REPUTATION_REGISTRY_CELO } from "@payladder/erc8004";
import { readTxFacts } from "./evidence/chainFacts.js";
import { loadAuditExport, loadEvidenceFiles } from "./evidence/source.js";
import { agentIdFromEvidence, payoutCandidates, payoutTxs } from "./evidence/verify.js";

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
    score: { type: "string", default: "5" },
    decimals: { type: "string", default: "0" },
    tag1: { type: "string", default: "payout" },
    tag2: { type: "string" },
    endpoint: { type: "string", default: "" },
    "feedback-uri": { type: "string", default: "" },
    "agent-id": { type: "string" },
    export: { type: "string" },
    api: { type: "string" },
  },
  strict: true,
});
if (!values.obligation || !/^[0-9]+$/.test(values.obligation)) die("--obligation <id> is required");
if (!/^-?[0-9]+$/.test(values.score)) die("--score must be an integer (use --decimals for a fraction, e.g. --score 45 --decimals 1 = 4.5)");
if (!/^[0-9]+$/.test(values.decimals)) die("--decimals must be a whole number 0..18");

const exp = await loadAuditExport({ exportFile: values.export, api: values.api });
const live = payoutCandidates(exp).filter((c) => !c.simulated && c.obligationId === values.obligation);
const payout = live[live.length - 1];
if (!payout || !payout.txHash || !payout.recipient) die(`obligation #${values.obligation} has no live PAID payout in the audit log: feedback is only for real payouts`);

const code = process.env["ATTRIBUTION_CODE"] ?? die("ATTRIBUTION_CODE is not set in .env");
const pc = createNetworkPublicClient("mainnet", process.env["CELO_RPC_URL"] || undefined);
for (const h of payoutTxs(payout!)) {
  const f = await readTxFacts(pc, h, code);
  if (!f.found || f.status !== "success" || f.tagVerified !== true) die(`payout transaction ${h} is not a successful, tagged Celo mainnet transaction`);
}

try {
  const agentId = parseAgentId(values["agent-id"] ?? agentIdFromEvidence(loadEvidenceFiles(join(repoRoot, "docs", "evidence"))) ?? die("no ERC-8004 agent ID: run register-agent.ts first or pass --agent-id"));
  const recipient = parseRecipient(payout!.recipient!);
  const authority = await readAgentAuthority(identityReader(pc), agentId, recipient);
  const req = buildFeedbackRequest(
    {
      agentId,
      recipient,
      value: BigInt(values.score),
      valueDecimals: Number(values.decimals),
      tag1: values.tag1,
      tag2: values.tag2 ?? payout!.token ?? "",
      endpoint: values.endpoint,
      feedbackURI: values["feedback-uri"],
    },
    authority,
    process.env,
  );

  const dir = join(repoRoot, ".feedback");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `request-obligation-${values.obligation}.json`);
  writeFileSync(file, `${JSON.stringify(req, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);

  console.log(`Feedback request for obligation #${values.obligation}, agent ${agentId}. Nothing was sent.`);
  console.log(`Saved to ${file} (gitignored: it contains the recipient's address).\n`);
  console.log("Text for the recipient (send it yourself; this script contacts nobody):");
  console.log("------------------------------------------------------------------------");
  console.log("Thank you for the work. If you want to, you can rate our payment agent onchain. It is optional and");
  console.log("costs a little gas on Celo. Please use the SAME wallet that received the payment:");
  console.log(`  1. Open the ERC-8004 Reputation Registry ${REPUTATION_REGISTRY_CELO} on Celo mainnet in an explorer`);
  console.log(`     that shows its verified code (e.g. https://celoscan.io/address/${REPUTATION_REGISTRY_CELO}), "Write as proxy".`);
  console.log("  2. Connect your wallet and call giveFeedback with:");
  console.log(`       agentId       ${req.args.agentId}`);
  console.log(`       value         ${req.args.value}`);
  console.log(`       valueDecimals ${req.args.valueDecimals}`);
  console.log(`       tag1          ${req.args.tag1}`);
  console.log(`       tag2          ${req.args.tag2}`);
  console.log(`       endpoint      ${req.args.endpoint || "(empty)"}`);
  console.log(`       feedbackURI   ${req.args.feedbackURI || "(empty)"}`);
  console.log(`       feedbackHash  ${req.args.feedbackHash}`);
  console.log("  3. Send us the transaction hash.");
  console.log("------------------------------------------------------------------------");
  console.log(`Wallets that accept raw transactions: to ${req.to}, value 0, chain 42220, data ${req.data}`);
  console.log(`Then check it: pnpm tsx scripts/feedback-verify.ts --obligation ${values.obligation} --tx <hash>`);
} catch (e) {
  if (e instanceof FeedbackError) die(`${e.code}: ${e.message}`);
  throw e;
}
