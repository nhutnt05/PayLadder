// End-to-end: the public sandbox wizard A→Z on REAL Celo Sepolia, through the real UI, in Chrome with a
// virtual passkey (Chrome DevTools WebAuthn emulator: a real WebAuthn ceremony, no human prompt).
//   1. API + web running (pnpm --filter @payladder/server dev, pnpm --filter @payladder/web dev),
//      sandbox deployed and the faucet funded (scripts/sandbox/deploy-mocks.ts).
//   2. node apps/web/e2e/sandbox.e2e.mjs [--base http://localhost:3000] [--headed]
// Writes docs/evidence/sandbox/e2e-<timestamp>.json (wallet, every tx hash, attack outcomes) and a
// screenshot. Testnet only: S-CELO and test tokens, no value.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";

const { values } = parseArgs({ options: { base: { type: "string", default: "http://localhost:3000" }, api: { type: "string", default: "http://127.0.0.1:8787" }, headed: { type: "boolean", default: false } } });
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const chrome = process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const STEP_MS = 180_000; // a grant registers keys in the KeyStore and waits for the relay

const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const browser = await chromium.launch({ executablePath: chrome, headless: !values.headed });
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));

// Virtual authenticator: platform passkey with user verification, auto-approved.
const cdp = await page.context().newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", {
  options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
});

await page.addInitScript(() => localStorage.setItem("payladder.lang", "en"));
await page.goto(`${values.base}/try`, { waitUntil: "networkidle" });

async function click(name) {
  await page.getByRole("button", { name, exact: false }).first().click();
}
async function waitText(text, timeout = STEP_MS) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout });
}
async function noError() {
  const alert = page.locator("[data-error]"); // not getByRole("alert"): Next's route announcer has that role too
  if (await alert.count()) throw new Error(`UI error: ${await alert.first().innerText()}`);
}
async function waitStepDone(stepIndex) {
  // A step is done when its number badge turns into a check: wait for the next step to be current.
  await page.waitForFunction((i) => document.querySelectorAll("ol > li")[i]?.className.includes("ring-2"), stepIndex + 1, { timeout: STEP_MS });
}

const started = Date.now();
try {
  log("1. create wallet (passkey)");
  await click("Create wallet");
  await waitText("Your wallet:");
  await noError();

  log("2. faucet");
  await click("Get free test funds");
  await waitStepDone(1);
  await noError();

  log("3. grant session");
  await click("Sign and grant");
  await waitStepDone(2);
  await noError();

  log("4. ERC-8004 identity");
  await click("Register");
  await waitStepDone(3);
  await noError();

  log("5. invoice → quote → approve");
  await click("Use a demo address");
  await click("Get a quote");
  await waitText("Approve and pay");
  await click("Approve and pay");
  await waitStepDone(4);
  await noError();

  log("6. hack the agent (3 attempts)");
  for (let i = 0; i < 3; i++) {
    await page.locator("ol > li").nth(5).locator("button.btn-sm").nth(i).click();
    await page.locator("ol > li").nth(5).locator("strong", { hasText: /Refused|WENT THROUGH/ }).nth(i).waitFor({ timeout: STEP_MS });
  }
  await waitStepDone(5);

  log("7. revoke, then retry");
  await click("Sign and revoke");
  await waitText("Ask the agent to pay 1 tNGN again");
  await page.locator("ol > li").nth(6).locator("button.btn-sm").click();
  await waitText("The agent was blocked after the revoke");
  log(`done in ${Math.round((Date.now() - started) / 1000)} s`);
} catch (e) {
  log(`FAILED: ${e.message}`);
  process.exitCode = 1;
} finally {
  const visitor = await page.evaluate(() => JSON.parse(localStorage.getItem("payladder.sandbox.v1") ?? "null"));
  const dir = join(repoRoot, "docs/evidence/sandbox");
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await page.screenshot({ path: join(dir, `e2e-${stamp}.png`), fullPage: true });
  let state = null;
  if (visitor) {
    const r = await fetch(`${values.api}/api/v1/sandbox/wallets/${visitor.address}`, { headers: { "x-sandbox-token": visitor.token } });
    state = await r.json();
    delete state.balances; // changes over time; the txs below are the evidence
  }
  writeFileSync(
    join(dir, `e2e-${stamp}.json`),
    JSON.stringify({ network: "Celo Sepolia (11142220)", testnet: true, passed: process.exitCode !== 1, startedAt: new Date(started).toISOString(), seconds: Math.round((Date.now() - started) / 1000), wallet: visitor?.address ?? null, state, consoleErrors }, null, 2) + "\n",
  );
  log(`evidence: docs/evidence/sandbox/e2e-${stamp}.json`);
  await browser.close();
}
