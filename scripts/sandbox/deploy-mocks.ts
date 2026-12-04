// SANDBOX ONLY (Celo Sepolia 11142220). Deploys the two mock contracts of the public sandbox from the
// faucet key: MockToken twice (tUSDT and tNGN, 6 decimals) and MockReactor, then lets the reactor mint
// tNGN. Writes packages/sandbox/deployment.celo-sepolia.json (addresses + tx hashes, no secret).
//   pnpm tsx scripts/sandbox/deploy-mocks.ts            # checks the faucet balance, then deploys
//   pnpm tsx scripts/sandbox/deploy-mocks.ts --check    # balance only, sends nothing
// The faucet key is read from SANDBOX_FAUCET_KEY_PATH (default .sandbox/faucet.key) and never printed.
// Mainnet is impossible here: every client is built for chainId 11142220 and the RPC is checked.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createFaucetSigner, sandboxPublicClient, SANDBOX_CHAIN_ID } from "@payladder/chain/sandbox";
import { fromBase } from "@payladder/core";
import { MockReactorAbi, MockReactorBytecode, MockTokenAbi, MockTokenBytecode, SANDBOX_EXPLORER } from "@payladder/sandbox";
import { encodeFunctionData, type Hex } from "viem";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
if (existsSync(join(repoRoot, ".env"))) process.loadEnvFile(join(repoRoot, ".env"));
const { values } = parseArgs({ options: { check: { type: "boolean", default: false }, force: { type: "boolean", default: false } } });

const keyPath = join(repoRoot, process.env["SANDBOX_FAUCET_KEY_PATH"] ?? ".sandbox/faucet.key");
if (!existsSync(keyPath)) throw new Error(`faucet key not found at ${keyPath}`);
const key = readFileSync(keyPath, "utf8").trim() as Hex;
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("faucet key file is not a 32-byte hex key");

const out = join(repoRoot, "packages/sandbox/deployment.celo-sepolia.json");
const rpc = process.env["SANDBOX_RPC_URL"];
const pub = sandboxPublicClient(rpc);
const chainId = await pub.getChainId();
if (chainId !== SANDBOX_CHAIN_ID) throw new Error(`RPC is chain ${chainId}, expected Celo Sepolia ${SANDBOX_CHAIN_ID}`);

const faucet = createFaucetSigner(key, rpc);
const balance = await pub.getBalance({ address: faucet.address });
console.log(`Faucet ${faucet.address}: ${fromBase(balance, 18)} S-CELO (Celo Sepolia)`);
if (values.check) process.exit(0);
if (existsSync(out) && !values.force) {
  console.log(`Already deployed (${out}). Use --force to deploy a fresh set.`);
  process.exit(0);
}
if (balance < 50_000_000_000_000_000n) throw new Error("Fund the faucet with S-CELO first (https://faucet.celo.org/celo-sepolia).");

const txs: Record<string, Hex> = {};
const tusdt = await faucet.deploy(MockTokenAbi, MockTokenBytecode, ["PayLadder Sandbox USDT", "tUSDT", 6]);
txs["deployTusdt"] = tusdt.hash;
console.log(`tUSDT   ${tusdt.address}  ${SANDBOX_EXPLORER}/tx/${tusdt.hash}`);
const tngn = await faucet.deploy(MockTokenAbi, MockTokenBytecode, ["PayLadder Sandbox NGN", "tNGN", 6]);
txs["deployTngn"] = tngn.hash;
console.log(`tNGN    ${tngn.address}  ${SANDBOX_EXPLORER}/tx/${tngn.hash}`);
const reactor = await faucet.deploy(MockReactorAbi, MockReactorBytecode, []);
txs["deployReactor"] = reactor.hash;
console.log(`Reactor ${reactor.address}  ${SANDBOX_EXPLORER}/tx/${reactor.hash}`);
const setMinter = await faucet.call(tngn.address, encodeFunctionData({ abi: MockTokenAbi, functionName: "setMinter", args: [reactor.address, true] }));
if ((await faucet.waitFor(setMinter)).status !== "success") throw new Error(`setMinter reverted: ${setMinter}`);
txs["reactorMintsTngn"] = setMinter;

writeFileSync(
  out,
  JSON.stringify(
    { chainId: SANDBOX_CHAIN_ID, tusdt: tusdt.address, tngn: tngn.address, reactor: reactor.address, deployer: faucet.address, deployedAt: new Date().toISOString(), txs },
    null,
    2,
  ) + "\n",
);
console.log(`Wrote ${out}`);
