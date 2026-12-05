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

  it("on Celo it asks the wallet for exactly one tagged ERC-20 transfer: to = token, no native value", async () => {
    const calls: { method: string; params?: unknown }[] = [];
    const HASH = `0x${"ab".repeat(32)}`;
    const provider = {
      request: async ({ method, params }: { method: string; params?: unknown }) => {
        calls.push({ method, params });
        if (method === "eth_chainId") return "0xa4ec";
        if (method === "eth_sendTransaction") return HASH;
        return null;
      },
    } as unknown as EIP1193Provider;
    const TOKEN: Address = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
    const FROM: Address = "0x00000000000000000000000000000000000a11ce"; // wallets return lowercase addresses
    const hash = await sendTaggedTokenTransfer({ provider, account: FROM, token: TOKEN, to: TO, amount: 1_500_000n, attributionCode: "celo_x" });
    expect(hash).toBe(HASH);
    const sends = calls.filter((c) => c.method === "eth_sendTransaction");
    expect(sends).toHaveLength(1);
    const tx = (sends[0]!.params as Record<string, string>[])[0]!;
    expect(tx.to?.toLowerCase()).toBe(TOKEN.toLowerCase());
    expect(tx.from?.toLowerCase()).toBe(FROM.toLowerCase());
    expect(tx.value === undefined || BigInt(tx.value) === 0n).toBe(true);
    expect(tx.data).toBe(taggedTransferData(TO, 1_500_000n, "celo_x"));
    expect(decodeFunctionData({ abi: erc20Abi, data: taggedTransferData(TO, 1_500_000n, null) }).args).toEqual([TO, 1_500_000n]);
  });
});
