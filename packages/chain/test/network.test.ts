import { describe, expect, it } from "vitest";
import { CELOSCAN_BASE_URL } from "../src/celoscan.js";
import { ALTANA_NETWORKS, explorerAddress, explorerTx, parseNetwork } from "../src/network.js";

const HASH = `0x${"cd".repeat(32)}`;
const ADDR = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";

describe("networks", () => {
  it("maps mainnet to 42220 and sepolia to 11142220", () => {
    expect(ALTANA_NETWORKS.mainnet.chainId).toBe(42220);
    expect(ALTANA_NETWORKS.sepolia.chainId).toBe(11142220);
    expect(ALTANA_NETWORKS.mainnet.explorer).toBe(CELOSCAN_BASE_URL);
  });

  it.each(["mainnet", "sepolia"] as const)("parses %s", (n) => expect(parseNetwork(n)).toBe(n));
  it.each([undefined, "", "Mainnet", "celo", "42220"])("rejects %j", (n) => expect(() => parseNetwork(n)).toThrow());

  it("builds explorer links per network", () => {
    expect(explorerTx("mainnet", HASH)).toBe(`https://celoscan.io/tx/${HASH}`);
    expect(explorerTx("sepolia", HASH)).toBe(`https://sepolia.celoscan.io/tx/${HASH}`);
    expect(explorerAddress("sepolia", ADDR.toLowerCase())).toBe(`https://sepolia.celoscan.io/address/${ADDR}`);
    expect(() => explorerTx("mainnet", "0x12")).toThrow();
    expect(() => explorerAddress("mainnet", ADDR.replace("fbBE", "fBBE"))).toThrow();
  });
});
