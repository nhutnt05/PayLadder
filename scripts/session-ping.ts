// Smallest real session execute (D2-A1): USD₮ approve(reactor, 0). Moves no funds; the relay fee is
// paid in USD₮ from the session's cap. Measures latency (submit -> confirmed) and checks the tag.
//   pnpm tsx scripts/session-ping.ts --dry-run   # relay quote only (simulates; signs and sends nothing)
//   pnpm tsx scripts/session-ping.ts             # needs DRY_RUN=false and MAINNET_ARMED=true in .env
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createAltanaSessionWallet, SessionWalletError } from "@payladder/altana";
import { explorerTx, TOKENS } from "@payladder/chain";
import { fromBase } from "@payladder/core";
import { encodeFunctionData, erc20Abi } from "viem";
import { MAINNET_DEFAULT_REACTOR } from "./owner/policy.mainnet.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values } = parseArgs({
  options: { "dry-run": { type: "boolean", default: false }, reactor: { type: "string", default: MAINNET_DEFAULT_REACTOR } },
  strict: true,
});

const reactor = values.reactor as `0x${string}`;
const call = {
  to: TOKENS.USDT.address,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [reactor, 0n] }),
};
const wallet = createAltanaSessionWallet({ network: "mainnet" });
console.log(`Wallet ${wallet.address}: USD₮.approve(${reactor}, 0)`);

const q = await wallet.simulate([call]);
console.log(`Quote: max fee ${q.feeToken.toLowerCase() === TOKENS.USDT.address.toLowerCase() ? `${fromBase(q.fee, 6)} USD₮` : `${q.fee} of ${q.feeToken}`}` +
  `${q.feeTokenDeficit > 0n ? `, SHORT by ${q.feeTokenDeficit}` : ""}`);
if (values["dry-run"]) {
  console.log("DRY RUN: nothing signed or sent.");
  process.exit(0);
}

try {
  const out = await wallet.execute([call]);
  console.log(`\nCONFIRMED in ${out.latencyMs} ms`);
  console.log(`  tx:        ${out.txHash}`);
  console.log(`  explorer:  ${explorerTx("mainnet", out.txHash)}`);
  console.log(`  tag:       ${out.tagVerified ? "verified" : "MISSING (Q-TAG-6)"}  codes ${JSON.stringify(out.codes)}`);
  mkdirSync(join("docs", "evidence"), { recursive: true });
  const file = join("docs", "evidence", `${new Date().toISOString().replace(/[:.]/g, "-")}-session-ping.json`);
  writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), wallet: wallet.address, call: "USDT.approve(reactor,0)", reactor, ...out }, null, 2)}\n`);
  console.log(`  saved ${file}`);
} catch (e) {
  if (e instanceof SessionWalletError) {
    console.error(`\n${e.kind}${e.statusCode !== undefined ? ` (relay code ${e.statusCode})` : ""}: ${e.message}`);
    if (e.callsId) console.error(`  callsId ${e.callsId}`);
    process.exit(1);
  }
  throw e;
}
