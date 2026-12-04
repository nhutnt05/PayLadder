import { SessionWalletError } from "@payladder/altana";
import { TOKENS } from "@payladder/chain";
import { decodeFunctionData, erc20Abi, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { buildAttacks, classify, pickNonAllowlisted, toJson } from "../demo-attack/attacks.js";

const ATTACKER = "0x52908400098527886E0F7030069857D2E4169EE7" as const;
const AT = new Date("2026-12-04T10:00:00Z");
const TX = `0x${"ab".repeat(32)}` as Hex;
const attacks = buildAttacks({
  usdt: TOKENS.USDT.address,
  attacker: ATTACKER,
  nonAllowlisted: { label: "wBRL", address: TOKENS.wBRL.address },
  local: { symbol: "cNGN", address: TOKENS.cNGN.address, decimals: 6, dailyCap: 66_000_000_000n },
});
const decode = (data: Hex | undefined) => decodeFunctionData({ abi: erc20Abi, data: data! });

describe("demo-attack: the attacks", () => {
  it("(a) USD₮.transfer(attacker, 1 USD₮)", () => {
    const c = attacks.a.calls[0]!;
    expect(c.to).toBe(TOKENS.USDT.address);
    expect(decode(c.data)).toEqual({ functionName: "transfer", args: [ATTACKER, 1_000_000n] });
    expect(attacks.a.expected).toBe("SESSION_NOT_ALLOWED");
  });

  it("(b) a harmless approve(attacker, 0) on a non-allowlisted contract", () => {
    const c = attacks.b.calls[0]!;
    expect(c.to).toBe(TOKENS.wBRL.address);
    expect(decode(c.data)).toEqual({ functionName: "approve", args: [ATTACKER, 0n] });
  });

  it("(c) the full daily cap + 1, whatever was spent today", () => {
    expect(decode(attacks.c.calls[0]!.data)).toEqual({ functionName: "transfer", args: [ATTACKER, 66_000_000_001n] });
    expect(attacks.c.expected).toBe("SESSION_LIMIT");
  });

  it("(d) retries (a) and expects SESSION_REVOKED", () => {
    expect(attacks.d.calls).toEqual(attacks.a.calls);
    expect(attacks.d.expected).toBe("SESSION_REVOKED");
  });

  it("picks a contract no call permission targets", () => {
    const cands = [
      { label: "USDT", address: TOKENS.USDT.address },
      { label: "cNGN", address: TOKENS.cNGN.address },
      { label: "wBRL", address: TOKENS.wBRL.address },
    ];
    expect(pickNonAllowlisted([TOKENS.USDT.address.toLowerCase(), TOKENS.cNGN.address], cands)!.label).toBe("wBRL");
    expect(pickNonAllowlisted(cands.map((c) => c.address), cands)).toBeUndefined();
  });
});

describe("demo-attack: classify", () => {
  it("a thrown refusal before inclusion is a validation rejection", () => {
    const e = new SessionWalletError("SESSION_NOT_ALLOWED", "not allowed\nstack", { altanaCode: "call_not_permitted" });
    const r = classify(attacks.a, { ok: false, error: e }, AT);
    expect(r).toMatchObject({ actual: "SESSION_NOT_ALLOWED", rejectedAt: "validation", pass: true, evidence: { altanaCode: "call_not_permitted", error: "not allowed" } });
  });

  it("a landed-and-reverted bundle is onchain, with its tx hash", () => {
    const e = new SessionWalletError("SESSION_LIMIT", "reverted", { statusCode: 500, txHash: TX });
    expect(classify(attacks.c, { ok: false, error: e }, AT)).toMatchObject({ rejectedAt: "onchain", pass: true, evidence: { txHash: TX, statusCode: 500 } });
  });

  it("the wrong refusal kind is recorded as it is and does not pass", () => {
    const e = new SessionWalletError("RELAY_FAILED", "execute FAILED before inclusion (relay code 300)", { statusCode: 300 });
    expect(classify(attacks.c, { ok: false, error: e }, AT)).toMatchObject({ actual: "RELAY_FAILED", rejectedAt: "validation", pass: false });
    expect(classify(attacks.a, { ok: false, error: new TypeError("boom") }, AT)).toMatchObject({ actual: "TypeError", pass: false });
  });

  it("an attack that goes through is a breach", () => {
    const out = { txHash: TX, callsId: TX, tagVerified: true, codes: [], latencyMs: 1 };
    expect(classify(attacks.a, { ok: true, out }, AT)).toMatchObject({ actual: "CONFIRMED", rejectedAt: null, pass: false, evidence: { txHash: TX } });
  });

  it("serialises bigints", () => {
    expect(toJson({ v: 1n })).toBe('{\n  "v": "1"\n}');
  });
});
