// Real engine dependencies from .env. The signing path stays in packages/chain (via the Altana
// session wallet); this file only wires read clients and the Textile HTTP client.
import { createAltanaSessionWallet } from "@payladder/altana";
import { createNetworkPublicClient, loadChainEnv, loadSafetyFlags } from "@payladder/chain";
import { TextileFxProvider } from "@payladder/textile";
import type { PrismaClient } from "@prisma/client";
import { getAddress, isAddress, type Address } from "viem";
import { ViemChainReader } from "./chainReader.js";
import { Executor } from "./executor.js";
import { createFakeEngine } from "./fakes.js";
import type { EngineHandle } from "./handle.js";
import { Scheduler } from "./scheduler.js";

/** LimitOrderReactor from the hackathon brief (docs/01 §7); same default as scripts/owner/policy.mainnet.ts. */
export const DEFAULT_TEXTILE_REACTOR: Address = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";

export interface EngineEnvOptions {
  prisma: PrismaClient;
  env?: Record<string, string | undefined>;
  /** Base for relative SESSION_*_PATH values: the repo root. */
  baseDir: string;
  log?: (msg: string) => void;
}

/** Throws (SessionLoadError, EnvError) when no session or chain config is available. */
export function createEngineFromEnv(o: EngineEnvOptions): Executor {
  const env = o.env ?? process.env;
  const chainEnv = loadChainEnv(env);
  const reactorRaw = env["TEXTILE_REACTOR"] || DEFAULT_TEXTILE_REACTOR;
  if (!isAddress(reactorRaw, { strict: false })) throw new Error("TEXTILE_REACTOR is not an address");
  const split = env["SPLIT_EXECUTE"] ?? "false";
  if (split !== "true" && split !== "false" && split !== "") throw new Error('SPLIT_EXECUTE must be "true" or "false"');
  const wallet = createAltanaSessionWallet({ network: "mainnet", env, baseDir: o.baseDir });
  const publicClient = createNetworkPublicClient("mainnet", chainEnv.CELO_RPC_URL);
  return new Executor({
    prisma: o.prisma,
    fx: new TextileFxProvider({ apiKey: env["TEXTILE_API_KEY"] }),
    wallet,
    chain: new ViemChainReader(publicClient, { attributionCode: chainEnv.ATTRIBUTION_CODE }),
    flags: () => loadSafetyFlags(env),
    reactor: getAddress(reactorRaw),
    splitExecute: split === "true",
    ...(o.log ? { log: o.log } : {}),
  });
}

/**
 * ENGINE_MODE: "real" (default), "fake" (in-memory demo, never touches a chain) or "off".
 * ENGINE_ENABLED=false is the older spelling of "off". A real engine that cannot start (no session
 * yet) degrades to "off" with the reason, still showing the wallet's USD₮ balance when it can.
 */
export function engineHandleFromEnv(o: EngineEnvOptions): EngineHandle {
  const env = o.env ?? process.env;
  const flags = () => loadSafetyFlags(env);
  const mode = env["ENGINE_MODE"] || (env["ENGINE_ENABLED"] === "false" ? "off" : "real");
  const sched = (ex: Executor) => new Scheduler(ex, o.prisma, { log: (m) => o.log?.(`engine: ${m}`) });

  if (mode === "off") return { kind: "off", disabledReason: "ENGINE_MODE=off", flags };
  if (mode === "fake") {
    const armed = env["FAKE_ARMED"] === "true";
    const f = createFakeEngine({ prisma: o.prisma, armed, ...(o.log ? { log: o.log } : {}) });
    return { kind: "fake", scheduler: sched(f.executor), wallet: f.wallet, chain: f.chain, flags: () => f.flags };
  }
  if (mode !== "real") throw new Error('ENGINE_MODE must be "real", "fake" or "off"');
  try {
    const ex = createEngineFromEnv(o);
    return { kind: "real", scheduler: sched(ex), wallet: ex.wallet, chain: ex.chain, flags };
  } catch (e) {
    const reason = (e as Error).message;
    try {
      const c = loadChainEnv(env);
      const pc = createNetworkPublicClient("mainnet", c.CELO_RPC_URL);
      return {
        kind: "off",
        disabledReason: reason,
        walletAddress: c.ALTANA_WALLET_ADDRESS,
        chain: new ViemChainReader(pc, { attributionCode: c.ATTRIBUTION_CODE }),
        flags,
      };
    } catch {
      return { kind: "off", disabledReason: reason, flags };
    }
  }
}
