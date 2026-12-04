// Pre-flight for one live payout (D3). Read-only: signs and sends nothing (the relay quote only prices
// a no-op call). Exit code 1 if any check fails.
//   pnpm tsx scripts/preflight.ts <obligationId>
// Reads the repo-root .env, the server database (DATABASE_URL or apps/server/prisma/dev.db), the agent
// session in .session/, a fresh Textile preview, and Celo balances.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createAltanaSessionWallet, type SessionWallet } from "@payladder/altana";
import { createNetworkPublicClient, loadChainEnv, loadSafetyFlags, TOKENS, type TokenSymbol } from "@payladder/chain";
import { createPrisma } from "@payladder/server";
import { TextileFxProvider, TICKER_FOR_LOCAL } from "@payladder/textile";
import { encodeFunctionData, erc20Abi, type Address } from "viem";
import { MAINNET_DEFAULT_REACTOR } from "./owner/policy.mainnet.js";
import { addressForReading, evaluatePreflight, exitCode, type PreflightFacts, type Verdict } from "./preflight/checks.js";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
if (existsSync(`${repoRoot}.env`)) process.loadEnvFile(`${repoRoot}.env`);

const idArg = process.argv[2];
if (!idArg || !/^[1-9][0-9]*$/.test(idArg)) {
  console.error("usage: pnpm tsx scripts/preflight.ts <obligationId>");
  process.exit(2);
}
const id = Number(idArg);
const msg = (e: unknown) => ((e as Error).message ?? String(e)).split("\n")[0]!;

const prisma = createPrisma();
try {
  const o = await prisma.obligation.findUnique({ where: { id }, include: { recipient: true } });
  if (!o) throw new Error(`obligation ${id} not found in the server database`);
  const s = await prisma.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  const symbol = o.token as TokenSymbol;
  if (symbol === "USDT" || !(symbol in TOKENS)) throw new Error(`obligation ${id} is in ${o.token}: no conversion to pre-flight`);
  const decimals = TOKENS[symbol].expectedDecimals;
  if (decimals === null) throw new Error(`decimals for ${symbol} are not confirmed`);
  const usdt = TOKENS.USDT.address;
  const localToken = TOKENS[symbol].address;
  const amountLocal = BigInt(o.amountLocal);
  const now = new Date();

  // Spent today, from our own audit log (no onchain read exists: Q-ALT-13).
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const paid = await prisma.auditEvent.findMany({ where: { action: "PAID", dryRun: false, ts: { gte: dayStart } } });
  const spentToday = new Map<string, bigint>();
  const bump = (addr: string, v: bigint) => spentToday.set(addr.toLowerCase(), (spentToday.get(addr.toLowerCase()) ?? 0n) + v);
  for (const e of paid) {
    const d = JSON.parse(e.data) as Record<string, unknown>;
    if (typeof d["takerPays"] === "string" && /^[0-9]+$/.test(d["takerPays"])) bump(usdt, BigInt(d["takerPays"]));
    const sym = typeof d["token"] === "string" ? (d["token"] as string) : null;
    if (sym && sym in TOKENS && typeof d["buyAmount"] === "string" && /^[0-9]+$/.test(d["buyAmount"])) {
      bump(TOKENS[sym as TokenSymbol].address, BigInt(d["buyAmount"]));
    }
  }

  // Session, relay quote (prices USD₮.approve(reactor, 0); nothing is signed or sent).
  let wallet: SessionWallet | undefined;
  let session: PreflightFacts["session"];
  let relay: PreflightFacts["relay"];
  try {
    wallet = createAltanaSessionWallet({ network: "mainnet", baseDir: repoRoot });
    const st = await wallet.status();
    session = { ok: true, expiresAt: st.expiresAt, expired: st.expired, revoked: st.revoked, caps: st.caps };
  } catch (e) {
    session = { ok: false, error: msg(e) };
  }
  if (wallet?.simulate) {
    try {
      const reactor = (process.env["TEXTILE_REACTOR"] || MAINNET_DEFAULT_REACTOR) as Address;
      const q = await wallet.simulate([{ to: usdt, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [reactor, 0n] }) }]);
      relay = { ok: true, fee: q.fee, feeToken: q.feeToken, feeTokenDeficit: q.feeTokenDeficit };
    } catch (e) {
      relay = { ok: false, error: msg(e) };
    }
  } else {
    relay = { ok: false, error: "no session wallet" };
  }

  // Fresh preview + reference rate.
  const fx = new TextileFxProvider({ apiKey: process.env["TEXTILE_API_KEY"] });
  let preview: PreflightFacts["preview"];
  try {
    const p = await fx.preview({ sellToken: usdt, buyToken: localToken, buyAmount: amountLocal });
    if (p.status === "no_quote") {
      preview = { ok: false, error: `no_quote: ${p.reason}${p.retryAfterMs ? ` (retry after ${p.retryAfterMs} ms)` : ""}` };
    } else {
      const ticker = TICKER_FOR_LOCAL[symbol];
      let referenceWad: bigint | undefined;
      let noReference: string | undefined;
      if (!ticker) noReference = `no Rates-feed ticker for ${symbol}`;
      else {
        try {
          referenceWad = (await fx.referenceRate(ticker)).rateWad;
        } catch (e) {
          noReference = `reference ${ticker} unavailable: ${msg(e)}`;
        }
      }
      preview = { ok: true, takerPays: p.takerPays, feeAmount: p.feeAmount, buyAmount: p.buyAmount, referenceWad, noReference, hasTicker: ticker !== undefined };
    }
  } catch (e) {
    preview = { ok: false, error: msg(e) };
  }

  // Balances of the Altana wallet.
  const balances: PreflightFacts["balances"] = { usdt: undefined, local: undefined, celo: undefined };
  try {
    const env = loadChainEnv();
    const pc = createNetworkPublicClient("mainnet", env.CELO_RPC_URL);
    const who = wallet?.address ?? env.ALTANA_WALLET_ADDRESS;
    const bal = (token: Address) => pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [who] });
    [balances.usdt, balances.local, balances.celo] = await Promise.all([bal(usdt), bal(localToken), pc.getBalance({ address: who })]);
  } catch (e) {
    console.error(`balance read failed: ${msg(e)}`);
  }

  const facts: PreflightFacts = {
    now,
    flags: loadSafetyFlags(),
    settings: {
      mode: s.mode,
      maxDeviationBps: s.maxDeviationBps,
      perPayoutMaxUsdt: BigInt(s.perPayoutMaxUsdt),
      leadTimeMin: s.leadTimeMin,
      safetyMarginMin: s.safetyMarginMin,
    },
    obligation: {
      id: o.id,
      status: o.status,
      token: o.token,
      decimals,
      amountLocal,
      maxUsdt: BigInt(o.maxUsdt),
      approvedMaxUsdt: o.approvedMaxUsdt === null ? null : BigInt(o.approvedMaxUsdt),
      dueAt: o.dueAt,
    },
    recipient: {
      name: o.recipient.name,
      address: o.recipient.address,
      token: o.recipient.token,
      external: o.recipient.external,
      consentToBeNamed: o.recipient.consentToBeNamed,
      fundedByTeam: o.recipient.fundedByTeam,
    },
    tokens: { usdt, local: localToken },
    session,
    spentToday,
    preview,
    relay,
    balances,
  };
  const checks = evaluatePreflight(facts);

  console.log(`PayLadder pre-flight · obligation #${o.id} · ${now.toISOString()}`);
  console.log(`Pay ${o.recipient.name} (${o.recipient.country}) ${o.amountLocal} base units of ${o.token}, due ${o.dueAt.toISOString()}`);
  console.log(`Wallet ${wallet?.address ?? "(no session)"} · mode ${s.mode}`);
  console.log("");
  console.log("==================================================================");
  console.log("READ THE ADDRESS ALOUD AND COMPARE WITH THE RECIPIENT'S MESSAGE");
  console.log("==================================================================");
  console.log(`  ${o.recipient.address}`);
  console.log(`  ${addressForReading(o.recipient.address)}`);
  console.log("");
  const mark: Record<Verdict, string> = { pass: "PASS", warn: "WARN", fail: "FAIL" };
  const width = Math.max(...checks.map((c) => c.name.length));
  for (const c of checks) console.log(`[${mark[c.verdict]}] ${c.name.padEnd(width)}  ${c.detail}`);
  const fails = checks.filter((c) => c.verdict === "fail").length;
  const warns = checks.filter((c) => c.verdict === "warn").length;
  console.log("");
  console.log(fails ? `NOT READY: ${fails} failed, ${warns} warning(s).` : `READY: all checks passed${warns ? ` (${warns} warning(s) to read)` : ""}.`);
  console.log("Next, by hand: two people compare the address with the recipient's own message, then the owner approves in the web app.");
  process.exitCode = exitCode(checks);
} catch (e) {
  console.error(`pre-flight could not run: ${msg(e)}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
