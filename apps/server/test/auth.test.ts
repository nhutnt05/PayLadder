import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { passwordMatches } from "../src/auth.js";
import { loadServerEnv, ServerEnvError } from "../src/env.js";
import { ADMIN_PASSWORD, AUTH, makeApp, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => (ctx = await makeApp()));
afterAll(() => ctx.close());

describe("auth", () => {
  it("GET /health needs no password", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it.each([
    ["GET", "/api/v1/recipients"],
    ["POST", "/api/v1/recipients"],
    ["GET", "/api/v1/obligations"],
    ["GET", "/api/v1/audit"],
    ["GET", "/api/v1/audit/export"],
    ["GET", "/api/v1/settings"],
    ["PUT", "/api/v1/settings"],
    ["GET", "/health/../api/v1/settings"],
    ["GET", "/nope"],
  ] as const)("%s %s without the header is 401", async (method, url) => {
    const res = await ctx.app.inject({ method, url });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("unauthorized");
  });

  it.each(["wrong", "", ADMIN_PASSWORD.toUpperCase(), `${ADMIN_PASSWORD} `, ADMIN_PASSWORD.slice(0, -1)])(
    "wrong password %j is 401",
    async (pw) => {
      const res = await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: { "x-admin-password": pw } });
      expect(res.statusCode).toBe(401);
    },
  );

  it("the right password passes", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: AUTH });
    expect(res.statusCode).toBe(200);
  });

  it("a 401 body never echoes the password", async () => {
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: { "x-admin-password": "guess-123456" } });
    expect(res.body).not.toContain("guess-123456");
    expect(res.body).not.toContain(ADMIN_PASSWORD);
  });

  it("CORS preflight from the web origin is answered without the password", async () => {
    const res = await ctx.app.inject({
      method: "OPTIONS",
      url: "/api/v1/recipients",
      headers: { origin: "http://localhost:3000", "access-control-request-method": "POST" },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
  });
});

describe("passwordMatches", () => {
  it.each([
    ["abc", "abc", true],
    ["abc", "abd", false],
    ["abc", "abcd", false],
    [undefined, "abc", false],
    [["abc"], "abc", false],
    ["", "", false],
  ])("%j vs %j -> %s", (given, expected, ok) => expect(passwordMatches(given, expected)).toBe(ok));
});

describe("loadServerEnv", () => {
  it("defaults to loopback, port 8787", () => {
    const e = loadServerEnv({ ADMIN_PASSWORD: "x".repeat(12) });
    expect(e).toMatchObject({ host: "127.0.0.1", port: 8787, webOrigin: "http://localhost:3000", extraSecrets: [] });
  });

  it("takes the host's PORT when SERVER_PORT is not set", () => {
    expect(loadServerEnv({ ADMIN_PASSWORD: "x".repeat(12), PORT: "10000" }).port).toBe(10000);
    expect(loadServerEnv({ ADMIN_PASSWORD: "x".repeat(12), PORT: "10000", SERVER_PORT: "9000" }).port).toBe(9000);
  });

  it("refuses a missing or short ADMIN_PASSWORD without printing it", () => {
    expect(() => loadServerEnv({})).toThrow(ServerEnvError);
    try {
      loadServerEnv({ ADMIN_PASSWORD: "short-pw" });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toContain("ADMIN_PASSWORD");
      expect((e as Error).message).not.toContain("short-pw");
    }
  });

  it("collects TEXTILE_API_KEY as a secret to scrub", () => {
    expect(loadServerEnv({ ADMIN_PASSWORD: "x".repeat(12), TEXTILE_API_KEY: "k".repeat(20) }).extraSecrets).toEqual(["k".repeat(20)]);
  });
});
