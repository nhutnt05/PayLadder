// Live status of the agent's Altana session (D2-A1). Read-only: sends nothing, needs no arming.
//   pnpm tsx scripts/session-status.ts [--network mainnet|sepolia]
// Spent-this-period is not readable through a documented SDK call (docs.altana.network/sdk/balances),
// so remaining caps are shown as "limit (spent: unknown)" next to the wallet's actual balances.
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { createAltanaSessionWallet } from "@payladder/altana";
import { createNetworkPublicClient, parseNetwork, SessionLoadError, TOKEN_LIST } from "@payladder/chain";
import { fromBase } from "@payladder/core";
import { erc20Abi } from "viem";

if (existsSync(".env")) process.loadEnvFile(".env");
const { values } = parseArgs({ options: { network: { type: "string", default: "mainnet" } }, strict: true });
const network = parseNetwork(values.network);

let wallet;
try {
  wallet = createAltanaSessionWallet({ network });
} catch (e) {
  if (e instanceof SessionLoadError) {
    console.log(`No usable session: ${e.message}`);
    console.log("Grant one on the owner machine: pnpm tsx scripts/owner/grant-session.ts --network " + network);
    process.exit(1);
  }
  throw e;
}

const s = await wallet.status();
const left = Math.floor((s.expiresAt.getTime() - Date.now()) / 1000);
console.log(`Wallet:   ${s.address}`);
console.log(`Expires:  ${s.expiresAt.toISOString()}  (${s.expired ? "EXPIRED" : `${Math.floor(left / 86400)} d ${Math.floor((left % 86400) / 3600)} h left`})`);
console.log(`Revoked:  ${s.revoked === undefined ? "unknown (key read failed)" : s.revoked ? "YES" : "no"}`);

const pc = createNetworkPublicClient(network, network === "mainnet" ? process.env.CELO_RPC_URL || undefined : undefined);
const meta = (addr: string | undefined) => TOKEN_LIST.find((t) => addr && t.address.toLowerCase() === addr.toLowerCase());
console.log("\nSpend caps (fixed UTC periods):");
for (const c of s.caps) {
  const m = meta(c.token);
  const dec = c.token === undefined ? 18 : (m?.expectedDecimals ?? null);
  const sym = c.token === undefined ? "native" : (m?.symbol ?? c.token);
  const human = (v: bigint) => (dec === null ? `${v} raw` : `${fromBase(v, dec)} ${sym}`);
  const spent = c.spentThisPeriod === undefined ? "spent: unknown" : `spent ${human(c.spentThisPeriod)}, left ${human(c.limit - c.spentThisPeriod)}`;
  const bal =
    c.token === undefined
      ? await pc.getBalance({ address: s.address })
      : await pc.readContract({ address: c.token, abi: erc20Abi, functionName: "balanceOf", args: [s.address] });
  console.log(`  ${sym.padEnd(6)} limit ${human(c.limit)} per ${c.period}  (${spent})  wallet holds ${human(bal)}`);
}
if (s.unknown.length) console.log(`\nUnknown (no documented read): ${s.unknown.join(", ")}`);
