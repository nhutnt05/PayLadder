// Textile quote probe (D1-B2). Read-only by default: a free indicative preview, no key needed.
//   pnpm tsx scripts/quote-probe.ts [--token cNGN] [--buy-amount 2000]
// With --firm: requests a FIRM quote bound to ALTANA_WALLET_ADDRESS (needs TEXTILE_API_KEY), prints
// it, then cancels it at once. Nothing is signed or broadcast. A firm quote holds one of our 4
// outstanding-RFQ slots until its order deadline even after cancel (errors.html).
//   pnpm tsx scripts/quote-probe.ts --firm
// Raw responses (claimToken redacted) are saved to docs/evidence/quotes/.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { TOKENS, type TokenSymbol } from "@payladder/chain";
import { deviationBps, effectiveRate, fromBase, toBase } from "@payladder/core";
import {
  redactSecrets,
  TextileFxProvider,
  TICKER_FOR_LOCAL,
  toJson,
  type RequestResult,
} from "@payladder/textile";

if (existsSync(".env")) process.loadEnvFile(".env");

const { values } = parseArgs({
  options: {
    token: { type: "string", default: "cNGN" },
    "buy-amount": { type: "string", default: "2000" }, // ~1.4 USD of cNGN: above the ~$1 minimum (F11)
    firm: { type: "boolean", default: false },
    "no-save": { type: "boolean", default: false },
  },
  strict: true,
});

const symbol = values.token as TokenSymbol;
const local = TOKENS[symbol];
if (!local || symbol === "USDT") throw new Error(`--token must be a local token: ${Object.keys(TOKENS).filter((s) => s !== "USDT").join(", ")}`);
const usdt = TOKENS.USDT;
if (local.expectedDecimals === null || usdt.expectedDecimals === null) throw new Error("decimals unknown; run check-tokens");
const sellDec = usdt.expectedDecimals;
const buyDec = local.expectedDecimals;
const buyAmount = toBase(values["buy-amount"], buyDec);

const fx = new TextileFxProvider({ apiKey: process.env.TEXTILE_API_KEY });
const pair = { sellToken: usdt.address, buyToken: local.address, buyAmount };
const evidenceDir = join("docs", "evidence", "quotes");
const stamp = new Date().toISOString().replace(/[:.]/g, "-");

function save(kind: string, payload: unknown): void {
  if (values["no-save"]) return;
  mkdirSync(evidenceDir, { recursive: true });
  const file = join(evidenceDir, `${stamp}-${kind}-${symbol}.json`);
  writeFileSync(file, `${toJson(redactSecrets(payload))}\n`);
  console.log(`  saved ${file}`);
}

async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t = performance.now();
  const r = await fn();
  return [r, Math.round(performance.now() - t)];
}

const usd = (v: bigint) => `${fromBase(v, sellDec)} USD₮`;
const loc = (v: bigint) => `${fromBase(v, buyDec)} ${symbol}`;
const rate = (wad: bigint) => fromBase(wad, 18);

console.log(`Pair: USD₮ -> ${symbol} on Celo 42220, exact output ${loc(buyAmount)}\n`);

// Reference (Rates feed). Only cNGN's ticker is documented.
let referenceWad: bigint | undefined;
const tickerId = TICKER_FOR_LOCAL[symbol];
if (tickerId) {
  try {
    const ref = await fx.referenceRate(tickerId);
    referenceWad = ref.rateWad;
    console.log(`Reference ${tickerId}: bid ${ref.bid}  ask ${ref.ask}  last ${ref.lastPrice}`);
  } catch (e) {
    console.log(`Reference ${tickerId}: unavailable (${(e as Error).message})`);
  }
} else {
  console.log(`Reference: no documented ticker for ${symbol} (check GET https://api.textilecredit.com/pairs)`);
}

// ---- Preview (read-only, keyless) ----
const [preview, previewMs] = await timed(() => fx.preview(pair));
console.log(`\nPREVIEW (${previewMs} ms)`);
if (preview.status === "preview") {
  const eff = effectiveRate(preview.takerPays, preview.buyAmount, sellDec, buyDec);
  console.log(`  takerPays  ${usd(preview.takerPays)}   (fee ${usd(preview.feeAmount)} inside)`);
  console.log(`  buyAmount  ${loc(preview.buyAmount)}`);
  console.log(`  rateRay    ${preview.rateRay}   (orientation unverified, Q-TX-9)`);
  console.log(`  effective  ${rate(eff)} ${symbol} per USD₮ (all-in)`);
  if (referenceWad) console.log(`  deviation  ${deviationBps(eff, referenceWad)} bps vs reference bid`);
} else {
  console.log(`  no_quote: ${preview.reason}${preview.retryAfterMs ? `, retry after ${preview.retryAfterMs} ms` : ""}` +
    `${preview.availableBuyAmount !== undefined ? `, available ${loc(preview.availableBuyAmount)}` : ""}`);
}
save("preview", { at: new Date().toISOString(), request: pair, latencyMs: previewMs, response: preview });

if (!values.firm) {
  console.log("\nRead-only run. Add --firm for a firm quote (then cancelled).");
  process.exit(0);
}

// ---- Firm quote, then cancel ----
const taker = process.env.ALTANA_WALLET_ADDRESS;
if (!taker || !/^0x[0-9a-fA-F]{40}$/.test(taker)) throw new Error("--firm needs ALTANA_WALLET_ADDRESS in .env");
if (!fx.hasApiKey) throw new Error("--firm needs TEXTILE_API_KEY in .env (Q-TX-8)");

const [firm, firmMs] = await timed<RequestResult>(() => fx.request({ ...pair, taker: taker as `0x${string}` }));
console.log(`\nFIRM REQUEST (${firmMs} ms), taker ${taker}`);
if (firm.status === "no_quote") {
  console.log(`  no_quote: ${firm.reason}${firm.retryAfterMs ? `, retry after ${firm.retryAfterMs} ms` : ""}`);
  save("firm", { at: new Date().toISOString(), request: { ...pair, taker }, latencyMs: firmMs, response: firm });
  process.exit(0);
}
try {
  const q = firm.quote;
  const eff = effectiveRate(q.takerPays, q.buyAmount, sellDec, buyDec);
  const secondsLeft = Math.floor((q.expiresAt.getTime() - Date.now()) / 1000);
  console.log(`  rfqId          ${firm.rfqId}`);
  console.log(`  takerPays      ${usd(q.takerPays)}`);
  console.log(`  buyAmount      ${loc(q.buyAmount)}${q.buyAmount === buyAmount ? "  (exact output OK)" : "  (DIFFERS from request!)"}`);
  console.log(`  feeAmount      ${usd(q.feeAmount)}`);
  console.log(`  rateRay        ${q.rateRay}`);
  console.log(`  effective      ${rate(eff)} ${symbol} per USD₮${referenceWad ? `, deviation ${deviationBps(eff, referenceWad)} bps` : ""}`);
  console.log(`  expiresAt      ${q.expiresAt.toISOString()}  (${secondsLeft} s left)`);
  console.log(`  orderDeadline  ${q.orderDeadline.toISOString()}`);
  console.log(`  reactor        ${q.reactor}`);
  console.log(`  swap.to        ${firm.transactions.swap.to}`);
  console.log(`  swap selector  ${firm.transactions.swap.data.slice(0, 10)}   <- for grant-session.ts --swap-selector`);
  console.log(`  approval tx    ${firm.transactions.approval ? `to ${firm.transactions.approval.to}` : "(none returned)"}`);
  save("firm", { at: new Date().toISOString(), request: { ...pair, taker }, latencyMs: firmMs, response: firm });
} finally {
  const [released, cancelMs] = await timed(() => fx.cancel(firm.rfqId, firm.claimToken));
  console.log(`\nCANCEL (${cancelMs} ms): ${released.status}`);
}
