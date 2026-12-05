import { encodeFunctionData, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import { readAttributionCodes, withAttributionTag } from "../src/tag.js";

// ABI from the verified implementation IdentityRegistryUpgradeable (Sourcify exact match, Celo 42220).
const abi = parseAbi(["function register(string agentURI) returns (uint256)"]);
const call = encodeFunctionData({ abi, functionName: "register", args: ["https://example.org/card.json"] });

describe("withAttributionTag", () => {
  it("appends payladder,<code> after the call, leaving the call bytes untouched", () => {
    const tagged = withAttributionTag(call, "celo_1cf70e86ddb2");
    expect(tagged.startsWith(call)).toBe(true);
    expect(tagged.length).toBeGreaterThan(call.length);
    expect(readAttributionCodes(tagged)).toEqual(["payladder", "celo_1cf70e86ddb2"]);
  });

  it("untagged calldata decodes to no codes", () => expect(readAttributionCodes(call)).toEqual([]));

  it("refuses bad codes, non-hex data and a second tag", () => {
    expect(() => withAttributionTag(call, "Bad-Code")).toThrow(/lowercase/);
    expect(() => withAttributionTag("nothex" as `0x${string}`, "celo_x")).toThrow(/hex/);
    expect(() => withAttributionTag(withAttributionTag(call, "celo_x"), "celo_x")).toThrow(/already/);
  });
});
