import { describe, expect, it } from "vitest";
import { celoscanAddress, celoscanTx } from "../src/celoscan.js";

const HASH = `0x${"Ab".repeat(32)}`;
const ADDR = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";

describe("celoscan links", () => {
  it("builds a tx URL (lowercased hash)", () => {
    expect(celoscanTx(HASH)).toBe(`https://celoscan.io/tx/0x${"ab".repeat(32)}`);
  });
  it.each(["0x1234", `0x${"zz".repeat(32)}`, "ab".repeat(32), ""])("rejects bad hash %j", (h) => {
    expect(() => celoscanTx(h)).toThrow();
  });
  it("builds a checksummed address URL", () => {
    expect(celoscanAddress(ADDR.toLowerCase())).toBe(`https://celoscan.io/address/${ADDR}`);
  });
  it("rejects an invalid address or bad checksum", () => {
    expect(() => celoscanAddress("0x1234")).toThrow();
    expect(() => celoscanAddress(ADDR.replace("fbBE", "fBBE"))).toThrow();
  });
});
