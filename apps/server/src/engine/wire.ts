// Real engine dependencies from .env. The signing path stays in packages/chain (via the Altana
// session wallet); this file only wires read clients and the Textile HTTP client.
import { createAltanaSessionWallet } from "@payladder/altana";
import { createNetworkPublicClient, loadChainEnv, loadSafetyFlags } from "@payladder/chain";
import { TextileFxProvider } from "@payladder/textile";
import type { PrismaClient } from "@prisma/client";
import { getAddress, isAddress, type Address } from "viem";
import { ViemChainReader } from "./chainReader.js";
import { Executor } from "./executor.js";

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
