# 00 — Project Overview: PayLadder

> **Status:** design draft v0.1, 30 Nov 2026. Replaces the RunwayMind overview (Avalanche Fuji, 9–15 Nov 2026).
> **Hackathon:** Celo "Agents Open for Business". Submissions close **Mon 7 Dec 2026, 09:00 GMT (16:00 ICT)**.
> **Tracks targeted:** (1) Stablecoin Corridors (Textile FX) and (2) Altana Smart Agentic Wallets. A project can win in at most two tracks, and these two share one money flow.
> **Code rule:** all code is written from 20 Nov 2026 in a **new repository**. Nothing is copied or ported from the RunwayMind repo. Only ideas, algorithms and requirements are reused, and they are re-specified here.
> **Convention:** `TO VERIFY: <link>` marks every sponsor SDK, endpoint, address or behaviour we have not confirmed from official docs. No code may depend on a TO VERIFY item until someone has checked it and replaced the marker with the confirmed fact and the date.

---

## 1. One-line pitch

**An AI agent that pays a small team's overseas freelancers and suppliers in their local stablecoin, on time, and can never spend beyond the limits the owner sets.**

## 2. Problem

Small teams such as studios, agencies and early startups increasingly hire freelancers and suppliers in Nigeria, Indonesia, Argentina, Brazil, Mexico and Colombia. Paying them today means:

1. **FX friction.** The team holds USD stablecoins, but the freelancer needs local currency to spend. Someone has to convert, often late, at a bad rate, or the freelancer absorbs the cost.
2. **Missed due dates.** Payroll and invoices are tracked in spreadsheets, and paying is a manual chore that slips.
3. **Delegation is all-or-nothing.** Handing an agent or bot a private key means it can drain the treasury. Not delegating means the founder stays the bottleneck.

## 3. Solution

PayLadder keeps a list of **obligations**: who is paid, in which local stablecoin, how much, and when. Shortly before each due date the agent:

1. requests a **Textile FX RFQ quote** for USD₮ → the recipient's local stablecoin (cNGN / IDRX / wARS / wBRL / wMXN / wCOP);
2. converts **just in time**, only the amount needed, so the team never holds more local currency than it must pay out;
3. pays the **named external recipient**;
4. writes every decision and transaction to an **audit log** with Celoscan links.

The agent acts from the owner's **non-custodial Altana smart wallet** under a **session key**. The key has an onchain **spend cap**, a **contract allowlist** and an **expiry**, and the owner can **revoke it in one transaction**. If the agent's server or key is compromised, the attacker can do no more than the owner already allowed, and the owner can cut them off with one click.

Every mainnet transaction carries the hackathon **attribution tag**. The agent has an **ERC-8004 identity**.

### Cash Ladder (simplified from RunwayMind)

RunwayMind's Cash Ladder invested idle capital and pulled it back before deadlines. PayLadder keeps only the timing idea:

| Concept | PayLadder meaning |
|---|---|
| Obligation | `recipient`, `localToken`, `amountLocal` (integer base units), `dueAt`, `kind` (`PAYROLL` / `INVOICE` / `GRANT`), optional recurrence |
| Conversion window | Convert no earlier than `dueAt − leadTime` (default 24 h) and no later than `dueAt − safetyMargin` (default 2 h) |
| Hold rule | The local-stablecoin balance after a payout must be ≤ dust tolerance. We never pre-buy local currency for later obligations. |
| Runway | One number: `floor(USD₮ balance ÷ average daily USD₮ outflow of the next 30 days)` in days. No scenarios and no stress tests. |

## 4. Named-user story

> ⚠️ **TO FILL by 3 Dec.** Judges score "named user with a real job done" at 25% in *both* tracks. The persona below is a placeholder that shows the shape of the story. It must be replaced by a **real person outside the team** who agrees to be named and receives a real payment for real work. Do not present the persona as real.

**Persona (placeholder):** *Minh runs a 4-person design studio in Ho Chi Minh City. The studio keeps its cash in USD₮. Every two weeks Minh pays Tunde, a front-end developer in Lagos who wants naira for rent and groceries, and once a month Ana, an illustrator in São Paulo who wants reais. Minh currently pays both by hand, converts late, and does not want to give a bot the keys to the treasury.*

**Job done with PayLadder:**
1. Minh connects their Altana smart wallet and grants the PayLadder agent a session key: **≤ 100 USD₮ per 7 days, only the Textile FX and payout-token contracts, expires 31 Dec**.
2. Minh adds Tunde's invoice: **25,000 cNGN, due Thu 4 Dec**.
3. On 3 Dec the agent gets a Textile quote, converts just enough USD₮ to cNGN, and pays Tunde before the due date. Minh sees the payment, the rate, the fee and the Celoscan link in the audit log.
4. Minh revokes the key in one transaction whenever they want.

**Forced-conversion guard:** each recipient must *choose* their local stablecoin and have a credible use for it (for example, spending it locally or off-ramping). If a recipient prefers USD₮, we do not convert "for the track". That recipient does not count toward Corridors.

## 5. Scope and requirements

Requirement IDs use the form `PL-<AREA>-<nn>`. Priorities: **MUST** = required for eligibility or the core demo; **SHOULD** = strongly improves the score; **COULD** = only if MUST and SHOULD are done by 5 Dec.

### 5.1 Hackathon compliance (all MUST)

| ID | Requirement | Source rule |
|---|---|---|
| PL-CMP-01 | All counted activity happens on **Celo mainnet (chain 42220)**. Celo Sepolia may be used for development only. | G1 |
| PL-CMP-02 | The agent is registered on **ERC-8004** *from the agent's wallet*, and the registration tx is tagged. Which address counts as "the agent's wallet" (Altana smart wallet or session-key signer) is an open question (Q-ID-1). Identity Registry per Celo docs: `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`. TO VERIFY: https://docs.celo.org/build-on-celo/build-with-ai/8004 | G2 |
| PL-CMP-03 | The GitHub repo is **public** from registration until judging, and contains only code written from 20 Nov 2026. | G3, G5 |
| PL-CMP-04 | **Every** mainnet transaction we originate carries the attribution tag. The tag is applied in exactly one place, the wallet/transaction client factory, before the first transaction is sent. Code that sends a transaction without going through that factory fails CI (see PL-TAG-02). | G4 |
| PL-CMP-05 | At least one **tagged Textile FX conversion** USD₮ → {cNGN, IDRX, wARS, wBRL, wMXN, wCOP} happens on mainnet **inside the real payout flow**, not as a standalone test. | Corridors |
| PL-CMP-06 | Local-stablecoin payments reach at least one **named recipient outside the team**. | Corridors |
| PL-CMP-07 | No arbitrage, no self-trading, no acting as a Textile maker. Conversion is **one-way USD₮ → local only**, sized to an obligation. We never convert local → USD₮ and never fill our own orders. | Corridors |
| PL-CMP-08 | The agent acts from a **non-custodial Altana smart wallet** under a **session key the owner grants**, with spend cap, contract allowlist and expiry **enforced onchain**, and **revocable in one transaction**. | Altana |
| PL-CMP-09 | Our traction claims exclude gas paid by a sponsor or paymaster. | G7 |

### 5.2 Product requirements

| ID | Priority | Requirement |
|---|---|---|
| **Obligations** | | |
| PL-OBL-01 | MUST | Owner creates, edits and cancels obligations (recipient, local token, amount in local units, due date, kind, memo). Validated with zod. Amounts are stored as integer base-unit strings. |
| PL-OBL-02 | MUST | Recipients are a separate entity: name, country, payout address, preferred local token, and an `external: true/false` flag (team member or not). Only the owner can add or change a payout address, and every change is audited. |
| PL-OBL-03 | SHOULD | Recurring obligations (every N days, monthly). The next instance is created when the current one is paid. |
| PL-OBL-04 | MUST | Obligation states: `SCHEDULED → QUOTED → CONVERTED → PAID`, or `FAILED` / `CANCELLED` / `SKIPPED_DRY_RUN`. Every transition is logged. |
| **FX and payout (Corridors)** | | |
| PL-FX-01 | MUST | Requests a Textile FX RFQ quote for the exact local amount needed, plus a configurable dust buffer. TO VERIFY quote API, request/response shape and whether exact-output quotes exist: <Textile FX docs link — obtain from hackathon page / Textile office hours> |
| PL-FX-02 | MUST | Rejects a quote if the rate deviates from a reference rate by more than `maxDeviationBps` (default 150), if it expires before submission, or if the total USD₮ cost exceeds the obligation's `maxUsdt`. The reference source is TO VERIFY; candidates are a second Textile quote or a public FX feed. |
| PL-FX-03 | MUST | Executes the conversion through Textile (LimitOrderReactor `0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3`, TO VERIFY on Celoscan and in Textile docs) from the Altana wallet under the session key. |
| PL-FX-04 | MUST | Just-in-time window: the conversion runs only within `[dueAt − leadTime, dueAt − safetyMargin]`. If the conversion fails, the agent retries with a fresh quote until `dueAt − safetyMargin`, then marks the obligation FAILED and alerts the owner. |
| PL-FX-05 | MUST | Pays the recipient the exact `amountLocal`. If Textile can settle the output directly to the recipient, use that: one tx, and no local balance ever sits in the wallet (Q-TX-3). Otherwise, run swap → transfer, batched in one user operation if Altana supports batching. |
| PL-FX-06 | MUST | Integer base-unit math only (bigint), no floats. Token decimals are **read onchain at startup** and must match the config, or the agent refuses to start. USD₮ is expected to use 6 decimals and wFIAT 18; cNGN and IDRX decimals are TO VERIFY. Rounding always favours the recipient for the payout amount and the owner for the cost cap. |
| PL-FX-07 | SHOULD | Two corridors in production (cNGN plus one of wBRL / IDRX / wMXN / wCOP / wARS), chosen by where we have a real recipient. Ship one corridor first. |
| **Bounded agent (Altana)** | | |
| PL-WAL-01 | MUST | Owner UI to **grant** a session key: spend cap (amount + period), contract allowlist (USD₮, Textile contracts, payout tokens; ERC-8004 registry only if needed), expiry. The SDK is TO VERIFY: <Altana docs link — obtain from hackathon page / Altana office hours> |
| PL-WAL-02 | MUST | Owner UI to **revoke** the session key in one transaction, with its Celoscan link. After revocation the agent detects the failure, stops, and logs `SESSION_REVOKED`. |
| PL-WAL-03 | MUST | The agent signs only with the session key. The owner key never reaches the server. |
| PL-WAL-04 | MUST | Off-chain pre-checks mirror the onchain limits (remaining cap, allowlist, expiry) so the agent does not send transactions that would fail. **These pre-checks are a convenience, not the security boundary.** The demo must show onchain enforcement with the pre-checks disabled. |
| PL-WAL-05 | MUST | **Compromised-agent demo:** a script uses the leaked session key to try (a) a USD₮ transfer to an attacker address, (b) a call to a contract that is not allowlisted, (c) a spend above the cap, (d) any call after the owner revokes. All four must be rejected onchain or by the wallet's validation, with evidence (revert reason or bundler rejection plus a link). |
| PL-WAL-06 | SHOULD | Recipient restriction. If Altana can restrict token `transfer` recipients, allowlist only registered recipients. If it cannot, document the residual risk honestly: a compromised key could send up to the cap in local stablecoin to any address. The JIT hold rule keeps that balance near zero. A tiny custom contract is a fallback only if it is strictly needed (see Architecture §6). |
| PL-WAL-07 | SHOULD | Mode switch: **APPROVE** (the owner clicks Approve on each planned payout; default for the first mainnet runs) or **AUTO** (the agent executes within the cap). |
| **Attribution tag** | | |
| PL-TAG-01 | MUST | The attribution tag (ERC-8021 data suffix, per Celo docs) is appended by the single transaction-client factory for every tx and user operation we originate. TO VERIFY package name, encoding, and how it applies to ERC-4337 user ops and to Textile fills sent by a maker: https://docs.celo.org/build-on-celo/attribution-tags |
| PL-TAG-02 | MUST | Post-send verification: after every mainnet tx the agent decodes the tag from the mined tx and marks the audit row `tagVerified`. An untagged tx raises a critical alert and pauses AUTO mode. A CI lint rule forbids importing viem's `createWalletClient` outside the factory. |
| **Audit** | | |
| PL-AUD-01 | MUST | Append-only audit log: timestamp, actor (`agent` / `owner` / `system`), action, inputs (quote id, rate, amounts), outputs, tx hash, Celoscan link, `tagVerified`, dry-run flag. |
| PL-AUD-02 | MUST | The audit log is visible in the UI and exportable as JSON for the submission. |
| PL-AUD-03 | SHOULD | Short LLM explanation for each payout decision, generated only from facts the engine has already computed. The LLM never produces amounts, addresses or calldata. |
| **Safety and operations** | | |
| PL-OPS-01 | MUST | **Dry-run mode** (`DRY_RUN=true` by default) runs the full flow: real quotes and simulation (`eth_call` / user-op simulation) with no broadcast. Mainnet broadcast requires `DRY_RUN=false` **and** `MAINNET_ARMED=true`. |
| PL-OPS-02 | MUST | Small-amount limits in config: per-payout max 30 USD₮ and session cap ≤ 100 USD₮ per 7 days during the hackathon. |
| PL-OPS-03 | MUST | The scheduler is idempotent: a crash or restart never double-pays. A payout acquires a DB lock on the obligation and checks onchain for a prior payout before it sends. |
| PL-OPS-04 | SHOULD | Dashboard: upcoming obligations, next conversion time, USD₮ balance, runway in days, session-key status (cap used / remaining, expiry), and the audit log. |
| **Optional bonus** | | |
| PL-X402-01 | COULD | The agent pays for 1–2 services it really needs (for example, a reference FX rate or a notification/email service) over **x402** via the buy marketplace (usebuy.ai), **inside the Altana cap** and tagged. Blocked until Q-X402-1 (ERC-1271 / smart-wallet signatures) is answered. TO VERIFY: https://docs.celo.org/build-on-celo/build-with-ai/x402 |
| PL-ID-02 | COULD | Self Agent ID for the agent. TO VERIFY: https://docs.celo.org/build-on-celo/build-with-ai/self-agent-id |

### 5.3 Out of scope

Yield or investing of any kind, stress tests, multiple treasuries, SaaS onboarding, natural-language obligation entry, local → USD₮ conversion, fiat off-ramp, and non-listed corridors (VND, THB, PHP, and so on). See `REMOVED.md`.

## 6. Mapping to judging criteria

Both tracks use the same four criteria, each weighted 25%.

| Criterion | Stablecoin Corridors (Textile FX) | Altana Smart Agentic Wallets | Requirements that deliver it |
|---|---|---|---|
| **Quality of execution** | Quote → validate → convert → pay runs end-to-end on mainnet; correct decimals; JIT window; idempotent; dry-run | Session key with all four controls enforced onchain; one-tx revoke shown live; compromised-agent demo | PL-FX-01…06, PL-WAL-01…05, PL-OPS-01…03, PL-TAG-01…02 |
| **Clear value proposition** | "Your freelancer gets naira or reais on the due date; you never touch FX or hold extra local currency" | "Delegate payroll to an agent without giving it your treasury" | §2–§4, PL-OPS-04 |
| **Initial traction (tagged onchain activity)** | Real tagged USD₮ → local conversions inside payouts; the audit-log JSON lists each tx with `tagVerified` | Real tagged user ops from the session key; grant and revoke txs | PL-CMP-04/05, PL-TAG-02, PL-AUD-02 |
| **Named user, real job done** | A named external recipient paid for real work (target: ≥ 2 payouts, ≥ 1 recipient by 4 Dec) | A named owner who granted the key (ideally not a team member) | PL-CMP-06, §4 |

**Traction targets (realistic, small money):** first external payout by **4 Dec**; by 7 Dec, ≥ 3 tagged conversions, ≥ 2 external recipients, ≥ 1 corridor (stretch: 2), a recorded grant → payout → revoke cycle, and ERC-8004 registration.

## 7. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Altana or Textile SDK not available or not documented in time | Blocks the MUST items | Ask on Day 0–1 (see `03_OPEN_QUESTIONS.md`); build behind interfaces so a fake works in tests |
| Textile is a signed-order (reactor) model where the maker submits the fill tx | Our tag may not be on the conversion tx; the smart wallet must sign orders (ERC-1271) | Q-TX-1, Q-TAG-2. Highest-priority office-hours question |
| No real external recipient | Lose 25% in both tracks | Start recruiting on Day 0; aim for 2–3 candidates; pay for small real jobs (translations, icons, code review) |
| Real money lost to a bug | Small, bounded by the cap | Dry-run by default, APPROVE mode, per-payout max, session cap ≤ 100 USD₮ |
| Mixed decimals (6 / 18 / unknown) | Wrong payout by 10¹² | Decimals read onchain plus config assert; property tests on conversion math |
| Copied code from the old repo | Disqualification risk (G5) | Fresh repo and fresh history; no file copied from RunwayMind |
