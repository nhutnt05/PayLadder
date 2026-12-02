import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendAudit, redact, REDACTED } from "../src/audit.js";
import { ADMIN_PASSWORD, AUTH, makeApp, TEXTILE_KEY, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => (ctx = await makeApp()));
afterAll(() => ctx.close());

describe("audit is append-only", () => {
  it("no PUT, PATCH or DELETE route is registered under /audit", () => {
    const auditRoutes = ctx.app.routeTable.filter((r) => r.url.startsWith("/api/v1/audit"));
    expect(auditRoutes.length).toBeGreaterThan(0); // the table really holds the routes
    expect(auditRoutes.filter((r) => ["PUT", "PATCH", "DELETE", "POST"].includes(r.method))).toEqual([]);
  });

  it.each(["PUT", "PATCH", "DELETE", "POST"] as const)("%s /api/v1/audit/1 is 404", async (method) => {
    const res = await ctx.app.inject({ method, url: "/api/v1/audit/1", headers: AUTH, payload: {} });
    expect(res.statusCode).toBe(404);
  });

  it("the database refuses UPDATE and DELETE on AuditEvent (triggers)", async () => {
    const ev = await appendAudit(ctx.prisma, { actor: "system", action: "TEST" });
    const before = await ctx.prisma.auditEvent.count();
    // Prisma 6 reports RAISE(ABORT) from a trigger under a misleading "foreign key" message, so the
    // assertion is on the refusal and the unchanged rows, not the text.
    await expect(ctx.prisma.auditEvent.update({ where: { id: ev.id }, data: { action: "EDITED" } })).rejects.toThrow();
    await expect(ctx.prisma.auditEvent.delete({ where: { id: ev.id } })).rejects.toThrow();
    await expect(ctx.prisma.$executeRawUnsafe(`DELETE FROM "AuditEvent"`)).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.$executeRawUnsafe(`UPDATE "AuditEvent" SET "action" = 'X'`)).rejects.toThrow(/append-only/);
    expect((await ctx.prisma.auditEvent.findUniqueOrThrow({ where: { id: ev.id } })).action).toBe("TEST");
    expect(await ctx.prisma.auditEvent.count()).toBe(before);
  });

  it("appendAudit stores bigint as strings and defaults dryRun to true", async () => {
    const ev = await appendAudit(ctx.prisma, { actor: "agent", action: "PREVIEW", refType: "Obligation", refId: 7, data: { takerPays: 18_500_000n } });
    expect(ev).toMatchObject({ refId: "7", dryRun: true });
    expect(JSON.parse(ev.data)).toEqual({ takerPays: "18500000" });
  });
});

describe("GET /audit pagination", () => {
  it("newest first, cursor via nextBefore, ends with null", async () => {
    for (let i = 0; i < 5; i++) await appendAudit(ctx.prisma, { actor: "system", action: `PAGE_${i}` });
    const total = await ctx.prisma.auditEvent.count();
    const seen: number[] = [];
    let before: number | null | undefined;
    do {
      const url = `/api/v1/audit?limit=2${before ? `&before=${before}` : ""}`;
      const page = (await ctx.app.inject({ method: "GET", url, headers: AUTH })).json();
      expect(page.items.length).toBeLessThanOrEqual(2);
      seen.push(...page.items.map((e: { id: number }) => e.id));
      before = page.nextBefore;
    } while (before);
    expect(seen).toHaveLength(total);
    expect([...seen].sort((a, b) => b - a)).toEqual(seen);
  });

  it.each(["limit=0", "limit=201", "before=-1", "limit=abc"])("bad query %s -> 400", async (q) => {
    expect((await ctx.app.inject({ method: "GET", url: `/api/v1/audit?${q}`, headers: AUTH })).statusCode).toBe(400);
  });
});

describe("export redaction", () => {
  it("strips claimTokens, credential fields and known secret values; keeps the rest", async () => {
    await appendAudit(ctx.prisma, {
      actor: "agent",
      action: "FIRM_QUOTE",
      refType: "Obligation",
      refId: 1,
      txHash: `0x${"ab".repeat(32)}`,
      data: {
        rfqId: "rfq_123",
        claimToken: "rfqc_supersecret_claim",
        quote: { takerPays: "18500000", nested: [{ claim_token: "rfqc_other" }] },
        headers: { "X-Rfq-Claim": "rfqc_header", Authorization: `Bearer ${TEXTILE_KEY}` },
        note: `config dump: key=${TEXTILE_KEY} pw=${ADMIN_PASSWORD}`,
        privateKey: `0x${"11".repeat(32)}`,
      },
    });
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/audit/export", headers: AUTH });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="payladder-audit-.*\.json"$/);

    const body = res.body;
    for (const secret of ["rfqc_supersecret_claim", "rfqc_other", "rfqc_header", TEXTILE_KEY, ADMIN_PASSWORD, "11".repeat(32)]) {
      expect(body).not.toContain(secret);
    }
    const ev = res.json().events.find((e: { action: string }) => e.action === "FIRM_QUOTE");
    expect(ev.data).toMatchObject({
      rfqId: "rfq_123",
      claimToken: REDACTED,
      quote: { takerPays: "18500000", nested: [{ claim_token: REDACTED }] },
      headers: { "X-Rfq-Claim": REDACTED, Authorization: REDACTED },
      privateKey: REDACTED,
    });
    expect(ev.data.note).toBe(`config dump: key=${REDACTED} pw=${REDACTED}`);
    expect(ev.txHash).toBe(`0x${"ab".repeat(32)}`); // a tx hash is not a secret
    expect(res.json().count).toBe(res.json().events.length);
  });

  it("the list view is redacted too", async () => {
    await appendAudit(ctx.prisma, { actor: "agent", action: "LIST_VIEW", data: { claimToken: "rfqc_list" } });
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/audit?limit=1", headers: AUTH });
    expect(res.body).not.toContain("rfqc_list");
  });

  it("redact ignores very short secrets (would mangle ordinary text)", () => {
    expect(redact({ a: "abc def" }, ["abc"])).toEqual({ a: "abc def" });
  });
});
