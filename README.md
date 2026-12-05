# PayLadder

**An AI agent that pays a small team's overseas freelancers in their local stablecoin, on time, and can never spend beyond the limits the owner sets.**

Celo "Agents Open for Business" hackathon · tracks: **Stablecoin Corridors (Textile FX)** and **Altana Smart Agentic Wallets** · Celo mainnet (chain 42220).

> **Status (4 Dec 2026): built and tested against fakes; not yet live on mainnet.** The payout engine, owner CLI, API and dashboard exist and pass their tests. No mainnet payout or ERC-8004 registration has happened yet. Mainnet runs in **[direct mode](#direct-mode-mainnet-without-the-keystore-fee)**: plain tagged transactions from the wallet's own key, which cost gas only. Both the ERC-8004 registration and a minimum-size payout pass a mainnet dry run. [Status](#status) lists exactly what is done and what is not. Built during the hackathon window (20 Nov – 7 Dec 2026) in a fresh repository; first commit 2 Dec 2026. No code was copied from earlier projects.

## The problem

Small studios and agencies increasingly hire freelancers in Nigeria, Indonesia, Argentina, Brazil, Mexico and Colombia. The team holds USD stablecoins; the freelancer needs local currency. Today someone converts by hand, often late and at a poor rate, and tracks due dates in a spreadsheet. Handing the job to a bot normally means handing it a private key that can drain the treasury.

## How it works

The owner records **obligations**: who is paid, in which local stablecoin, how much (exact output), and when. Shortly before each due date the agent converts USD₮ just in time through **Textile FX** and pays the recipient **in the same transaction**, from the owner's **Altana smart wallet**, under a **session key** whose limits are enforced onchain.

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner (web)
  participant A as PayLadder agent
  participant T as Textile RFQ v2
  participant W as Altana wallet (session key)
  participant R as Recipient

  A->>T: preview (exact local amount)
  T-->>A: indicative USD₮ cost, rate, fee
  A->>O: AWAITING_APPROVAL (preview + suggested max)
  O->>A: approve, max USD₮ cost
  A->>T: firm quote (taker = wallet), lives ≤ 60 s
  A->>A: validate: ≤ approved max, rate vs reference, reactor, ≥ 15 s left
  A->>W: one batch: approve → swap → transfer
  W->>R: local stablecoin (same tx)
  A->>T: submit tx hash
  A->>A: verify attribution tag, write audit log
```

The local stablecoin never rests in the wallet: conversion and payout are one atomic batch. In **AUTO** mode the agent approves its own preview only when it is within the per-payout cap, the obligation's max and the rate-deviation limit; otherwise it waits for the owner. Full design: [docs/01_ARCHITECTURE.md](docs/01_ARCHITECTURE.md) §3.

## Direct mode: mainnet without the KeyStore fee

The first Altana session grant registers two keys in the Altana KeyStore, at ≈ 9.78 CELO each on mainnet ([docs/03](docs/03_OPEN_QUESTIONS.md) Q-ALT-12). That is ≈ 20 CELO before the first payout. **Direct mode** avoids it:

- **Why it works.** The owner's Altana wallet was created from a private key, and Altana accounts are EIP-7702. So the wallet address *is* that key's EOA ("their existing EOA *becomes* the smart account — same address", [Altana docs](https://docs.altana.network/use-cases/7-onboard-from-browser-wallets)). The key sends ordinary transactions from the same address and pays only gas.
- **Same wallet, same tag.** Every transaction carries the ERC-8021 tag `payladder,<ATTRIBUTION_CODE>`, built with the SDK's documented `attributionTag` ([docs](https://docs.altana.network/sdk/attribution)). The Textile swap carries it on `transactions.swap.data`. Code: [packages/chain/src/direct.ts](packages/chain/src/direct.ts).
- **Same engine.** The executor, quote guards, approvals, audit log and evidence are unchanged. Calls go out one by one: `approve(reactor, takerPays)` → `swap` (submitted to Textile) → `transfer(recipient)`, using the existing split path. A failed transfer after a landed swap is flagged, never retried blindly.
- **Limits are off-chain in this mode.** [apps/server/src/engine/directWallet.ts](apps/server/src/engine/directWallet.ts) checks every batch before signing:
  - USD₮ may only be approved to the Textile reactor;
  - only calls to the reactor and local-token `transfer` are allowed, with no native value;
  - USD₮ per UTC day is capped (`DIRECT_USDT_DAILY_CAP`, default 5 USD₮).

  A refused batch sends nothing. These checks protect against agent mistakes, **not against a stolen key**. The onchain session (caps, allowlist, one-transaction revoke) is what the [public sandbox](#try-it-yourself-test-sandbox-no-real-money) demonstrates on Celo Sepolia.
- **Owner machine only.** The key is the owner's admin key. The server refuses direct mode unless the API is on loopback. It reads the key from `.env.owner` (never `.env`, never logged) and checks that the key controls `ALTANA_WALLET_ADDRESS`.

Measured on 4 Dec 2026, read-only:

| Step | Cost |
|---|---|
| ERC-8004 `register` | `eth_estimateGas` 204,753 gas, max fee 0.049 CELO |
| Smallest Textile conversion | the firm RFQ minimum is **1,449.048 cNGN**; Textile asked for **1.000382 USD₮** in the wallet |

Total for the hackathon's mainnet requirements: about **1.05 USD₮ and under 0.2 CELO of gas**.

```
# .env (agent server on the owner's machine)
WALLET_MODE=direct
# DIRECT_USDT_DAILY_CAP=5000000      # 5 USD₮ per UTC day (base units)

pnpm tsx scripts/owner/register-agent.ts --network mainnet --direct --dry-run   # then without --dry-run (armed)
pnpm tsx scripts/preflight.ts <obligationId>                                    # read-only checks
```

## Tracks: how each requirement is met

"Built" means the code exists and its tests pass (with fakes standing in for Textile and Altana). The last column says whether it has run on mainnet.

### Stablecoin Corridors (Textile FX)

| Requirement | How | Code | Mainnet |
|---|---|---|---|
| Real FX conversion USD₮ → local stablecoin | Textile RFQ v2 client: preview, firm request, submit, status, cancel, Rates feed | [packages/integrations/textile/src/provider.ts](packages/integrations/textile/src/provider.ts) | previews only ([docs/evidence/quotes](docs/evidence/quotes)); no conversion yet |
| Exact output, correct decimals | `buyAmount` = what the recipient gets; bigint base units everywhere; token decimals checked onchain | [packages/core/src/money.ts](packages/core/src/money.ts), [scripts/check-tokens.ts](scripts/check-tokens.ts) | decimals checked 2 Dec |
| Bad-quote protection | reject if cost > approved max or obligation max, rate deviation > 150 bps, reactor not allowlisted, < 15 s left, wrong taker or amount | [apps/server/src/engine/executor.ts](apps/server/src/engine/executor.ts) | — |
| Convert and pay | Altana session: one atomic batch `[approve(0)?] → approve(reactor, takerPays) → swap → transfer(recipient)`. Direct mode: the same calls as separate tagged transactions | same, [apps/server/src/engine/directWallet.ts](apps/server/src/engine/directWallet.ts) | not yet; minimum-size firm quote dry-run 4 Dec |
| Just in time | conversion window `[due − 24 h, due − 2 h]`, pure planner | [packages/core/src/planner.ts](packages/core/src/planner.ts), [apps/server/src/engine/scheduler.ts](apps/server/src/engine/scheduler.ts) | — |
| Every transaction tagged | one Altana client factory and one direct sender, both with our attribution code; tag checked after every tx; untagged → critical event, AUTO paused | [packages/chain/src/altanaClient.ts](packages/chain/src/altanaClient.ts), [packages/chain/src/direct.ts](packages/chain/src/direct.ts), [packages/chain/src/tag.ts](packages/chain/src/tag.ts), guard test [packages/chain/test/guard.test.ts](packages/chain/test/guard.test.ts) | not yet |
| One-way, sized to a real obligation | USD₮ → local only, never back; leftovers reported (`LOCAL_DUST`), not converted | executor | — |
| Named independent recipient | onboarding pack and rules (their own wallet, never funded by us) | [docs/RECIPIENT_ONBOARDING.md](docs/RECIPIENT_ONBOARDING.md) | not yet: no recipient paid |

### Altana Smart Agentic Wallets

> **On mainnet this track needs a session grant (≈ 20 CELO of KeyStore fees), which the team cannot fund.** The session flow is built and tested, and it runs end to end on **Celo Sepolia** in the public sandbox. Mainnet uses direct mode. Judges should read the "Mainnet" column below with that in mind.

| Requirement | How | Code | Mainnet |
|---|---|---|---|
| Non-custodial smart wallet | owner's Altana wallet (EIP-7702); the admin key stays on the owner's machine | [scripts/owner/create-wallet.ts](scripts/owner/create-wallet.ts) | wallet created |
| Session key with onchain limits | daily cap **per token** (USD₮ and each local token), contract-and-method allowlist, expiry | [scripts/owner/grant-session.ts](scripts/owner/grant-session.ts), [scripts/owner/policy.mainnet.ts](scripts/owner/policy.mainnet.ts) | not yet granted |
| One-transaction revoke | owner CLI; the agent maps the refusal to `SESSION_REVOKED` and pauses AUTO | [scripts/owner/revoke-session.ts](scripts/owner/revoke-session.ts), [packages/integrations/altana/src/errors.ts](packages/integrations/altana/src/errors.ts) | not yet |
| Agent acts only through the session | `SessionWallet` over the SDK's `execute`; dry-run and arm switches checked on every call | [packages/integrations/altana/src/real.ts](packages/integrations/altana/src/real.ts) | not yet |
| ERC-8004 identity from the agent's wallet | tagged `register()` from the wallet (`--direct`: plain transaction, gas only); agent card served from this repo | [scripts/owner/register-agent.ts](scripts/owner/register-agent.ts), [docs/agent-card.json](docs/agent-card.json) | not yet registered; `--direct` dry run passes (4 Dec) |
| Compromised-agent demo | four out-of-policy calls with the real session key: USD₮ transfer, a non-allowlisted contract, a local-token transfer over the cap, and any call after revoke ([docs/01](docs/01_ARCHITECTURE.md) §4) | [scripts/demo-attack.ts](scripts/demo-attack.ts) | not yet run |

## Safety model

With an Altana session, the wallet is the security boundary, not our server, and the server is treated as compromisable. In **direct mode** the same limits are checked off-chain before signing ([above](#direct-mode-mainnet-without-the-keystore-fee)), so the owner's machine is the boundary. Everything below except the onchain items applies to both.

- **Per-token daily caps** (onchain). USD₮ ≤ 40 per day and a matching cap on every local token. Relay fees are paid in USD₮ and come out of the same cap.
- **Allowlist** (onchain). The session may call only USD₮ `approve`, the Textile reactor's swap method, and each local token's `transfer`. Anything else reverts.
- **Expiry** (onchain), and **revoke** in one owner transaction. A revoked session cannot be revived.
- **Dry run by default.** With `DRY_RUN=true` the agent previews, requests the firm quote, simulates the batch, then releases the quote; nothing is broadcast. Broadcasting needs `DRY_RUN=false` **and** `MAINNET_ARMED=true`, checked again on every execute.
- **APPROVE mode by default.** The owner approves each preview and a maximum USD₮ cost; the firm price must be ≤ that maximum. AUTO mode is opt-in and drops back to APPROVE on any session error or untagged transaction.
- **No double pay.** An obligation is locked before execution. After a crash, the agent checks the RFQ status and the recipient's token transfers before anything is retried.
- **Secrets** live only in `.env` files (gitignored). The admin key never reaches the server; the audit log redacts claim tokens and keys.

**Who pays fees.** Relay fees come from the owner's wallet in USD₮, inside the session cap; the one-time KeyStore registration is paid in CELO by the same wallet. Recipients pay nothing and are never sent tokens or gas by us.

**Residual risk.** A leaked session key can spend at most the remaining daily caps, only through the allowlisted methods (for example, approving USD₮ to any spender, or transferring a local token up to its cap to any address), until the owner revokes it. Session permissions cannot restrict call arguments such as the transfer recipient; that is the trade-off for using standard session permissions instead of a custom contract.

## Try it yourself (test sandbox, no real money)

Anyone can run the whole agent flow with their own wallet on **Celo Sepolia** (testnet, chain 11142220), at `/try` in the web app. Everything there is labelled **TEST**: test tokens with no value, a simulated FX swap, a keyless demo recipient. It never touches mainnet or the owner's wallet.

1. **Create a wallet.** A passkey (Face ID, Touch ID, Windows Hello or a security key) creates an Altana smart wallet in the browser. No seed phrase; nothing leaves the device. Browser-extension wallets cannot be an Altana admin signer, so a passkey is used, as in Altana's documented pattern ([1b](https://docs.altana.network/use-cases/1b-passkey-delegates-to-agent)).
2. **Get test funds.** The sandbox faucet sends 0.6 S-CELO, 50 tUSDT and 20,000 tNGN. Limits: per wallet, per IP and per day.
3. **Grant the agent a session.** The visitor signs one grant with their passkey. Limits: 10 tUSDT/day, 10,000 tNGN/day, 0.1 S-CELO/day of fees, 24 h expiry, and calls only to tUSDT.approve, the mock reactor's swap and tNGN.transfer. The server holds only the session key; the grant is checked onchain.
4. **Register an ERC-8004 identity** (optional) for the visitor's agent on the Sepolia registry.
5. **Pay an invoice.** Enter a tNGN amount (max 5,000). The agent quotes tUSDT→tNGN at the live Textile reference rate and shows the deviation; the visitor approves; the agent swaps and pays in two tagged transactions.
6. **Hack the agent.** Three buttons ask the agent to overspend, steal the tUSDT and call a forbidden function. The chain refuses each one, and the page shows which rule stopped it.
7. **Revoke.** One passkey signature revokes the session; the agent's next attempt is blocked.

Every step links to the Celo Sepolia explorer, and each payout has a public receipt page (`/receipt/<id>`).

**Running the sandbox yourself** (one time, a few minutes):

```
# 1. Fund the faucet address printed by --check with S-CELO from https://faucet.celo.org/celo-sepolia
pnpm tsx scripts/sandbox/deploy-mocks.ts --check
# 2. Deploy tUSDT, tNGN and the mock reactor (testnet only; refuses any other chain)
pnpm tsx scripts/sandbox/deploy-mocks.ts
# 3. Restart the server; the log says "sandbox: on"
pnpm --filter @payladder/server dev
# 4. Optional: the end-to-end browser test on real Sepolia (virtual passkey, Chrome)
node apps/web/e2e/sandbox.e2e.mjs
```

The faucet key and the session-encryption secret live in `.sandbox/` (git-ignored). Passkeys need HTTPS or `localhost`, so a public deployment must be served over HTTPS. The flags `FEATURE_SANDBOX` and `FEATURE_FAUCET` turn each part off on its own ([.env.example](.env.example)). Details: [packages/sandbox/README.md](packages/sandbox/README.md).

## Setup

Requirements: Node ≥ 22.13, pnpm 11. Copy [.env.example](.env.example) to `.env` (agent server) and [.env.owner.example](.env.owner.example) to `.env.owner` (owner machine only). Every variable is listed there, without values.

```
pnpm install
pnpm -r build && pnpm -r test
```

**Owner machine** (holds the admin key; never the server). Details in [scripts/owner/README.md](scripts/owner/README.md).

1. `pnpm tsx scripts/owner/create-wallet.ts`: the Altana wallet. Fund it with USD₮ and some CELO for KeyStore fees.
2. `pnpm tsx scripts/owner/register-agent.ts --network mainnet`: ERC-8004 identity (run with `--dry-run` first).
3. `pnpm tsx scripts/owner/grant-session.ts --network mainnet`: the agent's session; copy `.session/` to the agent server.
4. `pnpm tsx scripts/owner/revoke-session.ts --network mainnet`: at any time.

**Agent server.**

```
pnpm --filter @payladder/server dev    # API + scheduler on 127.0.0.1:8787 (needs ADMIN_PASSWORD)
pnpm --filter @payladder/web dev       # owner console on http://localhost:3000
```

**Signing in to the console.** On the owner's own computer (the API on 127.0.0.1, the default) the console opens with **no sign-in**: the server lets in only requests that carry `x-payladder-local: 1`, come from `WEB_ORIGIN`, name a loopback Host (blocks DNS rebinding) and arrive from a loopback address; the nav shows "This computer". Set `REQUIRE_SIGN_IN=true` to turn this off. If `SERVER_HOST` is not loopback, the server refuses to start without `OWNER_ADDRESSES` and the console always needs a wallet sign-in. Otherwise the owner signs in with a browser wallet (MetaMask, Rabby…) using Sign-In with Ethereum (EIP-4361): the server writes a one-time message for Celo (chain 42220) and the wallet signs it. It is not a transaction, costs no gas and moves no funds. Only addresses listed in `OWNER_ADDRESSES` in `.env` can sign in; each sign-in is recorded in the audit log as `OWNER_SIGNED_IN`. The session lasts 12 h in that browser tab. Scripts keep using the `x-admin-password` header.

Before any live payout, run `pnpm tsx scripts/preflight.ts <obligationId>`. It is read-only and checks the arm switches, the session, the remaining caps against a fresh preview, the recipient's flags and checksum, the rate deviation and the balances. It exits non-zero on any failure. Record the payout in [docs/evidence/DAY-3.md](docs/evidence/DAY-3.md).

Without a session the API still runs and the engine stays off. To try the whole approve-and-pay flow with no chain at all, start the server with `ENGINE_MODE=fake FAKE_ARMED=true` (see [apps/web/README.md](apps/web/README.md)).

## Evidence

_To be generated once mainnet payouts run:_ `pnpm tsx scripts/gen-evidence.ts` writes `docs/EVIDENCE.md` from the audit log (`GET /api/v1/audit/export`) and `docs/evidence/*.json`. It re-checks every transaction on Celo mainnet and refuses to write if one is not tag-verified. It will list each payout with its Celoscan link, rate, fee, decoded attribution codes and `tagVerified`, plus the grant, revoke and ERC-8004 transactions. Until then the only mainnet evidence is read-only Textile previews in [docs/evidence/quotes](docs/evidence/quotes).

**Per-payout verification pages.** `pnpm tsx scripts/gen-evidence.ts --verify-pages` also writes `docs/verify/payout-<obligationId>.md`, one page per payout, but only for payouts proven on Celo mainnet at generation time:
- the transactions exist, succeeded, and carry our tag;
- the payout transaction moves exactly the local amount from our wallet to the recorded recipient;
- the USD₮ that left the wallet covers Textile's `takerPays`;
- our wallet owns the ERC-8004 agent.

Each page shows:
- Celoscan links and the decoded attribution codes;
- the onchain amounts;
- the Textile fee, and the other USD₮ out (relay fees);
- the all-in execution rate against the Textile `/tickers` bid recorded at quote time, and the deviation in bps;
- the agent ID.

Dry-run, simulated or fake-engine payouts never get a page, and neither does anything with `--no-rpc`. Pages never show the recipient's name or address. No page exists yet: there is no mainnet payout.

**Recipient feedback on ERC-8004 (optional, `FEATURE_RECIPIENT_FEEDBACK`, default off).** After a real payout, the recipient can rate the agent on the ERC-8004 Reputation Registry (`0x8004BAa1…9b63`) **from their own wallet**.
- The registry refuses self-feedback from the agent's owner or operators, so a valid entry comes from someone outside the team.
- `scripts/feedback-request.ts --obligation <id>` checks the payout onchain, then prints the exact `giveFeedback` values for the recipient. It saves them to the gitignored `.feedback/`.
- `scripts/feedback-verify.ts --obligation <id> --tx <hash>` checks the recipient's transaction and saves evidence to `docs/evidence/recipient-feedback/`, without their address.
- Neither script signs, sends, contacts anyone, or adds our attribution tag: the feedback is the recipient's transaction, not ours.

## Status

| Area | State |
|---|---|
| Money math, planner, obligation state machine | built, tested |
| Textile client (+ fake) | built, tested; live previews fetched on mainnet |
| Altana session wallet (+ fake), owner CLI | built, tested; wallet created; session not yet granted |
| Payout engine: scheduler, executor, reconcile | built, tested with fakes |
| API (Fastify + Prisma/SQLite) and owner console (Next.js) | built, tested; approve flow clicked through with the fake engine |
| ERC-8004 registration | script built; not yet run |
| Mainnet payouts, tagged transactions, named recipients | not yet |
| Direct mode (`WALLET_MODE=direct`, `register-agent.ts --direct`) | built, tested; mainnet dry runs pass: ERC-8004 simulation 4 Dec; firm quote reached Textile's balance check, needs 1.000382 USD₮ |
| Compromised-agent demo script | built, tested; not yet run on mainnet |
| Verification pages (`--verify-pages`), recipient feedback (`FEATURE_RECIPIENT_FEEDBACK`) | built, unit-tested; nothing on mainnet yet (no payout, no ERC-8004 identity) |
| Public pages `/`, `/try`, `/receipt/<id>` (English only) | built, tested; `/try` checked in Chrome up to the faucet step (wallet created by passkey) |
| Wallet payments (`/payments`): browser wallet (EIP-6963/EIP-1193) signs a tagged ERC-20 transfer on Celo; server checks policies first and marks CONFIRMED only after reading the mined receipt and the exact Transfer log | built, unit-tested (server 229, chain 91); no mainnet payment sent yet |
| Policies (`/policies`: pause, per-payment max, daily limit, allowlist), transaction history (`/transactions`), rule-based assistant (`/assistant`, no LLM) | built, tested |
| Test sandbox on Celo Sepolia (mock tUSDT/tNGN/reactor, faucet, session, hack, revoke) | built, tested with a fake chain; mocks not yet deployed (faucet not yet funded) |

## Repository

```
apps/server                Fastify API, scheduler, executor, audit log (Prisma/SQLite)
apps/web                   Next.js 14 owner console
packages/core              bigint money math, obligation states, JIT planner, runway
packages/chain             the only Altana client factory, tokens, tag check, Celoscan links
packages/integrations/*    textile, altana (session wallet), erc8004 (+ fakes)
packages/sandbox           Celo Sepolia test sandbox: mock contracts, permissions, quotes, attacks
scripts/                   owner CLI (wallet, session, identity), probes
docs/                      overview, architecture, plan, open questions
```

Docs: [00 Overview](docs/00_PROJECT_OVERVIEW.md) · [01 Architecture](docs/01_ARCHITECTURE.md) · [02 Build plan](docs/02_BUILD_PLAN_DEC_2_7.md) · [03 Open questions](docs/03_OPEN_QUESTIONS.md) · [Recipient onboarding](docs/RECIPIENT_ONBOARDING.md) · [Removed scope](docs/REMOVED.md)
