import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTH, createRecipient, makeApp, NOW, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => (ctx = await makeApp()));
afterAll(() => ctx.close());

const DUE = "2026-12-05T09:00:00Z";
const post = (payload: object) => ctx.app.inject({ method: "POST", url: "/api/v1/obligations", headers: AUTH, payload });

async function create(token = "cNGN", amountLocal = "25000", over: object = {}) {
  const r = await createRecipient(ctx.app, { token });
  return post({ recipientId: r.id, token, amountLocal, dueAt: DUE, kind: "PAYROLL", maxUsdt: "18.50", ...over });
}

describe("obligations: decimal -> base units with the token's decimals", () => {
  it.each([
    ["cNGN", "25000", "25000000000"], // 6
    ["IDRX", "25000.5", "2500050"], // 2
    ["wBRL", "10.25", "10250000000000000000"], // 18
    ["USDT", "1", "1000000"], // 6
  ])("%s %s -> %s", async (token, amount, base) => {
    const res = await create(token, amount);
    expect(res.statusCode).toBe(201);
    const o = res.json();
    expect(o.amountLocal).toBe(base);
    expect(o.amountLocalDecimal).toBe(amount);
    expect(o.maxUsdt).toBe("18500000");
    expect(o.maxUsdtDecimal).toBe("18.5");
    expect(o.status).toBe("SCHEDULED");
  });

  it("stored columns are integer strings", async () => {
    const res = await create("cNGN", "0.000001");
    const row = await ctx.prisma.obligation.findUniqueOrThrow({ where: { id: res.json().id } });
    expect(row.amountLocal).toMatch(/^[0-9]+$/);
    expect(row.amountLocal).toBe("1");
  });
});

describe("obligations: validation", () => {
  it.each([
    ["more fraction digits than IDRX has", "IDRX", { amountLocal: "1.001" }, "amountLocal"],
    ["zero amount", "cNGN", { amountLocal: "0" }, "amountLocal"],
    ["negative", "cNGN", { amountLocal: "-5" }, "amountLocal"],
    ["exponent", "cNGN", { amountLocal: "1e6" }, "amountLocal"],
    ["number instead of string", "cNGN", { amountLocal: 25000 }, "amountLocal"],
    ["maxUsdt with 7 decimals", "cNGN", { maxUsdt: "1.0000001" }, "maxUsdt"],
    ["zero maxUsdt", "cNGN", { maxUsdt: "0.0" }, "maxUsdt"],
    ["unknown kind", "cNGN", { kind: "LOAN" }, "kind"],
    ["date without zone", "cNGN", { dueAt: "2026-12-05T09:00:00" }, "dueAt"],
    ["due in the past", "cNGN", { dueAt: "2026-12-01T09:00:00Z" }, "dueAt"],
  ])("%s -> 400", async (_label, token, over, field) => {
    const res = await create(token, "25000", over);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.issues.map((i: { path: string[] }) => i.path[0])).toContain(field);
  });

  it("token must be the recipient's chosen token", async () => {
    const r = await createRecipient(ctx.app, { token: "cNGN" });
    const res = await post({ recipientId: r.id, token: "wBRL", amountLocal: "10", dueAt: DUE, kind: "INVOICE", maxUsdt: "2" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain("cNGN");
  });

  it("unknown recipient -> 400", async () => {
    const res = await post({ recipientId: 99999, token: "cNGN", amountLocal: "10", dueAt: DUE, kind: "INVOICE", maxUsdt: "2" });
    expect(res.statusCode).toBe(400);
  });
});

describe("obligations: edit, cancel, list", () => {
  it("PATCH while SCHEDULED converts amounts and audits old/new", async () => {
    const id = (await create("cNGN", "25000")).json().id;
    const res = await ctx.app.inject({
      method: "PATCH",
      url: `/api/v1/obligations/${id}`,
      headers: AUTH,
      payload: { amountLocal: "30000", memo: "Dec payroll" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ amountLocal: "30000000000", memo: "Dec payroll" });
    const ev = await ctx.prisma.auditEvent.findFirst({ where: { action: "OBLIGATION_UPDATED", refId: String(id) } });
    expect(JSON.parse(ev!.data).changes.amountLocal).toEqual({ old: "25000000000", new: "30000000000" });
  });

  it("PATCH is refused (409) once the obligation left SCHEDULED", async () => {
    const id = (await create()).json().id;
    await ctx.prisma.obligation.update({ where: { id }, data: { status: "AWAITING_APPROVAL" } });
    const res = await ctx.app.inject({ method: "PATCH", url: `/api/v1/obligations/${id}`, headers: AUTH, payload: { memo: "x" } });
    expect(res.statusCode).toBe(409);
  });

  it("PATCH cannot change recipient or token", async () => {
    const id = (await create()).json().id;
    const res = await ctx.app.inject({ method: "PATCH", url: `/api/v1/obligations/${id}`, headers: AUTH, payload: { token: "wBRL" } });
    expect(res.statusCode).toBe(400);
  });

  it("DELETE cancels (row kept, audited)", async () => {
    const id = (await create()).json().id;
    const res = await ctx.app.inject({ method: "DELETE", url: `/api/v1/obligations/${id}`, headers: AUTH });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("CANCELLED");
    expect(await ctx.prisma.obligation.count({ where: { id } })).toBe(1);
    expect(await ctx.prisma.auditEvent.count({ where: { action: "OBLIGATION_CANCELLED", refId: String(id) } })).toBe(1);
  });

  it.each(["EXECUTING", "PAID", "CANCELLED"])("DELETE of a %s obligation is 409 (core transition table)", async (status) => {
    const id = (await create()).json().id;
    await ctx.prisma.obligation.update({ where: { id }, data: { status } });
    const res = await ctx.app.inject({ method: "DELETE", url: `/api/v1/obligations/${id}`, headers: AUTH });
    expect(res.statusCode).toBe(409);
  });

  it("list filters by status and includes the recipient", async () => {
    const id = (await create()).json().id;
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/obligations?status=SCHEDULED", headers: AUTH });
    const items = res.json().items as { id: number; status: string; recipient: { name: string } }[];
    expect(items.every((o) => o.status === "SCHEDULED")).toBe(true);
    expect(items.find((o) => o.id === id)?.recipient.name).toBe("Tunde");
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/obligations?status=NOPE", headers: AUTH })).statusCode).toBe(400);
  });

  it("dueAt round-trips as UTC ISO", async () => {
    const o = (await create("cNGN", "1", { dueAt: "2026-12-05T16:00:00+07:00" })).json();
    expect(o.dueAt).toBe("2026-12-05T09:00:00.000Z");
    expect(new Date(o.dueAt).getTime()).toBeGreaterThan(NOW.getTime());
  });
});
