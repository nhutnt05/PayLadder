import { describe, expect, it } from "vitest";
import { assertCeloMainnet } from "../src/publicClient.js";
import { assertDecimals, DecimalsMismatchError, readDecimalsTable, TOKEN_LIST, TOKENS } from "../src/tokens.mainnet.js";
import { encString, encUint8, fakeClient, SELECTOR_DECIMALS, SELECTOR_SYMBOL } from "./rpc.js";

/** Fake chain: decimals per lowercase address; symbol() works for every token. */
const chainWith = (decimals: Record<string, number>, chainId = 42220) =>
  fakeClient((method, params) => {
    if (method === "eth_chainId") return `0x${chainId.toString(16)}`;
    if (method === "eth_call") {
      const { to, data } = params[0] as { to: string; data: string };
      const d = decimals[to.toLowerCase()];
      if (d === undefined) throw new Error(`no token at ${to}`);
      if (data.startsWith(SELECTOR_DECIMALS)) return encUint8(d);
      if (data.startsWith(SELECTOR_SYMBOL)) return encString("SYM");
    }
    throw new Error(`unexpected ${method}`);
  });

const actual = (overrides: Partial<Record<string, number>> = {}) =>
  Object.fromEntries(
    TOKEN_LIST.map((t) => [t.address.toLowerCase(), overrides[t.symbol] ?? t.expectedDecimals ?? 18]),
  );

describe("token registry", () => {
  it("has the 7 tokens from Architecture §7 with the decimals confirmed onchain", () => {
    expect(TOKEN_LIST.map((t) => t.symbol)).toEqual(["USDT", "cNGN", "IDRX", "wARS", "wBRL", "wMXN", "wCOP"]);
    expect(TOKEN_LIST.map((t) => t.expectedDecimals)).toEqual([6, 6, 2, 18, 18, 18, 18]);
  });
});

describe("assertDecimals", () => {
  it("returns the full table when every value matches", async () => {
    const rows = await assertDecimals(chainWith(actual()));
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.status === "ok")).toBe(true);
    expect(rows.find((r) => r.symbol === "USDT")).toMatchObject({ onchain: 6, onchainSymbol: "SYM" });
    expect(rows.find((r) => r.symbol === "IDRX")).toMatchObject({ expected: 2, onchain: 2 });
  });

  it("a token with expectedDecimals null is read and reported 'unverified', never failed", async () => {
    const unknown = [{ ...TOKENS.cNGN, expectedDecimals: null }];
    const rows = await assertDecimals(chainWith(actual({ cNGN: 9 })), unknown);
    expect(rows).toEqual([expect.objectContaining({ symbol: "cNGN", expected: null, onchain: 9, status: "unverified" })]);
  });

  it("catches a wrong IDRX value (2 decimals: a 10^16 error otherwise)", async () => {
    await expect(assertDecimals(chainWith(actual({ IDRX: 18 })))).rejects.toThrow("IDRX expected 2 onchain 18");
  });

  it("throws DecimalsMismatchError when a known value differs, with the table attached", async () => {
    const err = await assertDecimals(chainWith(actual({ USDT: 18 }))).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DecimalsMismatchError);
    expect((err as DecimalsMismatchError).message).toMatch("USDT expected 6 onchain 18");
    expect((err as DecimalsMismatchError).rows).toHaveLength(7);
  });

  it("readDecimalsTable reports the mismatch without throwing", async () => {
    const rows = await readDecimalsTable(chainWith(actual({ wBRL: 6 })));
    expect(rows.find((r) => r.symbol === "wBRL")?.status).toBe("mismatch");
  });

  it("fails if decimals() cannot be read", async () => {
    await expect(assertDecimals(chainWith({}))).rejects.toThrow();
  });
});

describe("assertCeloMainnet", () => {
  it("accepts 42220 and rejects any other chain id", async () => {
    await expect(assertCeloMainnet(chainWith({}, 42220))).resolves.toBeUndefined();
    await expect(assertCeloMainnet(chainWith({}, 11142220))).rejects.toThrow("expected Celo mainnet 42220");
  });
});
