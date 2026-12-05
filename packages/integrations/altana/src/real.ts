// AltanaSessionWallet: the agent's session key, restored from .session/ and driven through the single
// PayLadder Altana client (packages/chain), so every execute carries our attribution tag.
//
// Docs:
//  - https://docs.altana.network/sdk/execute   client.execute({ session, calls, feeToken }) -> ExecuteResult
//    { callsId, status CONFIRMED|FAILED|PENDING, transactionHash?, statusCode?, feeToken? }; waits up to
//    240 s; quoteExecute takes the same options and prices without signing or sending.
//  - https://docs.altana.network/sdk/errors    AltanaError codes, statusCode bands (see errors.ts).
//  - https://docs.altana.network/sdk/grant-session  revocation state is read from the account's keys
//    (getKeys); SDK 1.2.0 `accountHasKey` wraps that read.
//  - https://docs.altana.network/sdk/balances  no documented read for "spent this period": unknown.
import { accountHasKey, keyHashForSessionOrKey } from "@altananetwork/sdk";
import {
  assertArmed,
  createNetworkPublicClient,
  createPayladderAltanaClient,
  DEFAULT_SESSION_JSON_PATH,
  DEFAULT_SESSION_KEY_PATH,
  hasSessionSecrets,
  loadAgentSession,
  loadAgentSessionFromSecrets,
  loadChainEnv,
  loadSafetyFlags,
  TOKENS,
  verifyTag,
  type AltanaClient,
  type PayladderNetwork,
  type SafetyFlags,
  type Session,
} from "@payladder/chain";
import { isAbsolute, resolve } from "node:path";
import type { Address, PublicClient } from "viem";
import { mapResult, mapThrown } from "./errors.js";
import {
  SessionWalletError,
  type CapPeriod,
  type ExecuteOutcome,
  type SessionCall,
  type SessionStatus,
  type SessionWallet,
  type SimulateOutcome,
} from "./types.js";

export type SessionClient = Pick<AltanaClient, "execute" | "quoteExecute">;

export interface AltanaSessionWalletDeps {
  session: Session;
  client: SessionClient;
  publicClient: PublicClient;
  attributionCode: string;
  /** Relay fee token. Mainnet: USD₮, sharing the USD₮ cap (Q-ALT-9). Omitted: the session pays from its caps. */
  feeToken?: Address;
  /** Read at each execute (rule 5); injectable for tests. */
  flags?: () => SafetyFlags;
  now?: () => Date;
}

export class AltanaSessionWallet implements SessionWallet {
  readonly address: Address;
  readonly #d: AltanaSessionWalletDeps;
  readonly #now: () => Date;

  constructor(deps: AltanaSessionWalletDeps) {
    this.#d = deps;
    this.address = deps.session.walletAddress;
    this.#now = deps.now ?? (() => new Date());
  }

  get expiresAt(): Date {
    return new Date(this.#d.session.expiry * 1000);
  }

  async status(): Promise<SessionStatus> {
    const unknown = ["caps.spentThisPeriod"];
    const revoked = await this.#keyRevoked();
    if (revoked === undefined) unknown.push("revoked");
    return {
      address: this.address,
      expiresAt: this.expiresAt,
      expired: this.#expired(),
      revoked,
      caps: (this.#d.session.permissions.spend ?? []).map((s) => ({
        token: s.token,
        limit: s.limit,
        period: s.period as CapPeriod,
        spentThisPeriod: undefined,
      })),
      unknown,
    };
  }

  async simulate(calls: readonly SessionCall[]): Promise<SimulateOutcome> {
    this.#assertNotExpired();
    try {
      const q = await this.#d.client.quoteExecute({ session: this.#d.session, calls: [...calls], ...this.#fee() });
      return { fee: q.fee, feeToken: q.feeToken, feeTokenDeficit: q.feeTokenDeficit };
    } catch (e) {
      throw mapThrown(e);
    }
  }

  async execute(calls: readonly SessionCall[]): Promise<ExecuteOutcome> {
    assertArmed((this.#d.flags ?? loadSafetyFlags)()); // rule 5: before anything is signed
    if (calls.length === 0) throw new SessionWalletError("UNKNOWN", "empty batch");
    this.#assertNotExpired();

    const t0 = performance.now();
    let r: Awaited<ReturnType<SessionClient["execute"]>>;
    try {
      r = await this.#d.client.execute({ session: this.#d.session, calls: [...calls], ...this.#fee() });
    } catch (e) {
      // After a revoke the next execute "reverts at validation" (docs.altana.network/sdk/revoke-session),
      // but no error code is documented for it (Q-ALT-14). So when a refusal could be a revoke, read
      // the key: gone = SESSION_REVOKED, keeping the relay's code for the evidence.
      const m = mapThrown(e);
      if (m.kind === "SESSION_NOT_ALLOWED" || m.kind === "SESSION_LIMIT" || m.kind === "UNKNOWN") {
        if ((await this.#keyRevoked()) === true) {
          throw new SessionWalletError("SESSION_REVOKED", `the session key is no longer on the account (revoked); relay said: ${m.message}`, {
            ...(m.altanaCode ? { altanaCode: m.altanaCode } : {}),
            ...(m.statusCode !== undefined ? { statusCode: m.statusCode } : {}),
            cause: e,
          });
        }
      }
      throw m;
    }
    const latencyMs = Math.round(performance.now() - t0);

    if (r.status !== "CONFIRMED") {
      // On-chain failure (5xx/6xx) or no code: find out whether the key is still there.
      const revoked = r.status === "FAILED" && (r.statusCode === undefined || r.statusCode >= 500) ? await this.#keyRevoked() : undefined;
      throw mapResult({ ...r, status: r.status }, revoked);
    }
    if (!r.transactionHash) throw new SessionWalletError("UNKNOWN", `CONFIRMED without a transaction hash (callsId ${r.callsId})`, { callsId: r.callsId });

    const tag = await verifyTag(this.#d.publicClient, r.transactionHash, this.#d.attributionCode);
    return {
      txHash: r.transactionHash,
      callsId: r.callsId,
      tagVerified: tag.tagVerified,
      codes: tag.codes,
      ...(r.feeToken ? { feeToken: r.feeToken } : {}),
      latencyMs,
    };
  }

  #fee(): { feeToken?: Address } {
    return this.#d.feeToken ? { feeToken: this.#d.feeToken } : {};
  }

  #expired(): boolean {
    return this.#d.session.expiry * 1000 <= this.#now().getTime();
  }

  #assertNotExpired(): void {
    if (this.#expired()) throw new SessionWalletError("SESSION_EXPIRED", `session expired at ${this.expiresAt.toISOString()}`);
  }

  /** true = key gone (revoked), false = present, undefined = could not read (RPC failure). */
  async #keyRevoked(): Promise<boolean | undefined> {
    try {
      return !(await accountHasKey(this.#d.publicClient, this.address, keyHashForSessionOrKey(this.#d.session)));
    } catch {
      return undefined;
    }
  }
}

export interface CreateAltanaSessionWalletOptions {
  network?: PayladderNetwork;
  env?: Record<string, string | undefined>;
  /** Base for relative SESSION_*_PATH values. Default process.cwd(); the server passes the repo root. */
  baseDir?: string;
}

/** Session file paths from env (SESSION_JSON_PATH, SESSION_KEY_PATH), relative to baseDir. */
export function resolveSessionPaths(env: Record<string, string | undefined>, baseDir: string) {
  const abs = (p: string) => (isAbsolute(p) ? p : resolve(baseDir, p));
  return {
    jsonPath: abs(env["SESSION_JSON_PATH"] || DEFAULT_SESSION_JSON_PATH),
    keyPath: abs(env["SESSION_KEY_PATH"] || DEFAULT_SESSION_KEY_PATH),
  };
}

/** Wires the real adapter from the environment. Throws SessionLoadError when no valid session is found. */
export function createAltanaSessionWallet(opts: CreateAltanaSessionWalletOptions = {}): AltanaSessionWallet {
  const network = opts.network ?? "mainnet";
  const source = opts.env ?? process.env;
  const env = loadChainEnv(source);
  // Hosted: the session comes from secret env vars (no files). Local: from .session/ files.
  const check = { expectedWallet: env.ALTANA_WALLET_ADDRESS, expectedNetwork: network };
  const { session } = hasSessionSecrets(source)
    ? loadAgentSessionFromSecrets(source, check)
    : loadAgentSession({ ...resolveSessionPaths(source, opts.baseDir ?? process.cwd()), ...check });
  return new AltanaSessionWallet({
    session,
    client: createPayladderAltanaClient(env, network),
    publicClient: createNetworkPublicClient(network, network === "mainnet" ? env.CELO_RPC_URL : undefined),
    attributionCode: env.ATTRIBUTION_CODE,
    ...(network === "mainnet" ? { feeToken: TOKENS.USDT.address } : {}),
    flags: () => loadSafetyFlags(source),
  });
}
