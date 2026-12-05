# Submission draft: Agents Open for Business (Loops House)

> Draft, updated 5 Dec 2026. Deadline **Mon 7 Dec 2026, 09:00 London = 16:00 ICT**.
> Everything marked **PENDING** depends on a mainnet step that has not happened yet. Do not submit a
> PENDING field with a guessed value: fill it from the transaction or the evidence file once it exists.
> Submit through the Loops page (https://www.loops.house/agents-open-for-business/playground/submit) or
> `loops project create/update` (draft first, `--confirm` only after the team has read the draft).

## 1. Readiness (checked 5 Dec 2026)

| Check | State |
|---|---|
| Build, typecheck, tests (`pnpm -r build && pnpm -r test`) | green: **788 tests** (core 133, chain 101, altana 58, erc8004 48, textile 47, sandbox 11, server 262, web 44, scripts 84) |
| Public app | https://payladder-chi.vercel.app (Vercel) + https://payladder-api.onrender.com (Render, PostgreSQL); wallet sign-in (SIWE) for `OWNER_ADDRESSES`; payout agent **off** online |
| Wallet `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` on Celo mainnet (read-only) | **≈ 1.187 CELO, 0 USD₮** (5 Dec, after the ERC-8004 tx and the 0.1 USD₮ team transfer) |
| Mainnet signing path | **direct mode** on the owner's machine: the wallet's own key, plain tagged transactions, gas only. No Altana session on mainnet (≈ 20 CELO KeyStore fees not affordable, Q-INT-6) |
| ERC-8004 registration | **done: agent #10269**, tx [`0x9f513a16…9236`](https://celoscan.io/tx/0x9f513a1617ea62efecbeda681660797d3c8a176c14efcafdefaa4896fc959236), receipt success, tag `payladder,celo_1cf70e86ddb2` verified, `ownerOf(10269)` = the wallet ([evidence](evidence/2026-12-05T14-01-54-266Z-erc8004-mainnet.json)) |
| Payout dry run | Textile firm RFQ minimum 1,449.048 cNGN; at 1,450 cNGN Textile needs **1.000382 USD₮** in the wallet (Q-TX-11) |
| Tagged USD₮ transfer | 0.1 USD₮ to a **team-owned** wallet `0x9019…0051`, tx [`0x860dd2ed…66a6`](https://celoscan.io/tx/0x860dd2ed71805f4a86505cdbb3356bb80b7a058e5a90dc26fa3cc3c237a866a6), receipt success, tag `payladder,celo_1cf70e86ddb2` verified ([evidence](evidence/2026-12-05T15-37-34Z-usdt-transfer-team-wallet.json)). A test transfer: no Textile conversion, not an independent user |
| Tagged mainnet payouts (Textile conversion to an independent recipient) | **none** (blocked: wallet holds 0 USD₮; no named recipient yet) |
| Public test sandbox `/try` (Celo Sepolia) | built and tested on a fake chain. **Mocks not deployed: faucet `0x2b82DC93C1a72162cdFdB5E84270bc088c2D7711` has 0 S-CELO**; off on the public host (`FEATURE_SANDBOX=false`) |

## 2. Go-live sequence, direct mode (owner machine; every step that sends needs the owner's explicit yes)

Arming is per command: `DRY_RUN=false MAINNET_ARMED=true` on the command line (owner scripts), or in `.env`
for the engine run only, then back to dry run.

| # | Step | Command | Sends? | State |
|---|---|---|---|---|
| 1 | Register ERC-8004 from the wallet (tagged) | `register-agent.ts --network mainnet --direct` | yes | **done, #10269** |
| 2 | Paste the step-1 hash in the entry's "Verify" box, then "Check on Celo" | loops.house entry | no | team |
| 3 | Top up the wallet to ≥ 1.2 USD₮ | owner, from their own wallet or exchange | owner's own transfer | **PENDING** |
| 4 | Independent named recipient: their own cNGN-capable wallet, consent recorded | docs/RECIPIENT_ONBOARDING.md, console → Recipients | no | **PENDING** |
| 5 | First payout ≥ 1,450 cNGN: obligation → approve (max ≈ 1.05 USD₮) → `pnpm tsx scripts/preflight.ts <id>` → arm → `pnpm --filter @payladder/server engine:once` | console + CLI | **yes**: approve, swap, transfer (3 tagged txs) | **PENDING** |
| 6 | Disarm, then evidence: `pnpm tsx scripts/gen-evidence.ts --verify-pages` → `docs/EVIDENCE.md` | CLI | no | **PENDING** |
| 7 | Repeat use: more payouts, or independent users' own wallet payments on the public app (add their wallets to `OWNER_ADDRESSES` on Render) | console | users' own txs | **PENDING** |

Not on mainnet in this plan: the Altana session grant, the attack demo and the one-transaction revoke (need ≈ 20 CELO).

## 3. Form fields

| Field | Value |
|---|---|
| Name | PayLadder |
| Tagline | An agent that pays overseas freelancers in their local stablecoin, on time, inside limits the owner sets. |
| Repository | https://github.com/nhutnt05/PayLadder |
| Live app | https://payladder-chi.vercel.app |
| Tracks / bounties | **Stablecoin Corridors (Textile FX)**: needs step 5 to be scored. **Altana Smart Agentic Wallets**: its mainnet session requirement is not met (Q-INT-6); enter only if a session is granted |
| Agent wallet (`agent-wallet`, required) | `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` |
| Payout wallet on Celo (required) | **team to choose** (where prize money should go) |
| ERC-8004 agent ID (required) | **10269** |
| Attribution tag (required) | `celo_1cf70e86ddb2` |
| Named user (required) | **PENDING** step 4–5: the recipient's name or handle, only with their consent |
| Team contacts (required) | **team to fill** |
| Founder / project handles on X (required) | **team to fill** |
| Follow @Celo and @CeloDevs (required) | **team to confirm** |
| Self Agent ID | not used |
| x402 PayTo address / buy tx hashes | not used (x402 moved to LATER, Q-X402-1) |
| Video | **PENDING** (≤ 3 min, docs/DEMO_SCRIPT.md) |
| Public X post | optional, after the first payout |

## 4. Description (paste as the project description)

**What it does.** PayLadder is an AI agent that pays a small team's overseas freelancers in their own local
stablecoin (cNGN, IDRX, wARS, wBRL, wMXN, wCOP) on Celo. The owner records who is owed what and when; shortly
before each due date the agent buys exactly that amount on **Textile FX** (RFQ v2, USD₮ → local) and pays the
recipient from the owner's **Altana smart wallet**. With an Altana session key the conversion and payout are one
atomic batch, and the per-token daily caps, contract-and-method allowlist and expiry are enforced onchain
(built and tested; no session is granted on mainnet). On mainnet the agent runs in **direct mode**: the same wallet's own key sends the approve, the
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
verification pages re-checked onchain; a signing guard in front of every agent signer. 788 automated tests.
ERC-8004 agent #10269 on Celo mainnet.

**Test sandbox (built, not yet deployed).** A sandbox on Celo Sepolia (`/try`) lets anyone run the
same agent with their own passkey wallet and test tokens: get test funds, grant a capped session, pay a test
invoice through a simulated swap, try to make the agent overspend or steal (the chain refuses), then revoke in
one signature. Everything there is labelled TEST.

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
