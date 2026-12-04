import { parseAttribution } from "@altananetwork/sdk";
import type { Address, Hash, Hex } from "viem";
import { describe, expect, it } from "vitest";
import { directSender, DirectTxError, type DirectSenderIO } from "../src/direct.js";

const WALLET: Address = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const TO: Address = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const HASH: Hash = `0x${"ab".repeat(32)}`;
const CODE = "celo_test01";
const ARMED = { DRY_RUN: false, MAINNET_ARMED: true };
const SAFE = { DRY_RUN: true, MAINNET_ARMED: false };

function fakeIO(over: Partial<DirectSenderIO> = {}) {
  const sent: { to: Address; data: Hex; gas: bigint }[] = [];
  const io: DirectSenderIO = {
    getChainId: async () => 42220,
    estimateGas: async () => 50_000n,
    estimateFeesPerGas: async () => ({ maxFeePerGas: 30_000_000_000n }),
    sendTransaction: async (a) => {
      sent.push(a);
      return HASH;
    },
    waitForTransactionReceipt: async () => ({ status: "success", gasUsed: 40_000n, effectiveGasPrice: 25_000_000_000n }),
    getTransaction: async () => ({ input: sent.at(-1)!.data }),
    ...over,
  };
  return { io, sent };
}

const make = (io: DirectSenderIO, flags = ARMED) =>
  directSender({ address: WALLET, network: "mainnet", attributionCode: CODE, flags: () => flags, io, now: () => 0 });

describe("direct sender", () => {
  it("appends the payladder + celo tag to the call data, leaving the call itself unchanged", () => {
    const s = make(fakeIO().io);
    const tx = s.tagged({ to: TO, data: "0xa9059cbb" });
    expect(tx.data.startsWith("0xa9059cbb")).toBe(true);
    expect(parseAttribution(tx.data)?.codes).toEqual(["payladder", CODE]);
  });

  it("refuses to send unless DRY_RUN=false and MAINNET_ARMED=true", async () => {
    const f = fakeIO();
    await expect(make(f.io, SAFE).send({ to: TO, data: "0x01" })).rejects.toMatchObject({ kind: "NOT_ARMED" });
    expect(f.sent).toHaveLength(0);
  });

  it("estimate() works unarmed and sends nothing", async () => {
    const f = fakeIO();
    const e = await make(f.io, SAFE).estimate({ to: TO, data: "0x01" });
    expect(e).toEqual({ gas: 50_000n, maxFeePerGas: 30_000_000_000n, maxFeeWei: 1_500_000_000_000_000n });
    expect(f.sent).toHaveLength(0);
  });

  it("refuses the wrong chain", async () => {
    const f = fakeIO({ getChainId: async () => 11142220 });
    await expect(make(f.io).send({ to: TO, data: "0x01" })).rejects.toMatchObject({ kind: "WRONG_CHAIN" });
    expect(f.sent).toHaveLength(0);
  });

  it("does not send a call whose simulation reverts", async () => {
    const f = fakeIO({ estimateGas: async () => Promise.reject(new Error("execution reverted: ERC20: insufficient balance")) });
    const err = await make(f.io).send({ to: TO, data: "0x01" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DirectTxError);
    expect((err as DirectTxError).kind).toBe("SIMULATION_REVERTED");
    expect(f.sent).toHaveLength(0);
  });

  it("sends with 20 % gas headroom, then reports the fee and the verified tag", async () => {
    const f = fakeIO();
    const r = await make(f.io).send({ to: TO, data: "0x01" });
    expect(f.sent[0]!.gas).toBe(60_000n);
    expect(r).toMatchObject({ txHash: HASH, tagVerified: true, codes: ["payladder", CODE], gasUsed: 40_000n, feeWei: 1_000_000_000_000_000n });
  });

  it("a reverted receipt is an error that carries the hash", async () => {
    const f = fakeIO({ waitForTransactionReceipt: async () => ({ status: "reverted", gasUsed: 1n, effectiveGasPrice: 1n }) });
    await expect(make(f.io).send({ to: TO, data: "0x01" })).rejects.toMatchObject({ kind: "REVERTED", txHash: HASH });
  });

  it("no receipt in time is PENDING (may still land), never a plain failure", async () => {
    const f = fakeIO({ waitForTransactionReceipt: async () => Promise.reject(new Error("timed out")) });
    await expect(make(f.io).send({ to: TO, data: "0x01" })).rejects.toMatchObject({ kind: "PENDING", txHash: HASH });
  });
});
