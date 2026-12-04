// Browser entry (`@payladder/chain/browser`) for the public sandbox on Celo Sepolia (11142220).
// Browser-safe: imports only the Altana SDK and viem, never node:fs. Everything the wallet's ADMIN does
// (create the wallet, grant, register its agent identity, revoke) runs here, in the visitor's browser,
// signed by their passkey. PayLadder's server never holds the admin authority.
//
// Why a passkey: injected wallets (MetaMask, Rabby…) "are NOT a signer type: they refuse the two
// signatures the 7702 flow needs"; browser users onboard with a passkey wallet and fund it from their
// extension wallet (SDK 1.2.0 dist/internal/signer.d.ts;
// https://docs.altana.network/use-cases/7-onboard-from-browser-wallets).
// The pattern (passkey admin in the browser, secp256k1 session key held by the agent process):
// https://docs.altana.network/use-cases/1b-passkey-delegates-to-agent
import {
  CELO_SEPOLIA,
  NATIVE_TOKEN,
  createClient,
  serializeSession,
  signerFromPasskey,
  type Client,
  type PasskeyCredential,
  type PasskeySigner,
  type SerializedSession,
  type SessionPermissions,
  type Signer,
} from "@altananetwork/sdk";
import { createWalletClient, custom, type Address, type EIP1193Provider, type Hex } from "viem";
import { celoSepolia } from "viem/chains";

export const SANDBOX_CHAIN_ID = 11142220;
export const SANDBOX_EXPLORER = "https://sepolia.celoscan.io";

/**
 * Altana client for the sandbox. Same appCode as mainnet ("payladder" + the celo_ code), so sandbox
 * transactions carry a decodable tag too. agentIdentity: false: the ERC-8004 identity is a separate,
 * explicit wizard step (registerAgentIdentity), not an automatic extra prompt after the grant.
 * Docs: https://docs.altana.network/sdk/setup, https://docs.altana.network/sdk/attribution
 */
export function createSandboxBrowserClient(attributionCode: string): Client {
  return createClient({
    chains: [CELO_SEPOLIA],
    appCode: ["payladder", attributionCode],
    agentIdentity: false,
  });
}

/** JSON-safe passkey handle the browser keeps (localStorage) to sign again after a reload. */
export type StoredPasskey = Extract<PasskeyCredential, { kind: "webauthn" }>;

export function passkeyFromStored(stored: StoredPasskey): PasskeySigner {
  // SDK 1.2.0 dist/internal/passkey.d.ts: "Rebuild a passkey signer from a persisted credential."
  return signerFromPasskey(stored);
}

/**
 * The agent's session key as the browser sees it: public half only. grantSession needs just the
 * address and public key of a secp256k1 session signer (SDK 1.2.0 grantSession.js: keyId, keyHash and
 * the key descriptor are derived from `publicKey` / `address`); it never asks the session key to sign.
 * The private half stays encrypted on PayLadder's server, which is what lets the agent act later.
 */
export function publicSessionSigner(address: Address, publicKey: Hex): Signer {
  return {
    type: "privateKey",
    address,
    publicKey,
    signDigest: () => Promise.reject(new Error("The agent's session key signs on the server, not in the browser.")),
  };
}

/** Permissions as the server sends them (bigints as decimal strings) → the SDK's shape. */
export interface WirePermissions {
  calls: ({ to: Address; signature: string } | { to: Address })[];
  spend: { token?: Address; limit: string; period: "day" }[];
}

export function permissionsFromWire(p: WirePermissions): SessionPermissions {
  return {
    calls: p.calls,
    spend: p.spend.map((s) => ({ limit: BigInt(s.limit), period: s.period, ...(s.token ? { token: s.token } : {}) })),
  };
}

/**
 * "Fund it in one click": the visitor's extension wallet (EIP-1193) sends S-CELO to their new Altana
 * account. Plain viem; the extension wallet is only a funding source here, never the signer.
 * Docs: https://docs.altana.network/use-cases/7-onboard-from-browser-wallets (step 3)
 */
export async function fundFromExtensionWallet(provider: EIP1193Provider, to: Address, value: bigint): Promise<Hex> {
  const wallet = createWalletClient({ chain: celoSepolia, transport: custom(provider) });
  const [from] = await wallet.requestAddresses();
  if (!from) throw new Error("The wallet returned no account.");
  await wallet.switchChain({ id: celoSepolia.id }).catch(async () => {
    await wallet.addChain({ chain: celoSepolia });
    await wallet.switchChain({ id: celoSepolia.id });
  });
  return wallet.sendTransaction({ account: from, to, value, chain: celoSepolia });
}

// ---- the four admin actions of the wizard, each one passkey prompt --------------------------------

/**
 * Step a: create the visitor's Altana wallet with a passkey (Face ID / Touch ID / Windows Hello).
 * Counterfactual: no transaction yet. Docs: https://docs.altana.network/sdk/create-passkey-wallet
 */
export async function createSandboxPasskeyWallet(attributionCode: string): Promise<{ address: Address; passkey: StoredPasskey }> {
  const w = await createSandboxBrowserClient(attributionCode).createPasskeyWallet({ name: "PayLadder Sandbox" });
  const cred = w.signer.credential;
  if (cred.kind !== "webauthn") throw new Error("expected a WebAuthn passkey");
  return { address: w.address, passkey: { kind: "webauthn", id: cred.id, publicKey: cred.publicKey, ...(cred.rpId ? { rpId: cred.rpId } : {}) } };
}

/**
 * Step b: grant the PayLadder agent's session key (public half from the server) with the permissions
 * the server proposed, plus a daily S-CELO cap so the agent can pay relay fees.
 * Docs: https://docs.altana.network/sdk/grant-session ("sessionSigner", "feeToken", "feeSpendLimit")
 */
export async function grantAgentSession(a: {
  attributionCode: string;
  wallet: Address;
  passkey: StoredPasskey;
  sessionAddress: Address;
  sessionPublicKey: Hex;
  permissions: WirePermissions;
  expiry: number;
  feeSpendLimit: bigint;
  onStatus?: (s: string) => void;
}): Promise<{ status: "granted" | "failed"; txHash: Hex | undefined; session: SerializedSession; failure?: string }> {
  const r = await createSandboxBrowserClient(a.attributionCode).grantSession({
    wallet: { address: a.wallet },
    signer: passkeyFromStored(a.passkey),
    permissions: permissionsFromWire(a.permissions),
    expiry: a.expiry,
    sessionSigner: publicSessionSigner(a.sessionAddress, a.sessionPublicKey),
    feeToken: NATIVE_TOKEN,
    feeSpendLimit: a.feeSpendLimit,
    ...(a.onStatus ? { onStatus: (s: string) => a.onStatus?.(s) } : {}),
  });
  const failed = r.legs.find((l) => l.status === "FAILED");
  return {
    status: r.status,
    txHash: r.transactionHash,
    session: serializeSession(r),
    ...(failed?.reason ? { failure: failed.reason } : {}),
  };
}

/** Step c: register the wallet's ERC-8004 agent identity (Celo Sepolia registry). Never throws. Docs: https://docs.altana.network/sdk/erc8004 */
export async function registerSandboxAgentIdentity(a: { attributionCode: string; wallet: Address; passkey: StoredPasskey }) {
  return createSandboxBrowserClient(a.attributionCode).registerAgentIdentity({
    wallet: { address: a.wallet },
    signer: passkeyFromStored(a.passkey),
    identity: { name: "PayLadder agent (sandbox)", description: "Pays local-currency invoices inside limits its owner set onchain." },
  });
}

/** Step h: revoke the agent's session, one transaction. Docs: https://docs.altana.network/sdk/revoke-session */
export async function revokeAgentSession(a: { attributionCode: string; wallet: Address; passkey: StoredPasskey; sessionPublicKey: Hex }): Promise<{ txHash: Hex | undefined }> {
  const r = await createSandboxBrowserClient(a.attributionCode).revokeSession({
    wallet: { address: a.wallet },
    signer: passkeyFromStored(a.passkey),
    session: a.sessionPublicKey,
  });
  return { txHash: r.transactionHash };
}
