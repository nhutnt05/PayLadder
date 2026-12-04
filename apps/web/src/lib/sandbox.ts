// Client for the public sandbox API (/api/v1/sandbox) and the public pages (/api/v1/public).
// The visitor's token, wallet address and passkey handle (all public-safe for this browser; the passkey
// handle holds no private key) live in localStorage, one record per browser.
import { API_BASE, ApiError } from "./api";

export const SANDBOX_STORE = "payladder.sandbox.v1";

export interface StoredVisitor {
  address: `0x${string}`;
  token: string;
  passkey: { kind: "webauthn"; id: string; publicKey: `0x${string}`; rpId?: string };
}

export function loadVisitor(): StoredVisitor | null {
  try {
    const raw = localStorage.getItem(SANDBOX_STORE);
    return raw ? (JSON.parse(raw) as StoredVisitor) : null;
  } catch {
    return null;
  }
}

export function saveVisitor(v: StoredVisitor | null): void {
  if (v) localStorage.setItem(SANDBOX_STORE, JSON.stringify(v));
  else localStorage.removeItem(SANDBOX_STORE);
}

export async function sbx<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.token) headers["x-sandbox-token"] = init.token;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      method: init.method ?? "GET",
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new ApiError(0, "unreachable", "Cannot reach the PayLadder server.");
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
  if (!res.ok) throw new ApiError(res.status, json.error?.code ?? "error", json.error?.message ?? `HTTP ${res.status}`);
  return json as T;
}

export interface SandboxConfig {
  enabled: boolean;
  chainId: number;
  explorer: string;
  attributionCode: string;
  deployment: { tusdt: string; tngn: string; reactor: string };
  tokenDecimals: number;
  faucet: { enabled: boolean; address: string; drop: { nativeWei: string; tusdt: string; tngn: string } };
  limits: { tusdtPerDay: string; tngnPerDay: string; feeNativePerDay: string; ttlSeconds: number; maxInvoiceTngn: string };
  permissions: { calls: { to: string; signature: string }[]; spend: { token: string; limit: string; period: "day" }[] };
}

export interface SandboxPayout {
  id: string;
  status: "AWAITING_APPROVAL" | "EXECUTING" | "PAID" | "FAILED" | "REJECTED";
  recipient: string;
  buyAmount: string;
  sellAmount: string;
  rateWad: string;
  referenceRateWad: string;
  deviationBps: string;
  swapTx: string | null;
  payTx: string | null;
  swapTxUrl: string | null;
  payTxUrl: string | null;
  tagCodes: string[];
  error: string | null;
  createdAt: string;
  paidAt: string | null;
  receiptPath: string;
}

export interface WalletState {
  address: string;
  balances: { native: string; tusdt: string; tngn: string } | null;
  faucetDrops: { at: string; txs: string[] }[];
  session: { address: string; publicKey: `0x${string}`; expiry: number; grantTx: string | null; grantedAt: string | null; revokeTx: string | null; revokedAt: string | null } | null;
  identity: { agentId: string | null; tx: string | null } | null;
  payouts: SandboxPayout[];
  attacks: { attack: string; outcome: "refused" | "succeeded" | "error"; detail: string; txHash: string | null; at: string }[];
  steps: { funded: boolean; granted: boolean; identity: boolean; paid: boolean; hacked: boolean; revoked: boolean; blockedAfterRevoke: boolean };
}

export interface AttackResult {
  attack: string;
  rule: "spend_cap" | "allowlist" | "revoked";
  outcome: "refused" | "succeeded";
  detail: string;
  txHash: string | null;
  txUrl: string | null;
}

/** Demo recipient when the visitor has none: a fixed, keyless address (test tokens only). */
export const DEMO_RECIPIENT = "0x000000000000000000000000000000000000bEEF";
export const ATTACKS = ["over_cap", "steal_usdt", "forbidden_call"] as const;
