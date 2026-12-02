import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTH, createRecipient, makeApp, NOW, VALID_RECIPIENT, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => (ctx = await makeApp()));
afterAll(() => ctx.close());

const post = (payload: unknown) => ctx.app.inject({ method: "POST", url: "/api/v1/recipients", headers: AUTH, payload: payload as object });
const patch = (id: number, payload: unknown) =>
  ctx.app.inject({ method: "PATCH", url: `/api/v1/recipients/${id}`, headers: AUTH, payload: payload as object });

// EIP-55 test vector, sent lower-case; stored checksummed.
const OTHER_CS = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const OTHER = OTHER_CS.toLowerCase();

describe("recipients: validation", () => {
  it.each([
    ["bad checksum", { address: "0x52908400098527886E0F7030069857D2E4169Ee7" }, "address"],
    ["not an address", { address: "0x1234" }, "address"],
    ["zero address", { address: `0x${"0".repeat(40)}` }, "address"],
    ["lower-case country", { country: "ng" }, "country"],
    ["unknown token", { token: "VND" }, "token"],
    ["empty name", { name: " " }, "name"],
    ["external missing", { external: undefined }, "external"],
    ["unknown field", { role: "admin" }, ""],
  ])("%s -> 400", async (_label, over, field) => {
    const res = await post({ ...VALID_RECIPIENT, ...over });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe("validation_error");
    if (field) expect(body.error.issues.map((i: { path: string[] }) => i.path[0])).toContain(field);
  });

  it("invalid JSON is a 400 in the same envelope", async () => {
    const res = await ctx.app.inject({
      method: "POST",
      url: "/api/v1/recipients",
      headers: { ...AUTH, "content-type": "application/json" },
      payload: "{not json",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBeDefined();
  });

  it("stores lower-case input checksummed, booleans default to false", async () => {
    const r = await post({ ...VALID_RECIPIENT, address: VALID_RECIPIENT.address.toLowerCase(), consentToBeNamed: undefined });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ address: VALID_RECIPIENT.address, consentToBeNamed: false, fundedByTeam: false });
  });

  it("unknown id is 404, bad id is 400", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/recipients/99999", headers: AUTH })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/recipients/abc", headers: AUTH })).statusCode).toBe(400);
  });
});

describe("recipients: audit", () => {
  it("creation is audited", async () => {
    const r = await createRecipient(ctx.app);
    const ev = await ctx.prisma.auditEvent.findFirst({ where: { action: "RECIPIENT_CREATED", refId: String(r.id) } });
    expect(ev?.actor).toBe("admin");
  });

  it("an address change writes RECIPIENT_ADDRESS_CHANGED with old and new", async () => {
    const r = await createRecipient(ctx.app);
    const res = await patch(r.id, { address: OTHER });
    expect(res.statusCode).toBe(200);
    expect(res.json().address).toBe(OTHER_CS);

    const ev = await ctx.prisma.auditEvent.findFirst({ where: { action: "RECIPIENT_ADDRESS_CHANGED", refId: String(r.id) } });
    expect(ev).not.toBeNull();
    expect(JSON.parse(ev!.data)).toEqual({ old: VALID_RECIPIENT.address, new: OTHER_CS });
    // And it shows in the API's audit view.
    const view = (await ctx.app.inject({ method: "GET", url: "/api/v1/audit", headers: AUTH })).json();
    expect(view.items[0]).toMatchObject({ action: "RECIPIENT_ADDRESS_CHANGED", data: { old: VALID_RECIPIENT.address, new: OTHER_CS } });
  });

  it("re-sending the same address (any case) is not an address change", async () => {
    const r = await createRecipient(ctx.app);
    await patch(r.id, { address: VALID_RECIPIENT.address.toLowerCase() });
    expect(await ctx.prisma.auditEvent.count({ where: { action: "RECIPIENT_ADDRESS_CHANGED", refId: String(r.id) } })).toBe(0);
  });

  it("other field changes are audited as RECIPIENT_UPDATED; omitted booleans keep their value", async () => {
    const r = await createRecipient(ctx.app, { consentToBeNamed: true });
    const res = await patch(r.id, { name: "Tunde O." });
    expect(res.json()).toMatchObject({ name: "Tunde O.", consentToBeNamed: true });
    const ev = await ctx.prisma.auditEvent.findFirst({ where: { action: "RECIPIENT_UPDATED", refId: String(r.id) } });
    expect(JSON.parse(ev!.data)).toEqual({ changes: { name: { old: "Tunde", new: "Tunde O." } } });
  });

  it("an empty patch is 400", async () => {
    const r = await createRecipient(ctx.app);
    expect((await patch(r.id, {})).statusCode).toBe(400);
  });
});

describe("recipients: guarded changes", () => {
  async function withObligation(status: string) {
    const r = await createRecipient(ctx.app);
    await ctx.prisma.obligation.create({
      data: {
        recipientId: r.id,
        token: "cNGN",
        amountLocal: "1000000",
        dueAt: new Date(NOW.getTime() + 86_400_000),
        kind: "INVOICE",
        maxUsdt: "1000000",
        status,
      },
    });
    return r;
  }

  it.each(["APPROVED", "EXECUTING"])("address change refused (409) while an obligation is %s", async (status) => {
    const r = await withObligation(status);
    const res = await patch(r.id, { address: OTHER });
    expect(res.statusCode).toBe(409);
    expect(await ctx.prisma.auditEvent.count({ where: { action: "RECIPIENT_ADDRESS_CHANGED", refId: String(r.id) } })).toBe(0);
  });

  it("address change allowed while only SCHEDULED obligations exist", async () => {
    const r = await withObligation("SCHEDULED");
    expect((await patch(r.id, { address: OTHER })).statusCode).toBe(200);
  });

  it("token change refused while an open obligation exists", async () => {
    const r = await withObligation("SCHEDULED");
    expect((await patch(r.id, { token: "wBRL" })).statusCode).toBe(409);
  });

  it("delete: 204 when unused (audited), 409 when an obligation references it", async () => {
    const unused = await createRecipient(ctx.app);
    expect((await ctx.app.inject({ method: "DELETE", url: `/api/v1/recipients/${unused.id}`, headers: AUTH })).statusCode).toBe(204);
    expect(await ctx.prisma.auditEvent.count({ where: { action: "RECIPIENT_DELETED", refId: String(unused.id) } })).toBe(1);

    const used = await withObligation("CANCELLED");
    expect((await ctx.app.inject({ method: "DELETE", url: `/api/v1/recipients/${used.id}`, headers: AUTH })).statusCode).toBe(409);
  });
});
