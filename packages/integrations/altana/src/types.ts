// SessionWallet: what the executor needs from the agent's Altana session. Real adapter: real.ts;
// in-memory fake that enforces the same limits: fake.ts.
import type { Address, Hex } from "viem";

export interface SessionCall {
  to: Address;
  data?: Hex;
  /** Native value in wei. */
  value?: bigint;
}

export type CapPeriod = "day" | "week" | "month";

export interface SessionCap {
  /** ERC-20 address; undefined = native CELO. */
  token: Address | undefined;
  /** Base units per period. */
  limit: bigint;
  period: CapPeriod;
  /**
   * Spent in the current UTC period. undefined = unknown: SDK 1.2.0 documents no read for it
   * (docs.altana.network/sdk/balances, /sdk/grant-session). The fake fills it in.
   */
  spentThisPeriod: bigint | undefined;
}

export interface SessionStatus {
  address: Address;
  expiresAt: Date;
  expired: boolean;
  caps: SessionCap[];
  /** undefined = could not be read (RPC failure). */
  revoked: boolean | undefined;
  /** Names of the fields above that are unknown, so a UI can say so instead of showing 0. */
  unknown: string[];
  /**
   * "session" (default): an Altana session key, limits enforced onchain.
   * "direct": the wallet's own key sends plain tagged transactions; limits enforced off-chain before signing.
   */
  mode?: "session" | "direct";
}

export interface ExecuteOutcome {
  txHash: Hex;
  callsId: Hex;
  /** True when the mined tx carries our ATTRIBUTION_CODE (verifyTag). */
  tagVerified: boolean;
  codes: string[];
  /** Token the relay charged its fee in (zero address = native), when reported. */
  feeToken?: Address;
  /** Wall-clock time from submit to confirmed receipt. */
  latencyMs: number;
}

export interface SimulateOutcome {
  /** Max relay fee in feeToken base units. */
  fee: bigint;
  feeToken: Address;
  feeTokenDeficit: bigint;
}

export interface SessionWallet {
  readonly address: Address;
  status(): Promise<SessionStatus>;
  /** Atomic batch. Throws SessionWalletError; never resolves with a failed transaction. */
  execute(calls: readonly SessionCall[]): Promise<ExecuteOutcome>;
  /** Pre-flight without sending (real: relay quote, which simulates the calls). */
  simulate?(calls: readonly SessionCall[]): Promise<SimulateOutcome>;
}

export const SESSION_ERROR_KINDS = [
  "SESSION_LIMIT",
  "SESSION_NOT_ALLOWED",
  "SESSION_EXPIRED",
  "SESSION_REVOKED",
  "RELAY_FAILED",
  /**
   * Submitted but not confirmed within the SDK's wait (240 s). It may still land: the caller must
   * reconcile (poll callsId / check transfers) before any retry, never treat it as failed.
   */
  "PENDING",
  "UNKNOWN",
] as const;
export type SessionErrorKind = (typeof SESSION_ERROR_KINDS)[number];

export class SessionWalletError extends Error {
  override name = "SessionWalletError";
  readonly kind: SessionErrorKind;
  /** Relay's EIP-5792 status code, when one was observed. */
  readonly statusCode: number | undefined;
  /** AltanaError.code, when the SDK threw one. */
  readonly altanaCode: string | undefined;
  readonly callsId: Hex | undefined;
  readonly txHash: Hex | undefined;
  constructor(
    kind: SessionErrorKind,
    message: string,
    extra: { statusCode?: number; altanaCode?: string; callsId?: Hex; txHash?: Hex; cause?: unknown } = {},
  ) {
    super(message, extra.cause === undefined ? undefined : { cause: extra.cause });
    this.kind = kind;
    this.statusCode = extra.statusCode;
    this.altanaCode = extra.altanaCode;
    this.callsId = extra.callsId;
    this.txHash = extra.txHash;
  }
  /** True for the kinds that mean "the session itself refused": pause AUTO, ask the owner. */
  get isSessionPolicy(): boolean {
    return ["SESSION_LIMIT", "SESSION_NOT_ALLOWED", "SESSION_EXPIRED", "SESSION_REVOKED"].includes(this.kind);
  }
}
