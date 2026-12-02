import { describe, expect, it } from "vitest";
import { fromBase, MoneyError, mulDivDown, mulDivUp, toBase } from "../src/money.js";

describe("toBase", () => {
  it.each([
    ["0", 6, 0n],
    ["0", 18, 0n],
    ["1", 6, 1_000_000n],
    ["1", 18, 10n ** 18n],
    ["12.5", 6, 12_500_000n],
    ["0.000001", 6, 1n],
    ["0.000000000000000001", 18, 1n],
    ["25000", 6, 25_000_000_000n], // cNGN invoice
    ["0.01", 2, 1n], // IDRX smallest unit
    ["1.50", 6, 1_500_000n], // trailing zero within decimals is fine
    ["7", 0, 7n],
    ["123456789012345678901234567890", 18, 123456789012345678901234567890n * 10n ** 18n], // no float loss
  ])("%s @ %i -> %s", (s, d, want) => expect(toBase(s, d)).toBe(want));

  it.each([
    ["1.", 6],
    [".5", 6],
    ["1e3", 6],
    ["-1", 6],
    ["", 6],
    [" 1", 6],
    ["1 ", 6],
    ["01", 6],
    ["+1", 6],
    ["1,5", 6],
    ["0x10", 6],
    ["NaN", 6],
    ["Infinity", 6],
    ["1.0000001", 6], // 7 fraction digits on a 6-decimal token
    ["0.001", 2],
    ["1.5", 0],
  ])("rejects %j @ %i", (s, d) => expect(() => toBase(s, d)).toThrow(MoneyError));

  it("rejects bad decimals", () => {
    expect(() => toBase("1", -1)).toThrow(MoneyError);
    expect(() => toBase("1", 1.5)).toThrow(MoneyError);
    expect(() => toBase("1", 78)).toThrow(MoneyError);
  });
});

describe("fromBase", () => {
  it.each([
    [0n, 6, "0"],
    [1n, 6, "0.000001"],
    [12_500_000n, 6, "12.5"],
    [40_000_000n, 6, "40"],
    [1n, 18, "0.000000000000000001"],
    [10n ** 18n, 18, "1"],
    [1n, 2, "0.01"],
    [7n, 0, "7"],
    [-1_500_000n, 6, "-1.5"],
  ])("%s @ %i -> %s", (v, d, want) => expect(fromBase(v, d)).toBe(want));

  it.each(["0", "1", "12.5", "0.000001", "98765.4321"])("round-trips %s at 6 and 18 decimals", (s) => {
    expect(fromBase(toBase(s, 6), 6)).toBe(s);
    expect(fromBase(toBase(s, 18), 18)).toBe(s);
  });
});

describe("mulDivDown / mulDivUp", () => {
  it.each([
    [10n, 3n, 4n, 7n, 8n], // 7.5
    [1n, 1n, 3n, 0n, 1n], // 0.333
    [9n, 1n, 3n, 3n, 3n], // exact: both agree
    [0n, 5n, 7n, 0n, 0n],
    [10n ** 30n, 10n ** 30n, 10n ** 29n, 10n ** 31n, 10n ** 31n], // no overflow with bigint
  ])("%s*%s/%s -> down %s, up %s", (a, b, d, down, up) => {
    expect(mulDivDown(a, b, d)).toBe(down);
    expect(mulDivUp(a, b, d)).toBe(up);
  });

  it("rejects negative operands and non-positive divisors", () => {
    expect(() => mulDivDown(-1n, 1n, 1n)).toThrow(MoneyError);
    expect(() => mulDivUp(1n, -1n, 1n)).toThrow(MoneyError);
    expect(() => mulDivDown(1n, 1n, 0n)).toThrow(MoneyError);
    expect(() => mulDivUp(1n, 1n, -2n)).toThrow(MoneyError);
  });
});
