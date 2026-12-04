// OWNER MACHINE ONLY. Grants the PayLadder agent a scoped session key (PL-WAL-01).
//
//   pnpm tsx scripts/owner/grant-session.ts --network sepolia [--dry-run]
//   pnpm tsx scripts/owner/grant-session.ts --network mainnet --local cNGN --local-cap 60000 \
//       --swap-selector 0x12345678 [--reactor 0x...] [--expiry 2026-12-31T00:00:00Z] [--dry-run]
//
// --dry-run prices the grant with client.quoteGrantSession and sends nothing.
// A real grant needs DRY_RUN=false and MAINNET_ARMED=true in .env.owner (rule 5), on both networks.
//
// Docs: https://docs.altana.network/sdk/grant-session, https://docs.altana.network/concepts/sessions
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  ALTANA_NETWORKS,
  assertArmed,
  createNetworkPublicClient,
  DEFAULT_SESSION_JSON_PATH,
  DEFAULT_SESSION_KEY_PATH,
  explorerTx,
  formatQuoteLine,
  newSessionPrivateKey,
  parseNetwork,
  readDecimalsTable,
  readSessionKey,
  serializeSession,
  signerFromPrivateKey,
  TOKENS,
  verifyTag,
  writeSessionEnvelope,
  writeSessionKeyFile,
  type SessionPermissions,
  type TokenSymbol,
} from "@payladder/chain";
import { fromBase as baseToDecimal } from "@payladder/core";
import { chainLabel, DEFAULT_EXPIRY, ownerContext, parseExpiry, saveTxEvidence } from "./common.js";
import { buildMainnetPermissions, MAINNET_DEFAULT_REACTOR } from "./policy.mainnet.js";
import { buildSepoliaPermissions } from "./policy.sepolia.js";

const { values } = parseArgs({
  options: {
    network: { type: "string" },
    "dry-run": { type: "boolean", default: false },
    local: { type: "string" },
    "local-cap": { type: "string" },
    "swap-selector": { type: "string" },
    reactor: { type: "string", default: MAINNET_DEFAULT_REACTOR },
    expiry: { type: "string", default: DEFAULT_EXPIRY },
    // Q-ALT-11: the first admin action auto-registers an ERC-8004 identity in an UNTAGGED tx.
    // Off by default; ERC-8004 registration is done in D2-A2.
    "agent-identity": { type: "boolean", default: false },
  },
  strict: true,
});

const network = parseNetwork(values.network);
const dryRun = values["dry-run"];
const expiry = parseExpiry(values.expiry);
const cfg = ALTANA_NETWORKS[network];
const ctx = await ownerContext(network);
const publicClient = createNetworkPublicClient(network, network === "mainnet" ? ctx.env.CELO_RPC_URL : undefined);

// ---- Policy -------------------------------------------------------------------------------
let permissions: SessionPermissions;
let feeToken: `0x${string}` | undefined;
const symbolOf = new Map<string, { symbol: string; decimals: number }>();

if (network === "mainnet") {
  const localSymbols = (values.local ?? "").split(",").filter(Boolean);
  const localCaps = (values["local-cap"] ?? "").split(",").filter(Boolean);
  if (localSymbols.length === 0 || localSymbols.length !== localCaps.length) {
    throw new Error("--local and --local-cap must list the same number of entries, e.g. --local cNGN --local-cap 60000");
  }
  if (!values["swap-selector"]) {
    throw new Error("--swap-selector is required on mainnet: first 4 bytes of transactions.swap.data (D1-B2 quote-probe)");
  }
  const locals = localSymbols.map((s) => {
    if (!(s in TOKENS) || s === "USDT") throw new Error(`unknown local token ${s}`);
    return TOKENS[s as TokenSymbol];
  });
  // Decimals read onchain right now (PL-FX-06), not taken from config.
  const table = await readDecimalsTable(publicClient, [TOKENS.USDT, ...locals]);
  const bad = table.filter((r) => r.status === "mismatch");
  if (bad.length > 0) throw new Error(`decimals mismatch: ${bad.map((r) => r.symbol).join(", ")}`);
  for (const r of table) symbolOf.set(r.address.toLowerCase(), { symbol: r.symbol, decimals: r.onchain });

  permissions = buildMainnetPermissions({
    usdt: TOKENS.USDT,
    reactor: values.reactor as `0x${string}`,
    swapSelector: values["swap-selector"],
    locals: locals.map((token, i) => ({
      token,
      onchainDecimals: table.find((r) => r.symbol === token.symbol)?.onchain ?? -1,
      capDecimal: localCaps[i] ?? "",
    })),
  });
  feeToken = TOKENS.USDT.address; // relay fees in USD₮, sharing the 40 USD₮/day cap (Q-ALT-9)
} else {
  permissions = buildSepoliaPermissions();
  feeToken = undefined; // native S-CELO
}

console.log(`Network:  ${chainLabel(network)}`);
console.log(`Wallet:   ${ctx.wallet.address}`);
console.log(`Expiry:   ${new Date(expiry * 1000).toISOString()}`);
console.log(`Agent identity auto-registration: ${values["agent-identity"] ? "ON (untagged tx, Q-ALT-11)" : "off"}`);
console.log("Allowed calls:");
for (const c of permissions.calls ?? []) {
  const to = "to" in c ? c.to : "(any contract)";
  const label = "to" in c ? (symbolOf.get(c.to.toLowerCase())?.symbol ?? "") : "";
  console.log(`  ${to} ${label.padEnd(5)} ${"signature" in c ? c.signature : "(any method)"}`);
}
console.log("Daily spend caps (UTC day):");
for (const s of permissions.spend ?? []) {
  const meta = s.token
    ? symbolOf.get(s.token.toLowerCase())
    : { symbol: cfg.chain.nativeCurrency.symbol, decimals: cfg.chain.nativeCurrency.decimals };
  const human = meta ? `${baseToDecimal(s.limit, meta.decimals)} ${meta.symbol}` : "?";
  console.log(`  ${(s.token ?? "native").padEnd(42)} ${s.limit} raw = ${human} per ${s.period}`);
}
console.log("");

const base = {
  wallet: ctx.wallet,
  signer: ctx.signer,
  permissions,
  expiry,
  ...(feeToken ? { feeToken } : {}),
  ...(values["agent-identity"] ? {} : { agentIdentity: false as const }),
};

// ---- Dry run: price it, send nothing ----------------------------------------------------------
if (dryRun) {
  const sessionSigner = signerFromPrivateKey(newSessionPrivateKey()); // in memory only, discarded
  const quote = await ctx.client.quoteGrantSession({ ...base, sessionSigner });
  console.log("DRY RUN: quoteGrantSession (nothing signed or sent)");
  for (const line of quote.lines) console.log(`  ${formatQuoteLine(line, cfg)}`);
  for (const b of quote.balances) {
    console.log(
      `  balance ${b.symbol}: ${baseToDecimal(b.balance, b.decimals)}, needed ${baseToDecimal(b.needed, b.decimals)}` +
        ` -> ${b.sufficient ? "OK" : `INSUFFICIENT${b.reason ? ` (${b.reason})` : ""}`}`,
    );
  }
  console.log(`  complete quote: ${quote.complete}`);
  process.exit(0);
}

// ---- Real grant ---------------------------------------------------------------------------------
assertArmed(ctx.env.flags);
if (existsSync(DEFAULT_SESSION_JSON_PATH)) {
  throw new Error(
    `${DEFAULT_SESSION_JSON_PATH} exists: a session is already granted. Revoke it first (revoke-session.ts).`,
  );
}
// The key is written BEFORE the grant so a crash cannot strand a live authorization. If a previous
// attempt failed after writing it, reuse it: granting again with the same key is safe (docs).
let sessionKey: `0x${string}`;
if (existsSync(DEFAULT_SESSION_KEY_PATH)) {
  sessionKey = readSessionKey(DEFAULT_SESSION_KEY_PATH);
  console.log(`Reusing session key from ${DEFAULT_SESSION_KEY_PATH} (earlier attempt did not finish).`);
} else {
  sessionKey = newSessionPrivateKey();
  writeSessionKeyFile(DEFAULT_SESSION_KEY_PATH, sessionKey);
  console.log(`Session key written to ${DEFAULT_SESSION_KEY_PATH} (mode 600).`);
}

const result = await ctx.client.grantSession({
  ...base,
  sessionSigner: signerFromPrivateKey(sessionKey),
  onStatus: (status, detail) => console.log(`  [${status}]${detail ? ` chain ${detail.chainId}` : ""}`),
});

console.log(`\nstatus:          ${result.status}`);
console.log(`keyId:           ${result.keyId}`);
console.log(`transactionHash: ${result.transactionHash ?? "(none)"}`);
if (result.transactionHash) console.log(`explorer:        ${explorerTx(network, result.transactionHash)}`);
for (const leg of result.legs) {
  console.log(`  leg ${leg.kind} chain ${leg.chainId}: ${leg.status}${leg.transactionHash ? ` ${leg.transactionHash}` : ""}${leg.reason ? ` (${leg.reason})` : ""}`);
}
for (const a of result.agentIdentities ?? []) console.log(`  agentIdentity: ${JSON.stringify(a)}`);

if (result.status !== "granted") {
  console.error("\nGrant FAILED. Session file not written; the key file is kept so a retry reuses it.");
  process.exit(1);
}

writeSessionEnvelope(DEFAULT_SESSION_JSON_PATH, {
  version: 1,
  network,
  chainId: cfg.chainId,
  walletAddress: ctx.wallet.address,
  keyId: result.keyId,
  ...(result.transactionHash ? { transactionHash: result.transactionHash } : {}),
  grantedAt: new Date().toISOString(),
  session: serializeSession(result),
});
console.log(`Session written to ${DEFAULT_SESSION_JSON_PATH}.`);

if (result.transactionHash) {
  const tag = await verifyTag(publicClient, result.transactionHash, ctx.env.ATTRIBUTION_CODE);
  console.log(`verifyTag: ${JSON.stringify(tag)}`);
  const saved = saveTxEvidence("grant", network, {
    wallet: ctx.wallet.address,
    keyId: result.keyId,
    tx: result.transactionHash,
    celoscan: explorerTx(network, result.transactionHash),
    ...tag,
  });
  console.log(`Evidence saved to ${saved}`);
  if (!tag.tagVerified) {
    console.log(
      "  Note: SDK 1.2.0 tags only execute() transactions; grantSession is not passed the appCode (Q-TAG-5).",
    );
  }
}
const registration = await result.registration;
for (const leg of registration) console.log(`  registry ${leg.chainId}: ${leg.status}${leg.reason ? ` (${leg.reason})` : ""}`);
