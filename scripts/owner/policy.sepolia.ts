// Inert session policy for testing grant/revoke on Celo Sepolia (11142220).
// We know no token addresses on Sepolia, so the only allowed call is transfer() on the
// 0x...dEaD burn address, which does nothing, and the only cap is a tiny native one.
// The point of the Sepolia run is the grant -> persist -> load -> revoke mechanics.
import type { Address, SessionPermissions } from "./types.js";
import { TRANSFER_SIGNATURE } from "./policy.mainnet.js";

export const SEPOLIA_INERT_TARGET: Address = "0x000000000000000000000000000000000000dEaD";

/** 0.01 S-CELO per UTC day (native token: `token` omitted, per /sdk/grant-session). */
export const SEPOLIA_NATIVE_DAILY_CAP = 10n ** 16n;

export function buildSepoliaPermissions(): SessionPermissions {
  return {
    calls: [{ to: SEPOLIA_INERT_TARGET, signature: TRANSFER_SIGNATURE }],
    spend: [{ limit: SEPOLIA_NATIVE_DAILY_CAP, period: "day" }],
  };
}
