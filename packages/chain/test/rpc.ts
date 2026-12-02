// A fake JSON-RPC transport so tests exercise real viem encoding/decoding without a network.
import { custom, encodeAbiParameters, type Hex } from "viem";
import { createCeloPublicClient, type CeloPublicClient } from "../src/publicClient.js";

export type RpcHandler = (method: string, params: unknown[]) => unknown;

export function fakeClient(handler: RpcHandler): CeloPublicClient {
  return createCeloPublicClient(
    "http://unused",
    custom({ request: async ({ method, params }) => handler(method, (params ?? []) as unknown[]) }),
  );
}

export const SELECTOR_DECIMALS = "0x313ce567";
export const SELECTOR_SYMBOL = "0x95d89b41";

export const encUint8 = (n: number): Hex => encodeAbiParameters([{ type: "uint8" }], [n]);
export const encString = (s: string): Hex => encodeAbiParameters([{ type: "string" }], [s]);

/** A complete-enough mined transaction as an RPC would return it. */
export function rpcTransaction(hash: Hex, input: Hex) {
  return {
    hash,
    blockHash: `0x${"11".repeat(32)}`,
    blockNumber: "0x10",
    transactionIndex: "0x0",
    from: "0x1111111111111111111111111111111111111111",
    to: "0x2222222222222222222222222222222222222222",
    value: "0x0",
    gas: "0x5208",
    gasPrice: "0x1",
    maxFeePerGas: "0x1",
    maxPriorityFeePerGas: "0x1",
    nonce: "0x0",
    input,
    type: "0x2",
    chainId: "0xa4ec",
    accessList: [],
    v: "0x0",
    r: `0x${"01".repeat(32)}`,
    s: `0x${"02".repeat(32)}`,
    yParity: "0x0",
  };
}
