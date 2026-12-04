import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeApp, type TestCtx } from "./helpers.js";

const WALLET = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const TX = `0x${"ab".repeat(32)}`;

async function seed(ctx: TestCtx, o: { dryRun: boolean; consent: boolean; external: boolean; tagVerified: boolean; txHash: string | null }) {
  const r = await ctx.prisma.recipient.create({
    data: { name: "Ada Obi", country: "NG", address: "0x52908400098527886E0F7030069857D2E4169EE7", token: "cNGN", external: o.external, consentToBeNamed: o.consent },
  });
  const ob = await ctx.prisma.obligation.create({
    data: { recipientId: r.id, token: "cNGN", amountLocal: "2000000000", dueAt: new Date("2026-12-05T00:00:00Z"), kind: "INVOICE", maxUsdt: "2000000", status: "PAID" },
  });
  const q = await ctx.prisma.quote.create({
    data: { obligationId: ob.id, kind: "FIRM", takerPays: "1400000", buyAmount: "2000000000", feeAmount: "7000", rateRay: "0", raw: "{}" },
  });
  return ctx.prisma.payout.create({
    data: { obligationId: ob.id, quoteId: q.id, txHash: o.txHash, tagVerified: o.tagVerified, tagCodes: JSON.stringify(o.tagVerified ? ["altana", "payladder", "celo_x"] : []), dryRun: o.dryRun, status: "PAID" },
  });
}

describe("public proof and judges", () => {
  let ctx: TestCtx;
  let agentReads = 0;
  beforeEach(async () => {
    agentReads = 0;
    ctx = await makeApp({
      publicInfo: {
        agentWallet: WALLET,
        attributionCode: "celo_x",
        repoUrl: "https://github.com/nhutnt05/PayLadder",
        videoUrl: null,
        walletMode: "direct",
        agentCount: async () => (agentReads++, 1n),
        sandboxStats: () => ({ wallets: 3, paid: 2, refused: 6 }),
      },
    });
  });
  afterEach(() => ctx.close());

  it("needs no sign-in and lists only live mainnet payouts", async () => {
    await seed(ctx, { dryRun: true, consent: true, external: true, tagVerified: false, txHash: null });
    await seed(ctx, { dryRun: false, consent: true, external: true, tagVerified: true, txHash: TX });
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/public/proof" });
    expect(res.statusCode).toBe(200);
    const rows = res.json().payouts;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      txUrl: `https://celoscan.io/tx/${TX}`,
      tagVerified: true,
      recipient: "Ada Obi",
      amountLocal: "2000",
      paidUsdt: "1.4",
      feeBps: "50",
    });
    expect(rows[0].rateLocalPerUsdt).toMatch(/^1428\.57/);
  });

  it("never names a recipient without consent", async () => {
    await seed(ctx, { dryRun: false, consent: false, external: true, tagVerified: true, txHash: TX });
    const rows = (await ctx.app.inject({ method: "GET", url: "/api/v1/public/proof" })).json().payouts;
    expect(rows[0].recipient).toMatch(/^Recipient #\d+$/);
    expect(JSON.stringify(rows)).not.toContain("Ada");
  });

  it("judges: Celo checks read live (cached), sandbox counters, nothing secret", async () => {
    await seed(ctx, { dryRun: false, consent: true, external: true, tagVerified: true, txHash: TX });
    const j = (await ctx.app.inject({ method: "GET", url: "/api/v1/public/judges" })).json();
    expect(j.agentWallet.address).toBe(WALLET);
    expect(j.checks.taggedTransactions).toEqual({ count: 1, latest: `https://celoscan.io/tx/${TX}` });
    expect(j.checks.erc8004.identitiesOwned).toBe("1");
    expect(j.sandbox).toEqual({ wallets: 3, paid: 2, refused: 6 });
    expect(j.walletMode).toBe("direct");
    expect(j.payouts).toEqual({ live: 1, toIndependentRecipients: 1 });
    await ctx.app.inject({ method: "GET", url: "/api/v1/public/judges" });
    expect(agentReads).toBe(1);
    expect(JSON.stringify(j)).not.toMatch(/password|apiKey|privateKey/i);
  });

  it("other owner routes still need sign-in", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/recipients" })).statusCode).toBe(401);
    for (const url of ["/api/v1/public/../recipients", "/api/v1/public/%2e%2e/recipients", "/api/v1/sandbox/..%2fsettings", "/api/v1/sandbox/%2E%2E/settings"]) {
      expect((await ctx.app.inject({ method: "GET", url })).statusCode, url).toBeGreaterThanOrEqual(401);
      expect((await ctx.app.inject({ method: "GET", url })).statusCode, url).not.toBe(200);
    }
  });
});

describe("public pages off", () => {
  it("404 when FEATURE_PROOF is off", async () => {
    const ctx = await makeApp();
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/public/proof" })).statusCode).toBe(404);
    await ctx.close();
  });
});
