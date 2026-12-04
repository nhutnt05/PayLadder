// Builds the sandbox and public-page dependencies from env + files. Each mode is behind its own flag
// and fails alone: a broken sandbox never stops the owner console or Proof, and vice versa.
//   FEATURE_SANDBOX  default true   needs packages/sandbox/deployment.celo-sepolia.json + .sandbox keys
//   FEATURE_FAUCET   default true   kill switch for the faucet only
//   FEATURE_PROOF    default true   /public/proof and /public/judges
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseDeployment } from "@payladder/sandbox";
import { getAddress, isAddress, type Address, type Hex } from "viem";
import type { PublicInfo } from "../routes/public.js";
import { createSandboxIO } from "./io.js";
import type { SandboxDeps } from "./routes.js";
import { SecretBox } from "./secrets.js";
import { SandboxStore } from "./store.js";

type Env = Record<string, string | undefined>;
const on = (v: string | undefined, dflt: boolean) => (v === undefined || v === "" ? dflt : v === "true");

export interface SandboxWiring {
  sandbox?: SandboxDeps;
  publicInfo?: PublicInfo;
  /** Why the sandbox is off, for the startup log. */
  sandboxOff?: string;
}

export function sandboxFromEnv(env: Env, repoRoot: string, defaultDbPath: string): SandboxWiring {
  const out: SandboxWiring = {};
  let store: SandboxStore | undefined;
  if (!on(env["FEATURE_SANDBOX"], true)) {
    out.sandboxOff = "FEATURE_SANDBOX=false";
  } else {
    try {
      const deploymentPath = resolve(repoRoot, env["SANDBOX_DEPLOYMENT_PATH"] || "packages/sandbox/deployment.celo-sepolia.json");
      if (!existsSync(deploymentPath)) throw new Error("mock contracts not deployed yet (pnpm tsx scripts/sandbox/deploy-mocks.ts)");
      const deployment = parseDeployment(JSON.parse(readFileSync(deploymentPath, "utf8")));
      const faucetKey = readKey(resolve(repoRoot, env["SANDBOX_FAUCET_KEY_PATH"] || ".sandbox/faucet.key"), /^0x[0-9a-fA-F]{64}$/, "faucet key");
      const secret = readKey(resolve(repoRoot, env["SANDBOX_SESSION_SECRET_PATH"] || ".sandbox/session-secret.key"), /^[0-9a-fA-F]{64}$/, "session secret");
      const attributionCode = env["ATTRIBUTION_CODE"];
      if (!attributionCode) throw new Error("ATTRIBUTION_CODE is not set");
      store = new SandboxStore(env["SANDBOX_DB_PATH"] || defaultDbPath);
      out.sandbox = {
        store,
        io: createSandboxIO({ deployment, faucetKey: faucetKey as Hex, attributionCode, ...(env["SANDBOX_RPC_URL"] ? { rpcUrl: env["SANDBOX_RPC_URL"] } : {}) }),
        box: new SecretBox(secret),
        faucet: {
          enabled: on(env["FEATURE_FAUCET"], true),
          dailyBudgetWei: BigInt(env["SANDBOX_FAUCET_DAILY_WEI"] || "6000000000000000000"), // 6 S-CELO = 10 drops
          perIpPerDay: Number(env["SANDBOX_FAUCET_PER_IP"] || "3"),
          reserveWei: 50_000_000_000_000_000n,
        },
        now: () => new Date(),
      };
    } catch (e) {
      out.sandboxOff = (e as Error).message;
    }
  }
  if (on(env["FEATURE_PROOF"], true)) {
    const w = env["ALTANA_WALLET_ADDRESS"];
    const s = store;
    out.publicInfo = {
      agentWallet: w && isAddress(w) ? (getAddress(w) as Address) : null,
      attributionCode: env["ATTRIBUTION_CODE"] || null,
      repoUrl: "https://github.com/nhutnt05/PayLadder",
      videoUrl: env["DEMO_VIDEO_URL"] || null,
      walletMode: env["WALLET_MODE"] === "direct" ? "direct" : "session",
      ...(s ? { sandboxStats: () => s.stats() } : {}),
    };
  }
  return out;
}

function readKey(path: string, shape: RegExp, what: string): string {
  if (!existsSync(path)) throw new Error(`${what} not found at ${path}`);
  const v = readFileSync(path, "utf8").trim();
  if (!shape.test(v)) throw new Error(`${what} at ${path} has the wrong format`);
  return v;
}
