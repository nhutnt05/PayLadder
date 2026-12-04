// Sandbox storage: its OWN SQLite file (default apps/server/prisma/sandbox.db), separate from the
// mainnet database, so a sandbox payout can never appear in Proof or the owner console. Uses Node's
// built-in node:sqlite (Node ≥ 22.13), schema created on open. Money columns are decimal strings of
// base units; no floats.
import { DatabaseSync } from "node:sqlite";

export type WizardStep = "created" | "funded" | "granted" | "identity" | "paid" | "hacked" | "revoked";

export interface WalletRow {
  address: string;
  token_hash: string;
  created_at: string;
  ip: string;
  passkey_id: string | null;
  session_address: string | null;
  session_public_key: string | null;
  session_key_enc: string | null;
  session_json: string | null;
  session_expiry: number | null;
  grant_tx: string | null;
  granted_at: string | null;
  identity_tx: string | null;
  agent_id: string | null;
  revoke_tx: string | null;
  revoked_at: string | null;
}

export interface PayoutRow {
  id: string;
  wallet: string;
  recipient: string;
  buy_amount: string;
  sell_amount: string;
  rate_wad: string;
  reference_rate_wad: string;
  deviation_bps: string;
  quote_id: string;
  status: "AWAITING_APPROVAL" | "PAID" | "FAILED" | "REJECTED";
  swap_tx: string | null;
  pay_tx: string | null;
  tag_codes: string;
  error: string | null;
  created_at: string;
  paid_at: string | null;
}

export interface AttackRow {
  id: number;
  wallet: string;
  attack: string;
  outcome: "refused" | "succeeded" | "error";
  detail: string;
  tx_hash: string | null;
  created_at: string;
}

export interface FaucetRow {
  id: number;
  wallet: string;
  ip: string;
  native_wei: string;
  txs: string;
  created_at: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS wallets (
  address TEXT PRIMARY KEY, token_hash TEXT NOT NULL, created_at TEXT NOT NULL, ip TEXT NOT NULL,
  passkey_id TEXT, session_address TEXT, session_public_key TEXT, session_key_enc TEXT, session_json TEXT,
  session_expiry INTEGER, grant_tx TEXT, granted_at TEXT, identity_tx TEXT, agent_id TEXT, revoke_tx TEXT, revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS payouts (
  id TEXT PRIMARY KEY, wallet TEXT NOT NULL REFERENCES wallets(address), recipient TEXT NOT NULL,
  buy_amount TEXT NOT NULL, sell_amount TEXT NOT NULL, rate_wad TEXT NOT NULL, reference_rate_wad TEXT NOT NULL,
  deviation_bps TEXT NOT NULL, quote_id TEXT NOT NULL, status TEXT NOT NULL, swap_tx TEXT, pay_tx TEXT,
  tag_codes TEXT NOT NULL DEFAULT '[]', error TEXT, created_at TEXT NOT NULL, paid_at TEXT
);
CREATE TABLE IF NOT EXISTS attacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL REFERENCES wallets(address), attack TEXT NOT NULL,
  outcome TEXT NOT NULL, detail TEXT NOT NULL, tx_hash TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS faucet_drops (
  id INTEGER PRIMARY KEY AUTOINCREMENT, wallet TEXT NOT NULL, ip TEXT NOT NULL, native_wei TEXT NOT NULL,
  txs TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS faucet_by_wallet ON faucet_drops(wallet, created_at);
CREATE INDEX IF NOT EXISTS faucet_by_ip ON faucet_drops(ip, created_at);
CREATE INDEX IF NOT EXISTS wallets_by_ip ON wallets(ip, created_at);
`;

type Row = Record<string, unknown>;

export class SandboxStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  // ---- wallets ----
  insertWallet(w: Pick<WalletRow, "address" | "token_hash" | "ip" | "passkey_id">, at: Date): void {
    this.db
      .prepare("INSERT INTO wallets (address, token_hash, created_at, ip, passkey_id) VALUES (?, ?, ?, ?, ?)")
      .run(w.address, w.token_hash, at.toISOString(), w.ip, w.passkey_id);
  }

  wallet(address: string): WalletRow | undefined {
    return this.db.prepare("SELECT * FROM wallets WHERE address = ?").get(address) as WalletRow | undefined;
  }

  walletsFromIpSince(ip: string, since: Date): number {
    return Number((this.db.prepare("SELECT COUNT(*) AS n FROM wallets WHERE ip = ? AND created_at >= ?").get(ip, since.toISOString()) as Row)["n"]);
  }

  updateWallet(address: string, patch: Partial<Omit<WalletRow, "address" | "token_hash" | "created_at" | "ip">>): void {
    const keys = Object.keys(patch);
    if (keys.length === 0) return;
    const sql = `UPDATE wallets SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE address = ?`;
    this.db.prepare(sql).run(...keys.map((k) => (patch as Record<string, string | number | null>)[k] ?? null), address);
  }

  // ---- payouts ----
  insertPayout(p: Omit<PayoutRow, "swap_tx" | "pay_tx" | "tag_codes" | "error" | "paid_at">): void {
    this.db
      .prepare(
        `INSERT INTO payouts (id, wallet, recipient, buy_amount, sell_amount, rate_wad, reference_rate_wad, deviation_bps, quote_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(p.id, p.wallet, p.recipient, p.buy_amount, p.sell_amount, p.rate_wad, p.reference_rate_wad, p.deviation_bps, p.quote_id, p.status, p.created_at);
  }

  payout(id: string): PayoutRow | undefined {
    return this.db.prepare("SELECT * FROM payouts WHERE id = ?").get(id) as PayoutRow | undefined;
  }

  payouts(wallet: string): PayoutRow[] {
    return this.db.prepare("SELECT * FROM payouts WHERE wallet = ? ORDER BY created_at DESC").all(wallet) as unknown as PayoutRow[];
  }

  updatePayout(id: string, patch: Partial<Pick<PayoutRow, "status" | "swap_tx" | "pay_tx" | "tag_codes" | "error" | "paid_at">>): void {
    const keys = Object.keys(patch);
    if (keys.length === 0) return;
    this.db.prepare(`UPDATE payouts SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => (patch as Record<string, string | null>)[k] ?? null), id);
  }

  /** Moves AWAITING_APPROVAL → status atomically; false when someone else got there first. */
  claimPayout(id: string, from: PayoutRow["status"], to: string): boolean {
    return Number(this.db.prepare("UPDATE payouts SET status = ? WHERE id = ? AND status = ?").run(to, id, from).changes) === 1;
  }

  // ---- attacks ----
  insertAttack(a: Omit<AttackRow, "id">): void {
    this.db.prepare("INSERT INTO attacks (wallet, attack, outcome, detail, tx_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(a.wallet, a.attack, a.outcome, a.detail, a.tx_hash, a.created_at);
  }

  attacks(wallet: string): AttackRow[] {
    return this.db.prepare("SELECT * FROM attacks WHERE wallet = ? ORDER BY id DESC").all(wallet) as unknown as AttackRow[];
  }

  // ---- faucet ----
  insertFaucetDrop(f: Omit<FaucetRow, "id">): number {
    const r = this.db.prepare("INSERT INTO faucet_drops (wallet, ip, native_wei, txs, created_at) VALUES (?, ?, ?, ?, ?)").run(f.wallet, f.ip, f.native_wei, f.txs, f.created_at);
    return Number(r.lastInsertRowid);
  }

  setFaucetTxs(id: number, txs: readonly string[]): void {
    this.db.prepare("UPDATE faucet_drops SET txs = ? WHERE id = ?").run(JSON.stringify(txs), id);
  }

  faucetDropsSince(since: Date, by?: { wallet?: string; ip?: string }): FaucetRow[] {
    const where = ["created_at >= ?"];
    const args: string[] = [since.toISOString()];
    if (by?.wallet) (where.push("wallet = ?"), args.push(by.wallet));
    if (by?.ip) (where.push("ip = ?"), args.push(by.ip));
    return this.db.prepare(`SELECT * FROM faucet_drops WHERE ${where.join(" AND ")}`).all(...args) as unknown as FaucetRow[];
  }

  stats(): { wallets: number; paid: number; refused: number } {
    const n = (sql: string) => Number((this.db.prepare(sql).get() as Row)["n"]);
    return {
      wallets: n("SELECT COUNT(*) AS n FROM wallets"),
      paid: n("SELECT COUNT(*) AS n FROM payouts WHERE status = 'PAID'"),
      refused: n("SELECT COUNT(*) AS n FROM attacks WHERE outcome = 'refused'"),
    };
  }
}
