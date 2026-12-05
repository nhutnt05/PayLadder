import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadServerEnv, ServerEnvError } from "../src/env.js";
import { isLoopbackHost } from "../src/localAccess.js";
import { ADMIN_PASSWORD, makeApp, type TestCtx } from "./helpers.js";

const LOCAL = { "x-payladder-local": "1", host: "127.0.0.1:8787", origin: "http://localhost:3000" };

describe("local console mode (no sign-in on this machine)", () => {
  let ctx: TestCtx;
  beforeAll(async () => (ctx = await makeApp({ localOpen: true })));
  afterAll(() => ctx.close());

  const get = (headers: Record<string, string>, remoteAddress = "127.0.0.1") =>
    ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers, remoteAddress });

  it("GET /auth/mode is public and says the console is open", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/auth/mode" });
    expect(res.json()).toEqual({ localOpen: true, wallet: false });
  });

  it("the console's own request gets in without signing in", async () => {
    expect((await get(LOCAL)).statusCode).toBe(200);
    const { origin: _o, ...noOrigin } = LOCAL; // same-origin GETs may carry no Origin
    expect((await get(noOrigin)).statusCode).toBe(200);
    expect((await get({ ...LOCAL, host: "localhost:8787" })).statusCode).toBe(200);
  });

  it("writes work too (approve, settings) from the console", async () => {
    const s = (await get(LOCAL)).json();
    const res = await ctx.app.inject({
      method: "PUT",
      url: "/api/v1/settings",
      headers: { ...LOCAL, "content-type": "application/json" },
      payload: { mode: "APPROVE", leadTimeMin: s.leadTimeMin, safetyMarginMin: s.safetyMarginMin, maxDeviationBps: s.maxDeviationBps, perPayoutMaxUsdt: s.perPayoutMaxUsdtDecimal, approveToleranceBps: s.approveToleranceBps },
    });
    expect(res.statusCode).toBe(200);
  });

  it("refuses a request without the custom header (e.g. a plain form post from any website)", async () => {
    const { "x-payladder-local": _h, ...rest } = LOCAL;
    expect((await get(rest)).statusCode).toBe(401);
    const tick = await ctx.app.inject({ method: "POST", url: "/api/v1/engine/tick", headers: { host: "127.0.0.1:8787", origin: "https://evil.example" } });
    expect(tick.statusCode).toBe(401);
  });

  it("accepts the console from 127.0.0.1 as well as localhost (same loopback origin)", async () => {
    expect((await get({ ...LOCAL, origin: "http://127.0.0.1:3000" })).statusCode).toBe(200);
  });

  it("refuses another website's origin even with the header", async () => {
    expect((await get({ ...LOCAL, origin: "https://evil.example" })).statusCode).toBe(401);
    expect((await get({ ...LOCAL, origin: "http://localhost:3001" })).statusCode).toBe(401);
  });

  it("refuses DNS rebinding (a non-loopback Host) and non-loopback peers", async () => {
    expect((await get({ ...LOCAL, host: "evil.example:8787" })).statusCode).toBe(401);
    expect((await get(LOCAL, "192.168.1.20")).statusCode).toBe(401);
  });

  it("CORS preflight allows the header only for the console's origin", async () => {
    const pre = (origin: string) =>
      ctx.app.inject({
        method: "OPTIONS",
        url: "/api/v1/engine/tick",
        headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "x-payladder-local" },
      });
    const ok = await pre("http://localhost:3000");
    expect(String(ok.headers["access-control-allow-headers"])).toMatch(/x-payladder-local/);
    expect(ok.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    const evil = await pre("https://evil.example");
    expect(evil.headers["access-control-allow-origin"]).not.toBe("https://evil.example");
  });
});

describe("local console mode is off unless asked", () => {
  let ctx: TestCtx;
  beforeAll(async () => (ctx = await makeApp()));
  afterAll(() => ctx.close());
  it("the local header alone does not open the API", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: LOCAL });
    expect(res.statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/auth/mode" })).json()).toEqual({ localOpen: false, wallet: false });
  });
});

describe("env: when the console may open without sign-in", () => {
  it("loopback host (default) -> open; REQUIRE_SIGN_IN=true -> closed", () => {
    expect(loadServerEnv({ ADMIN_PASSWORD }).localOpen).toBe(true);
    expect(loadServerEnv({ ADMIN_PASSWORD, SERVER_HOST: "localhost" }).localOpen).toBe(true);
    expect(loadServerEnv({ ADMIN_PASSWORD, REQUIRE_SIGN_IN: "true" }).localOpen).toBe(false);
  });
  it("an exposed host refuses to start without OWNER_ADDRESSES, and is never open", () => {
    expect(() => loadServerEnv({ ADMIN_PASSWORD, SERVER_HOST: "0.0.0.0" })).toThrow(ServerEnvError);
    const e = loadServerEnv({ ADMIN_PASSWORD, SERVER_HOST: "0.0.0.0", OWNER_ADDRESSES: "0x52908400098527886E0F7030069857D2E4169EE7" });
    expect(e.localOpen).toBe(false);
  });
  it("isLoopbackHost", () => {
    expect(["127.0.0.1", "localhost", "::1", " LOCALHOST "].map(isLoopbackHost)).toEqual([true, true, true, true]);
    expect(["0.0.0.0", "192.168.1.2", "example.com"].map(isLoopbackHost)).toEqual([false, false, false]);
  });
});
