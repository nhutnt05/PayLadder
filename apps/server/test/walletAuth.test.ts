import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { loadServerEnv, ServerEnvError } from "../src/env.js";
import { bearerToken, CHALLENGE_TTL_MS, parseOwners, SESSION_TTL_MS, WalletAuth, type WalletAuthError } from "../src/walletAuth.js";
import { ADMIN_PASSWORD, AUTH, makeApp, type TestCtx } from "./helpers.js";

// Throwaway keys generated per run: never a real wallet.
const owner = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const T0 = new Date("2026-12-05T09:00:00Z");

function clock() {
  let t = T0.getTime();
  return { now: () => new Date(t), advance: (ms: number) => (t += ms) };
}
const make = (c = clock()) => ({ c, auth: new WalletAuth({ owners: [owner.address], webOrigin: "http://localhost:3000", now: c.now }) });
const code = async (p: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (e) {
    return (e as WalletAuthError).code;
  }
  return "no error";
};

describe("WalletAuth (SIWE owner sign-in)", () => {
  it("writes an EIP-4361 message bound to the console's domain, Celo mainnet and a fresh nonce", () => {
    const { auth } = make();
    const ch = auth.challenge(owner.address.toLowerCase());
    expect(ch.message.split("\n")[0]).toBe("localhost:3000 wants you to sign in with your Ethereum account:");
    expect(ch.message).toContain(owner.address); // checksummed
    expect(ch.message).toContain("URI: http://localhost:3000");
    expect(ch.message).toContain("Chain ID: 42220");
    expect(ch.message).toContain(`Nonce: ${ch.nonce}`);
    expect(ch.message).toContain("not a transaction and costs no gas");
    expect(auth.challenge(owner.address).nonce).not.toBe(ch.nonce);
  });

  it("refuses wallets that are not owners, junk addresses, and an empty allowlist", async () => {
    const { auth } = make();
    expect(await code(() => auth.challenge(stranger.address))).toBe("not_owner");
    expect(await code(() => auth.challenge("0x1234"))).toBe("invalid_address");
    const off = new WalletAuth({ owners: [], webOrigin: "http://localhost:3000" });
    expect(off.enabled).toBe(false);
    expect(await code(() => off.challenge(owner.address))).toBe("not_configured");
  });

  it("the owner's signature opens a 12 h session; the nonce cannot be replayed", async () => {
    const { auth, c } = make();
    const ch = auth.challenge(owner.address);
    const signature = await owner.signMessage({ message: ch.message });
    const s = await auth.verify(ch.nonce, signature);
    expect(s.address).toBe(owner.address);
    expect(s.token).toMatch(/^[0-9a-f]{64}$/);
    expect(auth.session(s.token)?.address).toBe(owner.address);
    expect(await code(auth.verify(ch.nonce, signature))).toBe("unknown_challenge");
    c.advance(SESSION_TTL_MS + 1);
    expect(auth.session(s.token)).toBeNull();
  });

  it("a signature from another key, or over another message, is refused and burns the nonce", async () => {
    const { auth } = make();
    const ch = auth.challenge(owner.address);
    expect(await code(auth.verify(ch.nonce, await stranger.signMessage({ message: ch.message })))).toBe("bad_signature");
    expect(await code(auth.verify(ch.nonce, await owner.signMessage({ message: ch.message })))).toBe("unknown_challenge");
    const ch2 = auth.challenge(owner.address);
    expect(await code(auth.verify(ch2.nonce, await owner.signMessage({ message: "something else" })))).toBe("bad_signature");
    const ch3 = auth.challenge(owner.address);
    expect(await code(auth.verify(ch3.nonce, "0xnot-hex"))).toBe("bad_signature");
  });

  it("a challenge older than 5 minutes is refused", async () => {
    const { auth, c } = make();
    const ch = auth.challenge(owner.address);
    const signature = await owner.signMessage({ message: ch.message });
    c.advance(CHALLENGE_TTL_MS + 1);
    expect(await code(auth.verify(ch.nonce, signature))).toBe("expired_challenge");
  });

  it("sign-out ends the session", async () => {
    const { auth } = make();
    const ch = auth.challenge(owner.address);
    const s = await auth.verify(ch.nonce, await owner.signMessage({ message: ch.message }));
    auth.signOut(s.token);
    expect(auth.session(s.token)).toBeNull();
  });

  it("parses OWNER_ADDRESSES and bearer headers strictly", () => {
    expect(parseOwners(` ${owner.address.toLowerCase()} , ${owner.address},`)).toEqual([owner.address]);
    expect(parseOwners(undefined)).toEqual([]);
    expect(() => parseOwners("0xnope")).toThrow(/not an address/);
    expect(bearerToken(`Bearer ${"a".repeat(64)}`)).toBe("a".repeat(64));
    expect(bearerToken("Bearer short")).toBeUndefined();
    expect(bearerToken(undefined)).toBeUndefined();
  });

  it("a malformed OWNER_ADDRESSES stops the server at startup", () => {
    expect(() => loadServerEnv({ ADMIN_PASSWORD, OWNER_ADDRESSES: "0xbad" })).toThrow(ServerEnvError);
    expect(loadServerEnv({ ADMIN_PASSWORD, OWNER_ADDRESSES: owner.address }).ownerAddresses).toEqual([owner.address]);
  });
});

describe("wallet sign-in over HTTP", () => {
  let ctx: TestCtx;
  beforeAll(async () => (ctx = await makeApp({ ownerAddresses: [owner.address] })));
  afterAll(() => ctx.close());

  async function signIn() {
    const ch = await ctx.app.inject({ method: "POST", url: "/api/v1/auth/challenge", payload: { address: owner.address } });
    expect(ch.statusCode).toBe(200);
    const { nonce, message } = ch.json();
    const v = await ctx.app.inject({ method: "POST", url: "/api/v1/auth/verify", payload: { nonce, signature: await owner.signMessage({ message }) } });
    expect(v.statusCode).toBe(200);
    return v.json() as { token: string; address: string };
  }

  it("challenge -> sign -> verify gives a bearer token that opens the API, and is audited", async () => {
    const { token, address } = await signIn();
    expect(address).toBe(owner.address);
    const res = await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(200);
    const me = await ctx.app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { authorization: `Bearer ${token}` } });
    expect(me.json().address).toBe(owner.address);
    const ev = await ctx.prisma.auditEvent.findFirst({ where: { action: "OWNER_SIGNED_IN" }, orderBy: { id: "desc" } });
    expect(JSON.parse(ev!.data)).toEqual({ address: owner.address, method: "siwe" });
    expect(ev!.data).not.toContain(token);
  });

  it("an action taken by a signed-in wallet records that wallet in the audit log; scripts do not", async () => {
    const { token } = await signIn();
    const body = { name: "Audit by test", country: "VN", address: stranger.address, token: "USDT", external: false };
    const r = await ctx.app.inject({ method: "POST", url: "/api/v1/recipients", headers: { authorization: `Bearer ${token}` }, payload: body });
    expect(r.statusCode).toBe(201);
    const ev = await ctx.prisma.auditEvent.findFirst({ where: { action: "RECIPIENT_CREATED" }, orderBy: { id: "desc" } });
    expect(JSON.parse(ev!.data).by).toBe(owner.address);
    const r2 = await ctx.app.inject({ method: "POST", url: "/api/v1/recipients", headers: AUTH, payload: { ...body, name: "Audit by script" } });
    expect(r2.statusCode).toBe(201);
    const ev2 = await ctx.prisma.auditEvent.findFirst({ where: { action: "RECIPIENT_CREATED" }, orderBy: { id: "desc" } });
    expect(JSON.parse(ev2!.data).by).toBeUndefined();
  });

  it("a made-up token is 401, and logout ends a real one", async () => {
    const fake = await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: { authorization: `Bearer ${"f".repeat(64)}` } });
    expect(fake.statusCode).toBe(401);
    const { token } = await signIn();
    const out = await ctx.app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { authorization: `Bearer ${token}` } });
    expect(out.statusCode).toBe(204);
    const after = await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: { authorization: `Bearer ${token}` } });
    expect(after.statusCode).toBe(401);
  });

  it("a non-owner gets 403 at the challenge; the password header still works for scripts", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/v1/auth/challenge", payload: { address: stranger.address } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("not_owner");
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/settings", headers: AUTH })).statusCode).toBe(200);
  });

  it("only POST is public on the sign-in paths; CORS lets the console send Authorization", async () => {
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/auth/challenge" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: "/api/v1/auth/me" })).statusCode).toBe(401);
    const pre = await ctx.app.inject({
      method: "OPTIONS",
      url: "/api/v1/settings",
      headers: { origin: "http://localhost:3000", "access-control-request-method": "GET", "access-control-request-headers": "authorization" },
    });
    expect(String(pre.headers["access-control-allow-headers"])).toMatch(/authorization/);
  });
});

describe("wallet sign-in not configured", () => {
  let ctx: TestCtx;
  beforeAll(async () => (ctx = await makeApp()));
  afterAll(() => ctx.close());
  it("challenge says how to turn it on (503)", async () => {
    const res = await ctx.app.inject({ method: "POST", url: "/api/v1/auth/challenge", payload: { address: owner.address } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.message).toMatch(/OWNER_ADDRESSES/);
  });
});
