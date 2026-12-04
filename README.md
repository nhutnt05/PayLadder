# PayLadder

**An AI agent that pays a small team's overseas freelancers in their local stablecoin, on time, and can never spend beyond the limits the owner sets.**

Celo "Agents Open for Business" hackathon · tracks: **Stablecoin Corridors (Textile FX)** and **Altana Smart Agentic Wallets** · Celo mainnet (chain 42220).

> **Status (4 Dec 2026): built and tested against fakes; not yet live on mainnet.** The payout engine, owner CLI, API and dashboard exist and pass their tests. No mainnet payout, session grant or ERC-8004 registration has happened yet: they are waiting on wallet funding. [Status](#status) lists exactly what is done and what is not. Built during the hackathon window (20 Nov – 7 Dec 2026) in a fresh repository; first commit 2 Dec 2026. No code was copied from earlier projects.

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

## Tracks: how each requirement is met

"Built" means the code exists and its tests pass (with fakes standing in for Textile and Altana). The last column says whether it has run on mainnet.

### Stablecoin Corridors (Textile FX)

| Requirement | How | Code | Mainnet |
|---|---|---|---|
| Real FX conversion USD₮ → local stablecoin | Textile RFQ v2 client: preview, firm request, submit, status, cancel, Rates feed | [packages/integrations/textile/src/provider.ts](packages/integrations/textile/src/provider.ts) | previews only ([docs/evidence/quotes](docs/evidence/quotes)); no conversion yet |
| Exact output, correct decimals | `buyAmount` = what the recipient gets; bigint base units everywhere; token decimals checked onchain | [packages/core/src/money.ts](packages/core/src/money.ts), [scripts/check-tokens.ts](scripts/check-tokens.ts) | decimals checked 2 Dec |
| Bad-quote protection | reject if cost > approved max or obligation max, rate deviation > 150 bps, reactor not allowlisted, < 15 s left, wrong taker or amount | [apps/server/src/engine/executor.ts](apps/server/src/engine/executor.ts) | — |
| Convert and pay in one transaction | `[approve(0)?] → approve(reactor, takerPays) → swap → transfer(recipient)` | same | not yet |
| Just in time | conversion window `[due − 24 h, due − 2 h]`, pure planner | [packages/core/src/planner.ts](packages/core/src/planner.ts), [apps/server/src/engine/scheduler.ts](apps/server/src/engine/scheduler.ts) | — |
| Every transaction tagged | one Altana client factory with our attribution code; tag checked after every tx; untagged → critical event, AUTO paused | [packages/chain/src/altanaClient.ts](packages/chain/src/altanaClient.ts), [packages/chain/src/tag.ts](packages/chain/src/tag.ts), guard test [packages/chain/test/guard.test.ts](packages/chain/test/guard.test.ts) | not yet |
| One-way, sized to a real obligation | USD₮ → local only, never back; leftovers reported (`LOCAL_DUST`), not converted | executor | — |
| Named independent recipient | onboarding pack and rules (their own wallet, never funded by us) | [docs/RECIPIENT_ONBOARDING.md](docs/RECIPIENT_ONBOARDING.md) | not yet: no recipient paid |

### Altana Smart Agentic Wallets

| Requirement | How | Code | Mainnet |
|---|---|---|---|
| Non-custodial smart wallet | owner's Altana wallet (EIP-7702); the admin key stays on the owner's machine | [scripts/owner/create-wallet.ts](scripts/owner/create-wallet.ts) | wallet created |
| Session key with onchain limits | daily cap **per token** (USD₮ and each local token), contract-and-method allowlist, expiry | [scripts/owner/grant-session.ts](scripts/owner/grant-session.ts), [scripts/owner/policy.mainnet.ts](scripts/owner/policy.mainnet.ts) | not yet granted |
| One-transaction revoke | owner CLI; the agent maps the refusal to `SESSION_REVOKED` and pauses AUTO | [scripts/owner/revoke-session.ts](scripts/owner/revoke-session.ts), [packages/integrations/altana/src/errors.ts](packages/integrations/altana/src/errors.ts) | not yet |
| Agent acts only through the session | `SessionWallet` over the SDK's `execute`; dry-run and arm switches checked on every call | [packages/integrations/altana/src/real.ts](packages/integrations/altana/src/real.ts) | not yet |
| ERC-8004 identity from the agent's wallet | tagged `register()` from the wallet; agent card served from this repo | [scripts/owner/register-agent.ts](scripts/owner/register-agent.ts), [docs/agent-card.json](docs/agent-card.json) | not yet registered |
| Compromised-agent demo | four out-of-policy calls with the real session key: USD₮ transfer, a non-allowlisted contract, a local-token transfer over the cap, and any call after revoke ([docs/01](docs/01_ARCHITECTURE.md) §4) | [scripts/demo-attack.ts](scripts/demo-attack.ts) | not yet run |

## Safety model

The wallet is the security boundary, not our server. The server is treated as compromisable.

- **Per-token daily caps** (onchain). USD₮ ≤ 40 per day and a matching cap on every local token. Relay fees are paid in USD₮ and come out of the same cap.
- **Allowlist** (onchain). The session may call only USD₮ `approve`, the Textile reactor's swap method, and each local token's `transfer`. Anything else reverts.
- **Expiry** (onchain), and **revoke** in one owner transaction. A revoked session cannot be revived.
- **Dry run by default.** With `DRY_RUN=true` the agent previews, requests the firm quote, simulates the batch, then releases the quote; nothing is broadcast. Broadcasting needs `DRY_RUN=false` **and** `MAINNET_ARMED=true`, checked again on every execute.
- **APPROVE mode by default.** The owner approves each preview and a maximum USD₮ cost; the firm price must be ≤ that maximum. AUTO mode is opt-in and drops back to APPROVE on any session error or untagged transaction.
- **No double pay.** An obligation is locked before execution. After a crash, the agent checks the RFQ status and the recipient's token transfers before anything is retried.
- **Secrets** live only in `.env` files (gitignored). The admin key never reaches the server; the audit log redacts claim tokens and keys.

**Who pays fees.** Relay fees come from the owner's wallet in USD₮, inside the session cap; the one-time KeyStore registration is paid in CELO by the same wallet. Recipients pay nothing and are never sent tokens or gas by us.

**Residual risk.** A leaked session key can spend at most the remaining daily caps, only through the allowlisted methods (for example, approving USD₮ to any spender, or transferring a local token up to its cap to any address), until the owner revokes it. Session permissions cannot restrict call arguments such as the transfer recipient; that is the trade-off for using standard session permissions instead of a custom contract.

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

**Signing in to the console.** The owner signs in with a browser wallet (MetaMask, Rabby…) using Sign-In with Ethereum (EIP-4361): the server writes a one-time message for Celo (chain 42220) and the wallet signs it. It is not a transaction, costs no gas and moves no funds. Only addresses listed in `OWNER_ADDRESSES` in `.env` can sign in; each sign-in is recorded in the audit log as `OWNER_SIGNED_IN`. The session lasts 12 h in that browser tab. Scripts keep using the `x-admin-password` header.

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
| Compromised-agent demo script | built, tested; not yet run on mainnet |
| Verification pages (`--verify-pages`), recipient feedback (`FEATURE_RECIPIENT_FEEDBACK`) | built, unit-tested; nothing on mainnet yet (no payout, no ERC-8004 identity) |

## Repository

```
apps/server                Fastify API, scheduler, executor, audit log (Prisma/SQLite)
apps/web                   Next.js 14 owner console
packages/core              bigint money math, obligation states, JIT planner, runway
packages/chain             the only Altana client factory, tokens, tag check, Celoscan links
packages/integrations/*    textile, altana (session wallet), erc8004 (+ fakes)
scripts/                   owner CLI (wallet, session, identity), probes
docs/                      overview, architecture, plan, open questions
```

Docs: [00 Overview](docs/00_PROJECT_OVERVIEW.md) · [01 Architecture](docs/01_ARCHITECTURE.md) · [02 Build plan](docs/02_BUILD_PLAN_DEC_2_7.md) · [03 Open questions](docs/03_OPEN_QUESTIONS.md) · [Recipient onboarding](docs/RECIPIENT_ONBOARDING.md) · [Removed scope](docs/REMOVED.md)
