import { attributionCodes, CELO, CELO_SEPOLIA } from "@altananetwork/sdk";
import { describe, expect, it, vi } from "vitest";

// Capture what the factory passes to the SDK without creating a real client.
const createClientMock = vi.hoisted(() => vi.fn((_opts: unknown) => ({ fake: true })));
vi.mock("@altananetwork/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@altananetwork/sdk")>()),
  createClient: createClientMock,
}));

const { assertArmed, createPayladderAltanaClient, isArmed, NotArmedError, payladderAppCodes } = await import(
  "../src/altanaClient.js"
);

describe("createPayladderAltanaClient", () => {
  it("creates a Celo mainnet client with appCode ['payladder', ATTRIBUTION_CODE]", () => {
    createPayladderAltanaClient({ ATTRIBUTION_CODE: "celo_abc123" });
    expect(createClientMock).toHaveBeenCalledTimes(1);
    expect(createClientMock).toHaveBeenCalledWith({ chains: [CELO], appCode: ["payladder", "celo_abc123"] });
    expect(CELO.chainId).toBe(42220);
  });

  it("uses CELO_SEPOLIA only when asked, with the same appCode", () => {
    createClientMock.mockClear();
    createPayladderAltanaClient({ ATTRIBUTION_CODE: "celo_abc123" }, "sepolia");
    expect(createClientMock).toHaveBeenCalledWith({ chains: [CELO_SEPOLIA], appCode: ["payladder", "celo_abc123"] });
  });

  it("the SDK turns our appCode into the tag codes altana, payladder, <code>", () => {
    expect(attributionCodes(payladderAppCodes("celo_abc123"))).toEqual(["altana", "payladder", "celo_abc123"]);
  });
});

describe("assertArmed", () => {
  it.each([
    [true, false, false],
    [true, true, false],
    [false, false, false],
    [false, true, true],
  ])("DRY_RUN=%s MAINNET_ARMED=%s -> armed=%s", (DRY_RUN, MAINNET_ARMED, armed) => {
    expect(isArmed({ DRY_RUN, MAINNET_ARMED })).toBe(armed);
    if (armed) expect(() => assertArmed({ DRY_RUN, MAINNET_ARMED })).not.toThrow();
    else expect(() => assertArmed({ DRY_RUN, MAINNET_ARMED })).toThrow(NotArmedError);
  });

  it("reads process.env by default and is not armed when nothing is set", () => {
    vi.stubEnv("DRY_RUN", "");
    vi.stubEnv("MAINNET_ARMED", "");
    expect(() => assertArmed()).toThrow(NotArmedError);
    vi.stubEnv("DRY_RUN", "false");
    vi.stubEnv("MAINNET_ARMED", "true");
    expect(() => assertArmed()).not.toThrow();
    vi.unstubAllEnvs();
  });
});
