// OWNER MACHINE ONLY. Revokes the agent session in .session/agent.session.json in one transaction
// (PL-WAL-02). Signed by the admin key; the session key is not needed.
//   pnpm tsx scripts/owner/revoke-session.ts --network sepolia|mainnet [--dry-run]
// Docs: https://docs.altana.network/sdk/revoke-session
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  ALTANA_NETWORKS,
  assertArmed,
  createNetworkPublicClient,
  DEFAULT_SESSION_JSON_PATH,
  DEFAULT_SESSION_KEY_PATH,
  explorerTx,
  formatQuoteLine,
  parseNetwork,
  readSessionEnvelope,
  SessionRevokeError,
  TOKENS,
  verifyTag,
  type SessionLeg,
} from "@payladder/chain";
import { fromBase as baseToDecimal } from "@payladder/core";
import { chainLabel, ownerContext, saveTxEvidence } from "./common.js";

const { values } = parseArgs({
  options: { network: { type: "string" }, "dry-run": { type: "boolean", default: false } },
  strict: true,
});
const network = parseNetwork(values.network);
const cfg = ALTANA_NETWORKS[network];
const envelope = readSessionEnvelope(DEFAULT_SESSION_JSON_PATH);
if (envelope.network !== network) {
  throw new Error(`${DEFAULT_SESSION_JSON_PATH} was granted on ${envelope.network}, not ${network}`);
}
const ctx = await ownerContext(network);
if (ctx.wallet.address.toLowerCase() !== envelope.walletAddress.toLowerCase()) {
  throw new Error(`Session belongs to ${envelope.walletAddress}, admin key opens ${ctx.wallet.address}`);
}

console.log(`Network: ${chainLabel(network)}`);
console.log(`Wallet:  ${ctx.wallet.address}`);
console.log(`Session: keyId ${envelope.keyId}, expires ${new Date(envelope.session.expiry * 1000).toISOString()}`);

// A bare public key is accepted and read as secp256k1, which ours is (docs).
const opts = {
  wallet: ctx.wallet,
  signer: ctx.signer,
  session: envelope.session.publicKey,
  ...(network === "mainnet" ? { feeToken: TOKENS.USDT.address } : {}),
};

if (values["dry-run"]) {
  const quote = await ctx.client.quoteRevokeSession(opts);
  console.log("DRY RUN: quoteRevokeSession (nothing signed or sent)");
  for (const line of quote.lines) console.log(`  ${formatQuoteLine(line, cfg)}`);
  for (const b of quote.balances) {
    console.log(`  balance ${b.symbol}: ${baseToDecimal(b.balance, b.decimals)}, needed ${baseToDecimal(b.needed, b.decimals)} -> ${b.sufficient ? "OK" : "INSUFFICIENT"}`);
  }
  process.exit(0);
}

assertArmed(ctx.env.flags);
const printLegs = (legs: readonly SessionLeg[]) => {
  for (const leg of legs) {
    console.log(`  leg ${leg.kind} chain ${leg.chainId}: ${leg.status}${leg.transactionHash ? ` ${leg.transactionHash}` : ""}${leg.reason ? ` (${leg.reason})` : ""}`);
  }
};

let result;
try {
  result = await ctx.client.revokeSession({
    ...opts,
    onStatus: (status, detail) => console.log(`  [${status}]${detail ? ` chain ${detail.chainId}` : ""}`),
  });
} catch (err) {
  if (err instanceof SessionRevokeError) {
    console.error(`Revoke FAILED: ${err.message}`);
    printLegs(err.result.legs);
    process.exit(1);
  }
  throw err;
}

console.log(`\nstatus:          ${result.status}`);
console.log(`transactionHash: ${result.transactionHash ?? "(none)"}`);
if (result.transactionHash) console.log(`explorer:        ${explorerTx(network, result.transactionHash)}`);
printLegs(result.legs);
if (result.status !== "revoked") process.exit(1);

if (result.transactionHash) {
  const publicClient = createNetworkPublicClient(network, network === "mainnet" ? ctx.env.CELO_RPC_URL : undefined);
  const tag = await verifyTag(publicClient, result.transactionHash, ctx.env.ATTRIBUTION_CODE);
  console.log(`verifyTag: ${JSON.stringify(tag)}`);
  const saved = saveTxEvidence("revoke", network, {
    wallet: ctx.wallet.address,
    keyId: envelope.keyId,
    tx: result.transactionHash,
    celoscan: explorerTx(network, result.transactionHash),
    ...tag,
  });
  console.log(`Evidence saved to ${saved}`);
}

// Archive the revoked session so a new grant can be made. Nothing is deleted.
const archive = join(".session", "revoked", `${envelope.keyId.slice(0, 18)}-${Date.now()}`);
mkdirSync(archive, { recursive: true, mode: 0o700 });
renameSync(DEFAULT_SESSION_JSON_PATH, join(archive, "agent.session.json"));
renameSync(DEFAULT_SESSION_KEY_PATH, join(archive, "agent.key"));
console.log(`Revoked session archived to ${archive}/. A revoked key can never be reactivated.`);
