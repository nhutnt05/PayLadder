// OWNER MACHINE ONLY. Registers the PayLadder agent's ERC-8004 identity from the Altana wallet (D2-A2).
//
//   pnpm tsx scripts/owner/register-agent.ts --network mainnet --dry-run   # writes/checks the card, prices it
//   pnpm tsx scripts/owner/register-agent.ts --network mainnet             # needs DRY_RUN=false, MAINNET_ARMED=true
//   ... --uri data                  # store the card onchain as a data: URI instead of the GitHub raw URL
//   ... --agent-id 123              # resume: finish step 2 for an identity that already exists
//
// How (docs.celo.org/build/agents/8004.md, docs.altana.network/sdk/erc8004):
//  - The admin key sends `register(agentURI, [])` to the chain's ERC-8004 registry through client.execute,
//    the same tagged path as every PayLadder transaction, so the tx carries altana,payladder,<ATTRIBUTION_CODE>
//    (docs.altana.network/sdk/attribution). The registry mints to msg.sender, which under EIP-7702 is the
//    wallet itself, so the wallet owns the identity ("the address you register from owns the identity").
//    No session is involved, so the agent session is not widened (no setup session needed).
//  - --uri github (default): agentURI = https://raw.githubusercontent.com/<repo>/main/docs/agent-card.json.
//    The card must be committed and pushed first; the script checks the hosted copy. Step 2 = update that
//    file with the minted agentId and push it again: no second transaction.
//  - --uri data: agentURI = data:application/json;base64,<card>; step 2 = setAgentURI (second tagged tx),
//    the SDK's two-phase flow.
//  - agentIdentity: false: the SDK's automatic registration would mint a second, default identity in a
//    separate transaction without our tag (Q-ALT-11, Q-TAG-5).
//  - If this is the wallet's first admin action, the SDK also prepends the KeyStore registration, paid in
//    CELO (≈ 9.78 CELO on mainnet, 03 Q-ALT-12). --dry-run shows the amount.
//  - --direct: no Altana relay and no KeyStore fee. The wallet is an EIP-7702 account created from the
//    admin key, so the wallet address IS that key's EOA (docs.altana.network/use-cases/7-onboard-from-
//    browser-wallets: "their existing EOA *becomes* the smart account — same address"). The key sends
//    register(agentURI) itself as a plain transaction tagged payladder,<ATTRIBUTION_CODE>
//    (packages/chain/src/direct.ts), paying only gas. msg.sender is still the wallet, so the wallet owns
//    the identity, as the hackathon requires ("register its ERC-8004 identity from that wallet").
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ALTANA_NETWORKS, assertArmed, createDirectSender, createNetworkPublicClient, explorerTx, parseNetwork, verifyTag } from "@payladder/chain";
import { fromBase } from "@payladder/core";
import {
  AGENT_CARD_PATH,
  agentPageUrl,
  buildAgentCard,
  buildRegisterCall,
  buildRegisterUrlCall,
  buildSetUriCall,
  completeCard,
  erc8004AgentCount,
  erc8004Registry,
  findAgentId,
  githubRawUrl,
  type Erc8004RegistrationFile,
  type RegistryCall,
} from "@payladder/erc8004";
import { chainLabel, ownerContext } from "./common.js";

const { values } = parseArgs({
  options: {
    network: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    uri: { type: "string", default: "github" },
    branch: { type: "string", default: "main" },
    "agent-id": { type: "string" },
    force: { type: "boolean", default: false },
    direct: { type: "boolean", default: false },
  },
  strict: true,
});

if (values.uri !== "github" && values.uri !== "data") throw new Error("--uri must be github or data");
const mode = values.uri;
const network = parseNetwork(values.network);
const cfg = ALTANA_NETWORKS[network];
const chainId = cfg.chainId;
const ctx = await ownerContext(network);
const publicClient = createNetworkPublicClient(network, network === "mainnet" ? ctx.env.CELO_RPC_URL : undefined);
const registry = erc8004Registry(chainId);
const wallet = ctx.wallet.address;
const card = buildAgentCard();
const cardUrl = githubRawUrl(undefined, values.branch);
const resumeId = values["agent-id"] === undefined ? undefined : parseAgentId(values["agent-id"]);
const rpcUrl = network === "mainnet" ? ctx.env.CELO_RPC_URL : undefined;
const direct = values.direct
  ? createDirectSender({
      network,
      privateKey: ctx.env.OWNER_ADMIN_KEY,
      attributionCode: ctx.env.ATTRIBUTION_CODE,
      flags: () => ctx.env.flags,
      ...(rpcUrl ? { rpcUrl } : {}),
    })
  : undefined;
if (direct && direct.address !== wallet) {
  throw new Error(`--direct: the admin key's address ${direct.address} is not the wallet ${wallet}; refusing to register from another address`);
}

function parseAgentId(s: string): bigint {
  if (!/^(0|[1-9][0-9]*)$/.test(s)) throw new Error("--agent-id must be a non-negative integer");
  return BigInt(s);
}

const native = cfg.chain.nativeCurrency;
const ZERO = "0x0000000000000000000000000000000000000000";
const fmt = (amount: bigint, token: string) =>
  token.toLowerCase() === ZERO ? `${fromBase(amount, native.decimals)} ${native.symbol}` : `${amount} base units of ${token}`;
const cardText = (c: Erc8004RegistrationFile) => `${JSON.stringify(c, null, 2)}\n`;

function writeCard(c: Erc8004RegistrationFile, why: string) {
  writeFileSync(AGENT_CARD_PATH, cardText(c));
  console.log(`  wrote ${AGENT_CARD_PATH} (${why})`);
}

/** The hosted card, or why it is not usable. Only the agent's own name/type are required to match. */
async function hostedCard(): Promise<{ ok: true; card: Erc8004RegistrationFile } | { ok: false; reason: string }> {
  try {
    const res = await fetch(cardUrl, { signal: AbortSignal.timeout(15_000), cache: "no-store" });
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };
    const c = (await res.json()) as Erc8004RegistrationFile;
    if (c.type !== card.type || c.name !== card.name) return { ok: false, reason: "hosted file is not this agent card" };
    return { ok: true, card: c };
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

console.log(`Network:   ${chainLabel(network)}`);
console.log(`Wallet:    ${wallet}  (owner of the identity: the registry mints to msg.sender)`);
console.log(`Registry:  ${registry}`);
console.log(`Agent URI: ${mode === "github" ? cardUrl : "data:application/json;base64,… (onchain)"}`);
console.log(`Tag codes: ${direct ? direct.codes.join(",") : `altana,payladder,${ctx.env.ATTRIBUTION_CODE}`}`);
console.log(`Path:      ${direct ? "direct (plain transaction from the wallet's own key, gas only, no KeyStore fee)" : "Altana relay (client.execute)"}`);

const owned = await erc8004AgentCount(cfg, wallet);
console.log(`Identities this wallet owns now: ${owned}`);
if (resumeId === undefined && owned > 0n && !values.force) {
  console.log(
    "\nThe wallet already owns an ERC-8004 identity. Nothing to do.\n" +
      "  To finish step 2 for it: --agent-id <id>. To mint another anyway: --force.",
  );
  process.exit(0);
}

// ---- Resume in github mode: no transaction, only the file -----------------------------------------
if (resumeId !== undefined && mode === "github") {
  writeCard(completeCard(card, resumeId, chainId), `with agentId ${resumeId}`);
  console.log(`Commit and push ${AGENT_CARD_PATH}; the registry already points at ${cardUrl}.`);
  process.exit(0);
}

// ---- Dry run ------------------------------------------------------------------------------------
if (values["dry-run"]) {
  let call: RegistryCall;
  if (mode === "github") {
    const local = existsSync(AGENT_CARD_PATH) ? readFileSync(AGENT_CARD_PATH, "utf8") : undefined;
    if (local !== cardText(card)) writeCard(card, local === undefined ? "new" : "refreshed to the current card");
    const hosted = await hostedCard();
    console.log(`\nHosted card: ${hosted.ok ? "OK" : `NOT READY (${hosted.reason})`}`);
    if (!hosted.ok) console.log(`  Commit and push ${AGENT_CARD_PATH} to ${values.branch} before the real run.`);
    call = buildRegisterUrlCall(chainId, cardUrl);
  } else {
    call = resumeId === undefined ? buildRegisterCall(chainId, card) : buildSetUriCall(chainId, resumeId, completeCard(card, resumeId, chainId));
  }
  console.log(`\nAgent card:\n${cardText(card)}`);
  if (direct) {
    const bal = await publicClient.getBalance({ address: wallet });
    try {
      const e = await direct.estimate(call);
      console.log("DRY RUN (direct): eth_estimateGas simulated the tagged call; nothing signed or sent");
      console.log(`  gas:                    ${e.gas}`);
      console.log(`  max fee:                ${fmt(e.maxFeeWei, ZERO)}  (gas × maxFeePerGas; the real fee is usually lower)`);
      console.log(`  wallet ${native.symbol} balance: ${fromBase(bal, native.decimals)} -> ${bal >= e.maxFeeWei ? "enough" : "NOT ENOUGH"}`);
    } catch (e) {
      console.log(`DRY RUN (direct): simulation failed: ${(e as Error).message}`);
      process.exit(1);
    }
    if (mode === "data" && resumeId === undefined) console.log("  (step 2, setAgentURI, is a second transaction with its own fee)");
    process.exit(0);
  }
  let q;
  try {
    q = await ctx.client.quoteExecute({ wallet: ctx.wallet, signer: ctx.signer, calls: [call], agentIdentity: false });
  } catch (e) {
    // AltanaError carries code/statement/action (docs.altana.network/sdk/errors); anything else is rethrown.
    const a = e as { code?: unknown; statement?: unknown; action?: unknown };
    if (typeof a.code !== "string" || typeof a.statement !== "string") throw e;
    console.log(`DRY RUN: the relay refused to price it (${a.code}): ${a.statement}${typeof a.action === "string" ? `\n  -> ${a.action}` : ""}`);
    process.exit(1);
  }
  console.log("DRY RUN: quoteExecute (nothing signed or sent)");
  console.log(`  relay fee (max):        ${fmt(q.fee, q.feeToken)}`);
  console.log(`  value carried:          ${fmt(q.value, ZERO)}  (KeyStore registration on a first action)`);
  console.log(`  native needed in total: ${fmt(q.nativeNeeded, ZERO)}`);
  console.log(`  fee-token shortfall:    ${q.feeTokenDeficit === 0n ? "none" : fmt(q.feeTokenDeficit, q.feeToken)}`);
  const bal = await publicClient.getBalance({ address: wallet });
  console.log(`  wallet ${native.symbol} balance: ${fromBase(bal, native.decimals)} -> ${bal >= q.nativeNeeded ? "enough" : "NOT ENOUGH: fund the wallet first"}`);
  if (mode === "data" && resumeId === undefined) console.log("  (step 2, setAgentURI, is a second transaction with its own fee)");
  process.exit(0);
}

// ---- Real run -------------------------------------------------------------------------------------
assertArmed(ctx.env.flags);
if (mode === "github") {
  const hosted = await hostedCard();
  if (!hosted.ok) {
    throw new Error(`${cardUrl} is not serving the agent card (${hosted.reason}). Run --dry-run, then commit and push ${AGENT_CARD_PATH}.`);
  }
}

const evidenceDir = join("docs", "evidence");
mkdirSync(evidenceDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const evidence: Record<string, unknown> = {
  at: new Date().toISOString(),
  network,
  chainId,
  wallet,
  registry,
  agentUri: mode === "github" ? cardUrl : "data: URI",
  path: direct ? "direct" : "altana-relay",
};
const saveEvidence = () => {
  const file = join(evidenceDir, `${stamp}-erc8004-${network}.json`);
  writeFileSync(file, `${JSON.stringify(evidence, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2)}\n`);
  console.log(`  saved ${file}`);
};

async function send(label: string, call: RegistryCall) {
  if (direct) {
    const r = await direct.send(call);
    console.log(`\n${label}: CONFIRMED (direct)`);
    console.log(`  tx:        ${r.txHash}`);
    console.log(`  celoscan:  ${explorerTx(network, r.txHash)}`);
    console.log(`  fee:       ${fmt(r.feeWei, ZERO)}`);
    const tag = { tagVerified: r.tagVerified, codes: r.codes };
    console.log(`  verifyTag: ${JSON.stringify(tag)}`);
    if (!tag.tagVerified) console.error("  WARNING: this transaction does NOT carry our attribution code.");
    return { hash: r.txHash, tag };
  }
  const result = await ctx.client.execute({ wallet: ctx.wallet, signer: ctx.signer, calls: [call], agentIdentity: false });
  console.log(`\n${label}: ${result.status}${result.statusCode !== undefined ? ` (relay code ${result.statusCode})` : ""}`);
  if (!result.transactionHash) throw new Error(`${label}: no transaction hash (callsId ${result.callsId})`);
  console.log(`  tx:        ${result.transactionHash}`);
  console.log(`  celoscan:  ${explorerTx(network, result.transactionHash)}`);
  if (result.status !== "CONFIRMED") throw new Error(`${label} did not confirm (status ${result.status})`);
  const tag = await verifyTag(publicClient, result.transactionHash, ctx.env.ATTRIBUTION_CODE);
  console.log(`  verifyTag: ${JSON.stringify(tag)}`);
  if (!tag.tagVerified) {
    // SDK 1.2.0 retries refused tagged calls untagged without saying so (Q-TAG-6).
    console.error("  WARNING: this transaction does NOT carry our attribution code. Do not submit it as the tagged tx.");
  }
  return { hash: result.transactionHash, tag };
}

let agentId = resumeId;
if (agentId === undefined) {
  const call = mode === "github" ? buildRegisterUrlCall(chainId, cardUrl) : buildRegisterCall(chainId, card);
  const mint = await send("STEP 1 register", call);
  const receipt = await publicClient.getTransactionReceipt({ hash: mint.hash });
  agentId = findAgentId(receipt.logs, registry, wallet);
  evidence["register"] = { tx: mint.hash, celoscan: explorerTx(network, mint.hash), ...mint.tag };
  if (agentId === undefined) {
    saveEvidence();
    throw new Error(`register confirmed but no Registered event for ${wallet} at ${registry} in ${mint.hash}; read the logs to find the agentId`);
  }
  console.log(`  agentId:   ${agentId}`);
}
const page = agentPageUrl(chainId, agentId);
evidence["agentId"] = agentId;
evidence["agentPage"] = page ?? null;

const done = completeCard(card, agentId, chainId);
if (mode === "github") {
  writeCard(done, `step 2: now carries agentId ${agentId}`);
  console.log(`  Commit and push ${AGENT_CARD_PATH} so ${cardUrl} serves the completed card.`);
} else {
  try {
    const upd = await send("STEP 2 setAgentURI", buildSetUriCall(chainId, agentId, done));
    evidence["setAgentURI"] = { tx: upd.hash, celoscan: explorerTx(network, upd.hash), ...upd.tag };
    writeCard(done, `copy of the onchain record, agentId ${agentId}`);
  } catch (e) {
    console.error(`\nStep 2 failed: ${(e as Error).message}\nThe identity exists. Resume with: --uri data --agent-id ${agentId}`);
    saveEvidence();
    process.exit(1);
  }
}

console.log(`\nERC-8004 identity #${agentId} owned by ${wallet}`);
if (page) console.log(`8004scan:  ${page}`);
console.log('Paste the step-1 tx hash into the hackathon entry\'s "Verify" box, then use "Check on Celo".');
saveEvidence();
