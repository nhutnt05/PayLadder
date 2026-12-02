// OWNER MACHINE ONLY. Creates (or loads) the owner's Altana smart wallet from OWNER_ADMIN_KEY in
// .env.owner and prints its address. Sends no transaction (the wallet is counterfactual until its
// first admin action, which is the session grant).
//   pnpm tsx scripts/owner/create-wallet.ts --network sepolia|mainnet
import { parseArgs } from "node:util";
import { ALTANA_NETWORKS, explorerAddress, parseNetwork } from "@payladder/chain";
import { chainLabel, ownerContext } from "./common.js";

const { values } = parseArgs({ options: { network: { type: "string" } }, strict: true });
const network = parseNetwork(values.network);
const { wallet } = await ownerContext(network);
const cfg = ALTANA_NETWORKS[network];

console.log(`Network:        ${chainLabel(network)}`);
console.log(`Wallet address: ${wallet.address}   (same address on every chain)`);
console.log(`Explorer:       ${explorerAddress(network, wallet.address)}`);
console.log("");
console.log("Next:");
console.log(`  1. Put ALTANA_WALLET_ADDRESS=${wallet.address} in .env.owner and in the agent's .env.`);
console.log(
  `  2. Fund it with ${cfg.chain.nativeCurrency.symbol} for KeyStore fees (~2 CELO on mainnet; the first grant pays the` +
    " registration fee twice, F5)" +
    (network === "mainnet" ? " and with USD₮ for relay fees and payouts." : "."),
);
console.log(`  3. pnpm tsx scripts/owner/grant-session.ts --network ${network} --dry-run ...`);
