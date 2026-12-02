import { describe, expect, it } from "vitest";
import { EnvError, loadChainEnv, loadSafetyFlags } from "../src/env.js";

const ADDR = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const valid = {
  CELO_RPC_URL: "https://forno.celo.org",
  ATTRIBUTION_CODE: "celo_test123",
  ALTANA_WALLET_ADDRESS: ADDR,
};

describe("loadChainEnv", () => {
  it("parses a valid env with safe defaults", () => {
    expect(loadChainEnv(valid)).toEqual({ ...valid, DRY_RUN: true, MAINNET_ARMED: false });
  });

  it("treats empty DRY_RUN / MAINNET_ARMED as unset", () => {
    const env = loadChainEnv({ ...valid, DRY_RUN: "", MAINNET_ARMED: "" });
    expect(env.DRY_RUN).toBe(true);
    expect(env.MAINNET_ARMED).toBe(false);
  });

  it("checksums a lowercase wallet address", () => {
    expect(loadChainEnv({ ...valid, ALTANA_WALLET_ADDRESS: ADDR.toLowerCase() }).ALTANA_WALLET_ADDRESS).toBe(ADDR);
  });

  it.each([
    ["missing RPC", { CELO_RPC_URL: undefined }, "CELO_RPC_URL"],
    ["empty RPC", { CELO_RPC_URL: "" }, "CELO_RPC_URL"],
    ["non-http RPC", { CELO_RPC_URL: "ws://forno.celo.org" }, "CELO_RPC_URL"],
    ["missing code", { ATTRIBUTION_CODE: undefined }, "ATTRIBUTION_CODE"],
    ["uppercase code", { ATTRIBUTION_CODE: "Celo_ABC" }, "ATTRIBUTION_CODE"],
    ["code with dash", { ATTRIBUTION_CODE: "celo-abc" }, "ATTRIBUTION_CODE"],
    ["code too long", { ATTRIBUTION_CODE: "a".repeat(33) }, "ATTRIBUTION_CODE"],
    ["bad address", { ALTANA_WALLET_ADDRESS: "0x1234" }, "ALTANA_WALLET_ADDRESS"],
    ["bad checksum", { ALTANA_WALLET_ADDRESS: ADDR.replace("fbBE", "fBBE") }, "ALTANA_WALLET_ADDRESS"],
    ["DRY_RUN typo", { DRY_RUN: "flase" }, "DRY_RUN"],
    ["DRY_RUN numeric", { DRY_RUN: "0" }, "DRY_RUN"],
    ["MAINNET_ARMED yes", { MAINNET_ARMED: "yes" }, "MAINNET_ARMED"],
  ])("rejects %s", (_name, patch, field) => {
    expect(() => loadChainEnv({ ...valid, ...patch })).toThrow(EnvError);
    expect(() => loadChainEnv({ ...valid, ...patch })).toThrow(field);
  });

  it("accepts a 32-char code and never echoes the code in errors", () => {
    expect(loadChainEnv({ ...valid, ATTRIBUTION_CODE: "a".repeat(32) }).ATTRIBUTION_CODE).toHaveLength(32);
    expect(() => loadChainEnv({ ...valid, ATTRIBUTION_CODE: "SECRET-Code" })).not.toThrow(/SECRET-Code/);
  });
});

describe("loadSafetyFlags", () => {
  it("defaults to DRY_RUN=true, MAINNET_ARMED=false", () => {
    expect(loadSafetyFlags({})).toEqual({ DRY_RUN: true, MAINNET_ARMED: false });
  });
  it("parses explicit values", () => {
    expect(loadSafetyFlags({ DRY_RUN: "false", MAINNET_ARMED: "true" })).toEqual({
      DRY_RUN: false,
      MAINNET_ARMED: true,
    });
  });
});
