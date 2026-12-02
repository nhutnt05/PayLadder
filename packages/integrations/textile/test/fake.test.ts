import { WAD } from "@payladder/core";
import { describe, expect, it } from "vitest";
import { FakeFxProvider } from "../src/fake.js";
import { TextileApiError } from "../src/provider.js";

const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e";
const CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const WALLET = "0x1111111111111111111111111111111111111111";
const T0 = new Date("2026-12-04T09:00:00Z");
const req = { sellToken: USDT, buyToken: CNGN, buyAmount: 25_000_000_000n, taker: WALLET } as const;

const make = (extra: Partial<ConstructorParameters<typeof FakeFxProvider>[0]> = {}) => {
  let now = T0;
  const fx = new FakeFxProvider({ rateWad: 1500n * WAD, feeBps: 30n, now: () => now, ...extra });
  return { fx, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
};

describe("FakeFxProvider", () => {
  it("prices deterministically: 25,000 cNGN at 1500/USD₮ + 0.3% fee", async () => {
    const { fx } = make();
    const p = await fx.preview(req);
    // 16.666667 USD₮ (rounded up) + fee 0.050001 (rounded up)
    expect(p).toMatchObject({ status: "preview", takerPays: 16_716_668n, feeAmount: 50_001n, buyAmount: 25_000_000_000n });
    expect(await fx.preview(req)).toEqual(p);
  });

  it("issues firm quotes with a claim token, reactor, swap selector and 60 s expiry", async () => {
    const { fx } = make({ swapSelector: "0xdeadbeef" });
    const q = await fx.request(req);
    if (q.status !== "quoted") throw new Error("expected quoted");
    expect(q.claimToken).toMatch(/^rfqc_/);
    expect(q.quote.expiresAt).toEqual(new Date(T0.getTime() + 60_000));
    expect(q.transactions.swap.data.slice(0, 10)).toBe("0xdeadbeef");
    expect(q.quote.taker).toBe(WALLET);
  });

  it("scripts no_quote results, then recovers", async () => {
    const { fx } = make();
    fx.queueNoQuote({ reason: "no_makers_online", retryAfterMs: 5000 }, 2);
    expect(await fx.request(req)).toMatchObject({ status: "no_quote", reason: "no_makers_online", retryAfterMs: 5000 });
    expect(await fx.request(req)).toMatchObject({ status: "no_quote" });
    expect((await fx.request(req)).status).toBe("quoted");
  });

  it("configurable expiry: a quote lapses into expired after its TTL", async () => {
    const { fx, advance } = make({ expiresInMs: 10_000 });
    const q = await fx.request(req);
    if (q.status !== "quoted") throw new Error();
    advance(10_001);
    expect((await fx.status(q.rfqId, q.claimToken)).status).toBe("expired");
  });

  it("follows the documented lifecycle: submit is idempotent, a different hash is 409, fill is visible", async () => {
    const { fx } = make();
    const q = await fx.request(req);
    if (q.status !== "quoted") throw new Error();
    const h1 = `0x${"01".repeat(32)}` as const;
    expect(await fx.submit(q.rfqId, q.claimToken, h1)).toEqual({ status: "submitted" });
    expect(await fx.submit(q.rfqId, q.claimToken, h1)).toEqual({ status: "submitted" });
    await expect(fx.submit(q.rfqId, q.claimToken, `0x${"02".repeat(32)}`)).rejects.toMatchObject({ httpStatus: 409 });
    fx.markFilled(q.rfqId);
    expect(await fx.status(q.rfqId, q.claimToken)).toMatchObject({ status: "filled", txHash: h1 });
  });

  it("cancel only while quoted; a wrong claim token is 404", async () => {
    const { fx } = make();
    const q = await fx.request(req);
    if (q.status !== "quoted") throw new Error();
    await expect(fx.cancel(q.rfqId, "rfqc_wrong")).rejects.toMatchObject({ httpStatus: 404 });
    expect(await fx.cancel(q.rfqId, q.claimToken)).toEqual({ rfqId: q.rfqId, status: "released" });
    fx.markFilled(q.rfqId);
    await expect(fx.cancel(q.rfqId, q.claimToken)).rejects.toBeInstanceOf(TextileApiError);
  });

  it("reference rate defaults to the quote rate and can be set apart for deviation tests", async () => {
    expect((await make().fx.referenceRate("USDT_NGN")).rateWad).toBe(1500n * WAD);
    expect((await make({ referenceRateWad: 1400n * WAD }).fx.referenceRate("USDT_NGN")).bid).toBe("1400.000000000000000000");
  });

  it("records calls for assertions", async () => {
    const { fx } = make();
    await fx.preview(req);
    await fx.request(req);
    expect(fx.calls.map((c) => c.method)).toEqual(["preview", "request"]);
  });
});
