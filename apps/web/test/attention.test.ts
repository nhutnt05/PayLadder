import { describe, expect, it } from "vitest";
import type { AuditEvent, Status } from "../src/lib/api.js";
import { attention } from "../src/lib/attention.js";

const NOW = Date.parse("2026-12-05T09:30:00Z");
const sessionOk: NonNullable<Status["session"]> = {
  address: "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E",
  expiresAt: "2026-12-31T00:00:00Z",
  expired: false,
  revoked: false,
  unknown: [],
  caps: [],
};
let n = 0;
const ev = (action: string, ts: string, extra: Partial<AuditEvent> = {}): AuditEvent => ({
  id: ++n,
  ts,
  actor: "agent",
  action,
  refType: "Obligation",
  refId: "7",
  data: {},
  txHash: null,
  dryRun: false,
  ...extra,
});

function status(over: Partial<Status> = {}): Status {
  return {
    now: new Date(NOW).toISOString(),
    mode: "APPROVE",
    paused: false,
    attributionCode: null,
    engine: { kind: "real", disabledReason: null, dryRun: false, flags: { DRY_RUN: false, MAINNET_ARMED: true } },
    wallet: { address: sessionOk.address, usdtBalance: "1000000", error: null },
    runway: { days: null, outflow30dUsdt: "0", basis: "" },
    session: sessionOk,
    sessionError: null,
    nextConversions: [],
    alerts: [],
    recentPayouts: [],
    tokens: [],
    ...over,
  };
}
const keys = (s: Status) => attention(s, NOW).map((a) => a.key);

describe("dashboard attention (D4-C1)", () => {
  it("nothing to say when all is well", () => {
    expect(attention(status(), NOW)).toEqual([]);
  });

  it("revoked session: red, says no money moved, next step is a new grant", () => {
    const [a] = attention(status({ session: { ...sessionOk, revoked: true }, alerts: [ev("SESSION_REVOKED", "2026-12-05T09:00:00Z")] }), NOW);
    expect(a).toMatchObject({ key: "revoked", tone: "red" });
    expect(a!.detail).toMatch(/No money moved/);
    expect(a!.next).toMatch(/grant-session\.ts/);
    expect(a!.next).toMatch(/restart the agent server/);
  });

  it("revocation unreadable but a SESSION_REVOKED event today still shows red", () => {
    expect(keys(status({ session: { ...sessionOk, revoked: null }, alerts: [ev("SESSION_REVOKED", "2026-12-05T09:00:00Z")] }))).toEqual(["revoked"]);
  });

  it("expired session", () => {
    expect(keys(status({ session: { ...sessionOk, expired: true } }))).toEqual(["expired"]);
  });

  it("engine off without a session: the next step is to grant one", () => {
    const [a] = attention(status({ session: null, engine: { kind: "off", disabledReason: "Session file not found: .session/agent.session.json", dryRun: true, flags: { DRY_RUN: true, MAINNET_ARMED: false } } }), NOW);
    expect(a).toMatchObject({ key: "off", tone: "amber" });
    expect(a!.next).toMatch(/grant-session\.ts/);
  });

  it("hosted server without session secrets: points to the host secrets, not to local files", () => {
    const why = "No agent session on this host: set AGENT_SESSION_JSON_B64 and AGENT_SESSION_KEY in the host's secret environment (docs/SIGNING.md)";
    const [a] = attention(status({ session: null, engine: { kind: "off", disabledReason: why, dryRun: true, flags: { DRY_RUN: true, MAINNET_ARMED: false } } }), NOW);
    expect(a!.next).toMatch(/host secrets AGENT_SESSION_JSON_B64 and AGENT_SESSION_KEY/);
    expect(a!.next).not.toMatch(/\.env\.owner|WALLET_MODE=direct/);
  });

  it("signer mismatch: says nothing will be signed", () => {
    const why = "Signer mismatch: ALTANA_WALLET_ADDRESS is 0x000000000000000000000000000000000000bEEF, but the authorized agent wallet is 0xaC9309a1C6C150D98111AfffF851D07AD650CB5E. Nothing will be signed.";
    const [a] = attention(status({ session: null, engine: { kind: "off", disabledReason: why, dryRun: true, flags: { DRY_RUN: true, MAINNET_ARMED: false } } }), NOW);
    expect(a!.next).toMatch(/Nothing will be signed/);
  });

  it("agent switched off on purpose (ENGINE_MODE=off, hosted app): no warning, nothing to fix", () => {
    const out = attention(status({ session: null, engine: { kind: "off", disabledReason: "ENGINE_MODE=off", dryRun: true, flags: { DRY_RUN: true, MAINNET_ARMED: false } } }), NOW);
    expect(out.find((a) => a.key === "off")).toBeUndefined();
  });

  it("cap reached today: names the obligation and the time until the 00:00 UTC reset", () => {
    const [a] = attention(status({ alerts: [ev("SESSION_LIMIT", "2026-12-05T08:00:00Z", { data: { error: "spending limit does not cover this.\nstack" } })] }), NOW);
    expect(a).toMatchObject({ key: "limit", tone: "amber" });
    expect(a!.detail).toBe("Obligation #7: spending limit does not cover this. Nothing was sent; AUTO was switched to APPROVE.");
    expect(a!.next).toMatch(/in 14 h 30 min/);
    expect(a!.next).toMatch(/Caps cannot be raised/);
  });

  it("a cap refusal from yesterday (UTC) no longer shows: the cap has reset", () => {
    expect(keys(status({ alerts: [ev("SESSION_LIMIT", "2026-12-04T23:50:00Z")] }))).toEqual([]);
  });

  it("revoked outranks the cap message", () => {
    expect(keys(status({ session: { ...sessionOk, revoked: true }, alerts: [ev("SESSION_LIMIT", "2026-12-05T08:00:00Z")] }))).toEqual(["revoked"]);
  });

  it("untagged tx, manual check and held AUTO approvals each get their own next step", () => {
    const s = status({
      alerts: [
        ev("CRITICAL_UNTAGGED", "2026-12-05T08:00:00Z", { txHash: "0xabc" }),
        ev("RECONCILE_MANUAL", "2026-12-05T08:00:00Z", { refId: "9" }),
        ev("AUTO_APPROVAL_HELD", "2026-12-05T08:00:00Z", { refId: "4" }),
        ev("AUTO_APPROVAL_HELD", "2026-12-05T08:05:00Z", { refId: "4" }),
      ],
    });
    const out = attention(s, NOW);
    expect(out.map((a) => a.key)).toEqual(["untagged", "manual", "held"]);
    expect(out[0]!.detail).toMatch(/0xabc/);
    expect(out[1]!.next).toMatch(/Do not pay it again/);
    expect(out[2]!.title).toBe("1 payout approved by AUTO, now on hold");
  });

  it("wallet short of USD₮ (Q-TX-8, D5-B1): amounts formatted, next step is a top-up", () => {
    const [a] = attention(status({ alerts: [ev("FIRM_INSUFFICIENT_FUNDS", "2026-12-05T08:00:00Z", { data: { required: "1380138", available: "100000" } })] }), NOW);
    expect(a).toMatchObject({ key: "funds", tone: "amber" });
    expect(a!.detail).toMatch(/Obligation #7/);
    expect(a!.detail).toMatch(/1\.380138 USD₮; the wallet holds 0\.1\./);
    expect(a!.next).toMatch(/Send USD₮ to the agent wallet/);
  });

  it("several held approvals read in the plural (D5-B1)", () => {
    const [a] = attention(status({ alerts: [ev("AUTO_APPROVAL_HELD", "2026-12-05T08:00:00Z", { refId: "4" }), ev("AUTO_APPROVAL_HELD", "2026-12-05T08:01:00Z", { refId: "9" })] }), NOW);
    expect(a!.title).toBe("2 payouts approved by AUTO, now on hold");
    expect(a!.detail).toBe("Obligations #4, #9 were approved automatically, but the mode is now APPROVE, so they will not be paid without you.");
    expect(a!.next).toMatch(/let them run, or reject them/);
  });

  it("held approvals are not shown once AUTO is back on", () => {
    expect(keys(status({ mode: "AUTO", alerts: [ev("AUTO_APPROVAL_HELD", "2026-12-05T08:00:00Z")] }))).toEqual([]);
  });
});
