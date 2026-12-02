import { TOKENS } from "@payladder/chain";
import { describe, expect, it } from "vitest";
import { baseToDecimal, decimalToBase } from "../../owner/amount.js";
import { parseExpiry, parseOwnerEnv } from "../../owner/common.js";
import {
  APPROVE_SIGNATURE,
  buildMainnetPermissions,
  MAINNET_DEFAULT_REACTOR,
  TRANSFER_SIGNATURE,
  USDT_DAILY_CAP,
} from "../../owner/policy.mainnet.js";
import { buildSepoliaPermissions, SEPOLIA_INERT_TARGET } from "../../owner/policy.sepolia.js";

describe("decimalToBase / baseToDecimal", () => {
  it.each([
    ["60000", 6, 60_000_000_000n],
    ["12.5", 6, 12_500_000n],
    ["0.01", 2, 1n],
    ["0", 18, 0n],
    ["1", 18, 10n ** 18n],
    ["100", 2, 10_000n],
  ])("%s @%i decimals -> %s", (s, d, want) => {
    expect(decimalToBase(s, d)).toBe(want);
    expect(decimalToBase(baseToDecimal(want, d), d)).toBe(want);
  });

  it.each(["-1", "1e3", "1.", ".5", "", " 1", "01", "1,000", "0x10", "NaN", "1.001"])("rejects %j at 2 decimals", (s) => {
    expect(() => decimalToBase(s, 2)).toThrow();
  });

  it("formats base units", () => {
    expect(baseToDecimal(40_000_000n, 6)).toBe("40");
    expect(baseToDecimal(1n, 2)).toBe("0.01");
    expect(baseToDecimal(10n ** 16n, 18)).toBe("0.01");
  });
});

describe("mainnet policy", () => {
  const input = {
    usdt: TOKENS.USDT,
    reactor: MAINNET_DEFAULT_REACTOR,
    swapSelector: "0x12345678",
    locals: [{ token: TOKENS.cNGN, onchainDecimals: 6, capDecimal: "60000" }],
  };

  it("scopes USD₮ to approve, the reactor to the swap selector, cNGN to transfer; caps per UTC day", () => {
    expect(buildMainnetPermissions(input)).toEqual({
      calls: [
        { to: TOKENS.USDT.address, signature: APPROVE_SIGNATURE },
        { to: MAINNET_DEFAULT_REACTOR, signature: "0x12345678" },
        { to: TOKENS.cNGN.address, signature: TRANSFER_SIGNATURE },
      ],
      spend: [
        { token: TOKENS.USDT.address, limit: 40_000_000n, period: "day" },
        { token: TOKENS.cNGN.address, limit: 60_000_000_000n, period: "day" },
      ],
    });
    expect(USDT_DAILY_CAP).toBe(40n * 10n ** 6n);
  });

  it("every call entry has both `to` and `signature` (never a contract-wide or method-wide grant)", () => {
    const p = buildMainnetPermissions({
      ...input,
      locals: [...input.locals, { token: TOKENS.wBRL, onchainDecimals: 18, capDecimal: "250.5" }],
    });
    for (const c of p.calls ?? []) expect(c).toEqual(expect.objectContaining({ to: expect.any(String), signature: expect.any(String) }));
    expect(p.spend?.[2]).toEqual({ token: TOKENS.wBRL.address, limit: 250_500_000_000_000_000_000n, period: "day" });
  });

  it("uses the onchain decimals for IDRX (2)", () => {
    const p = buildMainnetPermissions({ ...input, locals: [{ token: TOKENS.IDRX, onchainDecimals: 2, capDecimal: "650000" }] });
    expect(p.spend?.[1]?.limit).toBe(65_000_000n);
  });

  it("accepts a signature string as the swap method", () => {
    expect(buildMainnetPermissions({ ...input, swapSelector: "execute((bytes,bytes))" }).calls?.[1]).toEqual({
      to: MAINNET_DEFAULT_REACTOR,
      signature: "execute((bytes,bytes))",
    });
  });

  it.each([
    ["bad selector", { swapSelector: "0x1234" }],
    ["empty selector", { swapSelector: "" }],
    ["bad reactor", { reactor: "0x1234" as `0x${string}` }],
    ["no locals", { locals: [] }],
    ["USDT as local", { locals: [{ token: TOKENS.USDT, onchainDecimals: 6, capDecimal: "1" }] }],
    ["duplicate local", { locals: [input.locals[0]!, input.locals[0]!] }],
    ["zero cap", { locals: [{ token: TOKENS.cNGN, onchainDecimals: 6, capDecimal: "0" }] }],
    ["too many fraction digits", { locals: [{ token: TOKENS.IDRX, onchainDecimals: 2, capDecimal: "1.005" }] }],
    ["decimals mismatch", { locals: [{ token: TOKENS.cNGN, onchainDecimals: 18, capDecimal: "1" }] }],
  ])("rejects %s", (_n, patch) => {
    expect(() => buildMainnetPermissions({ ...input, ...patch })).toThrow();
  });
});

describe("sepolia policy", () => {
  it("is inert: one transfer() on the burn address, a 0.01 native daily cap", () => {
    expect(buildSepoliaPermissions()).toEqual({
      calls: [{ to: SEPOLIA_INERT_TARGET, signature: TRANSFER_SIGNATURE }],
      spend: [{ limit: 10n ** 16n, period: "day" }],
    });
  });
});

describe("parseOwnerEnv", () => {
  const KEY = `0x${"ab".repeat(32)}`;
  const good = `OWNER_ADMIN_KEY=${KEY}\nATTRIBUTION_CODE=celo_test\n`;

  it("parses with safe defaults", () => {
    expect(parseOwnerEnv(good)).toEqual({
      OWNER_ADMIN_KEY: KEY,
      ATTRIBUTION_CODE: "celo_test",
      flags: { DRY_RUN: true, MAINNET_ARMED: false },
    });
  });

  it("reads optional wallet, RPC and the arm switches", () => {
    const env = parseOwnerEnv(
      `${good}ALTANA_WALLET_ADDRESS=0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e\nCELO_RPC_URL=https://forno.celo.org\nDRY_RUN=false\nMAINNET_ARMED=true\n`,
    );
    expect(env.flags).toEqual({ DRY_RUN: false, MAINNET_ARMED: true });
    expect(env.CELO_RPC_URL).toBe("https://forno.celo.org");
  });

  it("rejects a malformed admin key without echoing it", () => {
    const bad = `OWNER_ADMIN_KEY=0xdeadbeef-super-secret\nATTRIBUTION_CODE=celo_test\n`;
    expect(() => parseOwnerEnv(bad)).toThrow(/OWNER_ADMIN_KEY/);
    expect(() => parseOwnerEnv(bad)).not.toThrow(/super-secret/);
  });

  it.each([
    ["missing key", "ATTRIBUTION_CODE=celo_test\n"],
    ["missing code", `OWNER_ADMIN_KEY=${KEY}\n`],
    ["bad code", `OWNER_ADMIN_KEY=${KEY}\nATTRIBUTION_CODE=Celo-Test\n`],
    ["bad flag", `${good}MAINNET_ARMED=yes\n`],
  ])("rejects %s", (_n, text) => expect(() => parseOwnerEnv(text)).toThrow());
});

describe("parseExpiry", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  it("converts ISO UTC to unix seconds", () => {
    expect(parseExpiry("2026-12-31T00:00:00Z", now)).toBe(1_798_675_200);
  });
  it.each(["2026-12-02T12:30:00Z", "2026-11-30T00:00:00Z", "2026-12-31", "31/12/2026", "2026-12-31T00:00:00+07:00"])(
    "rejects %s",
    (s) => expect(() => parseExpiry(s, now)).toThrow(),
  );
});
