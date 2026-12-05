// The signing guard validates every batch itself before any signer sees it. Mocks only: no chain, no key.
import { SessionWalletError, type ExecuteOutcome, type SessionCall, type SessionWallet } from "@payladder/altana";
import { TOKENS } from "@payladder/chain";
import { encodeFunctionData, erc20Abi, type Address, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { batchFingerprint, createSigningGuard, REGISTERED_AGENT_WALLET, SIGN_ACTIONS, SignerMismatchError } from "../src/engine/signingGuard.js";
import { createRecipient, makeApp, NOW, VALID_RECIPIENT, type TestCtx } from "./helpers.js";

const REACTOR: Address = "0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3";
const USDT = TOKENS.USDT.address;
const CNGN = TOKENS.cNGN.address;
const MALLORY: Address = "0x000000000000000000000000000000000000bEEF";
const U = 1_000_000n; // 1 USD₮
const approve = (spender: Address, amount: bigint): Hex => encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] });
const transfer = (to: Address, amount: bigint): Hex => encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
const swapBatch = (usdt: bigint, salt = "01"): SessionCall[] => [
  { to: USDT, data: approve(REACTOR, usdt) },
  { to: REACTOR, data: `0x12345678${salt}` as Hex },
];
const ARMED = { DRY_RUN: false, MAINNET_ARMED: true };

function fakeSigner(o: { address?: Address; fail?: SessionWalletError; delayMs?: number } = {}) {
  const calls: SessionCall[][] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let n = 0;
  const wallet: SessionWallet = {
    address: o.address ?? REGISTERED_AGENT_WALLET,
    status: async () => ({ address: REGISTERED_AGENT_WALLET, expiresAt: NOW, expired: false, caps: [], revoked: false, unknown: [] }),
    simulate: async () => ({ fee: 1n, feeToken: USDT, feeTokenDeficit: 0n }),
    execute: async (c): Promise<ExecuteOutcome> => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        if (o.delayMs) await new Promise((r) => setTimeout(r, o.delayMs));
        if (o.fail) throw o.fail;
        calls.push([...c]);
        n += 1;
        const h = `0x${n.toString(16).padStart(64, "0")}` as Hex;
        return { txHash: h, callsId: h, tagVerified: true, codes: ["payladder", "celo_1cf70e86ddb2"], latencyMs: 5 };
      } finally {
        inFlight -= 1;
      }
    },
  };
  return { wallet, calls, maxInFlight: () => maxInFlight };
}

let ctx: TestCtx;
let now = NOW;
beforeEach(async () => {
  ctx = await makeApp();
  now = NOW;
});
afterEach(() => ctx.close());

function guard(inner: SessionWallet, o: { flags?: typeof ARMED; spent?: bigint; cap?: bigint } = {}) {
  return createSigningGuard({
    inner,
    prisma: ctx.prisma,
    policy: { usdt: USDT, reactor: REACTOR, localTokens: [CNGN] },
    usdtDailyCap: o.cap ?? 5n * U,
    spentToday: async () => new Map([[USDT.toLowerCase(), o.spent ?? 0n]]),
    flags: () => o.flags ?? ARMED,
    expectedSigner: REGISTERED_AGENT_WALLET,
    now: () => now,
  });
}
const actions = async () => (await ctx.prisma.auditEvent.findMany({ where: { refType: "Signer" }, orderBy: { id: "asc" } })).map((e) => e.action);
async function refused(p: Promise<unknown>, re: RegExp, kind?: string) {
  const e = await p.then(() => undefined, (x: unknown) => x);
  expect(e).toBeInstanceOf(SessionWalletError);
  expect((e as Error).message).toMatch(re);
  if (kind) expect((e as SessionWalletError).kind).toBe(kind);
}

describe("signing guard: signer verification", () => {
  it("refuses to wrap a signer for any wallet other than the registered one", () => {
    const f = fakeSigner({ address: MALLORY });
    expect(() => guard(f.wallet)).toThrow(SignerMismatchError);
    expect(() => guard(f.wallet)).toThrow(/Signer mismatch.*0x000000000000000000000000000000000000bEEF.*0xaC9309a1C6C150D98111AfffF851D07AD650CB5E/);
  });
});

describe("signing guard: execute", () => {
  it("signs an allowed batch once and audits request + sent with the fingerprint and tx hash", async () => {
    const f = fakeSigner();
    const out = await guard(f.wallet).execute(swapBatch(2n * U));
    expect(f.calls).toHaveLength(1);
    expect(await actions()).toEqual([SIGN_ACTIONS.request, SIGN_ACTIONS.sent]);
    const sent = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: SIGN_ACTIONS.sent } });
    expect(sent.txHash).toBe(out.txHash);
    expect(sent.dryRun).toBe(false);
    expect(sent.data).toContain(batchFingerprint(swapBatch(2n * U)));
    expect(sent.data).toContain('"tagVerified":true');
  });

  it("signs nothing unless DRY_RUN=false AND MAINNET_ARMED=true", async () => {
    for (const flags of [{ DRY_RUN: true, MAINNET_ARMED: true }, { DRY_RUN: false, MAINNET_ARMED: false }, { DRY_RUN: true, MAINNET_ARMED: false }]) {
      const f = fakeSigner();
      await refused(guard(f.wallet, { flags }).execute(swapBatch(U)), /not armed/);
      expect(f.calls).toHaveLength(0);
    }
    expect(await actions()).toEqual([SIGN_ACTIONS.refused, SIGN_ACTIONS.refused, SIGN_ACTIONS.refused]);
  });

  it("emergency pause: refuses everything while the owner has paused payments", async () => {
    await ctx.prisma.settings.upsert({ where: { id: 1 }, create: { id: 1, paused: true }, update: { paused: true } });
    const f = fakeSigner();
    await refused(guard(f.wallet).execute(swapBatch(U)), /paused/, "SESSION_NOT_ALLOWED");
    await refused(guard(f.wallet).simulate!(swapBatch(U)), /paused/);
    expect(f.calls).toHaveLength(0);
  });

  it.each([
    ["USD₮ transfer out", [{ to: USDT, data: transfer(MALLORY, U) }]],
    ["USD₮ approve to another spender", [{ to: USDT, data: approve(MALLORY, U) }]],
    ["a contract off the list", [{ to: MALLORY, data: "0x12345678" as Hex }]],
    ["native value", [{ to: REACTOR, value: 1n }]],
    ["an empty batch", []],
  ])("allowlist: refuses %s", async (_n, batch) => {
    const f = fakeSigner();
    await refused(guard(f.wallet).execute(batch as SessionCall[]), /signing guard/, "SESSION_NOT_ALLOWED");
    expect(f.calls).toHaveLength(0);
  });

  it("recipient allowlist: transfers only to saved recipients", async () => {
    const f = fakeSigner();
    await refused(guard(f.wallet).execute([{ to: CNGN, data: transfer(MALLORY, 100n * U) }]), /not a saved recipient/);
    await createRecipient(ctx.app);
    await guard(f.wallet).execute([{ to: CNGN, data: transfer(VALID_RECIPIENT.address as Address, 100n * U) }]);
    expect(f.calls).toHaveLength(1);
  });

  it("maximum amount: USD₮ approved may not pass the per-payout maximum plus tolerance", async () => {
    // Defaults: perPayoutMaxUsdt 20 USD₮, approveToleranceBps 200 ⇒ 20.4 USD₮.
    const f = fakeSigner();
    await refused(guard(f.wallet, { cap: 100n * U }).execute(swapBatch(20_400_001n)), /per-payout maximum 20400000/, "SESSION_LIMIT");
    await guard(f.wallet, { cap: 100n * U }).execute(swapBatch(20_400_000n));
    expect(f.calls).toHaveLength(1);
  });

  it("daily limit: refuses what does not fit in today's remaining cap", async () => {
    const f = fakeSigner();
    await refused(guard(f.wallet, { spent: 4_500_000n }).execute(swapBatch(U)), /remaining agent cap 500000/, "SESSION_LIMIT");
    await guard(f.wallet, { spent: 4_000_000n }).execute(swapBatch(U));
    expect(f.calls).toHaveLength(1);
  });

  it("duplicate prevention: the same batch is refused again, also by a fresh guard after a restart", async () => {
    const f = fakeSigner();
    await guard(f.wallet).execute(swapBatch(U));
    await refused(guard(f.wallet).execute(swapBatch(U)), /already sent recently/, "PENDING");
    await refused(guard(fakeSigner().wallet).execute(swapBatch(U)), /already sent recently/);
    await guard(f.wallet).execute(swapBatch(U, "02")); // a different swap is fine
    now = new Date(NOW.getTime() + 16 * 60_000); // past the 15-minute window
    await guard(f.wallet).execute(swapBatch(U));
    expect(f.calls).toHaveLength(3);
  });

  it("one signature at a time: concurrent requests never overlap (nonce safety)", async () => {
    const f = fakeSigner({ delayMs: 20 });
    const g = guard(f.wallet, { cap: 100n * U });
    await Promise.all([g.execute(swapBatch(U, "a1")), g.execute(swapBatch(U, "a2")), g.execute(swapBatch(U, "a3"))]);
    expect(f.calls).toHaveLength(3);
    expect(f.maxInFlight()).toBe(1);
  });
});

describe("signing guard: signer failures", () => {
  it("a definite failure is audited and the same batch may be retried", async () => {
    const bad = fakeSigner({ fail: new SessionWalletError("RELAY_FAILED", "relay said no") });
    await refused(guard(bad.wallet).execute(swapBatch(U)), /relay said no/, "RELAY_FAILED");
    expect(await actions()).toEqual([SIGN_ACTIONS.request, SIGN_ACTIONS.failed]);
    const good = fakeSigner();
    await guard(good.wallet).execute(swapBatch(U));
    expect(good.calls).toHaveLength(1);
  });

  it("an uncertain outcome (may have landed) blocks a replay until it is reconciled", async () => {
    const txHash = `0x${"ab".repeat(32)}` as Hex;
    const unsure = fakeSigner({ fail: new SessionWalletError("PENDING", "no receipt yet", { txHash }) });
    await refused(guard(unsure.wallet).execute(swapBatch(U)), /no receipt yet/, "PENDING");
    const pending = await ctx.prisma.auditEvent.findFirstOrThrow({ where: { action: SIGN_ACTIONS.pending } });
    expect(pending.txHash).toBe(txHash);
    const good = fakeSigner();
    await refused(guard(good.wallet).execute(swapBatch(U)), /already submitted recently/);
    expect(good.calls).toHaveLength(0);
  });

  it("a crash of the signer (plain Error) is treated as uncertain, never as 'nothing happened'", async () => {
    const crash: SessionWallet = { ...fakeSigner().wallet, execute: async () => { throw new Error("socket hang up"); } };
    await expect(guard(crash).execute(swapBatch(U))).rejects.toThrow(/socket hang up/);
    expect(await actions()).toEqual([SIGN_ACTIONS.request, SIGN_ACTIONS.pending]);
  });
});

describe("signing guard: fail closed", () => {
  it("if the audit log cannot be written, nothing is signed", async () => {
    const f = fakeSigner();
    const broken = { ...ctx.prisma, settings: ctx.prisma.settings, recipient: ctx.prisma.recipient, auditEvent: { findFirst: async () => null, create: async () => { throw new Error("db down"); } } };
    const g = createSigningGuard({
      inner: f.wallet,
      prisma: broken as unknown as typeof ctx.prisma,
      policy: { usdt: USDT, reactor: REACTOR, localTokens: [CNGN] },
      usdtDailyCap: 5n * U,
      spentToday: async () => new Map(),
      flags: () => ARMED,
      expectedSigner: REGISTERED_AGENT_WALLET,
    });
    await expect(g.execute(swapBatch(U))).rejects.toThrow(/db down/);
    expect(f.calls).toHaveLength(0);
  });
});

describe("signing guard: simulation", () => {
  it("validates before simulating and passes the signer's estimate through", async () => {
    const f = fakeSigner();
    await expect(guard(f.wallet).simulate!(swapBatch(U))).resolves.toMatchObject({ fee: 1n });
    await refused(guard(f.wallet).simulate!([{ to: USDT, data: transfer(MALLORY, U) }]), /not on the allowlist|approve only/);
  });
});
