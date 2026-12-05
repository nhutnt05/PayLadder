// Display helpers. Amounts arrive from the server as base-unit strings and are formatted with core
// fromBase and the token's decimals: bigint all the way, never Number() on money (rule 3).
import { fromBase } from "@payladder/core";

const BASE = /^[0-9]+$/;

/** Groups the integer part with thin commas: "1234567.5" -> "1,234,567.5". */
function group(decimal: string): string {
  const [int = "0", frac] = decimal.split(".");
  const neg = int.startsWith("-");
  const digits = neg ? int.slice(1) : int;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${grouped}${frac ? `.${frac}` : ""}`;
}

/**
 * Base units -> human string. `maxFraction` truncates (never rounds up) long fractions such as
 * 18-decimal tokens, marking the cut with "…". Returns "—" for null/undefined and "?" for junk.
 */
export function formatBase(base: string | bigint | null | undefined, decimals: number | null | undefined, maxFraction = 6): string {
  if (base === null || base === undefined) return "—";
  if (decimals === null || decimals === undefined) return `${base} (raw)`;
  const s = typeof base === "bigint" ? base.toString() : base;
  if (!BASE.test(s.replace(/^-/, ""))) return "?";
  const full = fromBase(BigInt(s), decimals);
  const [int, frac] = full.split(".");
  if (!frac || frac.length <= maxFraction) return group(full);
  const cut = frac.slice(0, maxFraction).replace(/0+$/, "");
  return `${group(cut ? `${int}.${cut}` : int!)}…`;
}

export const USDT_DECIMALS = 6;
export const formatUsdt = (base: string | bigint | null | undefined) => formatBase(base, USDT_DECIMALS, 6);

/** A 1e18 fixed-point rate ("local per 1 USD₮") with a few decimals. */
export function formatRateWad(rateWad: string | null | undefined, fraction = 4): string {
  return rateWad ? formatBase(rateWad, 18, fraction) : "—";
}

// ---- Time: the team works in ICT (UTC+7); the chain and the server speak UTC ------------------------

const ICT_OFFSET_MS = 7 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");

function parts(d: Date) {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "2026-12-02 19:00 ICT" */
export function formatIct(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return `${parts(new Date(d.getTime() + ICT_OFFSET_MS))} ICT`;
}

/** "2026-12-02 12:00 UTC" */
export function formatUtc(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return `${parts(d)} UTC`;
}

/** <input type="datetime-local"> value typed as ICT ("2026-12-02T19:00") -> UTC ISO string. */
export function ictInputToUtcIso(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) throw new Error("expected YYYY-MM-DDTHH:MM");
  const [, y, mo, d, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  return new Date(Date.UTC(y, mo - 1, d, h, mi) - ICT_OFFSET_MS).toISOString();
}

/** UTC instant -> the ICT value for a datetime-local input. */
export function utcToIctInput(d: Date): string {
  return parts(new Date(d.getTime() + ICT_OFFSET_MS)).replace(" ", "T");
}

/** "3 d 4 h 12 m", "12 m 5 s", or "expired". */
export function countdown(ms: number): string {
  if (ms <= 0) return "expired";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} d ${h} h ${m} m`;
  if (h > 0) return `${h} h ${m} m`;
  return `${m} m ${s % 60} s`;
}

/** 0x1234…abcd */
export const shortAddress = (a: string | null | undefined) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");

export const celoscanTx = (hash: string) => `https://celoscan.io/tx/${hash}`;
export const celoscanAddress = (a: string) => `https://celoscan.io/address/${a}`;

/** Audit data keys that hold USD₮ base units, and those that hold local-token base units. */
export const USDT_KEYS = ["takerPays", "feeAmount", "approvedMaxUsdt", "maxUsdt", "suggested", "fee"] as const;
export const LOCAL_KEYS = ["buyAmount", "amountLocal", "balance"] as const;

/** Whole percent of a cap used, 0–100, from base-unit strings (bigint, no floats on amounts). */
export function capPercent(spent: string | null, limit: string): number | null {
  if (spent === null) return null;
  const l = BigInt(limit);
  if (l <= 0n) return null;
  const pct = (BigInt(spent) * 100n) / l;
  return Number(pct > 100n ? 100n : pct);
}

/** 150 -> "150 bps (1.5%)". */
export function formatBps(bps: number): string {
  return `${bps} bps (${(bps / 100).toString()}%)`;
}

/** Who did an audited action: the signed-in wallet (data.by) when there is one, else the actor ("admin", "agent"). */
export function auditBy(e: { actor: string; data: Record<string, unknown> }): string {
  const by = e.data?.["by"];
  return typeof by === "string" && /^0x[0-9a-fA-F]{40}$/.test(by) ? `${by.slice(0, 6)}…${by.slice(-4)}` : e.actor;
}
