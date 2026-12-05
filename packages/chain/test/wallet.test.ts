import { parseAttribution } from "@altananetwork/sdk";
import { decodeFunctionData, erc20Abi, type Address, type EIP1193Provider } from "viem";
import { describe, expect, it } from "vitest";
import { sendTaggedTokenTransfer, switchToCelo, taggedTransferData, WrongNetworkError } from "../src/wallet.js";

const TO: Address = "0x000000000000000000000000000000000000bEEF";

describe("browser wallet helpers", () => {
  it("transfer calldata decodes as transfer(to, amount) and carries the payladder + celo tag", () => {
    const data = taggedTransferData(TO, 5_000_000n, "celo_x");
    expect(parseAttribution(data)?.codes).toEqual(["payladder", "celo_x"]);
    const plain = taggedTransferData(TO, 5_000_000n, null);
    expect(decodeFunctionData({ abi: erc20Abi, data: plain })).toMatchObject({ functionName: "transfer", args: [TO, 5_000_000n] });
    expect(data.startsWith(plain)).toBe(true);
  });

  it("refuses to send when the wallet is not on Celo mainnet, before any signature prompt", async () => {
    const asked: string[] = [];
    const provider = { request: async ({ method }: { method: string }) => (asked.push(method), method === "eth_chainId" ? "0x1" : null) } as unknown as EIP1193Provider;
    await expect(sendTaggedTokenTransfer({ provider, account: TO, token: TO, to: TO, amount: 1n, attributionCode: null })).rejects.toBeInstanceOf(WrongNetworkError);
    expect(asked).not.toContain("eth_sendTransaction");
  });

  it("switchToCelo adds the network when the wallet does not know it (4902)", async () => {
    const asked: string[] = [];
    const provider = {
      request: async ({ method }: { method: string }) => {
        asked.push(method);
        if (method === "wallet_switchEthereumChain") throw Object.assign(new Error("unknown chain"), { code: 4902 });
        return null;
      },
    } as unknown as EIP1193Provider;
    await switchToCelo(provider);
    expect(asked).toEqual(["wallet_switchEthereumChain", "wallet_addEthereumChain"]);
  });

  it("a declined switch is passed through (not swallowed)", async () => {
    const provider = { request: async () => Promise.reject(Object.assign(new Error("User rejected"), { code: 4001 })) } as unknown as EIP1193Provider;
    await expect(switchToCelo(provider)).rejects.toMatchObject({ code: 4001 });
  });
});
