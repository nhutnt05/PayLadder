// Celoscan links for audit entries and evidence (PL-AUD-01).
import { getAddress, isAddress, isHash } from "viem";

export const CELOSCAN_BASE_URL = "https://celoscan.io";

export function celoscanTx(hash: string): string {
  if (!isHash(hash)) throw new Error("celoscanTx: not a 32-byte transaction hash");
  return `${CELOSCAN_BASE_URL}/tx/${hash.toLowerCase()}`;
}

/** Throws on an invalid address or a mixed-case address with a bad EIP-55 checksum. */
export function celoscanAddress(address: string): string {
  // viem's getAddress silently re-checksums, so validate strictly first.
  if (!isAddress(address, { strict: true })) throw new Error("celoscanAddress: invalid address or checksum");
  return `${CELOSCAN_BASE_URL}/address/${getAddress(address)}`;
}
