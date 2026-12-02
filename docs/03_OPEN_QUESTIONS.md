# 03 — Open questions for office hours

> **P0** = blocks a MUST requirement or the 4 Dec payout; ask on Day 0–1, in writing. **P1** = affects design quality; ask by Day 2. **P2** = nice to know.
> Record each answer with the date, the person and a link in this file, then remove the matching `TO VERIFY` markers in 00/01.

## Celo DevRel / organizers

| ID | P | Question | Why it matters |
|---|---|---|---|
| Q-TAG-1 | P0 | We use an Altana (ERC-4337-style?) smart wallet. Where must the ERC-8021 attribution suffix go for a user op to be credited: the user op `callData`, the inner calls, or the bundler's outer `handleOps` tx, which we do not control? Is `@celo/attribution-tags` `verifyTx` able to read it in that case? | PL-CMP-04, PL-TAG-01. Untagged txs are never credited |
| Q-TAG-2 | P0 | If Textile's conversion is settled by a **maker's** fill transaction (signed-order model), whose tx needs our tag, and how is a conversion attributed to us? | PL-CMP-05, our core Corridors evidence |
| Q-ID-1 | P0 | "Registered on ERC-8004 *from the agent's wallet*": should the registering address be the Altana smart wallet (owner's), or the session-key signer? Does a registration made before 20 Nov count? Is the Identity Registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` (per docs.celo.org) the one judges check, versus the Self Agent ID registry? | PL-CMP-02 |
| Q-RULE-1 | P0 | **Self-trading check:** our flow is "team's Altana wallet (taker) buys cNGN from a third-party Textile maker, then transfers it to an external freelancer for real work". Please confirm this is compliant. Also: do test conversions whose output goes to a team wallet count against us, or are they just not credited? | PL-CMP-07 |
| Q-RULE-2 | P1 | Gas: if Altana or a paymaster sponsors user-op gas, does the conversion/payout still count as traction (with only the gas excluded)? Should we pay gas ourselves (for example, in USD₮ via fee abstraction) to be safe? | PL-CMP-09, G7 |
| Q-RULE-3 | P1 | What evidence do judges want for "named user, real job done": a public name and handle, an invoice, a short video from the recipient? Is the *payer* allowed to be a team member if the *recipients* are external? | Track scoring, 25% |
| Q-RULE-4 | P2 | Is there a minimum traction threshold or a required demo-video length? | Submission |

## Altana

| ID | P | Question | Why it matters |
|---|---|---|---|
| Q-ALT-1 | P0 | Is Altana live on **Celo mainnet** today? Where are the official SDK and docs, which package name and version, and is there a Celo Sepolia deployment for development? | PL-CMP-08, everything in PL-WAL |
| Q-ALT-2 | P0 | Can a session-key policy restrict **function selectors** and **arguments** (for example, allow `USD₮.approve(spender = Textile)` only, and `cNGN.transfer(to ∈ {registered recipients})` only)? Or only target contracts? | PL-WAL-06; decides the conditional `PayoutRouter` |
| Q-ALT-3 | P0 | How is the **spend cap** measured: per token, in USD₮ only, in USD value across tokens, per period or lifetime? Does a `transfer` of cNGN count against a USD₮ cap? | PL-WAL-01, attack demo (c) |
| Q-ALT-4 | P1 | Can one user op **batch** `approve → swap → transfer` atomically under a session key? | PL-FX-05, no stranded local balance |
| Q-ALT-5 | P1 | When a session key violates the policy, is it rejected at bundler validation (no tx onchain) or does it revert onchain? What is the best evidence to show judges? | PL-WAL-05 demo |
| Q-ALT-6 | P1 | Is revoke exactly **one owner transaction**, and is it effective in the same block? Can the owner revoke from a mobile or passkey signer? | PL-WAL-02 |
| Q-ALT-7 | P1 | Does the Altana wallet support **ERC-1271** `isValidSignature` for signatures made by the **session key** (not only the owner)? Are EIP-712 and Permit2 signatures accepted? | Q-TX-2, Q-X402-1 |
| Q-ALT-8 | P2 | Who pays gas: the wallet in CELO, a USD₮ fee currency, or an Altana paymaster? | Q-RULE-2 |

## Textile FX

| ID | P | Question | Why it matters |
|---|---|---|---|
| Q-TX-1 | P0 | What is the **RFQ v2 flow** exactly: do we get calldata to submit ourselves, or do we sign an order (EIP-712 / Permit2) that a maker fills via `LimitOrderReactor 0xa9AA…35b3`? Where are the docs, the API base URL and auth (API key)? Is there a sandbox or Sepolia environment? | PL-FX-01/03 |
| Q-TX-2 | P0 | If we sign orders: does the reactor accept **smart-contract-wallet signatures (ERC-1271)**, specifically from an Altana wallet signing via a session key? | Core compatibility Altana × Textile |
| Q-TX-3 | P0 | Can the order's output **recipient** be a third-party address (the freelancer), so that local stablecoin never sits in our wallet? | PL-FX-05; may remove the need for any router |
| Q-TX-4 | P1 | Are **exact-output** quotes supported (for example, "I need exactly 25,000 cNGN")? What are the minimum and maximum sizes per corridor, and is liquidity live today for cNGN / IDRX / wARS / wBRL / wMXN / wCOP at 10–30 USD sizes? | PL-FX-01, small-money plan |
| Q-TX-5 | P1 | What are the quote validity window, the fee structure (spread vs explicit fee), and the fill latency? | PL-FX-02/04 |
| Q-TX-6 | P1 | Which **reference rate** do you recommend for sanity-checking quotes? | PL-FX-02 |
| Q-TX-7 | P2 | Confirm token decimals for **cNGN** and **IDRX** on Celo, and that the token addresses in our brief are the canonical ones. | PL-FX-06 |

## x402 / buy marketplace (optional bonus)

| ID | P | Question | Why it matters |
|---|---|---|---|
| Q-X402-1 | P1 | Can an x402 payment be made **from an Altana smart wallet**? The Celo facilitator (`api.x402.celo.org`, per docs.celo.org) presumably verifies an EIP-3009 / Permit-style signature. Does it accept **ERC-1271** signatures, and does USD₮ on Celo support the scheme for contract wallets? | PL-X402-01, go/no-go for the bonus |
| Q-X402-2 | P2 | On usebuy.ai, which services are available that an FX payout agent would genuinely need (FX reference rate, email/SMS notification)? Are those calls tagged/credited automatically, or do we tag the payment ourselves? | Avoid a forced, fake x402 use |

## Self Agent ID (optional)

| ID | P | Question | Why it matters |
|---|---|---|---|
| Q-SELF-1 | P2 | Does registering via the Self Agent ID registry also satisfy the ERC-8004 requirement, or should we register in the plain Identity Registry and add Self as optional? | PL-ID-02 vs PL-CMP-02 |

## Internal (team must decide, not sponsors)

| ID | Question | Deadline |
|---|---|---|
| Q-INT-1 | Which corridor is first? Default: **cNGN**, because Textile launched it with a cNGN partner, *unless* our first confirmed external recipient wants another listed token. | Day 0 |
| Q-INT-2 | Who is the named **payer** (owner of the Altana wallet)? A real small team outside ours is better; a team member is acceptable if the recipients are external (confirm via Q-RULE-3). | Day 1 |
| Q-INT-3 | What is the week's budget for real payouts and fees? Proposed ≤ 150 USD₮. | Day 0 |
| Q-INT-4 | If Altana × Textile cannot compose by 2 Dec 18:00 ICT, which fallback do we take (build plan, Day 2 checkpoint)? | Day 2 |
