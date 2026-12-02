# 02 — Build plan, 1–7 Dec 2026 (3 developers)

> **Deadline:** Mon 7 Dec 2026, **16:00 ICT** (09:00 GMT). Internal freeze: **7 Dec 12:00 ICT**; submit by **14:00 ICT**.
> **Hard milestone:** first real mainnet payout to an **external named recipient** no later than **Fri 4 Dec 18:00 ICT**.
> **Roles.** **A = Chain & Wallet** (attribution tag, Altana, ERC-8004, attack demo). **B = FX & Engine** (core math, planner, Textile, executor). **C = App & Story** (server API, Prisma, web UI, audit log, recipients, submission).
> **How to use:** each block has a copy-paste prompt for Claude Code and a **verify gate**. A gate is passed only when every box is ticked and the evidence (command output, tx link) is pasted in `docs/evidence/DAY-n.md`. Do not start the next day's MUST work on a red gate. Fix the gate first.
> Every prompt assumes the agent has read `docs/00_PROJECT_OVERVIEW.md` and `docs/01_ARCHITECTURE.md`. **Never paste code from the RunwayMind repo, and never ask the agent to read it.**

---

## Day 0 — Mon 30 Nov (tonight, no code needed)

| Who | Task |
|---|---|
| All | Register for the hackathon and obtain the **attribution code**. Book office hours with Celo DevRel, Altana and Textile. Send `03_OPEN_QUESTIONS.md` P0 questions in writing now. |
| C | Recruit **2–3 real external recipients** (freelancers or suppliers in NG / BR / ID / MX / CO / AR) for small real jobs worth 15–30 USD each. Record their consent to be named, chosen token and wallet address. |
| A | Clean skeleton is ready in `d:\IT\Intern\PayLadder` (old copied code removed on 30 Nov). Connect it to the new public repo `nhutnt05/PayLadder` with a fresh `git init`. The first commit is docs + skeleton only. |
| B | Fund a dev wallet: a small amount of USD₮ on Celo mainnet (≤ 150 USD₮ total for the week) plus a little CELO for gas if needed. |

---

## Day 1 — Tue 1 Dec: skeleton, tagged client, first tagged mainnet tx

### A — tagged transaction client + ERC-8004
```text
In the payladder repo (pnpm workspaces, TypeScript strict), create packages/chain.
Implement createTxClient({ rpcUrl, signer, attributionCode, dryRun, mainnetArmed }) using viem 2 on Celo (chain 42220).
Rules: (1) It is the ONLY module allowed to call createWalletClient/sendTransaction. Add an ESLint rule
(no-restricted-imports / no-restricted-syntax) that fails if any other package uses them. (2) Every outgoing tx gets the
Celo attribution tag appended per https://docs.celo.org/build-on-celo/attribution-tags. Read that page first and
implement exactly what it says. If anything is unclear, stop and list the question instead of guessing.
(3) dryRun=true → simulate only (eth_call), return {simulated:true}. Broadcasting requires dryRun=false AND mainnetArmed=true.
(4) After mining, decode the tag from the mined tx and return { txHash, celoscanUrl, tagVerified }.
Write Vitest tests: tag appended, dry-run never broadcasts, unarmed mainnet throws, tag verification true/false paths.
```
Then:
```text
Create packages/integrations/erc8004 with registerAgent(agentCardUri) that calls the ERC-8004 Identity Registry on Celo
mainnet via createTxClient. Read https://docs.celo.org/build-on-celo/build-with-ai/8004 first and use the registry address
and function signature from that page, citing the page in a code comment. Also create a minimal agent-card JSON
(name PayLadder, description, endpoints placeholder). Add a script scripts/register-agent.ts that runs in dry-run by default.
```

### B — core money math and planner
```text
Create packages/core (pure TS, no I/O, bigint only, no floats anywhere; add a lint rule banning Number() on amounts and parseFloat).
Implement: toBase(decimalString, decimals), fromBase(bigint, decimals), mulDivDown/Up, convertUsdtToLocal and
localToUsdtCost given a rate expressed as a fixed-point bigint, with explicit rounding (payout amounts round in the
recipient's favour, cost caps round in the owner's favour). Support 6 and 18 decimals plus arbitrary decimals from config.
Implement planner(now, obligations, settings) → list of {obligationId, action: WAIT|CONVERT_AND_PAY|FAIL, reason}
using the JIT window [dueAt - leadTime, dueAt - safetyMargin]. Implement runwayDays(usdtBalance, obligations, now).
Vitest: table tests plus fast-check property tests (round-trip, no value created by rounding, 6↔18 decimals).
```

### C — server and data model
```text
Create apps/server: Fastify + Prisma (SQLite) + zod. Models per docs/01_ARCHITECTURE.md §5: Recipient, Obligation,
Quote, Payout, AuditEvent, Settings. Amounts are strings of base units, validated by zod as /^[0-9]+$/.
REST /api/v1: CRUD recipients and obligations, GET audit (paginated), GET /audit/export (JSON). AuditEvent has
no update/delete route, and a test proves it. Seed script with 2 fake recipients (external=false, clearly marked TEST).
```

### Verify gate — Day 1
- [ ] `pnpm -r build && pnpm -r test && pnpm lint` green; lint fails when a test file imports `createWalletClient` outside `packages/chain`.
- [ ] Token decimals read onchain for all 7 tokens and printed. Discrepancies vs `01_ARCHITECTURE.md §7` written into the table.
- [ ] **First tagged mainnet tx:** ERC-8004 registration (or, if Q-ID-1 is unanswered, a 0-value self-tx) with `tagVerified: true` and a Celoscan link in `docs/evidence/DAY-1.md`.
- [ ] Repo is public; `git log` contains only commits from this week.

---

## Day 2 — Wed 2 Dec: Altana session key + first tagged Textile conversion

### A — Altana adapter
```text
Create packages/integrations/altana with interface SessionWallet { grant(policy), revoke(), status(), sendCalls(calls[]) }
and a FakeSessionWallet that enforces cap/allowlist/expiry in memory (for tests). Then implement the real adapter.
Use ONLY the official Altana docs/SDK: <paste link from office hours>. Policy = { spendCapUsdt, periodSeconds,
allowedContracts[], expiresAt }. sendCalls must go through packages/chain so the attribution tag is applied. Find out from
the docs how the tag attaches to a user operation and implement that. If the docs don't say, STOP and report.
Script scripts/grant-session.ts (owner signs) and scripts/revoke-session.ts. Dry-run first.
```

### B — Textile adapter
```text
Create packages/integrations/textile with interface FxProvider { quote({sell: USDT, buy: localToken, buyAmount}),
execute(quote, wallet), status(id) } and a FakeFxProvider. Implement the real Textile FX RFQ client using only the official
Textile docs: <paste link>. We are always the TAKER, never a maker. Direction is USD₮ → local only.
Validate each quote: expiry, maxUsdt, deviation from a reference rate ≤ maxDeviationBps. Execution must go through the
SessionWallet (Altana) so it is under the session key and tagged. Record raw quote JSON. Dry-run by default.
```

### C — web shell
```text
Create apps/web (Next.js 14 app router, Tailwind, wagmi on Celo 42220). Pages: Dashboard (placeholder cards: USD₮
balance, runway days, next conversions, session-key status), Recipients (CRUD), Obligations (CRUD, local amount
entered as decimal string and converted with packages/core toBase using the token's decimals), Audit log (table with
Celoscan links and a tagVerified badge). Talk to apps/server only.
```

### Verify gate — Day 2
- [ ] Session key granted on **mainnet** from the Altana wallet with cap ≤ 100 USD₮ / 7 d, allowlist, and expiry; grant tx tagged; link in evidence.
- [ ] **First tagged Textile FX conversion on mainnet**: ≤ 2 USD₮ → cNGN (or the chosen corridor) **executed from the Altana wallet via the session key**. Tag verified. Rate, fee and link in evidence.
- [ ] Off-chain fake tests: cap / allowlist / expiry enforced.
- [ ] **Decision checkpoint 18:00 ICT.** If Altana and Textile cannot compose (for example, the smart wallet cannot sign Textile orders, Q-TX-2), escalate to the team lead, the user, before Day 3. Options: (i) conditional router per Architecture §6; (ii) take the Corridors flow first from a small agent EOA and keep Altana for x402 and payouts, accepting a weaker Altana story. Do not silently pick one.
- [ ] Decision on the conditional `PayoutRouter` (Architecture §6) recorded: triggered or not.

---

## Day 3 — Thu 3 Dec: end-to-end payout engine (APPROVE mode)

### B — executor and scheduler
```text
In apps/server implement Scheduler (60 s tick) → planner (packages/core) → Executor.run(obligationId):
lock obligation row; check onchain whether a payout for this obligation already exists (idempotency); quote via
FxProvider; validate; write AuditEvent QUOTE_ACCEPTED; if mode=APPROVE create a pending approval and stop; on approval
execute swap + transfer to the recipient (single batched user op if SessionWallet supports it, else two calls) via
SessionWallet; wait for receipt; write Payout and AuditEvent PAID with txHash, celoscanUrl, tagVerified. Any untagged tx →
CRITICAL audit event and mode forced to APPROVE. Integration tests with FakeFxProvider + FakeSessionWallet covering:
happy path, quote rejected, cap exceeded, revoked, crash between swap and pay (restart must not double-pay).
```

### A — session status and pre-checks
```text
Implement SessionWallet.status() → { capRemaining, expiresAt, allowedContracts, revoked } from onchain state (Altana docs).
Implement pre-checks in apps/server that call status() before executing, plus GET /api/v1/session for the dashboard.
Add a PRECHECKS_DISABLED env flag (used only by the attack demo) to prove that onchain enforcement does not depend on them.
```

### C — approval queue and recipients
```text
Add an Approvals view: pending payouts with quote, rate, USD₮ cost, recipient, explanation; Approve/Reject buttons
(owner signs in via SIWE; only the owner address may approve). Wire the dashboard cards to real data. Add recipient
onboarding fields: country, chosen token, consent-to-be-named checkbox, external flag.
```

### Verify gate — Day 3
- [ ] Full flow in **dry-run** on mainnet: real quote, simulation OK, `SKIPPED_DRY_RUN` row in the audit log.
- [ ] Full flow **armed** to a **team-owned** test recipient: ≤ 3 USD₮ equivalent, APPROVE mode, one click, `PAID` with tag verified. (Team payments do not count for the track. This run only proves the pipe.)
- [ ] Crash/restart test passes; no double pay.
- [ ] Real external recipient #1 confirmed: name, wallet, token, job and invoice amount entered as an obligation due **Fri 4 Dec**.

---

## Day 4 — Fri 4 Dec: ⭐ first real external payout

### All — morning
```text
Run the external payout for obligation <id> in APPROVE mode on mainnet. Before approving, the checklist must be green:
DRY_RUN=false, MAINNET_ARMED=true, session cap remaining ≥ quote, recipient address double-checked out loud by two
people against the recipient's own message, quote deviation within bounds. After PAID, fetch the tx on Celoscan, confirm
the tag decodes, and ask the recipient to confirm receipt (screenshot/message, with their consent).
```

### B — afternoon
```text
Add recurrence (PL-OBL-03) and AUTO mode (PL-WAL-07): in AUTO, payouts inside the JIT window and within
perPayoutMaxUsdt execute without approval; everything else falls back to APPROVE. Tests for the AUTO/APPROVE fallback.
```

### C — afternoon
```text
Polish the dashboard: runway days, cap used/remaining bar, expiry countdown, next conversion time per obligation,
audit-log export button. Start README: problem, named user, how it works, tracks, tx evidence table (auto-generated from
/audit/export).
```

### A — afternoon
```text
Write scripts/demo-attack.ts: with the agent's session key and PRECHECKS_DISABLED=true, attempt (a) USD₮.transfer to an
attacker address, (b) a call to a non-allowlisted contract, (c) a spend above the cap, (d) after owner revoke, any call.
Run against mainnet with tiny amounts (attempts should fail before moving funds). Print each result as
{attack, rejectedBy: "wallet-validation"|"onchain-revert", evidence}. Do NOT grant a broader key to make attacks "interesting".
```

### Verify gate — Day 4 (hard)
- [ ] **≥ 1 mainnet payout in a local stablecoin to a named external recipient**, with a tagged Textile conversion in the same flow. Links in evidence, recipient confirmation saved.
- [ ] Attack demo: all 4 attempts rejected; output saved.
- [ ] If this gate is red at 18:00 ICT: Day 5 is spent only on making it green. All COULD items are cancelled.

---

## Day 5 — Sat 5 Dec: second recipient/corridor, revoke scene, explainer, (bonus) x402

| Who | Prompt |
|---|---|
| B | `Add the second corridor (<token chosen by recipient #2>). Re-run decimals assertions and property tests with that token's decimals. Execute recipient #2's real payout via the normal scheduler (AUTO if Day 4 was clean).` |
| A | `Record the full Altana scene on mainnet: owner grants key → agent pays → attack script fails → owner revokes in ONE tx → agent detects revoke, logs SESSION_REVOKED, pauses → owner grants a fresh key. Save all tx links.` Then, **only if Q-X402-1 is answered "yes"**: `Implement packages/integrations/x402 so the agent pays one real service it uses (reference FX rate or notification) from the Altana wallet under the session cap, tagged, per https://docs.celo.org/build-on-celo/build-with-ai/x402.` |
| C | `Implement PL-AUD-03: an Explainer that receives only computed facts (amounts as formatted strings, rate, deviation, due date) and returns ≤ 3 sentences. Its output is stored in AuditEvent and never used in calldata. Snapshot tests with a fake LLM.` |

### Verify gate — Day 5
- [ ] ≥ 2 external payouts in total (≥ 1 recipient; target 2 recipients). All tagged and verified.
- [ ] Revoke scene recorded with links.
- [ ] `pnpm -r test` green; no float in amount paths (lint).

---

## Day 6 — Sun 6 Dec: hardening, evidence, demo video

| Who | Task |
|---|---|
| A | Security pass: secrets not in repo (`git log -p \| grep -i private` clean), `.env.example` complete, session key expiry set to after judging (11 Dec+) with the cap still small. |
| B | Edge cases: quote expiry during send, RPC failover, dust handling, recurrence after payout. Fix only bugs, no new features. |
| C | Demo video (≤ 3 min): problem → named user → grant key → JIT payout (real tx) → attack fails → revoke. README final; `docs/EVIDENCE.md` with every mainnet tx (hash, purpose, tag verified). Submission form draft. |

### Verify gate — Day 6
- [ ] A fresh clone → `pnpm i && pnpm -r build && pnpm -r test` green on a second machine.
- [ ] `EVIDENCE.md` lists: ERC-8004 registration, session grant/revoke, ≥ 3 tagged Textile conversions, ≥ 2 external payouts. Every row has `tagVerified: true`.
- [ ] Video uploaded (unlisted), link in README.

---

## Day 7 — Mon 7 Dec: submit (deadline 16:00 ICT)

| Time (ICT) | Task |
|---|---|
| 09:00–12:00 | Bug fixes only. Optional last real payout if a recipient's invoice is due |
| **12:00** | **Code freeze.** Tag `v1.0.0` |
| 12:00–14:00 | Submit to **both** tracks (Corridors + Altana). Double-check: repo public, ERC-8004 link, attribution code, named user, tx evidence |
| 14:00–16:00 | Buffer. Do not touch the repo |

---

## Note on the `PayLadder/` folder

On 30 Nov 2026 the copied RunwayMind code was deleted from `d:\IT\Intern\PayLadder`, and the local RunwayMind repo (including its git history) was purged. The folder now holds only these design docs and a fresh skeleton with no application code. Never re-import files from the old project.
