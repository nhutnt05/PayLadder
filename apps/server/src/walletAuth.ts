// Owner sign-in with a wallet signature (Sign-In with Ethereum, EIP-4361) for the web console.
// The server writes the whole SIWE message, so the browser only asks the wallet to sign it
// (personal_sign): no transaction, no gas, and the private key never leaves the wallet.
// Only addresses in OWNER_ADDRESSES may sign in. Sessions are random bearer tokens held in memory:
// a server restart signs everyone out, which is acceptable for a single-owner console.
// Signatures are checked with ECDSA recovery (viem verifyMessage), so the signer must be an EOA
// (e.g. the EIP-7702 owner key in MetaMask/Rabby); ERC-1271 contract-wallet signatures are refused.
// Spec: https://eips.ethereum.org/EIPS/eip-4361 · viem: https://viem.sh/docs/siwe/utilities/createSiweMessage
import { randomBytes } from "node:crypto";
import { getAddress, isAddress, verifyMessage, type Address, type Hex } from "viem";
import { createSiweMessage, generateSiweNonce } from "viem/siwe";

export const CHALLENGE_TTL_MS = 5 * 60_000;
export const SESSION_TTL_MS = 12 * 3600_000;
const MAX_PENDING = 200;

export class WalletAuthError extends Error {
  override name = "WalletAuthError";
  constructor(
    readonly code: "not_configured" | "invalid_address" | "not_owner" | "unknown_challenge" | "expired_challenge" | "bad_signature",
    message: string,
  ) {
    super(message);
  }
}

export interface WalletAuthOptions {
  owners: readonly string[];
  /** The console's origin, e.g. http://localhost:3000: its host is the SIWE domain wallets check. */
  webOrigin: string;
  chainId?: number;
  now?: () => Date;
}

export interface WalletSession {
  address: Address;
  expiresAt: Date;
}

/** Parses OWNER_ADDRESSES ("0xabc…, 0xdef…") into checksummed addresses; throws on a malformed one. */
export function parseOwners(raw: string | undefined): Address[] {
  const parts = (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [
    ...new Set(
      parts.map((p) => {
        if (!isAddress(p, { strict: false })) throw new Error(`OWNER_ADDRESSES: not an address: ${p}`);
        return getAddress(p);
      }),
    ),
  ];
}

export class WalletAuth {
  readonly owners: ReadonlySet<Address>;
  readonly domain: string;
  readonly uri: string;
  readonly chainId: number;
  readonly #now: () => Date;
  readonly #pending = new Map<string, { address: Address; message: string; expiresAt: number }>();
  readonly #sessions = new Map<string, WalletSession>();

  constructor(o: WalletAuthOptions) {
    this.owners = new Set(o.owners.map((a) => getAddress(a)));
    const url = new URL(o.webOrigin);
    this.domain = url.host;
    this.uri = url.origin;
    this.chainId = o.chainId ?? 42220;
    this.#now = o.now ?? (() => new Date());
  }

  get enabled(): boolean {
    return this.owners.size > 0;
  }

  /** A one-time SIWE message for `address` to sign. */
  challenge(address: string): { nonce: string; message: string; expiresAt: Date } {
    if (!this.enabled) throw new WalletAuthError("not_configured", "wallet sign-in is not configured: set OWNER_ADDRESSES in .env and restart the server");
    if (!isAddress(address, { strict: false })) throw new WalletAuthError("invalid_address", "not an address");
    const addr = getAddress(address);
    if (!this.owners.has(addr)) throw new WalletAuthError("not_owner", `${addr} is not authorized for this workspace. Switch to an authorized account in your wallet, or ask the owner to add this address.`);
    this.#purge();
    const now = this.#now();
    const nonce = generateSiweNonce();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
    const message = createSiweMessage({
      address: addr,
      chainId: this.chainId,
      domain: this.domain,
      uri: this.uri,
      version: "1",
      nonce,
      issuedAt: now,
      expirationTime: expiresAt,
      statement: "Sign in to the PayLadder owner console. This is not a transaction and costs no gas.",
    });
    this.#pending.set(nonce, { address: addr, message, expiresAt: expiresAt.getTime() });
    return { nonce, message, expiresAt };
  }

  /** Checks the signature over the stored message (single use) and opens a session. */
  async verify(nonce: string, signature: string): Promise<{ token: string } & WalletSession> {
    const p = this.#pending.get(nonce);
    if (!p) throw new WalletAuthError("unknown_challenge", "unknown or already used sign-in request: start again");
    this.#pending.delete(nonce); // single use, whatever the outcome
    if (this.#now().getTime() > p.expiresAt) throw new WalletAuthError("expired_challenge", "the sign-in request expired: start again");
    let ok = false;
    try {
      ok = /^0x[0-9a-fA-F]+$/.test(signature) && (await verifyMessage({ address: p.address, message: p.message, signature: signature as Hex }));
    } catch {
      ok = false;
    }
    if (!ok) throw new WalletAuthError("bad_signature", "the signature does not match the owner address");
    const token = randomBytes(32).toString("hex");
    const session = { address: p.address, expiresAt: new Date(this.#now().getTime() + SESSION_TTL_MS) };
    this.#sessions.set(token, session);
    return { token, ...session };
  }

  /** The session behind a bearer token, or null (unknown, expired, or the owner was removed). */
  session(token: string | undefined): WalletSession | null {
    if (!token) return null;
    const s = this.#sessions.get(token);
    if (!s) return null;
    if (this.#now().getTime() > s.expiresAt.getTime() || !this.owners.has(s.address)) {
      this.#sessions.delete(token);
      return null;
    }
    return s;
  }

  signOut(token: string | undefined): void {
    if (token) this.#sessions.delete(token);
  }

  #purge() {
    const t = this.#now().getTime();
    for (const [k, v] of this.#pending) if (t > v.expiresAt) this.#pending.delete(k);
    // Bound memory against a flood of challenges: drop the oldest.
    while (this.#pending.size >= MAX_PENDING) this.#pending.delete(this.#pending.keys().next().value!);
  }
}

/** "Bearer <hex>" -> token. */
export function bearerToken(header: string | string[] | undefined): string | undefined {
  const h = Array.isArray(header) ? header[0] : header;
  const m = h ? /^Bearer ([0-9a-f]{64})$/.exec(h.trim()) : null;
  return m ? m[1] : undefined;
}
