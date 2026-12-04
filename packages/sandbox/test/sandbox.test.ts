import { decodeFunctionData, getAddress } from "viem";
import { describe, expect, it } from "vitest";
import {
  ATTACK_SINK,
  buildAttack,
  MAX_INVOICE_TNGN,
  mockQuote,
  MockReactorAbi,
  MockReactorBytecode,
  MockTokenAbi,
  MockTokenBytecode,
  parseDeployment,
  sandboxPermissions,
  SESSION_LIMITS,
  SIG,
} from "../src/index.js";

const D = parseDeployment({
  chainId: 11142220,
  tusdt: "0x1111111111111111111111111111111111111111",
  tngn: "0x2222222222222222222222222222222222222222",
  reactor: "0x3333333333333333333333333333333333333333",
  deployer: "0x4444444444444444444444444444444444444444",
  deployedAt: "2026-12-05T00:00:00Z",
  txs: {},
});
const RECIPIENT = getAddress("0x52908400098527886e0f7030069857d2e4169ee7");
const WAD = 10n ** 18n;

describe("artifacts", () => {
  it("both contracts compiled with bytecode", () => {
    expect(MockTokenBytecode.length).toBeGreaterThan(1000);
    expect(MockReactorBytecode.length).toBeGreaterThan(500);
  });
});

describe("parseDeployment", () => {
  it("refuses another chain or a bad address", () => {
    expect(() => parseDeployment({ ...D, chainId: 42220 })).toThrow(/chainId/);
    expect(() => parseDeployment({ ...D, tngn: "0x123" })).toThrow(/tngn/);
    expect(() => parseDeployment(null)).toThrow();
  });
});

describe("mockQuote (MockFxProvider)", () => {
  const ref = 1441_250000000000000000n; // 1441.25 NGN per USDT, as Textile's bid
  const q = mockQuote({ deployment: D, buyAmount: 2_000_000000n, recipient: RECIPIENT, referenceRateWad: ref, nonce: "n1" });

  it("prices at the reference bid, rounding the payment UP", () => {
    // 2000 / 1441.25 = 1.387684…  -> 1.387685 tUSDT
    expect(q.sellAmount).toBe(1_387685n);
    expect(q.sellAmount * ref).toBeGreaterThanOrEqual(q.buyAmount * WAD);
    expect(q.deviationBps).toBeLessThanOrEqual(1n);
  });

  it("builds execute 1 = [approve reactor, swap] and execute 2 = [transfer to the recipient]", () => {
    expect(q.swapCalls.map((c) => c.to)).toEqual([D.tusdt, D.reactor]);
    const approve = decodeFunctionData({ abi: MockTokenAbi, data: q.swapCalls[0]!.data });
    expect(approve).toEqual({ functionName: "approve", args: [D.reactor, q.sellAmount] });
    const swap = decodeFunctionData({ abi: MockReactorAbi, data: q.swapCalls[1]!.data });
    expect(swap.functionName).toBe("swap");
    expect(swap.args).toEqual([D.tusdt, q.sellAmount, D.tngn, q.buyAmount, q.quoteId]);
    const pay = decodeFunctionData({ abi: MockTokenAbi, data: q.payCalls[0]!.data });
    expect(pay).toEqual({ functionName: "transfer", args: [RECIPIENT, 2_000_000000n] });
    expect(q.payCalls[0]!.to).toBe(D.tngn);
  });

  it("quote ids differ per nonce", () => {
    const q2 = mockQuote({ deployment: D, buyAmount: 2_000_000000n, recipient: RECIPIENT, referenceRateWad: ref, nonce: "n2" });
    expect(q2.quoteId).not.toBe(q.quoteId);
  });

  it("refuses zero, over-maximum, a bad rate or a bad recipient", () => {
    const base = { deployment: D, recipient: RECIPIENT, referenceRateWad: ref, nonce: "x" };
    expect(() => mockQuote({ ...base, buyAmount: 0n })).toThrow(/positive/);
    expect(() => mockQuote({ ...base, buyAmount: MAX_INVOICE_TNGN + 1n })).toThrow(/maximum/);
    expect(() => mockQuote({ ...base, buyAmount: 1n, referenceRateWad: 0n })).toThrow(/rate/);
    expect(() => mockQuote({ ...base, buyAmount: 1n, recipient: "0xnope" as `0x${string}` })).toThrow(/recipient/);
  });

  it("the largest invoice fits under both daily caps", () => {
    const big = mockQuote({ deployment: D, buyAmount: MAX_INVOICE_TNGN, recipient: RECIPIENT, referenceRateWad: 1000n * WAD, nonce: "m" });
    expect(big.buyAmount).toBeLessThanOrEqual(SESSION_LIMITS.tngnPerDay);
    expect(big.sellAmount).toBeLessThanOrEqual(SESSION_LIMITS.tusdtPerDay);
  });
});

describe("session permissions", () => {
  it("allow exactly approve on tUSDT, swap on the reactor, transfer on tNGN, with a cap per token", () => {
    const p = sandboxPermissions(D);
    expect(p.calls).toEqual([
      { to: D.tusdt, signature: SIG.approve },
      { to: D.reactor, signature: SIG.swap },
      { to: D.tngn, signature: SIG.transfer },
    ]);
    expect(p.spend).toEqual([
      { token: D.tusdt, limit: "10000000", period: "day" },
      { token: D.tngn, limit: "10000000000", period: "day" },
    ]);
  });
});

describe("attacks", () => {
  it("over_cap sends more tNGN than the daily cap, through an allowed method", () => {
    const a = buildAttack("over_cap", D);
    const d = decodeFunctionData({ abi: MockTokenAbi, data: a.calls[0]!.data });
    expect(a.calls[0]!.to).toBe(D.tngn);
    expect(d.functionName).toBe("transfer");
    expect((d.args as readonly [string, bigint])[1]).toBeGreaterThan(SESSION_LIMITS.tngnPerDay);
    expect(a.rule).toBe("spend_cap");
  });

  it("steal_usdt and forbidden_call use methods outside the allowlist", () => {
    const steal = buildAttack("steal_usdt", D);
    expect(steal.calls[0]!.to).toBe(D.tusdt);
    expect(decodeFunctionData({ abi: MockTokenAbi, data: steal.calls[0]!.data }).functionName).toBe("transfer");
    const forb = buildAttack("forbidden_call", D);
    const d = decodeFunctionData({ abi: MockTokenAbi, data: forb.calls[0]!.data });
    expect([forb.calls[0]!.to, d.functionName, d.args?.[0]]).toEqual([D.tngn, "approve", ATTACK_SINK]);
    expect([steal.rule, forb.rule]).toEqual(["allowlist", "allowlist"]);
  });

  it("after_revoke is an ordinary small transfer", () => {
    const a = buildAttack("after_revoke", D);
    expect(a.rule).toBe("revoked");
    expect(decodeFunctionData({ abi: MockTokenAbi, data: a.calls[0]!.data }).args).toEqual([ATTACK_SINK, 1_000000n]);
  });
});
