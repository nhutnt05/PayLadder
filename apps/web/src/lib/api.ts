// The only thing the web app talks to: apps/server /api/v1. On this machine (server on loopback) the console
// needs no sign-in and marks its requests with "x-payladder-local: 1"; otherwise it signs in with the owner's
// wallet (SIWE, see components/auth.tsx) and sends the session token as "Authorization: Bearer".

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8787").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues?: { path: string[]; message: string }[],
  ) {
    super(message);
  }
}

/** How a request proves it may act: a wallet session token, the local console marker, or nothing (public calls). */
export type Credential = { token: string } | "local" | null;

export async function apiFetch<T>(cred: Credential, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (cred === "local") headers["x-payladder-local"] = "1";
  else if (cred) headers["authorization"] = `Bearer ${cred.token}`;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method: init.method ?? "GET",
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "unreachable", `Cannot reach the server at ${API_BASE}. Is \`pnpm --filter @payladder/server dev\` running?`);
  }
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string; issues?: { path: string[]; message: string }[] } };
  if (!res.ok) {
    const e = json.error;
    throw new ApiError(res.status, e?.code ?? "http_error", e?.message ?? res.statusText, e?.issues);
  }
  return json as T;
}

// ---- DTOs (shapes returned by apps/server) --------------------------------------------------------

export type TokenRow = { symbol: string; address: string; decimals: number | null };

export interface Status {
  now: string;
  mode: "APPROVE" | "AUTO";
  /** Owner kill switch: the agent and new wallet payments stop until resumed. */
  paused: boolean;
  /** The hackathon attribution code appended (ERC-8021) to every wallet payment; null when not configured. */
  attributionCode: string | null;
  engine: { kind: "real" | "fake" | "off"; disabledReason: string | null; dryRun: boolean; flags: { DRY_RUN: boolean; MAINNET_ARMED: boolean } };
  wallet: { address: string | null; usdtBalance: string | null; error: string | null };
  runway: { days: string | null; outflow30dUsdt: string; basis: string };
  session: {
    address: string;
    /** "direct": no Altana session; the wallet's own key signs and limits are checked off-chain. */
    mode?: "session" | "direct";
    expiresAt: string;
    expired: boolean;
    revoked: boolean | null;
    unknown: string[];
    caps: {
      token: string | null;
      symbol: string | null;
      decimals: number | null;
      period: string;
      limit: string;
      spent: string | null;
      remaining: string | null;
      /** session = read from the wallet; audit-log = estimate from today's live PAID entries (Q-ALT-13). */
      spentSource: "session" | "audit-log" | null;
    }[];
  } | null;
  sessionError: string | null;
  nextConversions: {
    id: number;
    recipient: string;
    token: string;
    decimals: number;
    amountLocal: string;
    status: string;
    dueAt: string;
    opensAt: string;
    closesAt: string;
  }[];
  /** Events of the last 24 h that need the owner (SESSION_REVOKED, SESSION_LIMIT, …), newest first. */
  alerts: AuditEvent[];
  recentPayouts: {
    id: number;
    obligationId: number;
    recipient: string;
    token: string;
    decimals: number;
    amountLocal: string;
    takerPays: string;
    status: string;
    dryRun: boolean;
    txHash: string | null;
    celoscanUrl: string | null;
    tagVerified: boolean;
    at: string;
  }[];
  tokens: TokenRow[];
}

export interface Recipient {
  id: number;
  name: string;
  country: string;
  address: string;
  token: string;
  external: boolean;
  consentToBeNamed: boolean;
  fundedByTeam: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Obligation {
  id: number;
  recipientId: number;
  recipient: { id: number; name: string; token: string; address: string };
  token: string;
  decimals: number;
  amountLocal: string;
  dueAt: string;
  kind: string;
  memo: string | null;
  maxUsdt: string;
  status: string;
  approvedMaxUsdt: string | null;
  lockedAt: string | null;
  createdAt: string;
}

export interface Approval {
  id: number;
  recipient: { id: number; name: string; address: string; token: string };
  token: string;
  decimals: number;
  amountLocal: string;
  dueAt: string;
  maxUsdt: string;
  suggestedMaxUsdt: string | null;
  preview: { quoteId: number; at: string; takerPays: string; feeAmount: string; buyAmount: string; rateWad: string | null } | null;
}

export interface AuditEvent {
  id: number;
  ts: string;
  actor: string;
  action: string;
  refType: string | null;
  refId: string | null;
  data: Record<string, unknown>;
  txHash: string | null;
  dryRun: boolean;
}

export interface Settings {
  mode: "APPROVE" | "AUTO";
  /** USD₮ base units. */
  perPayoutMaxUsdt: string;
  /** The same in whole USD₮, as PUT /settings expects it. */
  perPayoutMaxUsdtDecimal: string;
  approveToleranceBps: number;
  leadTimeMin: number;
  safetyMarginMin: number;
  maxDeviationBps: number;
  paused: boolean;
  dailyLimitEnabled: boolean;
  /** USD₮ base units. */
  dailyLimitUsdt: string;
  dailyLimitUsdtDecimal: string;
  allowlistOnly: boolean;
}

export type PaymentStatus = "PENDING_APPROVAL" | "AWAITING_SIGNATURE" | "PROCESSING" | "CONFIRMED" | "FAILED" | "REJECTED";

/** A payment the owner signs in their own browser wallet (apps/server routes/payments.ts). */
export interface WalletPayment {
  id: number;
  status: PaymentStatus;
  recipient: { id: number; name: string } | null;
  toAddress: string;
  token: string;
  decimals: number | null;
  /** Base units of `token`. */
  amount: string;
  memo: string | null;
  /** Why a policy asked for approval (empty when none did). */
  policyNotes: string[];
  fromAddress: string | null;
  txHash: string | null;
  explorerUrl: string | null;
  tagVerified: boolean;
  tagCodes: string[];
  error: string | null;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
}

export interface ReviewCheck {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}
/** POST /payments/preview: what the policy check will decide for a draft, explained. */
export interface PaymentReview {
  decision: "ready" | "needs_approval" | "blocked";
  summary: string;
  checks: ReviewCheck[];
  signals: ReviewCheck[];
  method: "rules";
}

export interface SignCheck {
  ok: true;
  attributionCode: string | null;
  /** Token contract address. */
  token: string;
  amount: string;
  toAddress: string;
}

/** One row of the merged history: wallet payments and agent payouts (routes/transactions.ts). */
export interface TransactionRow {
  id: string;
  kind: "wallet" | "agent";
  refId: number;
  date: string;
  recipient: string | null;
  toAddress: string;
  token: string;
  decimals: number | null;
  amount: string;
  usdtCost: string | null;
  network: "Celo mainnet";
  status: string;
  txHash: string | null;
  explorerUrl: string | null;
  tagVerified: boolean;
  memo: string | null;
  error: string | null;
}

export type InsightSeverity = "critical" | "warning" | "info" | "ok";
export interface Insight {
  id: string;
  severity: InsightSeverity;
  category: "policy" | "approval" | "anomaly" | "system";
  title: string;
  detail: string;
  href?: string;
}
export interface Insights {
  generatedAt: string;
  method: "rules";
  items: Insight[];
}

export const TOKEN_SYMBOLS = ["USDT", "cNGN", "IDRX", "wARS", "wBRL", "wMXN", "wCOP"] as const;
export const OBLIGATION_KINDS = ["PAYROLL", "INVOICE", "GRANT"] as const;

/**
 * Decimals per token for formatting audit amounts. Mirrors packages/chain TOKENS (read onchain on
 * 2 Dec 2026, docs/01 §7); /status returns the same table from the server.
 */
export const TOKEN_DECIMALS: Readonly<Record<string, number>> = {
  USDT: 6,
  cNGN: 6,
  IDRX: 2,
  wARS: 18,
  wBRL: 18,
  wMXN: 18,
  wCOP: 18,
};

/** PUT /settings takes the whole object: the current settings with only the mode changed. */
export function settingsWithMode(s: Settings, mode: Settings["mode"]) {
  return {
    mode,
    leadTimeMin: s.leadTimeMin,
    safetyMarginMin: s.safetyMarginMin,
    maxDeviationBps: s.maxDeviationBps,
    perPayoutMaxUsdt: s.perPayoutMaxUsdtDecimal,
    approveToleranceBps: s.approveToleranceBps,
  };
}
