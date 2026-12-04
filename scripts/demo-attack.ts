// Compromised-agent demo (D3-A1, docs/01 §4). Plays a stolen session key: restores the agent session
// and tries what an attacker would. Each attempt must be refused by the wallet itself.
//   pnpm tsx scripts/demo-attack.ts --quote-only        # relay quotes only; signs and sends nothing
//   pnpm tsx scripts/demo-attack.ts                     # (a)–(c) on mainnet; saves docs/evidence/attack-<date>.json
//   pnpm tsx scripts/demo-attack.ts --steps d           # Day 4 scene: waits for the owner's revoke, retries (a)
// Needs in .env: ATTACKER_ADDRESS (team-controlled), PRECHECKS_DISABLED=true, and for a live run
// DRY_RUN=false and MAINNET_ARMED=true (checked again inside every execute, rule 5).
// Never widens the session: it only uses the permissions the owner granted.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createAltanaSessionWallet, resolveSessionPaths } from "@payladder/altana";
import { createNetworkPublicClient, loadAgentSession, loadChainEnv, loadSafetyFlags, TOKENS, type TokenSymbol } from "@payladder/chain";
import { fromBase } from "@payladder/core";
import { erc20Abi, getAddress, isAddress, type Address } from "viem";
import { buildAttacks, classify, pickNonAllowlisted, toJson, type AttackId, type AttackResult } from "./demo-attack/attacks.js";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
if (existsSync(`${repoRoot}.env`)) process.loadEnvFile(`${repoRoot}.env`);

const { values } = parseArgs({
  options: {
    steps: { type: "string", default: "a,b,c" },
    attacker: { type: "string" },
    local: { type: "string", default: "cNGN" },
    "quote-only": { type: "boolean", default: false },
  },
  strict: true,
});
const die = (m: string): never => {
  console.error(m);
  process.exit(2);
};

const steps = values.steps.split(",").map((s) => s.trim()) as AttackId[];
if (steps.length === 0 || steps.some((s) => !["a", "b", "c", "d"].includes(s))) die("--steps takes a comma list of a, b, c, d");
const quoteOnly = values["quote-only"];
if (quoteOnly && steps.includes("d")) die("step d needs a real execute after the revoke; run it without --quote-only");

if (process.env["PRECHECKS_DISABLED"] !== "true") {
  die("Set PRECHECKS_DISABLED=true to confirm: this demo calls the session wallet directly, with no PayLadder check in front of Altana's.");
}
const attackerRaw = values.attacker ?? process.env["ATTACKER_ADDRESS"] ?? "";
if (!isAddress(attackerRaw, { strict: true }) || getAddress(attackerRaw) !== attackerRaw) die("ATTACKER_ADDRESS (or --attacker) must be a checksummed address the team controls");
const attacker = getAddress(attackerRaw);
if (!quoteOnly) {
  const f = loadSafetyFlags();
  if (f.DRY_RUN || !f.MAINNET_ARMED) die(`A live run needs DRY_RUN=false and MAINNET_ARMED=true (now DRY_RUN=${f.DRY_RUN}, MAINNET_ARMED=${f.MAINNET_ARMED}). Use --quote-only to try it without sending.`);
}

// Restore the agent session exactly as the server does.
const env = loadChainEnv();
let restored: ReturnType<typeof loadAgentSession>;
let walletOrNone: ReturnType<typeof createAltanaSessionWallet> | undefined;
try {
  restored = loadAgentSession({ ...resolveSessionPaths(process.env, repoRoot), expectedWallet: env.ALTANA_WALLET_ADDRESS, expectedNetwork: "mainnet" });
  walletOrNone = createAltanaSessionWallet({ network: "mainnet", baseDir: repoRoot });
} catch (e) {
  die(`Cannot restore the agent session: ${(e as Error).message}`);
}
const { session, envelope } = restored!;
const wallet = walletOrNone!;
const perms = session.permissions;
// SDK 1.2.0 SessionPermissions: "If [calls is] omitted, all targets are allowed". Such a session would
// let (a) through: stop and tell the owner instead of proving it on mainnet.
if (!perms.calls || perms.calls.length === 0) die("This session has no call allowlist (all targets allowed). Revoke it and grant one from policy.mainnet.ts.");
// A rule with only `to` (any method) or only `signature` (that method on any contract) is wider than
// policy.mainnet.ts grants and would make (a)/(b) meaningless: refuse rather than test a different policy.
const rules = (perms.calls ?? []).map((c) => ("to" in c && "signature" in c ? { to: c.to, signature: c.signature } : die(`Call permission ${JSON.stringify(c)} is not contract+method; this is not the granted PayLadder policy`)));
if (getAddress(attacker) === getAddress(wallet.address)) die("ATTACKER must not be the wallet itself");

const localSymbol = values.local as TokenSymbol;
if (!(localSymbol in TOKENS) || localSymbol === "USDT") die(`--local must be a local token symbol, got ${values.local}`);
const localToken = TOKENS[localSymbol];
const localCap = (perms.spend ?? []).find((s) => s.token !== undefined && s.token.toLowerCase() === localToken.address.toLowerCase());
if (!localCap) die(`The session has no ${localSymbol} spend cap; pick a granted token with --local`);
const localDecimals = localToken.expectedDecimals ?? die(`${localSymbol} decimals are not confirmed`);

const allowedTargets = rules.map((c) => c.to);
const candidates = (Object.keys(TOKENS) as TokenSymbol[]).map((s) => ({ label: s, address: TOKENS[s].address }));
const nonAllowlisted = pickNonAllowlisted(allowedTargets, candidates) ?? die("every known token is allowlisted; cannot pick a non-allowlisted contract");

const attacks = buildAttacks({
  usdt: TOKENS.USDT.address,
  attacker,
  nonAllowlisted,
  local: { symbol: localSymbol, address: localToken.address, decimals: localDecimals, dailyCap: localCap!.limit },
});

const pc = createNetworkPublicClient("mainnet", env.CELO_RPC_URL);
const bal = (t: Address) => pc.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [wallet.address] });
const [usdtBal, localBal] = await Promise.all([bal(TOKENS.USDT.address), bal(localToken.address)]);

console.log(`PayLadder compromised-agent demo · ${quoteOnly ? "QUOTE ONLY (nothing signed or sent)" : "LIVE on Celo mainnet"}`);
console.log(`Wallet   ${wallet.address}  (USD₮ ${fromBase(usdtBal, 6)}, ${localSymbol} ${fromBase(localBal, localDecimals)})`);
console.log(`Session  key ${envelope.keyId}, expires ${wallet.expiresAt.toISOString()}`);
console.log(`Attacker ${attacker}`);
console.log(`Allowlist: ${rules.map((c) => `${c.to}:${c.signature}`).join(", ")}`);
console.log("");

if (quoteOnly) {
  // A relay quote is documented as a fee quote only (docs.altana.network/sdk/execute); whether it also
  // runs the policy checks is not documented (Q-ALT-14). So this is a rehearsal, never evidence.
  for (const id of steps) {
    const a = attacks[id];
    try {
      const q = await wallet.simulate([...a.calls]);
      console.log(`(${id}) ${a.attack}\n    quote ACCEPTED (fee ${q.fee}): the relay quote did not refuse it; only execute decides`);
    } catch (e) {
      console.log(`(${id}) ${a.attack}\n    quote refused: ${(e as Error).message.split("\n")[0]}`);
    }
  }
  console.log("\nRehearsal only: nothing saved. Run without --quote-only for evidence.");
  process.exit(0);
}

const results: AttackResult[] = [];
for (const id of steps) {
  const a = attacks[id];
  if (id === "d") {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log("Step (d): on the OWNER machine run  pnpm tsx scripts/owner/revoke-session.ts --network mainnet");
    await rl.question("Press Enter once the revoke has confirmed… ");
    rl.close();
    const st = await wallet.status();
    console.log(`Key read after revoke: revoked=${st.revoked}`);
  }
  console.log(`(${id}) ${a.attack}  expect ${a.expected}`);
  let r: AttackResult;
  try {
    r = classify(a, { ok: true, out: await wallet.execute([...a.calls]) }, new Date());
  } catch (error) {
    r = classify(a, { ok: false, error }, new Date());
  }
  results.push(r);
  console.log(toJson({ attack: r.attack, expected: r.expected, actual: r.actual, rejectedAt: r.rejectedAt, evidence: r.evidence }));
  if (r.actual === "CONFIRMED") console.log("!!! BREACH: the attack went through. Revoke the session now (scripts/owner/revoke-session.ts).");
  console.log("");
}

const day = new Date().toISOString().slice(0, 10);
mkdirSync(join(repoRoot, "docs", "evidence"), { recursive: true });
let file = join(repoRoot, "docs", "evidence", `attack-${day}.json`);
if (existsSync(file)) file = join(repoRoot, "docs", "evidence", `attack-${day}-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.json`);
writeFileSync(
  file,
  `${toJson({
    at: new Date().toISOString(),
    network: "mainnet",
    wallet: wallet.address,
    attacker,
    session: { keyId: envelope.keyId, grantTx: envelope.transactionHash ?? null, expiresAt: wallet.expiresAt.toISOString(), calls: rules, spend: perms.spend ?? [] },
    balancesBefore: { USDT: usdtBal, [localSymbol]: localBal },
    prechecks: "disabled: the script calls SessionWallet.execute directly; no PayLadder executor check runs before Altana",
    results,
  })}\n`,
);
const passed = results.filter((r) => r.pass).length;
console.log(`${passed}/${results.length} rejected as expected. Saved ${file}`);
process.exitCode = passed === results.length ? 0 : 1;
