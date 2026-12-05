# 03 — Open questions

> v0.2, 1 Dec 2026. **P0** = blocks a MUST item or the 4 Dec payout. **P1** = affects quality. **P2** = nice to know.
> Where to ask: hackathon Telegram `t.me/celoagenthackathons`, Celo office hours **Thu 3 Dec 12:00 GMT (19:00 ICT)**, Altana Telegram, Textile `contact@textilecredit.com`.
> Record each answer here with date, person and link, then remove the matching `TO VERIFY` in 00/01.

## A. Answered from official docs (1 Dec 2026)

| ID | Answer | Source |
|---|---|---|
| Q-ALT-1 | Altana is live on Celo mainnet; SDK `@altananetwork/sdk@^1.2.0`; Celo Sepolia 11142220 for testing. | docs.celo.org/build/agents/altana.md |
| Q-ALT-3 | Spend cap is per token, per fixed UTC period (day/week/month), in raw units. Relay fees count against the cap. | same + docs.altana.network/sdk/grant-session |
| Q-ALT-5 | A call outside the session's allowlist, cap or expiry reverts at validation. (Exact evidence format still to record on Day 4.) | docs.celo.org/build/agents/altana.md |
| Q-ALT-6 | Revoke is one transaction; a revoked session cannot be reactivated. | same |
| Q-ALT-8 | Relay fee paid by the wallet, in CELO or a listed stablecoin (`client.feeCurrencies()`); KeyStore registration fee in CELO. | same |
| Q-TAG-1 | Altana appends ERC-8021 via `appCode`, on the last call with data in a batch; `parseAttribution` reads it. | docs.altana.network/sdk/attribution |
| Q-TAG-2 | Not applicable: we (the taker) broadcast `transactions.swap`; makers only sign. | fx-docs.textilecredit.com/api/v2/rfq.html |
| Q-TX-1 | RFQ v2 = preview / request / submit / status / cancel at `https://api.textilecredit.com/v2`; taker approves `takerPays` to `quote.reactor` and sends `transactions.swap`. | same |
| Q-TX-2 | Order signatures are the makers', so ERC-1271 is not needed for orders. It **is** relevant for `takerProof` (see Q-TX-8). | same |
| Q-TX-3 | No recipient field; output lands in the taker wallet → batch a `transfer`. | same |
| Q-TX-4 | Exact-output supported (`buyAmount`); minimum ≈ $1 mainnet. Liquidity at our sizes: test on Day 1. | same |
| Q-TX-5 | Quote TTL ≤ 60 s; client timeout 75 s; fee in sell token inside `takerPays`. | same |
| Q-TX-6 | Textile publishes a Rates feed (fx-docs.textilecredit.com/api/rates.html); use it or the preview as reference. | docs index |
| Q-RULE-2 | Sponsored gas is fine; they count signers and authorisers. | hackathon FAQ |
| Q-TX-7 (part) | Decimals read onchain 2 Dec 2026: USD₮ 6, cNGN 6, IDRX **2**, wARS/wBRL/wMXN/wCOP 18; `symbol()` matches each brief address. Reactor address still open (Q-TX-7 below). | `scripts/check-tokens.ts` on Celo mainnet |
| Q-TAG-4 | `parseAttribution(input)` returns `undefined` when there is no tag (SDK 1.2.0 `dist/attribution.d.ts`); `appCode` codes follow `/^[a-z0-9_]{1,32}$/`, sent as `altana,<codes…>`. | docs.altana.network/sdk/attribution + SDK 1.2.0 types |
| Q-ALT-2 | Method scoping: `permissions.calls` entries are `{ to }`, `{ signature }` or `{ signature, to }` (AND). `signature` is a signature string such as `"transfer(address,uint256)"`, or the raw 4-byte hex selector. **No argument constraints** (spender / recipient) are documented. | docs.altana.network/concepts/sessions, SDK 1.2.0 `CallPermission` |
| Q-ALT-9 | When `feeToken` is a token already in `spend`, the SDK adds no extra cap: relay fees count against our 40 USD₮/day cap. Tokens not yet capped get `feeSpendLimit` (default 1 whole token/day). | SDK 1.2.0 `internal/feeTokenSelection.js` `addFeeSpendCaps` |
| Q-ALT-12 | **Read from the contract, 4 Dec 2026 21:33 ICT (read-only).** `KeyStoreController` 0x47bA5fc2…d1D6 (v1.1.1, Sourcify-verified) computes `getRegistrationFeeInWei() = registrationFeeUSD × 10^feed.decimals / feed.answer`. Mainnet: `registrationFeeUSD` = 5e17 (**$0.50**, 18-dec), feed 0x0568fD19…Ab7e "CELO / USD", 8 decimals, answer 5,485,000 = **$0.05485**/CELO → **9.1158 CELO** per registration (recomputed with bigint: matches). Units are consistent (18-dec USD × 1e8 / 8-dec price = wei). Sepolia (0x54eAb49d…A555): `registrationFeeUSD` = **$0.01**, CELO/USD $0.05515 → 0.1813 S-CELO. So the mainnet/Sepolia gap is the **USD fee (50×)**, not decimals. Not double-charged: a new wallet registers **two keys** (root/admin via `initialRegisterKey`, then the session key via `registerKey`), each $0.50; our wallet has 0 keys today. The SDK attaches 110% per registration (10.03 CELO) and the controller refunds the excess. First grant: ≈ 18.23 CELO net (≈ $1.00), wallet must hold ≈ 20.05 CELO + relay fees at inclusion; every later new session ≈ 9.12 CELO. The CELO price itself is the oracle's; not checked against an exchange. | KeyStoreController source (Sourcify), `eth_call` on forno, SDK 1.2.0 `internal/keystore.js` (`REGISTRATION_FEE_MARGIN_PERCENT = 110n`) |
| Q-TX-1b | Textile RFQ serves **Celo 42220**: keyless previews priced USD₮ → cNGN (2,000 cNGN = 1.388075 USD₮) and USD₮ → IDRX (25,000 IDRX = 1.358021 USD₮). The rfq.html examples only show chain 56. | `scripts/quote-probe.ts`, 2 Dec 2026, `docs/evidence/quotes/` |
| Q-TX-6b | Rates feed: `GET https://api.textilecredit.com/tickers?ticker_id=USDT_NGN` (unversioned, no auth), decimal-string `bid`/`ask`/`last_price`, target per base (NGN per USD₮). `bid` = net-of-fees rate for selling USD₮. `/pairs` lists USDT_NGN, USDT_WARS, USDT_WBRL, USDT_IDR, USDT_MXN, USDT_COP, … | fx-docs.textilecredit.com/api/rates.html, `GET /pairs` 2 Dec 2026 |
| Q-X402-1 | Altana wallets can pay x402 (`fetchWithX402`, `x402Tokens`), but x402 payments carry no tag and caps are checked off-chain only. Decision: x402 moved to LATER. | docs.celo.org + FAQ |

## B. Still open

### Celo DevRel / organizers

| ID | P | Question | Why |
|---|---|---|---|
| Q-TAG-3 | **P0** | Our conversion and payout run in **one Altana batch** (`approve → Textile swap → transfer`). Altana appends our ERC-8021 tag (`appCode` incl. our `celo_…` code) to the **last call with data** (the `transfer`), not to `transactions.swap.data`. Does this transaction count as a **tagged Textile FX conversion**? If not, is "swap as the last call of its own tagged execute" acceptable? | PL-CMP-05 |
| Q-ID-1 | **P0** | We plan to register ERC-8004 from the **Altana smart wallet address** (where the agent acts), via a tagged `execute`. Is that "the agent's wallet" you will check, and which registry address do judges read? **Note (Dec 4):** under EIP-7702 the Altana wallet *is* the admin EOA (`0xaC93…CB5E`), so `msg.sender` of `register()` = the wallet on file in the hackathon dashboard and the identity is minted to it. Registry we use: Celo mainnet `0x8004A169…a432` (docs.celo.org/build/agents/8004.md). The tx goes through the admin `execute` with our tag; agentURI = GitHub raw `docs/agent-card.json`. Still to confirm: that the dashboard's identity check reads this registry and accepts a URL (not data:) agentURI. | PL-CMP-02 |
| Q-RULE-1 | P0 | Confirm compliance: our wallet (taker) buys local stablecoin from a third-party Textile maker and pays it to an independent freelancer for real work, one-way only. Our pipe test on Day 2 pays a team wallet: is that simply not credited, or does it count against us? | PL-CMP-07 |
| Q-RULE-3 | P1 | Evidence wanted for "named user, real job done": public name/handle, invoice, a short message from the recipient? Is a team member acceptable as the **payer** if recipients are independent? | 25% of score |

### Altana

| ID | P | Question | Why |
|---|---|---|---|
| Q-ALT-4 | P1 | Confirm `execute(session, calls[])` runs calls atomically and in order (approve must land before the swap). Is there a simulate/dry-run call in the SDK? | PL-FX-03, PL-OPS-01 |
| Q-ALT-7 | P0 | Textile **does** verify `takerProof` from smart accounts via onchain EIP-1271 (and ERC-6492 for counterfactual ones) (authentication.html). Still open on the Altana side: can the wallet answer `isValidSignature` for a session-key signature (SDK says session signatures are accepted only from contracts approved with `approveSignatureChecker`), or must the admin key sign? Note: a verified proof grants ~12 h but is bound to the caller (session or client IP), so it must be sent from the agent server. Only needed without a Textile API key; `TextileFxProvider.request()` currently refuses without one. | Q-TX-8 |
| Q-ALT-11 | **P0** | SDK 1.2.0 `createClient` has an `agentIdentity` option, **on by default** (`dist/client.d.ts`): after a new wallet's first admin action the SDK registers the wallet in the chain's ERC-8004 agent registry in a separate transaction (`false` turns it off; an object sets `{ name, description, image, endpoint }`). Only `execute` and `grantSession` trigger it (not revoke). **Current default in D1-A3: `grant-session.ts` passes `agentIdentity: false`** unless run with `--agent-identity`. Team decision: keep default, pass `{ name: "PayLadder", … }`, or `false` and register in D2-A2? Ask Altana: is that auto-registration tx tagged with our `appCode`, and does it count as "registered from the agent's wallet" (Q-ID-1)? Not on docs.altana.network/sdk/setup or /attribution. | PL-CMP-02, PL-CMP-04 |
| Q-TAG-5 | **P0** | In SDK 1.2.0 only `execute`/`quoteExecute` receive the `appCode` tag (`dist/client.js`); `grantSession`, `revokeSession` and the ERC-8004 auto-registration do not. So our grant and revoke txs are **not tagged** with `celo_…`, which conflicts with PL-CMP-04 ("every mainnet tx we originate carries our code") and with the D1-A3 done-when ("grant tx tagVerified: true"). Ask organizers: are owner grant/revoke txs exempt, or must they be tagged? Ask Altana: can grant/revoke carry `appCode`? | PL-CMP-04 |
| Q-TAG-6 | **P0** | SDK 1.2.0 `prepareTaggedIntent` (`dist/internal/relay.js`): when the relay refuses the **tagged** calls for any reason, the SDK silently retries the same calls **untagged** and sends those if accepted. So a transaction can go out without our code and the SDK reports success. Mitigation in place: `verifyTag` on every tx hash (grant, register-agent, executor → `CRITICAL_UNTAGGED`). Ask Altana: can this fallback be disabled, or is a refusal of the tag itself ever expected on Celo? | PL-CMP-04 |
| Q-ALT-13 | P1 | No documented read of a session's **spent-this-period** per token (docs.altana.network/sdk/balances, /sdk/grant-session). The dashboard therefore cannot show "cap used / remaining" from the chain; `SessionWallet.status()` reports it as unknown. Is there a read (KeyStore / account `spendInfos`-style view) we may use? Fallback: sum our own audited spends per UTC day. | PL-OPS-04 |
| Q-ALT-14 | P1 | What does a session execute return **after a revoke**? docs.altana.network/sdk/revoke-session says only that it "reverts at validation"; /sdk/errors has no code for it (`session_expired` is for expiry). Also: does `quoteExecute` run the allowlist and spend-cap checks, or is it a fee quote only (/sdk/execute describes only the fee)? Until answered, `AltanaSessionWallet.execute` reads the key after any thrown refusal (`call_not_permitted`, spend limit, unknown) and reports `SESSION_REVOKED` when the key is gone; `scripts/demo-attack.ts --quote-only` is a rehearsal, never evidence. The D3-A1 run records exactly what the relay returns. | D3-A1, PL-WAL-04 |
| Q-FB-1 | P1 | Recipient feedback (`FEATURE_RECIPIENT_FEEDBACK`). Verified onchain (4 Dec): Reputation Registry `0x8004BAa1…9b63` (Sourcify-verified `ReputationRegistryUpgradeable`). `giveFeedback` is callable by anyone except the agent's owner or operators (`isAuthorizedOrOwner` → "Self-feedback not allowed"); `valueDecimals <= 18`; `|value| <= 1e38`. **Team decision:** the recipient's feedback transaction does **not** carry our attribution tag; `feedback-verify.ts` refuses one that does. Open: (a) does the hackathon count recipient feedback as evidence of a named user? (organizers); (b) which explorer shows the registry's "Write as proxy" form for a non-technical recipient: check before sending the request; (c) the recipient pays a little gas on Celo. | Named user (25%) |
| Q-ALT-10 | P2 | Does the SDK's ERC-8004 helper register from the wallet via the session or the admin? | PL-CMP-02 |

### Textile FX

| ID | P | Question | Why |
|---|---|---|---|
| Q-TX-8 | P1 (key obtained 3 Dec) | Partner API key received and accepted on Celo mainnet: the firm request passed auth with no `takerProof`. **New finding:** `/rfq/request` checks the taker's sell-token balance *before* quoting and returns 400 `invalid_request`, `details.reason = "insufficient_funds"`, `details.required` / `details.available` (base units) when the wallet holds less than `takerPays` (3 Dec, req_a0fd7909…: required 1380138, available 100000). So the wallet must hold the USD₮ **before** asking for a firm quote; the executor should treat this as a funding error, not a retryable quote failure (done in D5-B1: one `FIRM_INSUFFICIENT_FUNDS` alert with required/available, dashboard "short of USD₮" banner, re-check every 8 min). Open: does the check also count the fee buffer / pending allowance? | PL-FX-01 |
| Q-TX-7 | P1 | Reactor address for Celo (decimals answered onchain, see §A). Not returned by preview; the first `quote-probe.ts --firm` prints `quote.reactor` and the swap selector. Compare with the brief's `0xa9AA…35b3`. | PL-FX-06 |
| Q-TX-9 | P1 | `rateRay` orientation: **strong live evidence for sell-per-buy in whole-token units, pre-fee** (cNGN: 6.93899e23 / 1e27 = 0.000694 USD₮ per cNGN ≈ 1/1441; IDRX (2 decimals): 5.431e22 / 1e27 = 5.43e-5 USD₮ per IDRX ≈ 1/18413, which rules out base units). Not documented, so `RATE_RAY_ORIENTATION` stays `UNVERIFIED`; set it to `SELL_PER_BUY` once Textile confirms or the team accepts this evidence. (Rates feed response: answered, see §A.) | PL-FX-02 |
| Q-TX-10 | P2 | Liquidity: cNGN and IDRX preview OK at ~$1.4 (preview `availableBuyAmount` for cNGN ≈ 5,848 cNGN ≈ $4, so larger cNGN payouts may get no_quote). wBRL untested. | Small-money plan |

### Public sandbox (Celo Sepolia, decided 4 Dec 2026)

Decisions (team): minimal sandbox (the `/judges` and `/proof` pages were removed on 5 Dec); mainnet "bring your own wallet" cut; two mock contracts allowed **on Sepolia only** (tUSDT/tNGN `MockToken`, `MockReactor`); the visitor's admin is a **passkey** wallet because the Altana SDK does not accept a browser-extension wallet as signer (docs: use-cases 1b and 7).

| ID | Priority | Question | Ref |
|---|---|---|---|
| Q-SBX-1 | P1 | Does the session's per-token spend cap count an ERC-20 `approve` amount, or only tokens that actually leave the wallet (`transfer`/`transferFrom`)? The sandbox's payout approves exactly `sellAmount` and the over-cap attack is a plain `transfer`, so neither depends on the answer; the first real Sepolia E2E shows the actual behaviour. | sandbox `sandboxPermissions` |
| Q-SBX-2 | P2 | A grant on a fresh passkey wallet costs ≈ 0.399 S-CELO (relay quote, two KeyStore registrations). The faucet sends 0.6 S-CELO per wallet. If the Sepolia fee rises, the faucet drop must rise too (`FAUCET_DROP` in `packages/sandbox/src/index.ts`). | relay quote 4 Dec |
| Q-SBX-3 | P1 | The faucet `0x2b82DC93C1a72162cdFdB5E84270bc088c2D7711` needs S-CELO from https://faucet.celo.org/celo-sepolia before the mocks can be deployed. **Team action**: we do not claim faucets automatically. | `scripts/sandbox/deploy-mocks.ts` |

### Direct mode (4 Dec 2026)

| ID | Priority | Question / finding | Ref |
|---|---|---|---|
| Q-TX-11 | P0 (answered 4 Dec) | **Textile firm RFQ minimum: 1,449.048 cNGN** (`invalid_request: buyAmount is below the RFQ minimum (1449048000 atomic units)`, req_20068606…). The preview gave no minimum (100 cNGN preview = 0.068985 USD₮). At 1,450 cNGN the firm request reached the balance check: `required 1000382, available 100000` (req_6298733a…). So the smallest real conversion needs **≈ 1.0004 USD₮** in the wallet. Do other corridors have a minimum too? Unknown; ask Textile or probe before using them. | executor dry run 4 Dec |
| Q-INT-6 | P0 (decided 4 Dec) | The team cannot fund ≈ 20 CELO for the Altana KeyStore. Decision: **mainnet runs in direct mode** (the wallet's own key, plain tagged transactions, off-chain limits). The Altana session is shown on Celo Sepolia only. Consequence: the Altana track's mainnet session requirement is **not met**; the submission says so. | README "Direct mode" |
| Q-INT-7 | P1 | Does a tagged transaction count when its tag is `payladder,celo_…` without `altana`? The hackathon page only requires the `celo_` code in the ERC-8021 tag. The Celo tag checker should see the code either way, but verify the first tx with "Check on Celo" on the entry page. | loops.house rules |

### Internal (team decides)

| ID | Question | Deadline |
|---|---|---|
| Q-INT-1 | First corridor: cNGN by default, unless recipient #1 chooses another listed token. | 2 Dec 12:00 |
| Q-INT-2 | Named payer: an independent small team (best) or a team member (fallback). | 2 Dec |
| Q-INT-3 | Week budget ≤ 150 USD₮ + **~20 CELO** for KeyStore fees (was ~2; mainnet quote 4 Dec: ≈ 9.78 CELO per registration, see Q-ALT-12). | 2 Dec |
| Q-INT-4 | If Q-TAG-3 = "no": switch to two executes (Architecture §3). Decide by 3 Dec 20:00 ICT. | 3 Dec |
| Q-INT-5 | When the engine forces the mode back to APPROVE (session error, untagged tx), payouts AUTO had already approved are now **held**: they stay `APPROVED`, are not executed, and get one `AUTO_APPROVAL_HELD` audit entry. The owner can only reject them or turn AUTO back on, because the state machine forbids `APPROVED → AWAITING_APPROVAL` (core test). Allow that edge so they reappear on the Approvals page? | before D4 |
