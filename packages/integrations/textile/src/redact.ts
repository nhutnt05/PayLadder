// claimToken is a credential for cancel/submit/status (Architecture §5): strip it from anything
// that is logged, exported or saved as evidence.

const SECRET_KEYS = new Set(["claimToken", "authorization", "apiKey", "x-rfq-claim"]);

/** Deep copy with every claimToken / API-key field replaced by "[redacted]". */
export function redactSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => redactSecrets(v)) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        SECRET_KEYS.has(k) || SECRET_KEYS.has(k.toLowerCase()) ? "[redacted]" : redactSecrets(v),
      ]),
    ) as T;
  }
  return value;
}

/** JSON.stringify that handles bigint (as decimal strings) and Date (ISO). */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2);
}
