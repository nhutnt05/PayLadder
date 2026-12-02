import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_NAME_PREFIX } from "../src/domain.js";
import { seed } from "../src/seed.js";
import { AUTH, makeApp, NOW, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => (ctx = await makeApp()));
afterAll(() => ctx.close());

const VALID = {
  mode: "AUTO",
  leadTimeMin: 720,
  safetyMarginMin: 60,
  maxDeviationBps: 100,
  perPayoutMaxUsdt: "15.5",
  approveToleranceBps: 300,
};
const put = (payload: object) => ctx.app.inject({ method: "PUT", url: "/api/v1/settings", headers: AUTH, payload });

describe("settings", () => {
  it("GET returns the documented defaults on a fresh database", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: AUTH });
    expect(res.json()).toMatchObject({
      mode: "APPROVE",
      leadTimeMin: 1440, // 24 h (00 §3)
      safetyMarginMin: 120, // 2 h
      maxDeviationBps: 150, // PL-FX-02
      perPayoutMaxUsdt: "20000000",
      perPayoutMaxUsdtDecimal: "20",
      approveToleranceBps: 200,
    });
  });

  it("PUT replaces the settings, converts USD₮ and audits the changes", async () => {
    const res = await put(VALID);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ mode: "AUTO", perPayoutMaxUsdt: "15500000" });
    const ev = await ctx.prisma.auditEvent.findFirst({ where: { action: "SETTINGS_UPDATED" }, orderBy: { id: "desc" } });
    expect(JSON.parse(ev!.data).changes).toMatchObject({
      mode: { old: "APPROVE", new: "AUTO" },
      perPayoutMaxUsdt: { old: "20000000", new: "15500000" },
    });
  });

  it.each([
    ["safety margin >= lead time", { safetyMarginMin: 720 }, "safetyMarginMin"],
    ["unknown mode", { mode: "YOLO" }, "mode"],
    ["fractional minutes", { leadTimeMin: 10.5 }, "leadTimeMin"],
    ["bps above 100%", { maxDeviationBps: 10_001 }, "maxDeviationBps"],
    ["negative tolerance", { approveToleranceBps: -1 }, "approveToleranceBps"],
    ["zero per-payout max", { perPayoutMaxUsdt: "0" }, "perPayoutMaxUsdt"],
    ["7 USD₮ decimals", { perPayoutMaxUsdt: "1.0000001" }, "perPayoutMaxUsdt"],
    ["missing field", { mode: undefined }, "mode"],
  ])("%s -> 400", async (_l, over, field) => {
    const res = await put({ ...VALID, ...over });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.issues.map((i: { path: string[] }) => i.path[0])).toContain(field);
  });
});

describe("seed", () => {
  it("creates 2 TEST recipients (external=false) and 1 obligation, once", async () => {
    expect(await seed(ctx.prisma, NOW)).toEqual({ created: true });
    expect(await seed(ctx.prisma, NOW)).toEqual({ created: false });

    const recips = await ctx.prisma.recipient.findMany({ where: { name: { startsWith: TEST_NAME_PREFIX } } });
    expect(recips).toHaveLength(2);
    expect(recips.every((r) => !r.external && !r.fundedByTeam && r.name.startsWith("TEST –"))).toBe(true);

    const obs = await ctx.prisma.obligation.findMany({ where: { recipientId: { in: recips.map((r) => r.id) } } });
    expect(obs).toHaveLength(1);
    expect(obs[0]).toMatchObject({ token: "cNGN", amountLocal: "2000000000", maxUsdt: "2000000", status: "SCHEDULED" });

    // Served by the API like any other row.
    const list = (await ctx.app.inject({ method: "GET", url: "/api/v1/recipients", headers: AUTH })).json();
    expect(list.items.filter((r: { name: string }) => r.name.startsWith(TEST_NAME_PREFIX))).toHaveLength(2);
  });
});
