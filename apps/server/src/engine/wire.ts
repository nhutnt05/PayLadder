// Real engine dependencies from the environment. The signing path stays in packages/chain (via the Altana
// session wallet, or direct mode on the owner's machine); this file wires read clients, the Textile HTTP
// client, and the signing guard that every signer sits behind (signingGuard.ts, docs/SIGNING.md).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { createAltanaSessionWallet, type SessionWallet } from "@payladder/altana";
import { createDirectSender, createNetworkPublicClient, hasSessionSecrets, loadChainEnv, loadSafetyFlags, SESSION_SECRET_VARS, SessionLoadError, TOKENS, type ChainEnv } from "@payladder/chain";
import { TextileFxProvider } from "@payladder/textile";
import type { PrismaClient } from "@prisma/client";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import { isLoopbackHost } from "../localAccess.js";
import { spentTodayFromAudit } from "../spent.js";
import { createDirectWallet } from "./directWallet.js";
import { ViemChainReader } from "./chainReader.js";
import { Executor } from "./executor.js";
import { createFakeEngine } from "./fakes.js";
import type { EngineHandle } from "./handle.js";
import { Scheduler } from "./scheduler.js";
import { createSigningGuard, REGISTERED_AGENT_WALLET, SignerMismatchError } from "./signingGuard.js";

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
  const mode = env["WALLET_MODE"] || "session";
  if (mode !== "session" && mode !== "direct") throw new Error('WALLET_MODE must be "session" or "direct"');
  const reactor = getAddress(reactorRaw);
  // The registered agent wallet is the only one allowed to sign, in every mode.
  const expectedSigner = expectedAgentWallet(env, chainEnv);
  if (mode === "session" && !isLoopbackHost(env["SERVER_HOST"] || "127.0.0.1") && !hasSessionSecrets(env)) {
    // A hosted server never reads session files from a disk path: the session comes from secrets.
    throw new SessionLoadError(`No agent session on this host: set ${SESSION_SECRET_VARS.json} and ${SESSION_SECRET_VARS.key} in the host's secret environment (docs/SIGNING.md)`);
  }
  const inner: SessionWallet =
    mode === "direct"
      ? directWalletFromEnv({ env, chainEnv, baseDir: o.baseDir, reactor, prisma: o.prisma })
      : createAltanaSessionWallet({ network: "mainnet", env, baseDir: o.baseDir });
  const wallet = createSigningGuard({
    inner,
    prisma: o.prisma,
    policy: agentCallPolicy(reactor),
    usdtDailyCap: agentDailyCap(env),
    spentToday: () => spentTodayFromAudit(o.prisma, new Date()),
    flags: () => loadSafetyFlags(env),
    expectedSigner,
  });
  const publicClient = createNetworkPublicClient("mainnet", chainEnv.CELO_RPC_URL);
  return new Executor({
    prisma: o.prisma,
    fx: new TextileFxProvider({ apiKey: env["TEXTILE_API_KEY"] }),
    wallet,
    chain: new ViemChainReader(publicClient, { attributionCode: chainEnv.ATTRIBUTION_CODE }),
    flags: () => loadSafetyFlags(env),
    reactor,
    // An EOA cannot batch: direct mode always sends approvals + swap, then the transfer (split path).
    splitExecute: mode === "direct" || split === "true",
    ...(o.log ? { log: o.log } : {}),
  });
}

/** Default USD₮ per UTC day in direct mode: small, since the limit is enforced off-chain only. */
export const DIRECT_DEFAULT_USDT_DAILY_CAP = 5_000_000n;

/** The calls any agent signer may make: USD₮ approve to the reactor, the reactor, local-token transfers. */
export const agentCallPolicy = (reactor: Address) => ({
  usdt: TOKENS.USDT.address,
  reactor,
  localTokens: Object.values(TOKENS).filter((t) => t.symbol !== "USDT").map((t) => t.address),
});

/** AGENT_USDT_DAILY_CAP (USD₮ base units), else DIRECT_USDT_DAILY_CAP, else 5 USD₮. */
export function agentDailyCap(env: Record<string, string | undefined>): bigint {
  const raw = env["AGENT_USDT_DAILY_CAP"] || env["DIRECT_USDT_DAILY_CAP"] || DIRECT_DEFAULT_USDT_DAILY_CAP.toString();
  if (!/^[0-9]{1,18}$/.test(raw)) throw new Error("AGENT_USDT_DAILY_CAP must be USD₮ base units (6 decimals), e.g. 5000000 = 5 USD₮");
  return BigInt(raw);
}

/**
 * EXPECTED_AGENT_WALLET (default: the registered hackathon wallet). ALTANA_WALLET_ADDRESS must equal it,
 * so changing one variable alone can never point the agent at another wallet.
 */
export function expectedAgentWallet(env: Record<string, string | undefined>, chainEnv: ChainEnv): Address {
  const raw = env["EXPECTED_AGENT_WALLET"] || REGISTERED_AGENT_WALLET;
  if (!isAddress(raw, { strict: false })) throw new Error("EXPECTED_AGENT_WALLET is not an address");
  const expected = getAddress(raw);
  if (chainEnv.ALTANA_WALLET_ADDRESS !== expected) {
    throw new SignerMismatchError(`Signer mismatch: ALTANA_WALLET_ADDRESS is ${chainEnv.ALTANA_WALLET_ADDRESS}, but the authorized agent wallet is ${expected}. Nothing will be signed.`);
  }
  return expected;
}

/**
 * WALLET_MODE=direct: the wallet's own key signs plain tagged transactions (no Altana session, no
 * KeyStore fee). The key is the owner's admin key, so this mode runs only on the owner's machine:
 * the API must be on loopback, and the key is read from .env.owner (never from .env, never logged).
 * The key must derive ALTANA_WALLET_ADDRESS (EIP-7702: the Altana wallet is that key's EOA).
 */
export function directWalletFromEnv(o: {
  env: Record<string, string | undefined>;
  chainEnv: ChainEnv;
  baseDir: string;
  reactor: Address;
  prisma: PrismaClient;
}): SessionWallet {
  const host = o.env["SERVER_HOST"] || "127.0.0.1";
  if (!isLoopbackHost(host)) {
    throw new Error(`WALLET_MODE=direct signs with the owner key, so the API must stay on this machine (SERVER_HOST=${host} is not loopback)`);
  }
  const keyFile = resolve(o.baseDir, o.env["DIRECT_KEY_ENV_PATH"] || ".env.owner");
  if (!existsSync(keyFile)) throw new Error(`WALLET_MODE=direct needs OWNER_ADMIN_KEY in ${keyFile} (owner machine only)`);
  const key = parseEnv(readFileSync(keyFile, "utf8"))["OWNER_ADMIN_KEY"];
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`OWNER_ADMIN_KEY in ${keyFile} is missing or not a 32-byte hex key`);
  const sender = createDirectSender({
    network: "mainnet",
    privateKey: key as Hex,
    attributionCode: o.chainEnv.ATTRIBUTION_CODE,
    flags: () => loadSafetyFlags(o.env),
    rpcUrl: o.chainEnv.CELO_RPC_URL,
  });
  if (sender.address !== o.chainEnv.ALTANA_WALLET_ADDRESS) {
    throw new Error("OWNER_ADMIN_KEY does not control ALTANA_WALLET_ADDRESS: direct mode would send from a different wallet");
  }
  return createDirectWallet({
    sender,
    policy: { ...agentCallPolicy(o.reactor), usdtDailyCap: agentDailyCap(o.env) },
    spentToday: () => spentTodayFromAudit(o.prisma, new Date()),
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

  if (mode === "off") {
    // Off on purpose (e.g. the hosted app holds no agent key). With ALTANA_WALLET_ADDRESS set, the
    // treasury balance is still read (read-only RPC, no key) so the dashboard can show it.
    try {
      const c = loadChainEnv(env);
      const pc = createNetworkPublicClient("mainnet", c.CELO_RPC_URL);
      return { kind: "off", disabledReason: "ENGINE_MODE=off", walletAddress: c.ALTANA_WALLET_ADDRESS, chain: new ViemChainReader(pc, { attributionCode: c.ATTRIBUTION_CODE }), flags };
    } catch {
      return { kind: "off", disabledReason: "ENGINE_MODE=off", flags };
    }
  }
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
