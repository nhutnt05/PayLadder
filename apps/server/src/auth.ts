import { createHash, timingSafeEqual } from "node:crypto";

export const ADMIN_HEADER = "x-admin-password";

/**
 * Constant-time password check. Both sides are hashed first so the comparison is over equal-length
 * buffers and leaks neither content nor length.
 */
export function passwordMatches(given: unknown, expected: string): boolean {
  if (typeof given !== "string" || given.length === 0) return false;
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}
