import { SessionWalletError } from "@payladder/altana";
import { DirectTxError, TOKENS, type DirectSender } from "@payladder/chain";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeFunctionData, erc20Abi, type Address, type Hash, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import { createDirectWallet } from "../src/engine/directWallet.js";
import { directWalletFromEnv } from "../src/engine/wire.js";

const WALLET: Address = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const REACTOR: Address = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";
const USDT = TOKENS.USDT.address;
const CNGN = TOKENS.cNGN.address;
const BOB: Address = "0x000000000000000000000000000000000000bEEF";
const approve = (spender: Address, amount: bigint): Hex => encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] });
const transfer = (to: Address, amount: bigint): Hex => encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });

function fakeSender(fail?: { at: number; error: DirectTxError }) {
  const sent: { to: Address; data?: Hex }[] = [];
  const sender: DirectSender = {
    address: WALLET,
    network: "mainnet",
    codes: ["payladder", "celo_x"],
    tagged: (c) => ({ to: c.to, data: c.data ?? "0x" }),
    estimate: async () => ({ gas: 100_000n, maxFeePerGas: 25_000_000_000n, maxFeeWei: 2_500_000_000_000_000n }),
    send: async (c) => {
      if (fail && sent.length === fail.at) throw fail.error;
      sent.push(c);
      return { txHash: `0x${String(sent.length).padStart(64, "0")}` as Hash, codes: ["payladder", "celo_x"], tagVerified: true, gasUsed: 1n, feeWei: 1n, latencyMs: 10 };
    },
  };
  return { sender, sent };
}

const policy = { usdt: USDT, reactor: REACTOR, localTokens: [CNGN], usdtDailyCap: 5_000_000n };
const wallet = (sender: DirectSender, spent = 0n) =>
  createDirectWallet({ sender, policy, spentToday: async () => new Map([[USDT.toLowerCase(), spent]]) });

describe("direct wallet (off-chain policy before signing)", () => {
  it("sends approve, swap and transfer one by one and returns the last hash", async () => {
    const f = fakeSender();
    const out = await wallet(f.sender).execute([
      { to: USDT, data: approve(REACTOR, 69_000n) },
      { to: REACTOR, data: "0x12345678" },
    ]);
    expect(f.sent.map((c) => c.to)).toEqual([USDT, REACTOR]);
    expect(out).toMatchObject({ tagVerified: true, latencyMs: 20, txHash: `0x${"2".padStart(64, "0")}` });
    await wallet(f.sender).execute([{ to: CNGN, data: transfer(BOB, 100n * 10n ** 6n) }]);
    expect(f.sent).toHaveLength(3);
  });

  it.each([
    ["USD₮ transfer (steal)", { to: USDT, data: transfer(BOB, 1n) }],
    ["USD₮ approve to another spender", { to: USDT, data: approve(BOB, 1n) }],
    ["a contract off the list", { to: BOB, data: "0x12345678" as Hex }],
    ["local-token approve", { to: CNGN, data: approve(BOB, 1n) }],
    ["native value", { to: REACTOR, data: "0x" as Hex, value: 1n }],
  ])("refuses %s and sends nothing", async (_name, call) => {
    const f = fakeSender();
    await expect(wallet(f.sender).execute([call])).rejects.toMatchObject({ kind: "SESSION_NOT_ALLOWED" });
    expect(f.sent).toHaveLength(0);
  });

  it("one bad call refuses the whole batch before anything is sent", async () => {
    const f = fakeSender();
    await expect(wallet(f.sender).execute([{ to: USDT, data: approve(REACTOR, 1n) }, { to: BOB, data: "0x01" }])).rejects.toBeInstanceOf(SessionWalletError);
    expect(f.sent).toHaveLength(0);
  });

  it("enforces the USD₮ daily cap against today's live spend", async () => {
    const f = fakeSender();
    await expect(wallet(f.sender, 4_950_000n).execute([{ to: USDT, data: approve(REACTOR, 69_000n) }])).rejects.toMatchObject({ kind: "SESSION_LIMIT" });
    await expect(wallet(f.sender, 4_900_000n).execute([{ to: USDT, data: approve(REACTOR, 69_000n) }])).resolves.toBeTruthy();
  });

  it("maps a pending send to PENDING with the hash (never a plain failure)", async () => {
    const hash = `0x${"cd".repeat(32)}` as Hash;
    const f = fakeSender({ at: 1, error: new DirectTxError("PENDING", "no receipt", hash) });
    const err = await wallet(f.sender).execute([{ to: USDT, data: approve(REACTOR, 1n) }, { to: REACTOR, data: "0x01" }]).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: "PENDING", txHash: hash });
  });

  it("simulate() checks the policy and prices only the first call", async () => {
    const f = fakeSender();
    const sim = await wallet(f.sender).simulate!([{ to: USDT, data: approve(REACTOR, 1n) }, { to: REACTOR, data: "0x01" }]);
    expect(sim.fee).toBe(2_500_000_000_000_000n);
    expect(f.sent).toHaveLength(0);
  });

  it("status() reports direct mode with the off-chain daily cap", async () => {
    const s = await wallet(fakeSender().sender).status();
    expect(s).toMatchObject({ mode: "direct", revoked: false, expired: false });
    expect(s.caps[0]).toMatchObject({ token: USDT, limit: 5_000_000n, period: "day" });
  });
});

describe("directWalletFromEnv", () => {
  const key = `0x${"11".repeat(32)}` as Hex;
  const addr = privateKeyToAccount(key).address;
  const chainEnv = { CELO_RPC_URL: "http://127.0.0.1:1", ATTRIBUTION_CODE: "celo_x", ALTANA_WALLET_ADDRESS: addr, DRY_RUN: true, MAINNET_ARMED: false };
  const dir = () => {
    const d = mkdtempSync(join(tmpdir(), "pl-direct-"));
    writeFileSync(join(d, ".env.owner"), `OWNER_ADMIN_KEY=${key}\n`);
    return d;
  };
  const base = { chainEnv, reactor: REACTOR, prisma: {} as never };

  it("refuses when the API is not on loopback", () => {
    expect(() => directWalletFromEnv({ ...base, env: { SERVER_HOST: "0.0.0.0" }, baseDir: dir() })).toThrow(/not loopback/);
  });

  it("refuses a key that does not control the wallet", () => {
    expect(() => directWalletFromEnv({ ...base, chainEnv: { ...chainEnv, ALTANA_WALLET_ADDRESS: WALLET }, env: {}, baseDir: dir() })).toThrow(/does not control/);
  });

  it("refuses when .env.owner is missing", () => {
    expect(() => directWalletFromEnv({ ...base, env: {}, baseDir: mkdtempSync(join(tmpdir(), "pl-empty-")) })).toThrow(/needs OWNER_ADMIN_KEY/);
  });

  it("builds a wallet for the matching key, with the default 5 USD₮ daily cap", async () => {
    const w = directWalletFromEnv({ ...base, env: {}, baseDir: dir() });
    expect(w.address).toBe(addr);
    expect((await w.status()).caps[0]!.limit).toBe(5_000_000n);
  });
});
