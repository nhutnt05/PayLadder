import { attributionCodes, attributionTag } from "@altananetwork/sdk";
import { concat, type Hash, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { payladderAppCodes } from "../src/altanaClient.js";
import { verifyTag } from "../src/tag.js";
import { fakeClient, rpcTransaction } from "./rpc.js";

const CODE = "celo_test123";
const HASH = `0x${"ab".repeat(32)}` as Hash;
// transfer(0x...33, 1)
const CALLDATA: Hex = `0xa9059cbb${"0".repeat(24)}${"33".repeat(20)}${"0".repeat(63)}1`;

const clientReturning = (input: Hex) =>
  fakeClient((method, params) => {
    if (method === "eth_getTransactionByHash" && params[0] === HASH) return rpcTransaction(HASH, input);
    throw new Error(`unexpected ${method}`);
  });

const ourTag = attributionTag(attributionCodes(payladderAppCodes(CODE)));

describe("verifyTag", () => {
  it("tagged with our codes -> tagVerified", async () => {
    const r = await verifyTag(clientReturning(concat([CALLDATA, ourTag])), HASH, CODE);
    expect(r).toEqual({ tagVerified: true, codes: ["altana", "payladder", CODE] });
  });

  it("finds the tag in the middle of a relayed (wrapped and padded) input", async () => {
    const wrapped = concat([`0x12345678${"00".repeat(64)}`, CALLDATA, ourTag, `0x${"00".repeat(20)}`]);
    expect((await verifyTag(clientReturning(wrapped), HASH, CODE)).tagVerified).toBe(true);
  });

  it("untagged -> not verified, no codes", async () => {
    expect(await verifyTag(clientReturning(CALLDATA), HASH, CODE)).toEqual({ tagVerified: false, codes: [] });
  });

  it("empty input -> not verified", async () => {
    expect(await verifyTag(clientReturning("0x"), HASH, CODE)).toEqual({ tagVerified: false, codes: [] });
  });

  it("another app's tag only -> not verified, but its codes are reported", async () => {
    const other = attributionTag(attributionCodes(["other_app"]));
    expect(await verifyTag(clientReturning(concat([CALLDATA, other])), HASH, CODE)).toEqual({
      tagVerified: false,
      codes: ["altana", "other_app"],
    });
  });

  it("our app code without the hackathon code -> not verified", async () => {
    const partial = attributionTag(attributionCodes(["payladder"]));
    expect((await verifyTag(clientReturning(concat([CALLDATA, partial])), HASH, CODE)).tagVerified).toBe(false);
  });

  it("propagates an unknown transaction as an error", async () => {
    const client = fakeClient(() => null);
    await expect(verifyTag(client, HASH, CODE)).rejects.toThrow();
  });
});
