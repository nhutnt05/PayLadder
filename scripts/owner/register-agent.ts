// OWNER MACHINE ONLY. Registers the PayLadder agent's ERC-8004 identity from the Altana wallet (D2-A2).
//
//   pnpm tsx scripts/owner/register-agent.ts --network mainnet --dry-run   # price it, send nothing
//   pnpm tsx scripts/owner/register-agent.ts --network mainnet             # needs DRY_RUN=false, MAINNET_ARMED=true
//   pnpm tsx scripts/owner/register-agent.ts --network mainnet --agent-id 123   # phase 2 only (resume)
//
// How: the admin key sends `register(agentURI, [])` to the chain's ERC-8004 registry through
// client.execute, the same tagged path as every PayLadder transaction, so the tx carries
// altana,payladder,<ATTRIBUTION_CODE> (docs.altana.network/sdk/attribution). The registry mints to
// msg.sender, which under EIP-7702 is the wallet itself, so the wallet owns the identity
// (docs.celo.org/build/agents/8004.md). Then phase 2 writes the record with its own agentId via
// setAgentURI (docs.altana.network/sdk/erc8004, "Registration is two-phase").
//
// agentIdentity: false on both calls: the SDK's automatic registration would mint a second, default
// identity in a separate transaction that is not passed our tag (Q-ALT-11, Q-TAG-5).
// If this is the wallet's first admin action, the SDK also prepends its KeyStore registration, paid
// in CELO (docs.celo.org/build/agents/altana.md, F5); --dry-run shows the amount.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ALTANA_NETWORKS, assertArmed, createNetworkPublicClient, explorerTx, parseNetwork, verifyTag } from "@payladder/chain";
import { fromBase } from "@payladder/core";
import {
  agentPageUrl,
  buildAgentCard,
  buildRegisterCall,
  buildSetUriCall,
  completeCard,
  erc8004AgentCount,
  erc8004Registry,
  findAgentId,
  type Erc8004RegistrationFile,
  type RegistryCall,
} from "@payladder/erc8004";
import { chainLabel, ownerContext } from "./common.js";

const { values } = parseArgs({
  options: {
    network: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    /** Resume: skip the mint and only write the completed record for this agentId. */
    "agent-id": { type: "string" },
    /** Mint even though the wallet already owns an identity. */
    force: { type: "boolean", default: false },
    "skip-uri-update": { type: "boolean", default: false },
  },
  strict: true,
});

const network = parseNetwork(values.network);
const cfg = ALTANA_NETWORKS[network];
const chainId = cfg.chainId;
const ctx = await ownerContext(network);
const publicClient = createNetworkPublicClient(network, network === "mainnet" ? ctx.env.CELO_RPC_URL : undefined);
const registry = erc8004Registry(chainId);
const wallet = ctx.wallet.address;
const card = buildAgentCard();
const resumeId = values["agent-id"] === undefined ? undefined : parseAgentId(values["agent-id"]);

function parseAgentId(s: string): bigint {
  if (!/^(0|[1-9][0-9]*)$/.test(s)) throw new Error("--agent-id must be a non-negative integer");
  return BigInt(s);
}

const native = cfg.chain.nativeCurrency;
const ZERO = "0x0000000000000000000000000000000000000000";
const fmt = (amount: bigint, token: string) =>
  token.toLowerCase() === ZERO ? `${fromBase(amount, native.decimals)} ${native.symbol}` : `${amount} base units of ${token}`;

console.log(`Network:   ${chainLabel(network)}`);
console.log(`Wallet:    ${wallet}`);
console.log(`Registry:  ${registry}`);
console.log(`Tag codes: altana,payladder,${ctx.env.ATTRIBUTION_CODE}`);

const owned = await erc8004AgentCount(cfg, wallet);
console.log(`Identities this wallet owns now: ${owned}`);
if (resumeId === undefined && owned > 0n && !values.force) {
  console.log(
    "\nThe wallet already owns an ERC-8004 identity. Nothing to do.\n" +
      "  To finish phase 2 for it: --agent-id <id>. To mint another anyway: --force.",
  );
  process.exit(0);
}

const evidenceDir = join("docs", "evidence");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const evidence: Record<string, unknown> = { at: new Date().toISOString(), network, chainId, wallet, registry };

async function send(label: string, call: RegistryCall) {
  const result = await ctx.client.execute({ wallet: ctx.wallet, signer: ctx.signer, calls: [call], agentIdentity: false });
  console.log(`\n${label}: ${result.status}${result.statusCode !== undefined ? ` (relay code ${result.statusCode})` : ""}`);
  if (!result.transactionHash) throw new Error(`${label}: no transaction hash (callsId ${result.callsId})`);
  console.log(`  tx:       ${result.transactionHash}`);
  console.log(`  explorer: ${explorerTx(network, result.transactionHash)}`);
  if (result.status !== "CONFIRMED") throw new Error(`${label} did not confirm (status ${result.status})`);
  const tag = await verifyTag(publicClient, result.transactionHash, ctx.env.ATTRIBUTION_CODE);
  console.log(`  verifyTag: ${JSON.stringify(tag)}`);
  if (!tag.tagVerified) {
    // SDK 1.2.0 retries refused tagged calls untagged without saying so (Q-TAG-6).
    console.error("  WARNING: this transaction does NOT carry our attribution code. Do not submit it as the tagged tx.");
  }
  return { hash: result.transactionHash, tag };
}

function writeCard(c: Erc8004RegistrationFile) {
  writeFileSync(join("docs", "agent-card.json"), `${JSON.stringify(c, null, 2)}\n`);
  console.log("  wrote docs/agent-card.json");
}

// ---- Dry run ------------------------------------------------------------------------------------
if (values["dry-run"]) {
  const call = resumeId === undefined ? buildRegisterCall(chainId, card) : buildSetUriCall(chainId, resumeId, completeCard(card, resumeId, chainId));
  console.log(`\nAgent card (${resumeId === undefined ? "phase 1" : `phase 2 for #${resumeId}`}):`);
  console.log(JSON.stringify(resumeId === undefined ? card : completeCard(card, resumeId, chainId), null, 2));
  const q = await ctx.client.quoteExecute({ wallet: ctx.wallet, signer: ctx.signer, calls: [call], agentIdentity: false });
  console.log("\nDRY RUN: quoteExecute (nothing signed or sent)");
  console.log(`  relay fee (max):       ${fmt(q.fee, q.feeToken)}`);
  console.log(`  value carried:         ${fmt(q.value, ZERO)}  (KeyStore registration on a first action)`);
  console.log(`  native needed in total: ${fmt(q.nativeNeeded, ZERO)}`);
  console.log(`  fee-token shortfall:   ${q.feeTokenDeficit === 0n ? "none" : fmt(q.feeTokenDeficit, q.feeToken)}`);
  for (const n of q.needs) console.log(`  need: ${JSON.stringify(n, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  const bal = await publicClient.getBalance({ address: wallet });
  console.log(`  wallet ${native.symbol} balance: ${fromBase(bal, native.decimals)} -> ${bal >= q.nativeNeeded ? "enough" : "NOT ENOUGH: fund the wallet first"}`);
  if (resumeId === undefined && !values["skip-uri-update"]) console.log("  (phase 2, setAgentURI, is a second transaction with its own fee)");
  process.exit(0);
}

// ---- Real run -------------------------------------------------------------------------------------
assertArmed(ctx.env.flags);
mkdirSync(evidenceDir, { recursive: true });
const saveEvidence = () => {
  const file = join(evidenceDir, `${stamp}-erc8004-${network}.json`);
  writeFileSync(file, `${JSON.stringify(evidence, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);
  console.log(`  saved ${file}`);
};

let agentId = resumeId;
if (agentId === undefined) {
  const mint = await send("PHASE 1 register", buildRegisterCall(chainId, card));
  const receipt = await publicClient.getTransactionReceipt({ hash: mint.hash });
  agentId = findAgentId(receipt.logs, registry, wallet);
  evidence["register"] = { tx: mint.hash, explorer: explorerTx(network, mint.hash), ...mint.tag };
  if (agentId === undefined) {
    saveEvidence();
    throw new Error(`register confirmed but no Registered event for ${wallet} at ${registry} in ${mint.hash}; read the logs to find the agentId`);
  }
  console.log(`  agentId:  ${agentId}`);
  writeCard(card);
}
evidence["agentId"] = agentId;
evidence["agentPage"] = agentPageUrl(chainId, agentId) ?? null;

if (!values["skip-uri-update"]) {
  const done = completeCard(card, agentId, chainId);
  try {
    const upd = await send("PHASE 2 setAgentURI", buildSetUriCall(chainId, agentId, done));
    evidence["setAgentURI"] = { tx: upd.hash, explorer: explorerTx(network, upd.hash), ...upd.tag };
    writeCard(done);
  } catch (e) {
    console.error(`\nPhase 2 failed: ${(e as Error).message}\nThe identity exists. Resume with: --agent-id ${agentId}`);
    saveEvidence();
    process.exit(1);
  }
}

console.log(`\nERC-8004 identity #${agentId} owned by ${wallet}`);
if (evidence["agentPage"]) console.log(`8004scan: ${String(evidence["agentPage"])}`);
console.log("Paste the register tx hash into the hackathon entry's \"Verify\" box, then use \"Check on Celo\".");
saveEvidence();
