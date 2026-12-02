# 04 — AI coding tasks, 2–6 Dec 2026

> v0.2, 1 Dec 2026. One block per task: **owner, depends on, prompt to paste into the coding agent (Claude Code / Cursor), done-when**. Schedule and gates are in `02_BUILD_PLAN_DEC_2_7.md`.
> **How to use:** start every new agent session by pasting the **Session preamble** (§0) once, then the task prompt. One task per session keeps context clean. When the agent finishes, run the "done when" checks yourself and paste the evidence into `docs/evidence/DAY-n.md`.

## 0. Session preamble (paste first, every session)

```text
You are working on PayLadder, a hackathon project for the Celo "Agents Open for Business" hackathon
(deadline Mon 7 Dec 2026, 09:00 GMT). Read docs/00_PROJECT_OVERVIEW.md, docs/01_ARCHITECTURE.md and
docs/03_OPEN_QUESTIONS.md before writing code. Facts F1–F16 in 00 §0 are confirmed; anything marked
TO VERIFY is not.

Hard rules:
1. All code is new. Never read, copy or port code from the old RunwayMind project.
2. Do not invent SDK functions, API fields or contract methods. Before using @altananetwork/sdk or the
   Textile API, read the relevant official page (docs.altana.network/..., fx-docs.textilecredit.com/...,
   docs.celo.org/build/agents/...). Cite the page URL in a code comment above the call. If the docs do not
   answer something, STOP and write the question into docs/03_OPEN_QUESTIONS.md instead of guessing.
3. Money is bigint in base units everywhere. No Number(), parseFloat or floats on amounts.
4. Only packages/chain may call Altana's createClient or viem's createWalletClient.
5. Default is DRY_RUN=true. Never broadcast unless DRY_RUN=false AND MAINNET_ARMED=true.
6. Never print, log or commit private keys, the Textile API key or claimTokens. Secrets come from .env.
7. Stack: TypeScript strict, pnpm workspaces, viem 2, @altananetwork/sdk ^1.2.0, Fastify, Prisma (SQLite),
   zod, Vitest, Next.js 14, Tailwind. No Foundry, no new contracts.
8. Small, reviewable commits with clear messages. Run pnpm -r build && pnpm -r test before saying "done".
At the end, give me: files changed, how to run, test output, and any open question you hit.
```

---

## Day 1 — Wed 2 Dec

### D1-A1 · Monorepo skeleton + guard test
**Owner:** A · **Depends on:** nothing · **Time:** ~1 h

```text
Set up the PayLadder monorepo (skip anything that already exists, and tell me what you skipped):
- pnpm workspaces: apps/server, apps/web, packages/core, packages/chain, packages/integrations/{altana,textile,erc8004}, scripts/.
- Root tsconfig.base.json (strict, noUncheckedIndexedAccess), Vitest workspace config, root scripts
  "build", "test", "typecheck".
- .gitignore (node_modules, .env*, !.env.example, *.db, .session/, dist).
- .env.example with every variable from docs/01_ARCHITECTURE.md §7, empty values, one comment each.
- packages/chain/test/guard.test.ts: walks every .ts/.tsx file under apps/ packages/ scripts/ (excluding
  node_modules, dist and packages/chain itself) and fails if a file imports createClient from
  "@altananetwork/sdk" or createWalletClient from "viem". Add a fixture test proving the guard catches a
  violation.
- GitHub Actions workflow .github/workflows/ci.yml: pnpm install, build, test on push and PR (Node 22).
```
**Done when:** `pnpm -r build && pnpm -r test` green; CI green on GitHub.

### D1-A2 · `packages/chain`: client factory, tokens, decimals, tag verify
**Owner:** A · **Depends on:** D1-A1 · **Time:** ~3 h

```text
Implement packages/chain. Read first:
- https://docs.celo.org/build/agents/altana.md
- https://docs.altana.network/sdk/attribution
- https://docs.altana.network/sdk/setup

1. env.ts: zod-validated config (CELO_RPC_URL, ATTRIBUTION_CODE matching /^[a-z0-9_]{1,32}$/,
   ALTANA_WALLET_ADDRESS, DRY_RUN default true, MAINNET_ARMED default false).
2. altanaClient.ts: export createPayladderAltanaClient() → createClient({ chains: [CELO],
   appCode: ["payladder", ATTRIBUTION_CODE] }). This is the only place createClient is called.
   Export assertArmed(): throws unless DRY_RUN=false && MAINNET_ARMED=true.
3. publicClient.ts: viem createPublicClient for Celo 42220.
4. tokens.mainnet.ts: the 7 tokens from docs/01_ARCHITECTURE.md §7 with expected decimals (null where
   unknown). assertDecimals(publicClient): reads decimals() onchain for each, fails on any mismatch with a
   non-null expected value, returns the full table.
5. tag.ts: verifyTag(hash) → getTransaction, parseAttribution(tx.input), returns
   { tagVerified: codes include ATTRIBUTION_CODE, codes }.
6. celoscan.ts: celoscanTx(hash), celoscanAddress(addr) (https://celoscan.io/...).
7. scripts/check-tokens.ts: prints the decimals table (read-only, safe to run).
Unit tests: env validation, assertArmed, verifyTag with mocked transactions (tagged / untagged / other
app's tag only), celoscan URLs.
```
**Done when:** tests green; `pnpm tsx scripts/check-tokens.ts` prints 7 rows on mainnet; cNGN/IDRX decimals copied into Architecture §7.

### D1-A3 · Owner scripts: wallet, grant, revoke, session persistence
**Owner:** A · **Depends on:** D1-A2 · **Time:** ~3 h · **Runs on the owner machine, never on the server**

```text
Create owner-side scripts. Read first:
- https://docs.altana.network/getting-started/private-key
- https://docs.altana.network/sdk/grant-session
- https://docs.altana.network/sdk/revoke-session
- https://docs.altana.network/concepts/sessions   (exact shape of permissions.calls incl. method scoping)

1. scripts/owner/create-wallet.ts: creates (or loads) the owner's Altana smart wallet with the admin key
   from OWNER_ADMIN_KEY (read from a separate file .env.owner, gitignored; NOT .env). Prints the wallet
   address. The address is the same on every chain (Celo docs).
2. scripts/owner/grant-session.ts:
   - generates a session private key with viem generatePrivateKey(), writes it ONLY to .session/agent.key
     (chmod 600), and the serializeSession() output to .session/agent.session.json.
   - permissions from a config file scripts/owner/policy.mainnet.ts:
     calls: USD₮ (approve only, if method scoping exists), Textile reactor (the swap selector), each local
     token in use (transfer only). If method scoping syntax is unclear in the docs, STOP and ask.
     spend: daily caps in raw units: USD₮ 40 * 10^6; for each local token, a cap computed from a CLI arg
     --local-cap <decimal string> using the token's onchain decimals.
     feeToken: USD₮. expiry: CLI arg, default 2026-12-31T00:00:00Z.
   - prints status, keyId, transactionHash and the Celoscan link; runs verifyTag on the tx hash.
   - --dry-run uses client.quoteGrantSession to print costs without sending.
3. scripts/owner/revoke-session.ts: revokes the session in .session/agent.session.json, prints tx +
   Celoscan link + verifyTag.
4. packages/chain/session.ts: loadAgentSession() → deserializeSession(json, signerFromPrivateKey(key)).
   Used by the server. Refuses to start if the file or key is missing.
5. scripts/owner/README.md: step-by-step for the owner, including "keep ~2 CELO in the wallet for KeyStore
   fees (F5)" and "never run the Altana MCP server on the agent machine".
Test the full sequence on Celo Sepolia (CELO_SEPOLIA, chain 11142220) first; print the exact commands.
```
**Done when:** on **mainnet**, wallet created, session granted with USD₮ + cNGN caps, grant tx `tagVerified: true`; Sepolia run logged too.

### D1-B1 · `packages/core`: money math, planner, runway
**Owner:** B · **Depends on:** D1-A1 · **Time:** ~3 h

```text
Implement packages/core (pure TS, no I/O).
1. money.ts: toBase(decimalString, decimals) (rejects >decimals fraction digits, negatives, exponents),
   fromBase(bigint, decimals) → string, mulDivDown, mulDivUp.
2. rate.ts: Textile returns rateRay (1e27 fixed point; orientation TO VERIFY — implement both helpers
   and a single place to pick one): effectiveRate(takerPays, buyAmount, sellDecimals, buyDecimals) as a
   1e18 fixed-point bigint of "local per 1 USD₮"; deviationBps(actual, reference) (absolute, rounded up).
3. obligation.ts: types Obligation, ObligationStatus (SCHEDULED, AWAITING_APPROVAL, APPROVED, EXECUTING,
   PAID, FAILED, CANCELLED, SKIPPED_DRY_RUN) and allowed transitions; assertTransition(from, to).
4. planner.ts: plan(now, obligations, settings) → [{ obligationId, action: WAIT | PREPARE | EXECUTE |
   FAIL, reason }] using window [dueAt − leadTime, dueAt − safetyMargin]. SCHEDULED in window → PREPARE;
   APPROVED in window → EXECUTE; anything not PAID past dueAt − safetyMargin → FAIL.
5. runway.ts: runwayDays(usdtBalance, upcomingUsdtOutflows30d) → bigint days or null if no outflow.
6. approval.ts: approvedMaxFromPreview(previewTakerPays, toleranceBps) rounded up.
Table tests: 6 and 18 decimals, rounding direction, deviation math, every planner branch, invalid
transitions, toBase edge cases ("0", "1.", ".5", "1e3", "-1").
```
**Done when:** `pnpm --filter core test` green, ≥ 40 cases.

### D1-B2 · Textile client + quote probe
**Owner:** B · **Depends on:** D1-A2 · **Time:** ~4 h

```text
Implement packages/integrations/textile. Read first, completely:
- https://fx-docs.textilecredit.com/api/v2/rfq.html
- https://fx-docs.textilecredit.com/api/v2/authentication.html
- https://fx-docs.textilecredit.com/api/v2/errors.html
- https://fx-docs.textilecredit.com/api/rates.html

1. types.ts: zod schemas for preview, request (quoted | no_quote), status, cancel responses, exactly as
   documented. Amounts parsed to bigint.
2. FxProvider interface: preview({sellToken, buyToken, buyAmount}), request({..., taker}),
   submit(rfqId, claimToken, txHash), status(rfqId, claimToken), cancel(rfqId, claimToken),
   referenceRate(pair).
3. TextileFxProvider: base URL https://api.textilecredit.com/v2, chainId 42220. If TEXTILE_API_KEY is
   set, send Authorization: Bearer and never send takerProof, and do NOT set includeAttribution (F15).
   If no key: implement takerProof per the Proof-of-control section ONLY if signing from our wallet type
   is documented; otherwise throw "TEXTILE_API_KEY required for smart-wallet taker (Q-TX-8)".
   request() timeout 75 s. no_quote is a normal result, not an exception; surface reason, retryAfterMs,
   availableBuyAmount.
4. FakeFxProvider: deterministic quotes, configurable no_quote and expiry, for tests.
5. scripts/quote-probe.ts (read-only by default): preview USD₮→cNGN for a given buyAmount; with --firm,
   request a firm quote with taker = ALTANA_WALLET_ADDRESS, print takerPays, buyAmount, feeAmount,
   rateRay, expiresAt, reactor, the swap selector (first 4 bytes of transactions.swap.data) and the
   latency, then cancel. Save raw JSON (claimToken redacted) to docs/evidence/quotes/.
Tests with mocked fetch for every documented response shape and error.
```
**Done when:** a mainnet firm quote for 1–2 USD of cNGN printed and cancelled; reactor address and swap selector given to A for the session policy.

### D1-C1 · Server: data model, REST, append-only audit
**Owner:** C · **Depends on:** D1-A1 · **Time:** ~4 h

```text
Create apps/server: Fastify + Prisma (SQLite) + zod.
1. Prisma models exactly per docs/01_ARCHITECTURE.md §5 (Recipient, Obligation, Quote, Payout,
   AuditEvent, Settings). Amounts are String columns validated as /^[0-9]+$/.
2. Auth: every route except GET /health requires header x-admin-password = ADMIN_PASSWORD
   (constant-time compare). Bind to 127.0.0.1 by default.
3. REST /api/v1: recipients CRUD (address change writes an AuditEvent with old/new),
   obligations CRUD (local amount accepted as decimal string + token, converted with core toBase using
   the token's decimals), GET /audit (paginated), GET /audit/export (JSON, claimTokens and secrets
   stripped), GET/PUT /settings.
4. audit.ts: appendAudit(event) is the only writer; no update/delete routes exist; a test asserts that
   no route with PUT/PATCH/DELETE is registered under /audit.
5. Seed: 2 TEST recipients (external=false, name prefixed "TEST –") and 1 obligation.
Tests with Fastify inject: auth required, validation errors, address-change audit, export redaction.
```
**Done when:** tests green; `pnpm --filter server dev` serves the API locally.

### D1-C2 · Recipient onboarding pack (no code)
**Owner:** C · **Time:** ~1 h

```text
Write docs/RECIPIENT_ONBOARDING.md: a short message (English + optional Portuguese/Spanish) for
independent freelancers explaining the small paid job, that they will be paid in their chosen local
stablecoin on Celo to THEIR OWN wallet, that we will never send them gas or tokens before the job, and a
consent line to be named in a public hackathon submission. Include a checklist table for each recipient:
name/handle, country, token, address (pasted by them), job, amount, due date, consent (Y/N),
fundedByTeam (must be N), confirmed-by (two team members).
```
**Done when:** sent to 2–3 candidates; replies tracked.

---

## Day 2 — Thu 3 Dec

### D2-A1 · `SessionWallet` real adapter + fake
**Owner:** A · **Depends on:** D1-A3 · **Time:** ~3 h

```text
Implement packages/integrations/altana. Read first:
- https://docs.altana.network/sdk/execute
- https://docs.altana.network/sdk/errors
- https://docs.altana.network/sdk/balances

1. interface SessionWallet { address; status(): { expiresAt, caps: per token {limit, spentThisPeriod?},
   revoked }; execute(calls: {to, data, value}[]): { txHash }; simulate?(calls) }.
   Fill status fields only from documented reads; mark the rest unknown.
2. AltanaSessionWallet: uses createPayladderAltanaClient() + loadAgentSession(); execute() calls
   assertArmed() first, then the SDK execute with feeToken USD₮; after the receipt, runs verifyTag and
   returns { txHash, tagVerified, codes }.
3. Error mapping per the Errors page into: SESSION_LIMIT (cap), SESSION_NOT_ALLOWED (allowlist),
   SESSION_EXPIRED, SESSION_REVOKED, RELAY_FAILED (keep relay statusCode), UNKNOWN.
4. FakeSessionWallet: in-memory caps per token per UTC day, allowlist (to + selector), expiry, revoke;
   decodes ERC-20 approve/transfer calldata to count spend.
5. scripts/session-status.ts: prints the live session status and remaining caps.
Tests: fake enforces every limit; error mapping table.
Measure and print the latency of one tiny real execute (e.g. approve(reactor, 0) on USD₮).
```
**Done when:** tests green; one tagged mainnet `execute` with latency recorded.

### D2-A2 · ERC-8004 registration
**Owner:** A · **Depends on:** D2-A1 · **Time:** ~2 h

```text
Register the PayLadder agent on ERC-8004 from the Altana wallet. Read first:
- https://docs.celo.org/build/agents/8004.md
- https://docs.altana.network/sdk/erc8004
1. packages/integrations/erc8004: agent-card JSON (name "PayLadder", description, owner wallet,
   endpoints placeholder, repo URL) stored in docs/agent-card.json and served at a stable URL (GitHub raw).
2. scripts/owner/register-agent.ts: performs the registration exactly as the docs describe, from the
   Altana wallet address, with our appCode tag. If it needs the registry in the session allowlist, use a
   separate short-lived setup session (expiry 1 h) rather than widening the agent session. Print agent id,
   tx, Celoscan and 8004scan links, verifyTag result.
If "from the agent's wallet" is ambiguous for a smart wallet, register as above and note Q-ID-1.
```
**Done when:** registration tx tagged; agent visible on 8004scan; link in evidence.

### D2-B1 · Executor + scheduler
**Owner:** B · **Depends on:** D1-B1, D1-B2, D1-C1, D2-A1 (use fakes until A is done) · **Time:** ~5 h

```text
Implement the payout engine in apps/server per docs/01_ARCHITECTURE.md §3.
1. scheduler.ts: every 60 s, load non-terminal obligations, run core plan(), dispatch PREPARE/EXECUTE/
   FAIL. One obligation at a time (simple in-process mutex).
2. prepare(id): FxProvider.preview (exact-output buyAmount = amountLocal) → store Quote(kind PREVIEW)
   → audit PREVIEW. APPROVE mode: status AWAITING_APPROVAL with approvedMaxUsdt suggestion
   (core approvedMaxFromPreview, tolerance from settings). AUTO mode: if preview.takerPays ≤
   perPayoutMaxUsdt and ≤ maxUsdt and deviation OK → APPROVED, else AWAITING_APPROVAL.
3. POST /api/v1/obligations/:id/approve {approvedMaxUsdt} and /reject.
4. execute(id):
   a. transition APPROVED → EXECUTING with lockedAt (DB transaction; refuse if already EXECUTING).
   b. firm request (taker = wallet address). no_quote → back to APPROVED, schedule retry honouring
      retryAfterMs.
   c. validate: quote.reactor == allowlisted reactor; takerPays ≤ approvedMaxUsdt and ≤ maxUsdt;
      deviationBps ≤ maxDeviationBps vs referenceRate; ≥ 15 s before expiresAt; buyAmount ==
      amountLocal (exact output). Fail → cancel RFQ, audit QUOTE_REJECTED, back to APPROVED.
   d. build calls: read USD₮ allowance(wallet, reactor); if > 0 add approve(reactor, 0);
      approve(reactor, takerPays); transactions.swap exactly as returned;
      localToken.transfer(recipient, amountLocal). If env SPLIT_EXECUTE=true (Q-TAG-3 fallback): two
      executes, first ending with the swap, second the transfer.
   e. DRY_RUN: simulate (SessionWallet.simulate if available, else document what was checked), cancel the
      RFQ, status SKIPPED_DRY_RUN, audit.
   f. ARMED: execute → submit(rfqId, txHash) (retry transient errors, never treat failure as a failed
      swap) → Payout row → status PAID → audit PAID with takerPays, buyAmount, feeAmount, rate, txHash,
      celoscan, tagVerified, codes. Untagged → audit CRITICAL_UNTAGGED and force settings.mode = APPROVE.
   g. Session errors → SESSION_LIMIT / SESSION_REVOKED audit, mode forced to APPROVE, obligation back to
      APPROVED (not FAILED) unless past the window.
5. reconcile on boot: any EXECUTING obligation → status(rfqId); if filled or a Transfer log from our
   wallet to the recipient exists since lockedAt → mark PAID; else if RFQ expired/failed and no transfer
   → back to APPROVED. Never resend before this check.
6. After the batch, read the wallet's local-token balance; if > dust, audit LOCAL_DUST (never convert back).
Integration tests with FakeFxProvider + FakeSessionWallet: happy path (AUTO and APPROVE), no_quote retry,
quote over approvedMax, expiry too close, cap exceeded, revoked, untagged, crash after execute before DB
write (reconcile marks PAID, no second execute), SPLIT_EXECUTE path.
```
**Done when:** all integration tests green; dry-run against mainnet produces `SKIPPED_DRY_RUN`; armed run to a team address ≤ 2 USD₮ produces `PAID` + `tagVerified: true`.

### D2-C1 · Web app
**Owner:** C · **Depends on:** D1-C1 · **Time:** ~5 h

```text
Create apps/web (Next.js 14 app router, Tailwind), talking only to apps/server (admin password entered
once and kept only in React state; no wallet connection needed).
Pages:
- Dashboard: USD₮ balance, runway days, session card (expiry countdown, caps used/remaining per token,
  revoked flag), next conversions (obligation, due, window opens), mode badge APPROVE/AUTO.
- Recipients: list + form (name, country, token, address, external, consentToBeNamed, fundedByTeam).
  Address shown with a "verify with recipient" reminder; edits show the audit entry.
- Obligations: list + form (recipient, local amount as decimal string, due date in ICT shown with UTC,
  kind, memo, maxUsdt).
- Approvals: each AWAITING_APPROVAL item shows recipient, local amount, preview USD₮ cost, rate, fee,
  suggested max (editable), Approve/Reject. Text: "The firm price is fetched at execution and must be ≤
  your max."
- Audit log: table with action, amounts formatted with fromBase, Celoscan link, tagVerified badge,
  dry-run badge; Export JSON button.
All amounts formatted from base units with the token's decimals. Responsive; works in light and dark.
```
**Done when:** the full APPROVE flow is clickable against the server with fakes and with dry-run mainnet.

### D2-C2 · README v1 + CI for the AskBots review
**Owner:** C · **Depends on:** D1-A1 · **Time:** ~1.5 h · **Must be on `main` by Thu 3 Dec 23:00 ICT**

```text
Write README.md for judges and the AskBots reviewer: one-line pitch; the problem; how it works (diagram
from docs/01 §3, simplified); tracks entered and how each requirement is met (table linking to code
paths); safety model (session caps per token, allowlist, expiry, revoke, dry-run, APPROVE mode, residual
risk); setup (owner steps vs agent server steps, .env.example); evidence section placeholder that will be
generated from /audit/export; honest status ("built 20 Nov–7 Dec 2026, fresh repo"). No claims that are
not yet true.
```
**Done when:** README on `main`, CI green.

---

## Day 3 — Fri 4 Dec ⭐

### D3-ALL · Pre-flight + first independent payout
**Owner:** all (B drives) · **Depends on:** Day 2 gate · **Time:** morning

```text
Create scripts/preflight.ts for obligation <id>: prints and checks DRY_RUN=false, MAINNET_ARMED=true,
session not expired/revoked, remaining caps ≥ a fresh preview's takerPays (USD₮) and amountLocal (local
token), recipient external=true, consentToBeNamed=true, fundedByTeam=false, recipient address and its
checksum, the preview rate and deviation, CELO balance for fees if any. Exit non-zero on any failure.
Print "READ THE ADDRESS ALOUD AND COMPARE WITH THE RECIPIENT'S MESSAGE" before the address.
```
Then, by hand: two people compare the address with the recipient's own message → owner approves in the web app → watch `PAID` → open Celoscan → confirm `tagVerified` → ask the recipient to confirm receipt (screenshot, with consent) → save everything to `docs/evidence/DAY-3.md`.

**Done when:** the first box of the Day 3 gate is ticked.

### D3-A1 · Compromised-agent demo
**Owner:** A · **Depends on:** D2-A1 · **Time:** ~3 h

```text
Write scripts/demo-attack.ts. It restores the agent session (loadAgentSession) and, with
PRECHECKS_DISABLED=true and DRY_RUN=false/MAINNET_ARMED=true, attempts:
(a) USD₮.transfer(ATTACKER, 1 USD₮)            → expect SESSION_NOT_ALLOWED
(b) a call to a non-allowlisted contract        → expect SESSION_NOT_ALLOWED
(c) cNGN.transfer(ATTACKER, remainingCap + 1)   → expect SESSION_LIMIT (fund the wallet with enough cNGN
    only if needed; otherwise use a balance-independent over-cap amount and note it)
(d) owner revokes (prompt the owner to run scripts/owner/revoke-session.ts), then retry (a) → expect
    SESSION_REVOKED
Each attempt prints { attack, expected, actual, rejectedAt: "validation" | "onchain", evidence: tx hash or
relay status/error }. Never widen the session to make an attack "interesting". Save output to
docs/evidence/attack-<date>.json. Use an ATTACKER address the team controls. Step (d) is run during the
Day 4 recorded scene; until then, run (a)–(c).
```
**Done when:** (a)–(c) rejected on mainnet with evidence; (d) scripted.

### D3-B1 · AUTO mode + edge cases
**Owner:** B · **Depends on:** D2-B1 · **Time:** afternoon

```text
Finish AUTO mode: execution without approval only when preview.takerPays ≤ perPayoutMaxUsdt, ≤ maxUsdt,
deviation ≤ maxDeviationBps and the obligation is inside its window; otherwise AWAITING_APPROVAL. Add
tests. Then handle: quote expiring during execute (no resend before reconcile), Textile 429/5xx backoff,
relay timeout (reconcile path), dust audit. Fix only; no new features.
```
**Done when:** tests green; one AUTO payout to a team address in dry-run.

### D3-C1 · Dashboard polish + evidence generator
**Owner:** C · **Depends on:** D2-C1 · **Time:** afternoon

```text
1. scripts/gen-evidence.ts: reads GET /audit/export and writes docs/EVIDENCE.md: table of every mainnet
   tx (date UTC, purpose: grant/revoke/register/payout/attack, corridor, recipient name if consented,
   local amount, USD₮ cost, Celoscan link, tagVerified, codes) plus totals (conversions, independent
   recipients, corridors). Fails if any row has tagVerified=false.
2. Dashboard: caps bar per token, expiry countdown, last 5 payouts with links, mode toggle (APPROVE/AUTO)
   with confirmation.
```
**Done when:** `EVIDENCE.md` generated with the first real payout row.

---

## Day 4 — Sat 5 Dec

### D4-A1 · Recorded Altana cycle
**Owner:** A · **Time:** ~2 h

```text
Prepare docs/DEMO_SCRIPT.md and run it while screen-recording: owner grants a session (CLI, show caps,
allowlist, expiry) → agent executes a real payout (web app) → demo-attack (a)–(c) fail → owner revokes in
ONE tx → agent's next execute fails with SESSION_REVOKED, AUTO pauses → owner grants a fresh session with
expiry ≥ 12 Dec 2026 and the agent resumes. Collect every tx link into docs/evidence/DAY-4.md.
```
**Done when:** recording saved; all links tagged.

### D4-A2 · Altana product review (XP)
**Owner:** A · **Time:** ~1 h (no code)
Write an honest product review of building with Altana (what worked, friction, suggestions such as method scoping, fee-cap interaction, error messages). Submit through the channel named on the Altana track page. One per team.

### D4-B1 · Second corridor + payout #2
**Owner:** B · **Time:** ~3 h

```text
Add the second corridor <token chosen by recipient #2>: token registry entry and decimals assert, session
needs a cap for it (if the current session lacks one, ask A to grant a new session — caps cannot be raised),
quote-probe for that pair, table tests with its decimals. Then run recipient #2's real payout through the
normal flow (APPROVE, or AUTO if Day 3 was clean).
```
**Done when:** payout #2 `PAID`, tagged, in `EVIDENCE.md`.

### D4-C1 · UI finish (+ COULD explainer)
**Owner:** C · **Time:** ~3 h

```text
Show SESSION_REVOKED / SESSION_LIMIT states clearly on the dashboard with the next step for the owner.
Empty states and error messages for every page. COULD (only if the Day 3 gate is green): an Explainer
that receives only computed facts (formatted amounts, rate, deviation, due date) and returns ≤ 3
sentences stored on the audit event; never used in calldata; snapshot tests with a fake LLM.
```
**Done when:** a non-team person can follow the approval flow without help.

---

## Day 5 — Sun 6 Dec

### D5-A1 · Security pass
**Owner:** A

```text
Audit the repo for submission: git log -p | grep -iE "private|secret|api_key|claimToken|BEGIN" must be
clean; .env.example complete; .session/ and .env.owner gitignored; no admin key path on the server;
session expiry ≥ 12 Dec with small caps; dependencies pinned in the lockfile. Write docs/SECURITY.md:
threat model table from docs/01 §4, residual risk statement, how to revoke.
```

### D5-B1 · Bugs only
**Owner:** B
Fix open bugs from Days 3–4. No features. Every fix gets a test.

### D5-C1 · Video, README, submission draft
**Owner:** C

```text
1. Final README: replace placeholders with real evidence (link EVIDENCE.md), named users (with consent),
   who pays fees (the wallet, in USD₮ via the Altana relay; KeyStore fee in CELO), how recipients were
   reached, tracks and requirement mapping, ERC-8004 link, Altana wallet address, video link.
2. Video ≤ 3 min: problem (15 s) → named users (15 s) → grant session (20 s) → approval + real payout with
   Celoscan (45 s) → attack fails (30 s) → one-tx revoke (20 s) → evidence + close (15 s).
3. docs/SUBMISSION.md: the exact text for both track forms.
```
**Done when:** gate Day 5 green.

---

## Escalation rules (any day)

- An SDK or API behaves differently from the docs → stop, record it in `03_OPEN_QUESTIONS.md` with the exact error, ask in Telegram, continue on fakes.
- The Day 3 gate is at risk at 12:00 ICT Fri → everyone drops other work and helps D3-ALL.
- Q-TAG-3 answered "no" → set `SPLIT_EXECUTE=true` (already implemented in D2-B1) and re-run the pipe test.
