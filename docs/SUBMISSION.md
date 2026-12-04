# Submission draft: Agents Open for Business (Loops House)

> Draft, 4 Dec 2026 (D5-C1 #3). Deadline **Mon 7 Dec 2026, 09:00 London = 16:00 ICT**.
> Everything marked **PENDING** depends on a mainnet step that has not happened yet. Do not submit a
> PENDING field with a guessed value: fill it from the transaction or the evidence file once it exists.
> Submit through the Loops page (https://www.loops.house/agents-open-for-business/playground/submit) or
> `loops project create/update` (draft first, `--confirm` only after the team has read the draft).

## 1. Readiness (checked 4 Dec 2026, 21:20 ICT)

| Check | State |
|---|---|
| Build, typecheck, tests (`pnpm -r build && pnpm -r test`) | green, 4 Dec late: **719 tests** (core 133, chain 87, altana 58, textile 47, erc8004 48, sandbox 11, scripts 83, server 215, web 37). Server run with `vitest` directly while the dev server locks the Prisma DLL |
| Web production build (`next build`) | green, 12 routes (owner console + public `/`, `/try`, `/judges`, `/proof`, `/receipt/[id]`) |
| Wallet `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` on Celo mainnet (read-only) | **1.25 CELO, 0.1 USD₮** (4 Dec, 23:30 ICT), no 7702 code yet |
| Mainnet signing path | **direct mode** (README "Direct mode"): the wallet's own key, plain tagged transactions, gas only. No Altana session on mainnet (≈ 20 CELO KeyStore fees not affordable, Q-INT-6) |
| Direct-mode dry runs (mainnet, nothing sent) | ERC-8004 `register`: simulated OK, 204,753 gas, max 0.049 CELO. Payout: Textile firm RFQ minimum 1,449.048 cNGN; at 1,450 cNGN Textile needs **1.000382 USD₮** in the wallet (Q-TX-11) |
| ERC-8004 registration | **not done** |
| Tagged mainnet payouts | **none** |
| Public test sandbox `/try` (Celo Sepolia) | built and tested on a fake chain; checked in Chrome up to the faucet (passkey wallet created). **Mocks not deployed: faucet `0x2b82DC93C1a72162cdFdB5E84270bc088c2D7711` has 0 S-CELO** |
| Relay blocker Q-ALT-15 (`price unavailable for asset "eth"`) | open, but **not on the direct-mode path** (no relay) |

## 2. Go-live sequence, direct mode (owner machine; every step that sends needs the owner's explicit yes)

Budget: **≈ 1.05 USD₮ + < 0.2 CELO** (gas). The wallet already holds enough CELO; it needs about **1 more USD₮**.
`.env` on the owner machine: `WALLET_MODE=direct` (and optionally `DIRECT_USDT_DAILY_CAP`). Arming = `DRY_RUN=false`
and `MAINNET_ARMED=true` in `.env.owner` (step 3) and in `.env` (step 6), only for the duration of the send.

| # | Step | Command | Sends? |
|---|---|---|---|
| 1 | Top up the wallet to ≥ 1.1 USD₮ | owner, from their own wallet or exchange | owner's own transfer |
| 2 | ERC-8004 dry run | `pnpm tsx scripts/owner/register-agent.ts --network mainnet --direct --dry-run` | no |
| 3 | Register ERC-8004 from the wallet (tagged `payladder,celo_…`) | same without `--dry-run`, `.env.owner` armed | **yes**, ≈ 0.01–0.05 CELO |
| 4 | Check the tag on the entry page ("Check on Celo") with the step-3 hash (Q-INT-7) | loops.house entry | no |
| 5 | Independent named recipient: their own cNGN-capable wallet, consent recorded | docs/RECIPIENT_ONBOARDING.md, console → Recipients | no |
| 6 | First payout ≥ 1,450 cNGN: obligation → approve (max ≈ 1.05 USD₮) → `pnpm tsx scripts/preflight.ts <id>` → arm `.env` → engine runs | console + `pnpm --filter @payladder/server engine:once` | **yes**: approve, swap, transfer (3 tagged txs) |
| 7 | Disarm (`DRY_RUN=true`, `MAINNET_ARMED=false`) | `.env`, `.env.owner` | no |
| 8 | Evidence | `pnpm tsx scripts/gen-evidence.ts --verify-pages` → `docs/EVIDENCE.md`, `docs/verify/` | no |

Not on mainnet in this plan: the Altana session grant, the attack demo and the one-transaction revoke. They
run on Celo Sepolia in the public sandbox (`/try`, deploy steps in packages/sandbox/README.md).

## 3. Form fields

| Field | Value |
|---|---|
| Name | PayLadder |
| Tagline | An agent that pays overseas freelancers in their local stablecoin, on time, inside limits the owner sets onchain. |
| Repository | https://github.com/nhutnt05/PayLadder |
| Tracks / bounties | **Stablecoin Corridors (Textile FX)**: requirements reachable with direct mode. **Altana Smart Agentic Wallets**: team decides; its mainnet session requirement is not met (Sepolia only, Q-INT-6) |
| Agent wallet (`agent-wallet`, required) | `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` (Altana smart wallet the agent acts from) |
| Payout wallet on Celo (required) | **team to choose** (where prize money should go) |
| ERC-8004 agent ID (required) | **PENDING** step 3 (agentId from the `Registered` event) |
| Attribution tag (required) | the `celo_…` code Loops issued (value of `ATTRIBUTION_CODE` in `.env`) |
| Named user (required) | **PENDING** step 6: the recipient's name or handle, only with their consent (docs/RECIPIENT_ONBOARDING.md) |
| Team contacts (required) | **team to fill** |
| Founder / project handles on X (required) | **team to fill** |
| Follow @Celo and @CeloDevs (required) | **team to confirm** |
| Self Agent ID | not used |
| x402 PayTo address / buy tx hashes | not used (x402 moved to LATER, Q-X402-1) |
| Video | **PENDING** (D5-C1 #2, ≤ 3 min, docs/DEMO_SCRIPT.md) |
| Public X post | optional, after the first payout |

## 4. Description (paste as the project description)

**What it does.** PayLadder is an AI agent that pays a small team's overseas freelancers in their own local
stablecoin (cNGN, IDRX, wARS, wBRL, wMXN, wCOP) on Celo. The owner records who is owed what and when; shortly
before each due date the agent buys exactly that amount on **Textile FX** (RFQ v2, USD₮ → local) and pays the
recipient from the owner's **Altana smart wallet**. With an Altana session key the conversion and payout are one
atomic batch, and the per-token daily caps, contract-and-method allowlist and expiry are enforced onchain (shown
on Celo Sepolia). On mainnet the agent runs in **direct mode**: the same wallet's own key sends the approve, the
swap and the transfer as separate tagged transactions, after off-chain limit checks, because the session's
KeyStore fees (≈ 20 CELO) were out of the team's budget.

**For whom, and why it beats today.** Studios and agencies paying freelancers in Nigeria, Indonesia and Latin
America today convert by hand, late, and track due dates in a spreadsheet; sending $200 costs 6.49% on average
worldwide and 8.78% into Sub-Saharan Africa (World Bank RPW, Q1 2025). Handing that job to a bot normally means
handing it a key that can drain the treasury. PayLadder pays just in time, at a quoted price the owner capped,
and a compromised agent can spend at most the remaining daily cap through allowlisted calls.

**How it is built.** TypeScript monorepo: Fastify + Prisma API with a scheduler and executor, Next.js owner
console (opens without sign-in on the owner's machine; wallet sign-in, SIWE, otherwise), Textile RFQ v2 client, Altana SDK session wallet, ERC-8004
identity, ERC-8021 attribution on every transaction (checked after each send; an untagged transaction pauses
auto mode). Bigint base units for all money; dry run by default; append-only audit log; per-payout public
verification pages re-checked onchain. 719 automated tests.

**Try it yourself.** A public sandbox on Celo Sepolia (`/try`, Vietnamese and English) lets anyone run the
same agent with their own passkey wallet and test tokens: get test funds, grant a capped session, pay a test
invoice through a simulated swap, try to make the agent overspend or steal (the chain refuses), then revoke in
one signature. Everything there is labelled TEST; `/judges` summarises the project on one page.

**Status (be exact on the day).** Fill from §1: what ran on mainnet, with Celoscan links from
`docs/EVIDENCE.md`. If the mainnet flow is still blocked, say so and link the blocker evidence.

## 5. Track details

**Stablecoin Corridors (Textile FX).** Exact-output conversion USD₮ → local stablecoin through Textile RFQ v2
(preview → firm quote bound to our wallet → swap), fused with the payout into one atomic Altana batch, so the
local token never rests in the wallet. Quote guards: cost ≤ owner-approved max and obligation ceiling, rate
within 150 bps of Textile's `/tickers`, allowlisted reactor, ≥ 15 s left on the quote. Live previews for all six
corridors are in `docs/evidence/quotes/`. Payouts: **PENDING** (EVIDENCE.md).

**Altana Smart Agentic Wallets.** The agent only ever holds a session key: per-token daily caps (USD₮ and each
local token), an allowlist of exactly USD₮ `approve`, the reactor's swap and each local token's `transfer`, and
an expiry. `scripts/demo-attack.ts` sends four out-of-policy calls with the real session key (USD₮ transfer,
non-allowlisted contract, over-cap transfer, call after revoke); each must revert. Revoke is one owner
transaction, and the agent maps the refusal to `SESSION_REVOKED` and stops. Grant, attack and revoke
transactions: **PENDING** (DAY-4.md).
