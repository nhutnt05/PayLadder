// Maps SDK failures to SessionErrorKind, per https://docs.altana.network/sdk/errors:
//  - relay failures are thrown as AltanaError: branch on err.code, found with altanaErrorOf (it walks
//    the cause chain and works across package copies, unlike instanceof);
//  - some failures are plain Errors whose message names the on-chain reason (ExceededSpendLimit,
//    NoSpendPermissions): the page says to match those on the message;
//  - a FAILED ExecuteResult carries statusCode: 300-499 = refused before inclusion (nothing on chain),
//    500-699 = failed on chain (policy revert is one cause; revocation is checked with a key read).
import { altanaErrorOf } from "@altananetwork/sdk";
import type { Hex } from "viem";
import { SessionWalletError, type SessionErrorKind } from "./types.js";

/** AltanaError.code -> kind. Codes from SDK 1.2.0 `AltanaErrorCode` / the errors page table. */
export const ALTANA_CODE_KIND: Readonly<Record<string, SessionErrorKind>> = {
  spend_limit_exceeded: "SESSION_LIMIT",
  call_not_permitted: "SESSION_NOT_ALLOWED",
  session_expired: "SESSION_EXPIRED",
  insufficient_funds: "RELAY_FAILED",
  quote_expired: "RELAY_FAILED",
  relay_unreachable: "RELAY_FAILED",
  chain_not_served: "RELAY_FAILED",
  wallet_unknown_to_relay: "RELAY_FAILED",
  price_unavailable: "RELAY_FAILED",
  prices_stale: "RELAY_FAILED",
  unknown: "UNKNOWN",
};

/** Plain-Error message patterns the errors page documents. */
const MESSAGE_KIND: readonly [RegExp, SessionErrorKind][] = [
  [/ExceededSpendLimit/, "SESSION_LIMIT"],
  [/NoSpendPermissions/, "SESSION_LIMIT"],
];

/** A thrown error from execute/quoteExecute -> SessionWalletError. */
export function mapThrown(err: unknown): SessionWalletError {
  if (err instanceof SessionWalletError) return err;
  const ae = altanaErrorOf(err);
  if (ae) {
    const kind = ALTANA_CODE_KIND[ae.code] ?? "UNKNOWN";
    return new SessionWalletError(kind, ae.message, { altanaCode: ae.code, cause: err });
  }
  const message = err instanceof Error ? err.message : String(err);
  for (const [re, kind] of MESSAGE_KIND) if (re.test(message)) return new SessionWalletError(kind, message, { cause: err });
  return new SessionWalletError("UNKNOWN", message, { cause: err });
}

/**
 * A non-confirmed ExecuteResult -> SessionWalletError. `keyRevoked` is the result of reading the
 * account's keys after an on-chain failure (undefined when not read or unreadable).
 */
export function mapResult(
  r: { status: "PENDING" | "FAILED"; statusCode?: number; callsId: Hex; transactionHash?: Hex },
  keyRevoked: boolean | undefined,
): SessionWalletError {
  const extra = {
    callsId: r.callsId,
    ...(r.statusCode !== undefined ? { statusCode: r.statusCode } : {}),
    ...(r.transactionHash ? { txHash: r.transactionHash } : {}),
  };
  if (r.status === "PENDING") {
    return new SessionWalletError("PENDING", `bundle ${r.callsId} still pending${r.statusCode !== undefined ? ` (relay code ${r.statusCode})` : ""}: reconcile before retrying`, extra);
  }
  if (keyRevoked === true) return new SessionWalletError("SESSION_REVOKED", "the session key is no longer on the account (revoked)", extra);
  const code = r.statusCode;
  const where =
    code === undefined ? "with no status code" : code < 500 ? `before inclusion (relay code ${code}; nothing reached the chain)` : `on chain (relay code ${code})`;
  return new SessionWalletError("RELAY_FAILED", `execute FAILED ${where}`, extra);
}
