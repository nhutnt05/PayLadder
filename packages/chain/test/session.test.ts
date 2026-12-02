import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serializeSession, signerFromPrivateKey, type Session } from "@altananetwork/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  loadAgentSession,
  newSessionPrivateKey,
  readSessionEnvelope,
  SessionLoadError,
  writeSessionEnvelope,
  writeSessionKeyFile,
  type SessionEnvelope,
} from "../src/session.js";

const WALLET = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const NOW = 1_796_000_000; // 2026-11-30
const EXPIRY = 1_798_675_200; // 2026-12-31T00:00:00Z

let dir: string;
let jsonPath: string;
let keyPath: string;
let key: `0x${string}`;

function envelopeFor(k: `0x${string}`, patch: Partial<SessionEnvelope> = {}): SessionEnvelope {
  const signer = signerFromPrivateKey(k);
  const session: Session = {
    walletAddress: WALLET,
    signer,
    publicKey: signer.publicKey,
    permissions: {
      calls: [{ to: WALLET, signature: "approve(address,uint256)" }],
      spend: [{ token: WALLET, limit: 40n * 10n ** 6n, period: "day" }],
    },
    expiry: EXPIRY,
  };
  return {
    version: 1,
    network: "mainnet",
    chainId: 42220,
    walletAddress: WALLET,
    keyId: `0x${"aa".repeat(32)}`,
    grantedAt: "2026-12-02T00:00:00.000Z",
    session: serializeSession(session),
    ...patch,
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "payladder-session-"));
  jsonPath = join(dir, "agent.session.json");
  keyPath = join(dir, "agent.key");
  key = newSessionPrivateKey();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const load = (extra: Parameters<typeof loadAgentSession>[0] = {}) =>
  loadAgentSession({ jsonPath, keyPath, nowSeconds: NOW, ...extra });

describe("session persistence round trip", () => {
  it("writes key + envelope, then restores a Session with bigint limits", () => {
    writeSessionKeyFile(keyPath, key);
    writeSessionEnvelope(jsonPath, envelopeFor(key));
    const { session, envelope } = load({ expectedWallet: WALLET });
    expect(session.walletAddress).toBe(WALLET);
    expect(session.expiry).toBe(EXPIRY);
    expect(session.permissions.spend?.[0]?.limit).toBe(40_000_000n);
    expect(session.signer.publicKey).toBe(signerFromPrivateKey(key).publicKey);
    expect(envelope.keyId).toBe(`0x${"aa".repeat(32)}`);
  });

  it("the session file never contains the private key", () => {
    writeSessionEnvelope(jsonPath, envelopeFor(key));
    expect(readFileSync(jsonPath, "utf8").toLowerCase()).not.toContain(key.slice(2).toLowerCase());
  });

  it("never overwrites an existing key or session file", () => {
    writeSessionKeyFile(keyPath, key);
    expect(() => writeSessionKeyFile(keyPath, newSessionPrivateKey())).toThrow();
    writeSessionEnvelope(jsonPath, envelopeFor(key));
    expect(() => writeSessionEnvelope(jsonPath, envelopeFor(key))).toThrow();
    expect(readFileSync(keyPath, "utf8").trim()).toBe(key);
  });

  it("rejects a malformed key on write", () => {
    expect(() => writeSessionKeyFile(keyPath, "0x1234")).toThrow();
  });
});

describe("loadAgentSession refuses to start", () => {
  const expectRefusal = (fn: () => unknown, msg: RegExp) => {
    expect(fn).toThrow(SessionLoadError);
    expect(fn).toThrow(msg);
  };

  it("when the session file is missing", () => {
    writeSessionKeyFile(keyPath, key);
    expectRefusal(() => load(), /Session file not found/);
  });

  it("when the key file is missing", () => {
    writeSessionEnvelope(jsonPath, envelopeFor(key));
    expectRefusal(() => load(), /Session key file not found/);
  });

  it("when the key file is malformed, without echoing its contents", () => {
    writeSessionEnvelope(jsonPath, envelopeFor(key));
    writeFileSync(keyPath, "0xNOTAKEY-secret-value\n");
    expectRefusal(() => load(), /malformed/);
    expect(() => load()).not.toThrow(/secret-value/);
  });

  it("when the key does not match the session's public key", () => {
    writeSessionKeyFile(keyPath, newSessionPrivateKey());
    writeSessionEnvelope(jsonPath, envelopeFor(key));
    expectRefusal(() => load(), /does not match/);
  });

  it("when the session has expired", () => {
    writeSessionKeyFile(keyPath, key);
    writeSessionEnvelope(jsonPath, envelopeFor(key));
    expectRefusal(() => load({ nowSeconds: EXPIRY }), /expired/);
  });

  it("when it was granted on another network (Sepolia session on a mainnet server)", () => {
    writeSessionKeyFile(keyPath, key);
    writeSessionEnvelope(jsonPath, envelopeFor(key, { network: "sepolia", chainId: 11142220 }));
    expectRefusal(() => load(), /granted on sepolia, expected mainnet/);
    expect(load({ expectedNetwork: "sepolia" }).envelope.network).toBe("sepolia");
  });

  it("when it is for another wallet", () => {
    writeSessionKeyFile(keyPath, key);
    writeSessionEnvelope(jsonPath, envelopeFor(key));
    expectRefusal(() => load({ expectedWallet: "0x0000000000000000000000000000000000000001" }), /expected 0x0+1/);
  });

  it("when the file is not JSON, has the wrong shape, or a chainId that does not match its network", () => {
    writeFileSync(jsonPath, "{not json");
    expectRefusal(() => readSessionEnvelope(jsonPath), /not valid JSON/);
    writeFileSync(jsonPath, JSON.stringify({ version: 1 }));
    expectRefusal(() => readSessionEnvelope(jsonPath), /wrong shape/);
    writeFileSync(jsonPath, JSON.stringify({ ...envelopeFor(key), chainId: 1 }));
    expectRefusal(() => readSessionEnvelope(jsonPath), /does not match network/);
  });
});
