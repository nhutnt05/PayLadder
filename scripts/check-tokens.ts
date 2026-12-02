// Read-only: prints onchain decimals for the 7 tokens in packages/chain/src/tokens.mainnet.ts.
// Safe to run anywhere: no keys, no signing, no transactions.
//   pnpm build && pnpm tsx scripts/check-tokens.ts
// Uses CELO_RPC_URL from .env, or Celo's public RPC (forno.celo.org) when unset.
import { existsSync } from "node:fs";
import {
  assertCeloMainnet,
  CELO_PUBLIC_RPC_URL,
  createCeloPublicClient,
  readDecimalsTable,
} from "@payladder/chain";

if (existsSync(".env")) process.loadEnvFile(".env");

const rpcUrl = process.env.CELO_RPC_URL || CELO_PUBLIC_RPC_URL;
// Print only the host: provider URLs often embed an API key in the path or query.
console.log(`RPC: ${new URL(rpcUrl).host}${process.env.CELO_RPC_URL ? "" : " (default, CELO_RPC_URL unset)"}`);

const client = createCeloPublicClient(rpcUrl);
await assertCeloMainnet(client);
console.log("Chain: 42220 (Celo mainnet)\n");

const rows = await readDecimalsTable(client);
const header = ["token", "address", "expected", "onchain", "symbol()", "status"];
const lines = rows.map((r) => [
  r.symbol,
  r.address,
  r.expected === null ? "null" : String(r.expected),
  String(r.onchain),
  r.onchainSymbol ?? "?",
  r.status,
]);
const widths = header.map((h, i) => Math.max(h.length, ...lines.map((l) => (l[i] ?? "").length)));
const fmt = (cols: string[]) => cols.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
console.log(fmt(header));
console.log(widths.map((w) => "-".repeat(w)).join("  "));
for (const l of lines) console.log(fmt(l));

const bad = rows.filter((r) => r.status === "mismatch");
if (bad.length > 0) {
  console.error(`\nMISMATCH: ${bad.map((r) => r.symbol).join(", ")}. The agent must not start.`);
  process.exit(1);
}
console.log(`\n${rows.length} tokens read. "unverified" = no expected value yet; record it in docs/01 §7.`);
