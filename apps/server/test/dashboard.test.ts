// Routes behind the web dashboard (D2-C1): /status, /approvals, /engine/tick, audit filters, and the
// full APPROVE flow over HTTP with the in-memory fake engine (ENGINE_MODE=fake).
import { loadSafetyFlags } from "@payladder/chain";
import type { PrismaClient } from "@prisma/client";
import { afterEach, describe, expect, it } from "vitest";
import { createFakeEngine } from "../src/engine/fakes.js";
import type { EngineHandle } from "../src/engine/handle.js";
import { Scheduler } from "../src/engine/scheduler.js";
import { AUTH, createRecipient, makeApp, NOW, type TestCtx } from "./helpers.js";

let ctx: TestCtx | undefined;
afterEach(async () => ctx?.close());

const fake = (armed: boolean) => (prisma: PrismaClient): EngineHandle => {
  const f = createFakeEngine({ prisma, armed, now: () => NOW });
  return { kind: "fake", scheduler: new Scheduler(f.executor, prisma, { now: () => NOW }), wallet: f.wallet, chain: f.chain, flags: () => f.flags };
};

async function call(method: "GET" | "POST", url: string, payload?: unknown) {
  const res = await ctx!.app.inject({ method, url: `/api/v1${url}`, headers: AUTH, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: res.statusCode, body: res.json() as any };
}

async function obligation(maxUsdt = "20") {
  const r = await createRecipient(ctx!.app);
  const { status, body } = await call("POST", "/obligations", {
    recipientId: r.id,
    token: "cNGN",
    amountLocal: "25000",
    dueAt: new Date(NOW.getTime() + 3 * 3600_000).toISOString(),
    kind: "INVOICE",
    maxUsdt,
  });
  expect(status).toBe(201);
  return body.id as number;
}

describe("engine off", () => {
  it("status still answers, with the reason; tick is refused", async () => {
    ctx = await makeApp({ engine: () => ({ kind: "off", disabledReason: "Session file not found", flags: () => loadSafetyFlags({}) }) });
    const id = await obligation();
    const s = await call("GET", "/status");
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({
      mode: "APPROVE",
      engine: { kind: "off", disabledReason: "Session file not found", dryRun: true },
      wallet: { address: null, usdtBalance: null },
      runway: { days: null, outflow30dUsdt: "20000000" },
      session: null,
    });
    expect(s.body.nextConversions[0]).toMatchObject({
      id,
      token: "cNGN",
      decimals: 6,
      amountLocal: "25000000000",
      dueAt: "2026-12-02T12:00:00.000Z",
      opensAt: "2026-12-01T12:00:00.000Z",
      closesAt: "2026-12-02T10:00:00.000Z",
    });
    expect(s.body.tokens).toContainEqual({ symbol: "IDRX", address: expect.any(String), decimals: 2 });
    expect((await call("POST", "/engine/tick")).status).toBe(409);
  });

  it("status needs the admin password", async () => {
    ctx = await makeApp();
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/status" })).statusCode).toBe(401);
  });
});

describe("APPROVE flow over HTTP with the fake engine", () => {
  it("tick -> approvals shows the preview -> approve -> tick -> PAID, visible in status and audit", async () => {
    ctx = await makeApp({ engine: fake(true) });
    const id = await obligation();

    await call("POST", "/engine/tick");
    const ap = await call("GET", "/approvals");
    expect(ap.body.items).toHaveLength(1);
    const item = ap.body.items[0];
    expect(item).toMatchObject({ id, token: "cNGN", decimals: 6, amountLocal: "25000000000", maxUsdt: "20000000" });
    expect(item.preview.buyAmount).toBe("25000000000");
    expect(BigInt(item.preview.takerPays)).toBeGreaterThan(16_000_000n);
    expect(BigInt(item.preview.feeAmount)).toBeGreaterThan(0n);
    expect(BigInt(item.suggestedMaxUsdt)).toBeGreaterThan(BigInt(item.preview.takerPays));
    // all-in rate: a little under 1500 cNGN per USD₮ because the fee is inside takerPays
    expect(BigInt(item.preview.rateWad) / 10n ** 18n).toBe(1495n);

    const ok = await call("POST", `/obligations/${id}/approve`, { approvedMaxUsdt: "18" });
    expect(ok.body).toMatchObject({ status: "APPROVED", approvedMaxUsdt: "18000000" });
    expect((await call("GET", "/approvals")).body.items).toHaveLength(0);

    const tick = await call("POST", "/engine/tick");
    expect(tick.body.steps).toContainEqual({ id, action: "EXECUTE", result: "paid" });

    const s = await call("GET", "/status");
    expect(s.body.engine).toMatchObject({ kind: "fake", dryRun: false });
    expect(BigInt(s.body.wallet.usdtBalance)).toBeLessThan(100_000_000n);
    expect(s.body.runway.days).toBeNull(); // nothing open any more
    const usdtCap = s.body.session.caps.find((c: any) => c.symbol === "USDT");
    expect(usdtCap).toMatchObject({ limit: "40000000", period: "day", decimals: 6 });
    expect(BigInt(usdtCap.spent)).toBeGreaterThan(0n);
    expect(BigInt(usdtCap.remaining)).toBe(40_000_000n - BigInt(usdtCap.spent));
    expect(usdtCap.spentSource).toBe("session");
    expect(s.body.recentPayouts).toHaveLength(1);
    expect(s.body.recentPayouts[0]).toMatchObject({
      obligationId: id,
      recipient: "Tunde",
      token: "cNGN",
      decimals: 6,
      amountLocal: "25000000000",
      status: "PAID",
      dryRun: false,
      tagVerified: true,
      celoscanUrl: expect.stringMatching(/^https:\/\/celoscan\.io\/tx\/0x/),
    });
    expect(BigInt(s.body.recentPayouts[0].takerPays)).toBeGreaterThan(16_000_000n);

    const audit = await call("GET", `/audit?refType=Obligation&refId=${id}`);
    const actions = audit.body.items.map((a: any) => a.action);
    expect(actions).toEqual(["PAID", "EXECUTION_LOCKED", "OBLIGATION_APPROVED", "PREVIEW", "OBLIGATION_CREATED"]);
    expect(audit.body.items[0]).toMatchObject({ dryRun: false, data: { tagVerified: true } });
  });

  it("fake dry run ends SKIPPED_DRY_RUN", async () => {
    ctx = await makeApp({ engine: fake(false) });
    const id = await obligation();
    await call("POST", "/engine/tick");
    await call("POST", `/obligations/${id}/approve`, {});
    await call("POST", "/engine/tick");
    expect((await call("GET", `/obligations/${id}`)).body.status).toBe("SKIPPED_DRY_RUN");
    expect((await call("GET", "/status")).body.engine.dryRun).toBe(true);
  });
});

describe("caps when the wallet cannot report spending (real session, Q-ALT-13)", () => {
  it("daily caps fall back to today's live PAID audit entries, marked audit-log", async () => {
    const blind = (prisma: PrismaClient): EngineHandle => {
      const f = createFakeEngine({ prisma, armed: true, now: () => NOW });
      const wallet = Object.assign(Object.create(f.wallet), {
        status: async () => {
          const st = await f.wallet.status();
          return { ...st, caps: st.caps.map((c) => ({ ...c, spentThisPeriod: undefined })), unknown: ["caps.spentThisPeriod"] };
        },
      });
      return { kind: "fake", scheduler: new Scheduler(f.executor, prisma, { now: () => NOW }), wallet, chain: f.chain, flags: () => f.flags };
    };
    ctx = await makeApp({ engine: blind });
    const id = await obligation();
    await call("POST", "/engine/tick");
    await call("POST", `/obligations/${id}/approve`, {});
    await call("POST", "/engine/tick");
    const paid = (await call("GET", `/audit?refType=Obligation&refId=${id}`)).body.items.find((a: any) => a.action === "PAID");
    // A dry-run PAID-looking row must never count.
    await ctx.prisma.auditEvent.create({ data: { actor: "agent", action: "PAID", data: JSON.stringify({ takerPays: "999000000", token: "cNGN", buyAmount: "1" }), dryRun: true } });

    const caps = (await call("GET", "/status")).body.session.caps;
    const usdt = caps.find((c: any) => c.symbol === "USDT");
    const cngn = caps.find((c: any) => c.symbol === "cNGN");
    expect(usdt).toMatchObject({ spentSource: "audit-log", spent: paid.data.takerPays });
    expect(BigInt(usdt.remaining)).toBe(40_000_000n - BigInt(paid.data.takerPays));
    expect(cngn).toMatchObject({ spentSource: "audit-log", spent: "25000000000" });
  });
});

describe("alerts for the owner (D4-C1)", () => {
  it("session errors of the last 24 h are listed newest first, older ones and other actions are not", async () => {
    ctx = await makeApp({ engine: fake(true) });
    const old = new Date(NOW.getTime() - 25 * 3600_000);
    await ctx.prisma.auditEvent.create({ data: { actor: "agent", action: "SESSION_LIMIT", data: "{}", ts: old } });
    await ctx.prisma.auditEvent.create({ data: { actor: "agent", action: "PAID", data: "{}", ts: NOW } });
    await ctx.prisma.auditEvent.create({ data: { actor: "agent", action: "SESSION_LIMIT", refType: "Obligation", refId: "3", data: JSON.stringify({ error: "cap", password: "x" }), ts: NOW } });
    await ctx.prisma.auditEvent.create({ data: { actor: "agent", action: "MODE_FORCED_APPROVE", refType: "Settings", refId: "1", data: "{}", ts: NOW } });
    const alerts = (await call("GET", "/status")).body.alerts;
    expect(alerts.map((a: any) => a.action)).toEqual(["MODE_FORCED_APPROVE", "SESSION_LIMIT"]);
    expect(alerts[1]).toMatchObject({ refId: "3", data: { error: "cap", password: "[REDACTED]" } });
  });

  it("a repeated alert cannot push an earlier critical one out: newest per (action, subject) (D5-B1)", async () => {
    ctx = await makeApp({ engine: fake(true) });
    const at = (minAgo: number) => new Date(NOW.getTime() - minAgo * 60_000);
    await ctx.prisma.auditEvent.create({ data: { actor: "agent", action: "CRITICAL_UNTAGGED", refType: "Obligation", refId: "5", data: "{}", txHash: "0xabc", ts: at(120) } });
    // The cap is hit and the owner-approved obligation #3 is retried every minute: one SESSION_LIMIT each time.
    for (let i = 25; i >= 1; i--) {
      await ctx.prisma.auditEvent.create({ data: { actor: "agent", action: "SESSION_LIMIT", refType: "Obligation", refId: "3", data: JSON.stringify({ error: `try ${i}` }), ts: at(i) } });
    }
    const alerts = (await call("GET", "/status")).body.alerts;
    expect(alerts.map((a: any) => `${a.action}#${a.refId}`)).toEqual(["SESSION_LIMIT#3", "CRITICAL_UNTAGGED#5"]);
    expect(alerts[0].data).toEqual({ error: "try 1" }); // the newest refusal
  });

  it("held / short-of-USD₮ alerts disappear once the obligation leaves APPROVED (D5-B1)", async () => {
    ctx = await makeApp({ engine: fake(true) });
    const r = await createRecipient(ctx.app);
    const mk = (status: string) =>
      ctx!.prisma.obligation.create({
        data: { recipientId: r.id, token: "cNGN", amountLocal: "25000", dueAt: NOW, kind: "INVOICE", maxUsdt: "20000000", status },
      });
    const waiting = await mk("APPROVED");
    const rejected = await mk("CANCELLED");
    const paid = await mk("PAID");
    for (const [action, o] of [["AUTO_APPROVAL_HELD", waiting], ["AUTO_APPROVAL_HELD", rejected], ["FIRM_INSUFFICIENT_FUNDS", paid], ["FIRM_INSUFFICIENT_FUNDS", waiting]] as const) {
      await ctx.prisma.auditEvent.create({ data: { actor: "agent", action, refType: "Obligation", refId: String(o.id), data: "{}", ts: NOW } });
    }
    await ctx.prisma.auditEvent.create({ data: { actor: "agent", action: "SESSION_LIMIT", refType: "Obligation", refId: String(paid.id), data: "{}", ts: NOW } });
    const alerts = (await call("GET", "/status")).body.alerts.map((a: any) => `${a.action}#${a.refId}`);
    expect(alerts).toEqual([`SESSION_LIMIT#${paid.id}`, `FIRM_INSUFFICIENT_FUNDS#${waiting.id}`, `AUTO_APPROVAL_HELD#${waiting.id}`]);
  });
});
