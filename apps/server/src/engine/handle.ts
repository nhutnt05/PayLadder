// What the HTTP layer may see of the engine. The API also runs without an engine (no session yet);
// the dashboard then shows what it can.
import type { SessionWallet } from "@payladder/altana";
import type { SafetyFlags } from "@payladder/chain";
import type { Address } from "viem";
import type { ChainReader } from "./chainReader.js";
import type { Scheduler } from "./scheduler.js";

export interface EngineHandle {
  /** "real" = Altana session + Textile + Celo RPC; "fake" = in-memory demo; "off" = API only. */
  kind: "real" | "fake" | "off";
  /** Why the engine is off, for the dashboard. */
  disabledReason?: string;
  scheduler?: Scheduler;
  wallet?: SessionWallet;
  /** Wallet address when there is no session (the balance is still readable). */
  walletAddress?: Address;
  chain?: ChainReader;
  flags: () => SafetyFlags;
}
