// Appends the hackathon's ERC-8021 attribution tag to any Celo mainnet calldata, before signing.
// Prints only data: it signs and sends nothing.
//
//   pnpm tsx scripts/tag-calldata.ts --data 0x<calldata> [--code celo_1cf70e86ddb2]
//   pnpm tsx scripts/tag-calldata.ts --check 0x<calldata>      # decode the tag of existing calldata
//
// --code defaults to ATTRIBUTION_CODE from .env. Tag codes: payladder,<code> (packages/chain/src/tag.ts).
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readAttributionCodes, withAttributionTag } from "@payladder/chain";
import type { Hex } from "viem";

const rootEnv = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const { values } = parseArgs({ options: { data: { type: "string" }, check: { type: "string" }, code: { type: "string" } }, strict: true });

if (values.check) {
  const codes = readAttributionCodes(values.check as Hex);
  console.log(codes.length ? `ERC-8021 codes: ${codes.join(",")}` : "No ERC-8021 tag.");
  process.exit(0);
}
if (!values.data) throw new Error("--data 0x<calldata> is required (or --check 0x<calldata>)");
const code = values.code ?? process.env["ATTRIBUTION_CODE"];
if (!code) throw new Error("--code is required (or set ATTRIBUTION_CODE in .env)");
const tagged = withAttributionTag(values.data as Hex, code);
console.log(`codes:  ${readAttributionCodes(tagged).join(",")}`);
console.log(`data:   ${tagged}`);
