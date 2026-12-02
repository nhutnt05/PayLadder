// The ONLY place in the repo that calls Altana's createClient (guarded by test/guard.test.ts).
// Every transaction sent with this client's `execute` carries the ERC-8021 tag
// "altana,payladder,<ATTRIBUTION_CODE>" (PL-CMP-04, PL-TAG-01).
import { createClient, type Client } from "@altananetwork/sdk";
import { loadChainEnv, loadSafetyFlags, type ChainEnv, type SafetyFlags } from "./env.js";
import { ALTANA_NETWORKS, type PayladderNetwork } from "./network.js";

/** Our own app code, sent before the hackathon code. */
export const PAYLADDER_APP_CODE = "payladder";

/** The appCode list passed to createClient. The SDK prepends "altana" itself. */
export function payladderAppCodes(attributionCode: string): [string, string] {
  return [PAYLADDER_APP_CODE, attributionCode];
}

/**
 * Altana client with our attribution codes, for Celo mainnet (42220, default) or Celo Sepolia
 * (11142220, testing only).
 *
 * Docs: https://docs.celo.org/build/agents/altana.md ("createClient({ chains: [CELO] })")
 *       https://docs.altana.network/sdk/attribution ("appCode: ["my_app", "celo_b7k3p9da"]":
 *       own code first, the program-assigned celo_ code next to it)
 *       https://docs.altana.network/sdk/setup
 */
export function createPayladderAltanaClient(
  env: Pick<ChainEnv, "ATTRIBUTION_CODE"> = loadChainEnv(),
  network: PayladderNetwork = "mainnet",
): Client {
  return createClient({
    chains: [ALTANA_NETWORKS[network]],
    appCode: payladderAppCodes(env.ATTRIBUTION_CODE),
  });
}

export class NotArmedError extends Error {
  override name = "NotArmedError";
}

/** True only when DRY_RUN=false AND MAINNET_ARMED=true (PL-OPS-01). */
export function isArmed(flags: SafetyFlags): boolean {
  return flags.DRY_RUN === false && flags.MAINNET_ARMED === true;
}

/** Throws unless DRY_RUN=false && MAINNET_ARMED=true. Call before anything that broadcasts. */
export function assertArmed(flags: SafetyFlags = loadSafetyFlags()): void {
  if (!isArmed(flags)) {
    throw new NotArmedError(
      `Refusing to broadcast: DRY_RUN=${String(flags.DRY_RUN)}, MAINNET_ARMED=${String(flags.MAINNET_ARMED)}. ` +
        "Broadcasting needs DRY_RUN=false and MAINNET_ARMED=true.",
    );
  }
}
