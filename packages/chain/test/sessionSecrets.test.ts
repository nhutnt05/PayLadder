// The hosted path: the agent session comes from two secret environment variables, never from files.
import { serializeSession, signerFromPrivateKey, type Session } from "@altananetwork/sdk";
import { describe, expect, it } from "vitest";
import { hasSessionSecrets, loadAgentSessionFromSecrets, newSessionPrivateKey, SESSION_SECRET_VARS, SessionLoadError, type SessionEnvelope } from "../src/session.js";

const WALLET = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const NOW = 1_796_000_000; // 2026-11-30
const EXPIRY = 1_798_675_200; // 2026-12-31

function envelopeFor(k: `0x${string}`, patch: Partial<SessionEnvelope> = {}): SessionEnvelope {
  const signer = signerFromPrivateKey(k);
  const session: Session = {
    walletAddress: WALLET,
    signer,
    publicKey: signer.publicKey,
    permissions: { spend: [{ token: WALLET, limit: 5n * 10n ** 6n, period: "day" }] },
    expiry: EXPIRY,
  };
  return { version: 1, network: "mainnet", chainId: 42220, walletAddress: WALLET, keyId: `0x${"ab".repeat(32)}`, grantedAt: "2026-12-05T00:00:00.000Z", session: serializeSession(session), ...patch };
}
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
const secrets = (env: SessionEnvelope, key: string) => ({ [SESSION_SECRET_VARS.json]: b64(env), [SESSION_SECRET_VARS.key]: key });

function refusal(fn: () => unknown, re: RegExp, secret?: string) {
  let err: unknown;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(SessionLoadError);
  expect((err as Error).message).toMatch(re);
  if (secret) expect((err as Error).message).not.toContain(secret.slice(2, 20));
}

describe("agent session from secret env vars (no files)", () => {
  it("restores the session with no file on disk", () => {
    const key = newSessionPrivateKey();
    const { session } = loadAgentSessionFromSecrets(secrets(envelopeFor(key), key), { expectedWallet: WALLET, nowSeconds: NOW });
    expect(session.walletAddress).toBe(WALLET);
    expect(session.permissions.spend?.[0]?.limit).toBe(5_000_000n);
  });

  it("hasSessionSecrets is true when either variable is set", () => {
    expect(hasSessionSecrets({})).toBe(false);
    expect(hasSessionSecrets({ [SESSION_SECRET_VARS.key]: "x" })).toBe(true);
    expect(hasSessionSecrets({ [SESSION_SECRET_VARS.json]: "x" })).toBe(true);
  });

  it("refuses a missing half, naming the variable", () => {
    const key = newSessionPrivateKey();
    refusal(() => loadAgentSessionFromSecrets({ [SESSION_SECRET_VARS.key]: key }), /AGENT_SESSION_JSON_B64 is not set/, key);
    refusal(() => loadAgentSessionFromSecrets({ [SESSION_SECRET_VARS.json]: b64(envelopeFor(key)) }), /AGENT_SESSION_KEY is not set/);
  });

  it("refuses a malformed key or payload without echoing either", () => {
    const key = newSessionPrivateKey();
    refusal(() => loadAgentSessionFromSecrets(secrets(envelopeFor(key), "0x1234")), /not a 32-byte hex key/);
    refusal(() => loadAgentSessionFromSecrets({ [SESSION_SECRET_VARS.json]: "%%%not-base64-json", [SESSION_SECRET_VARS.key]: key }), /not base64-encoded JSON/, key);
    refusal(() => loadAgentSessionFromSecrets({ [SESSION_SECRET_VARS.json]: b64({ version: 1 }), [SESSION_SECRET_VARS.key]: key }), /wrong shape/, key);
  });

  it("refuses a key that does not match the session (signer verification)", () => {
    const key = newSessionPrivateKey();
    const other = newSessionPrivateKey();
    refusal(() => loadAgentSessionFromSecrets(secrets(envelopeFor(key), other), { nowSeconds: NOW }), /does not match the session's public key/, other);
  });

  it("refuses a session for another wallet, another network, or past its expiry", () => {
    const key = newSessionPrivateKey();
    refusal(() => loadAgentSessionFromSecrets(secrets(envelopeFor(key), key), { expectedWallet: "0x000000000000000000000000000000000000bEEF", nowSeconds: NOW }), /expected 0x0000/);
    refusal(() => loadAgentSessionFromSecrets(secrets(envelopeFor(key, { network: "sepolia", chainId: 11142220 }), key), { nowSeconds: NOW }), /granted on sepolia/);
    refusal(() => loadAgentSessionFromSecrets(secrets(envelopeFor(key), key), { nowSeconds: EXPIRY + 1 }), /expired/);
  });
});
