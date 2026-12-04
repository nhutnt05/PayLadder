// Faucet policy (pure). A drop = S-CELO for the KeyStore fee and relay fees + test tUSDT/tNGN.
// Refused when: the faucet is switched off (FEATURE_FAUCET=false); the wallet had a drop in the last
// 24 h; the IP had `perIpPerDay` drops in the last 24 h; today's (UTC) S-CELO budget would be passed;
// or the faucet wallet would drop below its reserve (then it stops for everyone until refilled).
export interface FaucetPolicy {
  enabled: boolean;
  /** S-CELO the faucet may hand out per UTC day, wei. */
  dailyBudgetWei: bigint;
  perIpPerDay: number;
  /** S-CELO kept back for the faucet's own gas, wei. */
  reserveWei: bigint;
}

export type FaucetDecision =
  | { ok: true }
  | { ok: false; code: "faucet_disabled" | "wallet_limit" | "ip_limit" | "daily_budget" | "faucet_empty"; message: string; retryAt?: string };

export const DAY_MS = 24 * 60 * 60 * 1000;

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function decideFaucet(a: {
  policy: FaucetPolicy;
  now: Date;
  dropWei: bigint;
  /** created_at of this wallet's drops in the last 24 h. */
  walletDrops: readonly string[];
  ipDropsLast24h: number;
  /** S-CELO already handed out since 00:00 UTC, wei. */
  spentTodayWei: bigint;
  faucetBalanceWei: bigint;
}): FaucetDecision {
  if (!a.policy.enabled) return { ok: false, code: "faucet_disabled", message: "The sandbox faucet is switched off. Fund the wallet from your own wallet instead." };
  if (a.walletDrops.length > 0) {
    const last = a.walletDrops.map((d) => Date.parse(d)).reduce((x, y) => Math.max(x, y));
    return { ok: false, code: "wallet_limit", message: "This wallet already got test funds in the last 24 hours.", retryAt: new Date(last + DAY_MS).toISOString() };
  }
  if (a.ipDropsLast24h >= a.policy.perIpPerDay) return { ok: false, code: "ip_limit", message: "Too many faucet requests from this network today. Try again tomorrow." };
  if (a.spentTodayWei + a.dropWei > a.policy.dailyBudgetWei) {
    return { ok: false, code: "daily_budget", message: "Today's faucet budget is used up. Try again after 00:00 UTC, or fund the wallet yourself.", retryAt: new Date(startOfUtcDay(a.now).getTime() + DAY_MS).toISOString() };
  }
  if (a.faucetBalanceWei < a.dropWei + a.policy.reserveWei) return { ok: false, code: "faucet_empty", message: "The faucet is empty until the team refills it. Fund the wallet from your own wallet instead." };
  return { ok: true };
}
