# Submission draft: Agents Open for Business (Loops House)

> Draft, 4 Dec 2026 (D5-C1 #3). Deadline **Mon 7 Dec 2026, 09:00 London = 16:00 ICT**.
> Everything marked **PENDING** depends on a mainnet step that has not happened yet. Do not submit a
> PENDING field with a guessed value: fill it from the transaction or the evidence file once it exists.
> Submit through the Loops page (https://www.loops.house/agents-open-for-business/playground/submit) or
> `loops project create/update` (draft first, `--confirm` only after the team has read the draft).

## 1. Readiness (checked 4 Dec 2026, 21:20 ICT)

| Check | State |
|---|---|
| Build, typecheck, tests (`pnpm -r build && pnpm -r test`) | green: 644 tests (core 133, chain 79, altana 58, textile 47, erc8004 48, scripts 82, server 162, web 35) |
| Web production build (`next build`) | green, 7 routes |
| Wallet `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` on Celo mainnet (read-only) | **0.25 CELO, 0.1 USD₮**, no 7702 code yet |
| Agent session (`.session/`) | **not granted** |
| ERC-8004 registration | **not done** |
| Tagged mainnet payouts | **none** |
| Relay blocker Q-ALT-15 (`price unavailable for asset "eth"`) | **open**, see docs/evidence/altana-relay-price-unavailable-2026-12-04.md |

## 2. Go-live sequence (owner machine; every step that sends needs the owner's explicit yes)

Funding first. The first grant registers two keys in the KeyStore at ≈ 9.78 CELO each (Q-ALT-12), so the
wallet needs **≈ 20 CELO** plus the USD₮ to pay out (relay fees come out of the same USD₮).

| # | Step | Command | Sends? |
|---|---|---|---|
| 1 | Fund the wallet: ≈ 20 CELO + ≥ 5 USD₮ | owner, from their own exchange/wallet | owner's own transfer |
| 2 | Swap selector from a firm quote (needs USD₮ in the wallet, Q-TX-8) | `pnpm tsx scripts/quote-probe.ts --firm` | no (firm quote cancelled at once) |
| 3 | Price the grant | `pnpm tsx scripts/owner/grant-session.ts --network mainnet --local cNGN --local-cap <cap> --swap-selector 0x<8 hex> --dry-run` | no |
| 4 | Grant the session (arm `.env.owner`) | same command without `--dry-run` | **yes** |
| 5 | Register ERC-8004 identity (tagged) | `pnpm tsx scripts/owner/register-agent.ts --network mainnet --dry-run`, then without `--dry-run` | **yes** |
| 6 | Owner wallet sign-in for the console | add `OWNER_ADDRESSES=<owner address>` to `.env`, restart the server | no |
| 7 | First payout to an independent named recipient | web console: obligation → approve; `pnpm tsx scripts/preflight.ts <id>` first | **yes** |
| 8 | Attack demo + one-tx revoke | `docs/DEMO_SCRIPT.md` scenes 3–5 | **yes** |
| 9 | Evidence | `pnpm tsx scripts/gen-evidence.ts --verify-pages` → `docs/EVIDENCE.md`, `docs/verify/` | no |

If step 3 or 4 still fails with Q-ALT-15, the mainnet flow cannot run: report it in Altana's Telegram
(SDK - Bug Report, with the error), and submit with the honest status in §1.

## 3. Form fields

| Field | Value |
|---|---|
| Name | PayLadder |
| Tagline | An agent that pays overseas freelancers in their local stablecoin, on time, inside limits the owner sets onchain. |
| Repository | https://github.com/nhutnt05/PayLadder |
| Tracks / bounties | Stablecoin Corridors (Textile FX) · Altana Smart Agentic Wallets |
| Agent wallet (`agent-wallet`, required) | `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` (Altana smart wallet the agent acts from) |
| Payout wallet on Celo (required) | **team to choose** (where prize money should go) |
| ERC-8004 agent ID (required) | **PENDING** step 5 (agentId from the `Registered` event) |
| Attribution tag (required) | the `celo_…` code Loops issued (value of `ATTRIBUTION_CODE` in `.env`) |
| Named user (required) | **PENDING** step 7: the recipient's name or handle, only with their consent (docs/RECIPIENT_ONBOARDING.md) |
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
recipient **in the same transaction**, from the owner's **Altana smart wallet**, through a session key whose
per-token daily caps, contract-and-method allowlist and expiry are enforced onchain. The owner can revoke it in
one transaction.

**For whom, and why it beats today.** Studios and agencies paying freelancers in Nigeria, Indonesia and Latin
America today convert by hand, late, and track due dates in a spreadsheet; sending $200 costs 6.49% on average
worldwide and 8.78% into Sub-Saharan Africa (World Bank RPW, Q1 2025). Handing that job to a bot normally means
handing it a key that can drain the treasury. PayLadder pays just in time, at a quoted price the owner capped,
and a compromised agent can spend at most the remaining daily cap through allowlisted calls.

**How it is built.** TypeScript monorepo: Fastify + Prisma API with a scheduler and executor, Next.js owner
console (sign-in with the owner wallet, SIWE), Textile RFQ v2 client, Altana SDK session wallet, ERC-8004
identity, ERC-8021 attribution on every transaction (checked after each send; an untagged transaction pauses
auto mode). Bigint base units for all money; dry run by default; append-only audit log; per-payout public
verification pages re-checked onchain. 644 automated tests.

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
