# 00 — Project Overview: PayLadder

> **Status:** design v0.2, 1 Dec 2026. Updated after reading the official Textile FX, Altana and Celo docs and the hackathon FAQ. Replaces v0.1 (30 Nov).
> **Hackathon:** Celo "Agents Open for Business". Submissions close **Mon 7 Dec 2026, 09:00 GMT (16:00 ICT)**.
> **Tracks targeted:** (1) Stablecoin Corridors (Textile FX) and (2) Altana Smart Agentic Wallets. A project can win in at most two tracks, and these two share one money flow.
> **Code rule:** all code is written from 20 Nov 2026 in a **new repository**. Nothing is copied or ported from the RunwayMind repo. Only ideas, algorithms and requirements are reused, and they are re-specified here.
> **Convention:** facts confirmed from official docs are listed in §0 with their source. `TO VERIFY` marks what is still unconfirmed. No code may depend on a `TO VERIFY` item until someone has checked it, replaced the marker with the fact, and added the date.

---

## 0. Confirmed integration facts (checked 1 Dec 2026)

| # | Fact | Source |
|---|---|---|
| F1 | Altana is live on Celo mainnet (42220). SDK `@altananetwork/sdk` exports `CELO` and `CELO_SEPOLIA` (11142220) from 1.0.0. Use `^1.2.0`. | docs.celo.org/build/agents/altana.md |
| F2 | A session has a spend cap **per token per fixed UTC period** (day from 00:00 UTC, week from Monday, month from the 1st), an allowlist of **contracts and methods**, and an expiry. A call outside them **reverts**. A revoked session cannot be reactivated. Caps cannot be raised: grant a new session. | docs.celo.org/build/agents/altana.md |
| F3 | Spend `limit` is in the token's smallest unit. USD₮ on Celo uses 6 decimals. Relay fees are paid **out of the session's spend cap**; pass `feeToken` (USD₮) and leave headroom. | docs.altana.network/sdk/grant-session |
| F4 | `permissions.calls` omitted = unrestricted. Always set both `calls` and `spend`. | docs.altana.network/sdk/grant-session |
| F5 | The KeyStore registration fee is paid in **CELO**, also when relay fees are paid in USD₮. A new wallet pays it twice on its first grant. Keep some CELO in the wallet. | docs.celo.org/build/agents/altana.md |
| F6 | Altana tags every `execute` with ERC-8021: `createClient({ chains:[CELO], appCode:["payladder","celo_<our code>"] })`. In a batch the tag goes on the **last call that has data**. `parseAttribution(tx.input)` reads it back. Session keys send the same tag. | docs.altana.network/sdk/attribution |
| F7 | Persist a session as `serializeSession(session)` (no secret) plus the session private key stored separately. Never `JSON.stringify` a `Session`. | docs.altana.network/sdk/grant-session |
| F8 | Textile FX corridors live on Celo: cNGN, wARS, wBRL, wMXN, wCOP, IDRX ↔ USDT (and others). | fx-docs.textilecredit.com |
| F9 | Textile RFQ v2: `POST /v2/rfq/preview` (indicative, no taker), `POST /v2/rfq/request` (firm, bound to `taker`), `POST /v2/rfq/{id}/submit`, `GET /v2/rfq/{id}`, `POST /v2/rfq/{id}/cancel`. Base URL `https://api.textilecredit.com/v2`. | fx-docs.textilecredit.com/api/v2/rfq.html |
| F10 | We are the taker: approve `takerPays` of the sell token to `quote.reactor`, then **send `transactions.swap`** from the taker wallet. Makers only sign orders. Output lands in the **taker** wallet; there is no recipient field. | same |
| F11 | Exact-output is supported (`buyAmount`). Minimum size ≈ **$1** notional on mainnet. | same |
| F12 | Firm quote TTL ≤ **60 s** (`expiresAt` can be sooner). `request` can block up to ~70 s: client timeout **75 s**. `claimToken` is returned once; store it. | same |
| F13 | Without an API key, the first firm request needs `takerProof`, an EIP-712 signature by the taker wallet. With a partner API key (`Authorization: Bearer`), no proof is needed. | same |
| F14 | USD₮-style tokens reject `approve(nonzero → nonzero)`: reset to 0 first. | same |
| F15 | Hackathon FAQ: request Textile quotes and append **our** tag; if using a Textile API key, leave `includeAttribution` **off** so ours is the only tag. x402 payments do not carry tags yet. | hackathon FAQ |
| F16 | Hackathon FAQ: an independent user is a wallet outside the team **and not funded by us or our main funder**. Sponsored gas is fine: they count signers and authorisers. | hackathon FAQ |

## 1. One-line pitch

**An AI agent that pays a small team's overseas freelancers and suppliers in their local stablecoin, on time, and can never spend beyond the limits the owner sets.**

## 2. Problem

Small teams such as studios, agencies and early startups increasingly hire freelancers and suppliers in Nigeria, Indonesia, Argentina, Brazil, Mexico and Colombia. Paying them today means:

1. **FX friction.** The team holds USD stablecoins, but the freelancer needs local currency to spend. Someone has to convert, often late, at a bad rate, or the freelancer absorbs the cost.
2. **Missed due dates.** Payroll and invoices are tracked in spreadsheets, and paying is a manual chore that slips.
3. **Delegation is all-or-nothing.** Handing an agent or bot a private key means it can drain the treasury. Not delegating means the founder stays the bottleneck.

## 3. Solution

PayLadder keeps a list of **obligations**: who is paid, in which local stablecoin, how much, and when. Shortly before each due date the agent:

1. shows the owner a **Textile preview price** and a maximum USD₮ cost (APPROVE mode), or checks it against the owner's rules (AUTO mode);
2. requests a **firm Textile quote** for the exact local amount, and executes it **immediately** (the quote lives ≤ 60 s);
3. converts and pays in **one Altana batch**: `approve → swap → transfer to recipient`, so the local stablecoin never rests in the wallet;
4. writes every decision and transaction to an **audit log** with Celoscan links and the decoded attribution tag.

The agent acts from the owner's **non-custodial Altana smart wallet** under a **session key**. The key has onchain **spend caps per token** (USD₮ and each local token), a **contract-and-method allowlist** and an **expiry**, and the owner can **revoke it in one transaction**. If the agent's server or key is compromised, the attacker can do no more than the owner already allowed, and the owner can cut them off at once.

Every mainnet transaction carries the hackathon **attribution tag**. The agent has an **ERC-8004 identity**.

### Cash Ladder (simplified from RunwayMind)

| Concept | PayLadder meaning |
|---|---|
| Obligation | `recipient`, `localToken`, `amountLocal` (integer base units), `dueAt`, `kind` (`PAYROLL` / `INVOICE` / `GRANT`), `maxUsdt` |
| Conversion window | Convert no earlier than `dueAt − leadTime` (default 24 h) and no later than `dueAt − safetyMargin` (default 2 h) |
| Hold rule | Conversion and payout happen in the same batch, so the local balance after a payout is ≤ dust. We never pre-buy local currency. |
| Runway | One number: `floor(USD₮ balance ÷ average daily USD₮ outflow of the next 30 days)` in days. |

## 4. Named-user story

> ⚠️ **TO FILL by 3 Dec.** Judges score "named user with a real job done" at 25% in *both* tracks. The persona below is a placeholder. It must be replaced by **real people outside the team** who agree to be named and receive a real payment for real work. Do not present the persona as real.

**Persona (placeholder):** *Minh runs a 4-person design studio in Ho Chi Minh City. The studio keeps its cash in USD₮. Every two weeks Minh pays Tunde, a front-end developer in Lagos who wants naira, and once a month Ana, an illustrator in São Paulo who wants reais. Minh pays both by hand today and does not want to give a bot the keys to the treasury.*

**Job done with PayLadder:**
1. Minh's Altana wallet grants the PayLadder agent a session key: **≤ 40 USD₮ per day, ≤ the matching amount of cNGN and wBRL per day, only USD₮ `approve`, Textile reactor and token `transfer`, expires 31 Dec**.
2. Minh adds Tunde's invoice: **25,000 cNGN, due Fri 4 Dec**.
3. On 3 Dec Minh approves the preview ("≤ 18.50 USD₮"). The agent gets a firm quote, converts and pays Tunde in one transaction. Minh sees the rate, fee and Celoscan link in the audit log.
4. Minh revokes the key in one transaction whenever they want.

**Independent-user rules (F16):**
- Recipients use **their own existing wallets**. We do not create wallets for them and **never send them CELO or any token for gas**.
- The **payer** (wallet owner) is ideally a real small team outside ours that funds its own Altana wallet. A team member as payer is the fallback (Q-RULE-3).
- **Forced-conversion guard:** each recipient chooses their local stablecoin and has a real use for it. A recipient who prefers USD₮ is paid in USD₮ and does not count toward Corridors.

## 5. Scope and requirements

Requirement IDs use `PL-<AREA>-<nn>`. **MUST** = required for eligibility or the core demo. **SHOULD** = strongly improves the score. **COULD** = only if MUST and SHOULD are done by 5 Dec evening. **LATER** = pitch only.

### 5.1 Hackathon compliance (all MUST)

| ID | Requirement | Source rule |
|---|---|---|
| PL-CMP-01 | All counted activity happens on **Celo mainnet (42220)**. Celo Sepolia (11142220) for Altana development only. | G1 |
| PL-CMP-02 | The agent is registered on **ERC-8004 from the agent's wallet** = the **Altana smart wallet address**, through a tagged `execute`. Registry and method per docs.celo.org/build/agents/8004.md and docs.altana.network/sdk/erc8004 (TO VERIFY exact call). | G2 |
| PL-CMP-03 | The GitHub repo is **public** from registration until judging, and contains only code written from 20 Nov 2026. | G3, G5 |
| PL-CMP-04 | **Every** mainnet transaction we originate carries our attribution code. Agent transactions get it from the Altana client's `appCode` (F6). The Altana client is created in exactly one factory. | G4 |
| PL-CMP-05 | At least one **tagged Textile FX conversion** USD₮ → {cNGN, IDRX, wARS, wBRL, wMXN, wCOP} on mainnet **inside the real payout flow**. Whether a batch whose tag sits on the final `transfer` counts as a tagged conversion is **Q-TAG-3 (P0)**. | Corridors |
| PL-CMP-06 | Local-stablecoin payments reach at least one **named independent recipient** (F16). | Corridors |
| PL-CMP-07 | No arbitrage, no self-trading, no acting as a Textile maker. Conversion is **one-way USD₮ → local**, sized to an obligation, and paid out in the same batch. | Corridors |
| PL-CMP-08 | The agent acts from a **non-custodial Altana smart wallet** under a **session key** granted by the owner, with spend caps, allowlist and expiry **enforced onchain**, revocable in one transaction. | Altana |
| PL-CMP-09 | Submission explains who pays gas/relay fees (the wallet, in USD₮) and that recipients are not funded by us. | G7, F16 |

### 5.2 Product requirements

| ID | Priority | Requirement |
|---|---|---|
| **Obligations** | | |
| PL-OBL-01 | MUST | Owner creates, edits and cancels obligations (recipient, local token, amount in local units, due date, kind, memo, `maxUsdt`). Validated with zod. Amounts stored as integer base-unit strings. |
| PL-OBL-02 | MUST | Recipients: name, country, payout address, chosen token, `external`, `consentToBeNamed`, `fundedByTeam=false` attestation. Only the admin can add or change an address; every change is audited. |
| PL-OBL-03 | COULD | Recurring obligations. |
| PL-OBL-04 | MUST | States: `SCHEDULED → AWAITING_APPROVAL → APPROVED → EXECUTING → PAID`, or `FAILED` / `CANCELLED` / `SKIPPED_DRY_RUN`. Every transition is logged. |
| **FX and payout (Corridors)** | | |
| PL-FX-01 | MUST | Preview with `POST /v2/rfq/preview` (exact-output `buyAmount`) for display and approval; firm quote with `POST /v2/rfq/request` (`taker` = Altana wallet) only at execution time. Client timeout 75 s. Store `rfqId` and `claimToken`. |
| PL-FX-02 | MUST | Reject a firm quote if `takerPays > approvedMaxUsdt`, if `takerPays > obligation.maxUsdt`, if the rate deviates from the reference by more than `maxDeviationBps` (default 150), or if less than 15 s remain before `expiresAt`. Reference = Textile Rates feed (fx-docs.textilecredit.com/api/rates.html, TO VERIFY shape) or the latest preview. |
| PL-FX-03 | MUST | Execute in **one Altana `execute` batch**: `[approve(reactor, 0) if allowance > 0] → approve(reactor, takerPays) → transactions.swap → localToken.transfer(recipient, amountLocal)`. Send `transactions.swap.data` exactly as returned. Then `POST /submit` with the tx hash. |
| PL-FX-04 | MUST | JIT window `[dueAt − leadTime, dueAt − safetyMargin]`. A rejected or expired quote is retried with a fresh firm quote (back off on `no_makers_online`, honour `retryAfterMs`) until `dueAt − safetyMargin`, then `FAILED` plus owner alert. |
| PL-FX-05 | MUST | After the batch, the wallet's local-token balance is ≤ dust. Any excess (exact-output rounding) is reported in the audit log, never converted back. |
| PL-FX-06 | MUST | Integer base-unit math only (bigint). Decimals **read onchain at startup**, asserted against config; the agent refuses to start on a mismatch. |
| PL-FX-07 | SHOULD | Second corridor in production, chosen by recipient #2. |
| **Bounded agent (Altana)** | | |
| PL-WAL-01 | MUST | Owner grants the session with the **admin key, never on the server** (CLI script run on the owner's machine). Policy: `calls` = USD₮ `approve`, Textile reactor (method TO VERIFY from `swap.data` selector), each local token `transfer`; `spend` = daily cap on USD₮ **and on every local token**; `feeToken` = USD₮; expiry. |
| PL-WAL-02 | MUST | Owner revokes in one transaction (CLI script; web button SHOULD). The agent detects the revert/validation error, logs `SESSION_REVOKED` and stops. |
| PL-WAL-03 | MUST | The agent signs only with the session key, restored with `deserializeSession`. The admin key never reaches the server. Do not run the Altana MCP server on the agent machine (it holds the admin key). |
| PL-WAL-04 | MUST | Off-chain pre-checks mirror the limits, but are a convenience only. `PRECHECKS_DISABLED=true` must still be safe. |
| PL-WAL-05 | MUST | **Compromised-agent demo:** with the session key, try (a) USD₮ `transfer` to an attacker, (b) a call to a non-allowlisted contract, (c) a local-token transfer above its cap, (d) any call after revoke. All four rejected, with evidence. |
| PL-WAL-06 | MUST | Residual risk documented: a leaked key can move at most the remaining daily caps, to the allowlisted methods only. Per-token caps replace the old `PayoutRouter` idea (dropped). |
| PL-WAL-07 | SHOULD | Modes: **APPROVE** (default; owner approves the preview and a max USD₮ cost) and **AUTO** (executes when `takerPays ≤ perPayoutMaxUsdt` and the deviation check passes). |
| **Attribution** | | |
| PL-TAG-01 | MUST | One factory `createPayladderAltanaClient()` passes `appCode: ["payladder", ATTRIBUTION_CODE]`. No other module calls the SDK's `createClient` or viem's `createWalletClient`; a test greps the source tree and fails if one does. |
| PL-TAG-02 | MUST | After every mainnet tx, read it and run `parseAttribution(tx.input)`. Store `tagVerified` and the codes. An untagged tx raises a critical event and forces APPROVE mode. |
| **Audit** | | |
| PL-AUD-01 | MUST | Append-only audit log: timestamp, actor, action, inputs (rfqId, rate, amounts), tx hash, Celoscan link, `tagVerified`, dry-run flag. |
| PL-AUD-02 | MUST | Audit log in the UI and exportable as JSON; `EVIDENCE.md` generated from it. |
| PL-AUD-03 | COULD | LLM explanation built only from computed facts. Never touches amounts, addresses or calldata. |
| **Safety and operations** | | |
| PL-OPS-01 | MUST | `DRY_RUN=true` by default: preview + firm quote + simulation, no broadcast (cancel the RFQ after). Broadcast needs `DRY_RUN=false` **and** `MAINNET_ARMED=true`. |
| PL-OPS-02 | MUST | Hackathon limits: per-payout max 30 USD₮; USD₮ session cap ≤ 40/day; week budget ≤ 150 USD₮. |
| PL-OPS-03 | MUST | No double pay: obligation row locked; a payout in `EXECUTING` after a restart is reconciled with `GET /v2/rfq/{id}` and the recipient's token transfer before any retry. |
| PL-OPS-04 | SHOULD | Dashboard: upcoming obligations, next conversion time, USD₮ balance, runway, session status (cap used, expiry), audit log. |
| PL-OPS-05 | MUST | Secrets only in `.env` (gitignored): session private key, Textile API key, attribution code. `.env.example` lists every variable with no values. |
| **Optional** | | |
| PL-ID-02 | COULD | Self Agent ID. |
| PL-X402-01 | LATER | Paying a genuinely needed service over x402. Not tagged (F15), not needed for the reference rate (Textile has a rates feed). |

### 5.3 Out of scope

Yield or investing, stress tests, multiple treasuries, SaaS onboarding, natural-language entry, local → USD₮ conversion, fiat off-ramp, non-listed corridors (VND, THB, PHP …), the conditional `PayoutRouter` contract, SIWE. See `REMOVED.md`.

## 6. Mapping to judging criteria

Both tracks: four criteria, 25% each.

| Criterion | Stablecoin Corridors | Altana | Delivered by |
|---|---|---|---|
| **Quality of execution** | Preview → approve → firm quote → one-batch convert-and-pay on mainnet; exact output; correct decimals; JIT; no double pay | Per-token caps, method allowlist, expiry, one-tx revoke shown live; attack demo | PL-FX-*, PL-WAL-*, PL-OPS-* |
| **Clear value proposition** | "Your freelancer gets naira or reais on the due date; you never hold extra local currency" | "Delegate payroll to an agent without giving it your treasury" | §2–§4 |
| **Initial traction** | Tagged conversions inside real payouts; `EVIDENCE.md` with `tagVerified` | Tagged session-key transactions, grant and revoke | PL-CMP-04/05, PL-TAG-02, PL-AUD-02 |
| **Named user, real job** | Named independent recipients paid for real work | Named owner who granted the key | PL-CMP-06, §4 |

**Traction targets:** first independent payout by **Fri 4 Dec**; by 7 Dec ≥ 3 tagged conversions, ≥ 2 independent recipients, ≥ 1 corridor (stretch 2), a recorded grant → pay → attack → revoke cycle, ERC-8004 registration.

## 7. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Tag on the final `transfer` (not on `swap.data`) is not credited as a Textile conversion | Corridors evidence weaker | Q-TAG-3 to DevRel on 1–2 Dec. Fallback: put the swap last in the batch and the transfer in a second tagged `execute` |
| Smart wallet cannot produce `takerProof` | No firm quote without API key | Request a Textile partner API key now (F13) |
| Altana relay latency eats the 60 s quote window | Expired quotes | Execute immediately after `request`; skip if < 15 s left; measure on Day 2 |
| No real independent recipient | Lose 25% in both tracks | Recruit 2–3 now; pay for small real jobs |
| Real money lost to a bug | Bounded by caps | Dry-run default, APPROVE mode, per-payout max, daily caps |
| Mixed decimals | Wrong payout by 10¹² | Decimals read onchain + assert; table tests |
| Copied code from the old repo | Disqualification | Fresh repo; no file copied |
