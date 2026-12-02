// Reads, other SDK exports and type-only imports are fine outside packages/chain.
import { createPublicClient, http } from "viem";
import { parseAttribution } from "@altananetwork/sdk";
import type { createWalletClient } from "viem";
// A local helper that merely shares the name is not an import from the forbidden module.
const createClient = () => 1;
export { createPublicClient, http, parseAttribution, createClient };
export type W = typeof createWalletClient;
