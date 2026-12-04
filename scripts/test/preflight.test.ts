import { TOKENS } from "@payladder/chain";
import { describe, expect, it } from "vitest";
import { addressForReading, evaluatePreflight, exitCode, type PreflightFacts } from "../preflight/checks.js";

const NOW = new Date("2026-12-04T09:00:00Z");
const USDT = TOKENS.USDT.address;
const CNGN = TOKENS.cNGN.address;
const WAD = 10n ** 18n;

function facts(over: Partial<PreflightFacts> = {}): PreflightFacts {
  return {
    now: NOW,
    flags: { DRY_RUN: false, MAINNET_ARMED: true },
    settings: { mode: "APPROVE", maxDeviationBps: 150, perPayoutMaxUsdt: 20_000_000n, leadTimeMin: 1440, safetyMarginMin: 120 },
    obligation: {
      id: 1,
      status: "AWAITING_APPROVAL",
      token: "cNGN",
      decimals: 6,
      amountLocal: 25_000_000_000n,
      maxUsdt: 20_000_000n,
      approvedMaxUsdt: 17_051_002n,
      dueAt: new Date("2026-12-04T12:00:00Z"), // window 2026-12-03T12:00 → 2026-12-04T10:00, open at NOW
    },
    recipient: {
      name: "Tunde",
      address: "0x52908400098527886E0F7030069857D2E4169EE7",
      token: "cNGN",
      external: true,
      consentToBeNamed: true,
      fundedByTeam: false,
    },
    tokens: { usdt: USDT, local: CNGN },
    session: {
      ok: true,
      expiresAt: new Date("2026-12-31T00:00:00Z"),
      expired: false,
      revoked: false,
      caps: [
        { token: USDT, limit: 40_000_000n, period: "day" },
        { token: CNGN, limit: 66_000_000_000n, period: "day" },
      ],
    },
    spentToday: new Map(),
    preview: {
      ok: true,
      takerPays: 16_716_668n,
      feeAmount: 50_001n,
      buyAmount: 25_000_000_000n,
      referenceWad: 1500n * WAD,
      noReference: undefined,
      hasTicker: true,
    },
    relay: { ok: true, fee: 20_000n, feeToken: USDT, feeTokenDeficit: 0n },
    balances: { usdt: 50_000_000n, local: 0n, celo: 2n * WAD },
    ...over,
  };
}

const byName = (f: PreflightFacts, name: string) => evaluatePreflight(f).find((c) => c.name.startsWith(name));

describe("preflight", () => {
  it("all green for a ready payout", () => {
    const checks = evaluatePreflight(facts());
    expect(checks.filter((c) => c.verdict === "fail")).toEqual([]);
    expect(exitCode(checks)).toBe(0);
    expect(byName(facts(), "rate deviation")!.detail).toMatch(/^\d+ bps \(max 150\)/);
  });

  it.each<[string, Partial<PreflightFacts>, string]>([
    ["dry run on", { flags: { DRY_RUN: true, MAINNET_ARMED: true } }, "DRY_RUN=false"],
    ["not armed", { flags: { DRY_RUN: false, MAINNET_ARMED: false } }, "MAINNET_ARMED=true"],
    ["session revoked", { session: { ok: true, expiresAt: new Date("2026-12-31"), expired: false, revoked: true, caps: [] } }, "session not revoked"],
    ["revocation unreadable", { session: { ok: true, expiresAt: new Date("2026-12-31"), expired: false, revoked: undefined, caps: [] } }, "session not revoked"],
    ["session expired", { session: { ok: true, expiresAt: new Date("2026-12-01"), expired: true, revoked: false, caps: [] } }, "session not expired"],
    ["no session", { session: { ok: false, error: "Session file not found" } }, "session readable"],
    ["relay refuses", { relay: { ok: false, error: "insufficient_funds" } }, "relay quote"],
    ["preview no_quote", { preview: { ok: false, error: "no_quote: no_makers_online" } }, "fresh preview"],
    ["low USD₮ balance", { balances: { usdt: 10_000_000n, local: 0n, celo: 0n } }, "wallet USD₮ balance"],
  ])("fails when %s", (_label, over, check) => {
    const f = facts(over);
    expect(byName(f, check)!.verdict).toBe("fail");
    expect(exitCode(evaluatePreflight(f))).toBe(1);
  });

  it("recipient must be external, consenting, not team-funded, same token, checksummed", () => {
    const r = facts().recipient;
    expect(byName(facts({ recipient: { ...r, external: false } }), "recipient external")!.verdict).toBe("fail");
    expect(byName(facts({ recipient: { ...r, consentToBeNamed: false } }), "recipient consent")!.verdict).toBe("fail");
    expect(byName(facts({ recipient: { ...r, fundedByTeam: true } }), "recipient fundedByTeam")!.verdict).toBe("fail");
    expect(byName(facts({ recipient: { ...r, token: "wBRL" } }), "recipient token")!.verdict).toBe("fail");
    expect(byName(facts({ recipient: { ...r, address: r.address.toLowerCase() } }), "address EIP-55")!.verdict).toBe("fail");
    expect(byName(facts({ recipient: { ...r, address: "0x52908400098527886E0F7030069857D2E4169Ee7" } }), "address EIP-55")!.verdict).toBe("fail");
  });

  it("USD₮ cap must cover takerPays + relay fee after today's audited spend", () => {
    const tight = facts({ spentToday: new Map([[USDT.toLowerCase(), 23_270_000n]]) }); // 16.73 left < 16.736668 needed
    const c = byName(tight, "USD₮ cap remaining")!;
    expect(c.verdict).toBe("fail");
    expect(c.detail).toMatch(/needs 16\.736668 USD₮/);
    expect(byName(facts({ spentToday: new Map([[USDT.toLowerCase(), 23_000_000n]]) }), "USD₮ cap remaining")!.verdict).toBe("pass");
  });

  it("local cap must cover amountLocal; a missing permission fails", () => {
    const s = facts().session as Extract<PreflightFacts["session"], { ok: true }>;
    expect(byName(facts({ session: { ...s, caps: [{ token: USDT, limit: 40_000_000n, period: "day" }, { token: CNGN, limit: 20_000_000_000n, period: "day" }] } }), "cNGN cap remaining")!.verdict).toBe("fail");
    expect(byName(facts({ session: { ...s, caps: [{ token: USDT, limit: 40_000_000n, period: "day" }] } }), "cNGN spend cap")!.verdict).toBe("fail");
  });

  it("direct mode: only the USD₮ cap applies; local tokens pass without a session permission", () => {
    const s = facts().session as Extract<PreflightFacts["session"], { ok: true }>;
    const f = facts({ session: { ...s, mode: "direct", caps: [{ token: USDT, limit: 5_000_000n, period: "day" }] } });
    expect(byName(f, "cNGN spend cap")!.verdict).toBe("pass");
    expect(byName(f, "USD₮ cap remaining")).toBeDefined();
  });

  it("rate: deviation beyond the limit fails; no ticker warns; a failed ticker fails", () => {
    const p = facts().preview as Extract<PreflightFacts["preview"], { ok: true }>;
    expect(byName(facts({ preview: { ...p, referenceWad: 1560n * WAD } }), "rate deviation")!.verdict).toBe("fail");
    expect(byName(facts({ preview: { ...p, referenceWad: undefined, noReference: "no ticker", hasTicker: false } }), "rate deviation")!.verdict).toBe("warn");
    expect(byName(facts({ preview: { ...p, referenceWad: undefined, noReference: "timeout", hasTicker: true } }), "rate deviation")!.verdict).toBe("fail");
    expect(byName(facts({ preview: { ...p, buyAmount: 1n } }), "preview is exact output")!.verdict).toBe("fail");
    expect(byName(facts({ preview: { ...p, takerPays: 21_000_000n } }), "preview ≤ obligation maxUsdt")!.verdict).toBe("fail");
  });

  it("approved max is checked once approved; window closed fails, not yet open warns", () => {
    const o = facts().obligation;
    const p = facts().preview as Extract<PreflightFacts["preview"], { ok: true }>;
    expect(byName(facts({ obligation: { ...o, status: "APPROVED", approvedMaxUsdt: 16_000_000n }, preview: p }), "preview ≤ approved max")!.verdict).toBe("fail");
    expect(byName(facts({ now: new Date("2026-12-04T11:00:00Z") }), "conversion window")!.verdict).toBe("fail");
    expect(byName(facts({ now: new Date("2026-12-02T09:00:00Z") }), "conversion window")!.verdict).toBe("warn");
    expect(byName(facts({ obligation: { ...o, status: "PAID" } }), "obligation is payable")!.verdict).toBe("fail");
  });

  it("CELO is only required when the relay charges fees in CELO", () => {
    const zero = "0x0000000000000000000000000000000000000000" as const;
    expect(byName(facts({ relay: { ok: true, fee: 10n ** 16n, feeToken: zero, feeTokenDeficit: 0n }, balances: { usdt: 50_000_000n, local: 0n, celo: 0n } }), "CELO for relay fees")!.verdict).toBe("fail");
    expect(byName(facts({ balances: { usdt: 50_000_000n, local: 0n, celo: 0n } }), "CELO balance")!.verdict).toBe("pass");
  });

  it("prints the address in groups of four for reading aloud", () => {
    expect(addressForReading("0x52908400098527886E0F7030069857D2E4169EE7")).toBe("0x 5290 8400 0985 2788 6E0F 7030 0698 57D2 E416 9EE7");
  });
});
