import { encodeFunctionData, erc20Abi, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { FakeSessionWallet, periodStart } from "../src/fake.js";
import { SessionWalletError } from "../src/types.js";

const WALLET: Address = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const USDT: Address = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const CNGN: Address = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const REACTOR: Address = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";
const RECIPIENT: Address = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const SWAP_SELECTOR = "0x12345678";
const T0 = new Date("2026-12-04T09:00:00Z"); // Friday

const approve = (token: Address, amount: bigint) => ({
  to: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [REACTOR, amount] }),
});
const transfer = (token: Address, amount: bigint, to: Address = RECIPIENT) => ({
  to: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }),
});
const swap = { to: REACTOR, data: `${SWAP_SELECTOR}${"00".repeat(64)}` as const };

function make(over: Partial<ConstructorParameters<typeof FakeSessionWallet>[0]> = {}) {
  let now = T0;
  const w = new FakeSessionWallet({
    address: WALLET,
    expiry: Math.floor(Date.parse("2026-12-31T00:00:00Z") / 1000),
    calls: [
      { to: USDT, signature: "approve(address,uint256)" },
      { to: REACTOR, signature: SWAP_SELECTOR },
      { to: CNGN, signature: "transfer(address,uint256)" },
    ],
    spend: [
      { token: USDT, limit: 40_000_000n, period: "day" },
      { token: CNGN, limit: 60_000_000_000n, period: "day" },
    ],
    now: () => now,
    ...over,
  });
  return { w, setNow: (d: Date) => (now = d) };
}

const payout = (usdt: bigint, cngn: bigint) => [approve(USDT, 0n), approve(USDT, usdt), swap, transfer(CNGN, cngn)];

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    if (e instanceof SessionWalletError) return e.kind;
    throw e;
  }
}

describe("FakeSessionWallet: happy path", () => {
  it("runs the payout batch and counts approve + transfer spend", async () => {
    const { w } = make();
    const out = await w.execute(payout(18_500_000n, 25_000_000_000n));
    expect(out.tagVerified).toBe(true);
    expect(out.codes).toContain("payladder");
    const s = await w.status();
    expect(s.caps.map((c) => c.spentThisPeriod)).toEqual([18_500_000n, 25_000_000_000n]);
    expect(s).toMatchObject({ revoked: false, expired: false, unknown: [] });
  });
});

describe("FakeSessionWallet: enforces every limit", () => {
  it("cap: a batch over the remaining daily cap is refused atomically", async () => {
    const { w } = make();
    await w.execute(payout(30_000_000n, 10n));
    expect(await kindOf(w.execute(payout(10_000_001n, 10n)))).toBe("SESSION_LIMIT");
    // nothing from the refused batch was counted
    expect((await w.status()).caps[0]?.spentThisPeriod).toBe(30_000_000n);
    expect(await kindOf(w.execute(payout(10_000_000n, 10n)))).toBe("OK"); // exactly up to the cap
  });

  it("cap: the local-token cap is enforced too (cap + 1)", async () => {
    const { w } = make();
    expect(await kindOf(w.execute([transfer(CNGN, 60_000_000_001n)]))).toBe("SESSION_LIMIT");
    expect(await kindOf(w.execute([transfer(CNGN, 60_000_000_000n)]))).toBe("OK");
  });

  it("cap: resets at 00:00 UTC, not before", async () => {
    const { w, setNow } = make();
    await w.execute([transfer(CNGN, 60_000_000_000n)]);
    setNow(new Date("2026-12-04T23:59:59Z"));
    expect(await kindOf(w.execute([transfer(CNGN, 1n)]))).toBe("SESSION_LIMIT");
    setNow(new Date("2026-12-05T00:00:00Z"));
    expect(await kindOf(w.execute([transfer(CNGN, 1n)]))).toBe("OK");
  });

  it("cap: a token with no spend permission cannot move at all (NoSpendPermissions)", async () => {
    const { w } = make({ calls: undefined });
    const wBRL: Address = "0xD76f5Faf6888e24D9F04Bf92a0c8B921FE4390e0";
    expect(await kindOf(w.execute([transfer(wBRL, 1n)]))).toBe("SESSION_LIMIT");
    expect(await kindOf(w.execute([{ to: RECIPIENT, value: 1n }]))).toBe("SESSION_LIMIT"); // native, no cap
  });

  it("relay fees count against the fee token's cap (Q-ALT-9)", async () => {
    const { w } = make({ fee: { token: USDT, amount: 50_000n } });
    await w.execute(payout(39_900_000n, 1n)); // 39.9 + 0.05 fee
    expect((await w.status()).caps[0]?.spentThisPeriod).toBe(39_950_000n);
    expect(await kindOf(w.execute([approve(USDT, 0n)]))).toBe("OK"); // fee only: 39.95 + 0.05 = exactly 40
    expect(await kindOf(w.execute([approve(USDT, 0n)]))).toBe("SESSION_LIMIT"); // the fee alone no longer fits
  });

  it.each([
    ["USD₮.transfer(attacker) - method not allowed on USD₮", [transfer(USDT, 1_000_000n, "0x000000000000000000000000000000000000dEaD")]],
    ["a non-allowlisted contract", [{ to: RECIPIENT, data: "0xdeadbeef" as const }]],
    ["right contract, wrong selector on the reactor", [{ to: REACTOR, data: "0xaaaaaaaa" as const }]],
    ["plain native send (no data) to an allowlisted contract with a method rule", [{ to: USDT, value: 0n }]],
  ])("allowlist: %s -> SESSION_NOT_ALLOWED", async (_l, calls) => {
    const { w } = make();
    expect(await kindOf(w.execute(calls))).toBe("SESSION_NOT_ALLOWED");
  });

  it("allowlist: one bad call refuses the whole batch", async () => {
    const { w } = make();
    expect(await kindOf(w.execute([...payout(1n, 1n), transfer(USDT, 1n)]))).toBe("SESSION_NOT_ALLOWED");
    expect(w.executed).toHaveLength(0);
  });

  it("expiry: refused at and after expiry", async () => {
    const { w, setNow } = make({ expiry: Math.floor(Date.parse("2026-12-04T10:00:00Z") / 1000) });
    expect(await kindOf(w.execute([approve(USDT, 0n)]))).toBe("OK");
    setNow(new Date("2026-12-04T10:00:00Z"));
    expect(await kindOf(w.execute([approve(USDT, 0n)]))).toBe("SESSION_EXPIRED");
    expect((await w.status()).expired).toBe(true);
  });

  it("revoke: everything after revoke is refused", async () => {
    const { w } = make();
    w.revoke();
    expect(await kindOf(w.execute([approve(USDT, 0n)]))).toBe("SESSION_REVOKED");
    expect((await w.status()).revoked).toBe(true);
  });

  it("simulate applies the same checks and spends nothing", async () => {
    const { w } = make();
    await expect(w.simulate([transfer(CNGN, 60_000_000_001n)])).rejects.toMatchObject({ kind: "SESSION_LIMIT" });
    await w.simulate(payout(1n, 1n));
    expect((await w.status()).caps[0]?.spentThisPeriod).toBe(0n);
  });

  it("scripted failures and untagged results for executor tests", async () => {
    const { w } = make();
    w.failNext("RELAY_FAILED", 300);
    await expect(w.execute([approve(USDT, 0n)])).rejects.toMatchObject({ kind: "RELAY_FAILED", statusCode: 300 });
    w.setUntagged();
    expect(await w.execute([approve(USDT, 0n)])).toMatchObject({ tagVerified: false, codes: [] });
  });
});

describe("periodStart (F2)", () => {
  it.each([
    ["2026-12-04T09:00:00Z", "day", "2026-12-04T00:00:00.000Z"],
    ["2026-12-04T09:00:00Z", "week", "2026-11-30T00:00:00.000Z"], // Monday
    ["2026-12-06T23:59:59Z", "week", "2026-11-30T00:00:00.000Z"], // Sunday still same week
    ["2026-12-07T00:00:00Z", "week", "2026-12-07T00:00:00.000Z"],
    ["2026-12-04T09:00:00Z", "month", "2026-12-01T00:00:00.000Z"],
  ] as const)("%s %s -> %s", (t, p, start) => expect(new Date(periodStart(new Date(t), p)).toISOString()).toBe(start));
});
