// In-memory SessionWallet that enforces what the onchain session enforces (F2): per-token caps per
// fixed UTC period, a contract+method allowlist, expiry, revoke. Batches are atomic: a refused batch
// spends nothing. ERC-20 approve and transfer calldata are decoded to count spend; native value counts
// against the native cap. For engine tests; never touches a chain.
import { decodeFunctionData, erc20Abi, getAddress, keccak256, toFunctionSelector, toHex, type Address, type Hex } from "viem";
import {
  SessionWalletError,
  type CapPeriod,
  type ExecuteOutcome,
  type SessionCall,
  type SessionErrorKind,
  type SessionStatus,
  type SessionWallet,
  type SimulateOutcome,
} from "./types.js";

export interface FakeCallPermission {
  to?: Address;
  /** "transfer(address,uint256)" or a 4-byte hex selector. */
  signature?: string;
}

export interface FakeSpendPermission {
  /** undefined = native. */
  token?: Address;
  limit: bigint;
  period: CapPeriod;
}

export interface FakeSessionWalletConfig {
  address: Address;
  /** Unix seconds. */
  expiry: number;
  /** Omitted = unrestricted (F4), as on chain. */
  calls?: readonly FakeCallPermission[] | undefined;
  spend: readonly FakeSpendPermission[];
  /** Relay fee charged per execute against this token's cap (Q-ALT-9: USD₮ fees share the USD₮ cap). */
  fee?: { token: Address; amount: bigint };
  attributionCode?: string;
  now?: () => Date;
}

const ZERO: Address = "0x0000000000000000000000000000000000000000";
const NATIVE = "native";

/** Start of the fixed UTC period containing `t` (F2: day 00:00 UTC, week from Monday, month the 1st). */
export function periodStart(t: Date, period: CapPeriod): number {
  const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
  if (period === "week") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (period === "month") d.setUTCDate(1);
  return d.getTime();
}

function selectorOf(signature: string): Hex {
  return (/^0x[0-9a-fA-F]{8}$/.test(signature) ? signature.toLowerCase() : toFunctionSelector(signature)) as Hex;
}

export class FakeSessionWallet implements SessionWallet {
  readonly address: Address;
  readonly executed: { calls: readonly SessionCall[]; txHash: Hex }[] = [];
  #cfg: FakeSessionWalletConfig;
  #now: () => Date;
  #revoked = false;
  #untagged = false;
  #failures: { kind: SessionErrorKind; statusCode?: number }[] = [];
  /** key `${token}|${period}` -> { start, spent } */
  #spent = new Map<string, { start: number; spent: bigint }>();
  #seq = 0;

  constructor(cfg: FakeSessionWalletConfig) {
    this.#cfg = cfg;
    this.address = getAddress(cfg.address);
    this.#now = cfg.now ?? (() => new Date());
  }

  revoke(): void {
    this.#revoked = true;
  }

  /** Next executes succeed but their tx carries no tag (Q-TAG-6 fallback). */
  setUntagged(on = true): void {
    this.#untagged = on;
  }

  /** Make the next execute fail with this kind (e.g. RELAY_FAILED 300, PENDING), spending nothing. */
  failNext(kind: SessionErrorKind, statusCode?: number): void {
    this.#failures.push(statusCode === undefined ? { kind } : { kind, statusCode });
  }

  async status(): Promise<SessionStatus> {
    const now = this.#now();
    return {
      address: this.address,
      expiresAt: new Date(this.#cfg.expiry * 1000),
      expired: this.#expired(now),
      revoked: this.#revoked,
      caps: this.#cfg.spend.map((s) => ({
        token: s.token,
        limit: s.limit,
        period: s.period,
        spentThisPeriod: this.#spentNow(s.token, s.period, now),
      })),
      unknown: [],
    };
  }

  async simulate(calls: readonly SessionCall[]): Promise<SimulateOutcome> {
    this.#check(calls, this.#now());
    return { fee: this.#cfg.fee?.amount ?? 0n, feeToken: this.#cfg.fee?.token ?? ZERO, feeTokenDeficit: 0n };
  }

  async execute(calls: readonly SessionCall[]): Promise<ExecuteOutcome> {
    const now = this.#now();
    const failure = this.#failures.shift();
    if (failure) {
      throw new SessionWalletError(failure.kind, `scripted ${failure.kind}`, {
        callsId: this.#hash("calls"),
        ...(failure.statusCode !== undefined ? { statusCode: failure.statusCode } : {}),
      });
    }
    const deltas = this.#check(calls, now);
    for (const [key, amount] of deltas) {
      const period = key.split("|")[1] as CapPeriod;
      const start = periodStart(now, period);
      const cur = this.#spent.get(key);
      this.#spent.set(key, { start, spent: (cur && cur.start === start ? cur.spent : 0n) + amount });
    }
    const txHash = this.#hash("tx");
    this.executed.push({ calls, txHash });
    const code = this.#cfg.attributionCode ?? "celo_test";
    return {
      txHash,
      callsId: this.#hash("calls"),
      tagVerified: !this.#untagged,
      codes: this.#untagged ? [] : ["altana", "payladder", code],
      feeToken: this.#cfg.fee?.token ?? ZERO,
      latencyMs: 0,
    };
  }

  // ---- checks -----------------------------------------------------------------------------------

  #expired(now: Date): boolean {
    return this.#cfg.expiry * 1000 <= now.getTime();
  }

  /** Validates the whole batch and returns the spend it would add, per cap key. Throws on refusal. */
  #check(calls: readonly SessionCall[], now: Date): Map<string, bigint> {
    if (calls.length === 0) throw new SessionWalletError("UNKNOWN", "empty batch");
    if (this.#revoked) throw new SessionWalletError("SESSION_REVOKED", "session revoked");
    if (this.#expired(now)) throw new SessionWalletError("SESSION_EXPIRED", `session expired at ${new Date(this.#cfg.expiry * 1000).toISOString()}`);

    for (const c of calls) {
      if (!this.#allowed(c)) {
        throw new SessionWalletError("SESSION_NOT_ALLOWED", `call to ${c.to} ${c.data?.slice(0, 10) ?? "(no data)"} is not in the allowlist`);
      }
    }

    const add = new Map<string, bigint>();
    const charge = (token: string, amount: bigint) => {
      if (amount === 0n) return;
      const caps = this.#cfg.spend.filter((s) => (s.token ? getAddress(s.token) : NATIVE) === token);
      if (caps.length === 0) throw new SessionWalletError("SESSION_LIMIT", `no spend permission for ${token} (NoSpendPermissions)`);
      for (const s of caps) {
        const key = `${token}|${s.period}`;
        add.set(key, (add.get(key) ?? 0n) + amount);
      }
    };
    for (const c of calls) {
      if (c.value && c.value > 0n) charge(NATIVE, c.value);
      const spent = erc20Spend(c);
      if (spent) charge(getAddress(c.to), spent);
    }
    if (this.#cfg.fee) charge(getAddress(this.#cfg.fee.token), this.#cfg.fee.amount);

    for (const s of this.#cfg.spend) {
      const token = s.token ? getAddress(s.token) : NATIVE;
      const extra = add.get(`${token}|${s.period}`) ?? 0n;
      const used = this.#spentNow(s.token, s.period, now);
      if (used + extra > s.limit) {
        throw new SessionWalletError("SESSION_LIMIT", `${token} cap ${s.limit} per ${s.period} exceeded: used ${used}, batch ${extra} (ExceededSpendLimit)`);
      }
    }
    return add;
  }

  #allowed(c: SessionCall): boolean {
    const rules = this.#cfg.calls;
    if (rules === undefined) return true;
    const sel = c.data && c.data.length >= 10 ? (c.data.slice(0, 10).toLowerCase() as Hex) : undefined;
    return rules.some(
      (r) =>
        (r.to === undefined || getAddress(r.to) === getAddress(c.to)) &&
        (r.signature === undefined || (sel !== undefined && selectorOf(r.signature) === sel)),
    );
  }

  #spentNow(token: Address | undefined, period: CapPeriod, now: Date): bigint {
    const cur = this.#spent.get(`${token ? getAddress(token) : NATIVE}|${period}`);
    return cur && cur.start === periodStart(now, period) ? cur.spent : 0n;
  }

  #hash(kind: string): Hex {
    return keccak256(toHex(`fake-${kind}-${this.address}-${++this.#seq}`));
  }
}

/** Amount an ERC-20 approve or transfer moves (approve counts: it lets the spender pull that much). */
export function erc20Spend(c: SessionCall): bigint | undefined {
  if (!c.data || c.data.length < 10) return undefined;
  try {
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: c.data });
    if (functionName === "approve" || functionName === "transfer") return args[1];
  } catch {
    // not ERC-20
  }
  return undefined;
}
