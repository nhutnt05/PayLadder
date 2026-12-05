# PayLadder

**An agent that pays a small team's overseas freelancers in their local stablecoin, converting USD₮ on Textile FX just in time, from the owner's Altana wallet, never beyond the limits the owner sets.**

Celo "Agents Open for Business" · tracks: **Stablecoin Corridors (Textile FX)**, **Altana Smart Agentic Wallets** · Celo mainnet (42220)

| | |
|---|---|
| Live app | https://payladder-chi.vercel.app (console: `/dashboard`, guide: `/docs`) |
| API | https://payladder-api.onrender.com/health |
| Demo video | _TODO: add link_ |
| Agent identity | ERC-8004 **#10269**, owned by `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` ([8004scan](https://8004scan.io/agents/celo/10269)) |

> **Status, 5 Dec 2026.** Built and tested (788 automated tests). On mainnet: the agent wallet's **ERC-8004 registration is done and tag-verified**. **No Textile conversion or recipient payout has run on mainnet yet**, and **no Altana session is granted on mainnet** (the first grant costs ≈ 20 CELO of KeyStore fees). The hosted app runs with the payout agent **off**. Wallet payments are signed by each user's own browser wallet. Full breakdown: [Status](#status). Code written from 2 Dec 2026 in a fresh repository.

## Problem and solution

Small studios pay freelancers in Nigeria, Indonesia, Argentina, Brazil, Mexico and Colombia. The team holds USD stablecoins; the freelancer needs local currency. Today someone converts by hand, often late and at a poor rate, and tracks due dates in a spreadsheet. Automating it usually means giving a bot a key that can drain the treasury.

PayLadder lets the owner record **obligations**: who, which local stablecoin, the exact amount, and when. Shortly before each due date the agent gets a Textile FX quote, checks it against the owner's rules, and converts and pays. In APPROVE mode (the default) the owner approves each price first. The agent can only act inside limits the owner sets. The payment logic is deterministic code; the "assistant" is rule-based (no LLM in the payment path).

**Key features**
- Payouts in cNGN, IDRX, wARS, wBRL, wMXN, wCOP (or USD₮), converted on **Textile FX** (RFQ v2) just in time.
- **Quote guards**: cost ≤ the approved maximum, rate within `maxDeviationBps` (default 150) of Textile's reference, allowlisted reactor, ≥ 15 s of quote life.
- **Owner policies**: pause all, per-payment maximum, daily limit, recipient allowlist, APPROVE / AUTO mode.
- **Wallet payments**: any authorized user signs a tagged ERC-20 transfer in their own browser wallet; the server marks it confirmed only after reading the receipt and the exact Transfer log.
- **Every transaction tagged** with ERC-8021 `payladder,celo_1cf70e86ddb2` and checked after mining.
- **Append-only audit log** (who did what, with the signed-in wallet), spreadsheet export, transaction history, public receipts.

## Architecture

```mermaid
flowchart LR
  subgraph Owner["Owner's machine"]
    OK["OWNER_ADMIN_KEY (.env.owner)"]
    CLI["owner CLI: create wallet, register ERC-8004,<br/>grant / revoke session"]
  end
  subgraph Web["Vercel: Next.js console"]
    UI["Dashboard · Policies · Approvals<br/>Payments · Audit · Assistant"]
    BW["User's browser wallet<br/>(SIWE sign-in, signs own payments)"]
  end
  subgraph API["Render: Fastify API + PostgreSQL"]
    EX["Executor + scheduler<br/>(quotes, approvals, reconcile)"]
    SG["Signing guard"]
    SW["Agent signer<br/>(Altana session key from host secrets)"]
    DB[("Audit log · obligations · policies")]
  end
  TX["Textile FX RFQ v2"]
  subgraph Celo["Celo mainnet"]
    AW["Altana wallet 0xaC93…CB5E<br/>(session limits onchain)"]
    RG["ERC-8004 registry"]
    TK["USD₮ · local stablecoins"]
  end
  CLI --> OK --> AW
  CLI --> RG
  UI --> EX
  BW -->|tagged transfer| TK
  EX <--> TX
  EX --> SG --> SW --> AW --> TK
  EX --> DB
  SG --> DB
```

Payout flow (Altana session path): preview → owner approves a maximum → firm quote (≤ 60 s) → validation → one batch `approve(reactor) → swap → transfer(recipient)` → tag and receipt verified → audit. Design: [docs/01_ARCHITECTURE.md](docs/01_ARCHITECTURE.md). Signing in production: [docs/SIGNING.md](docs/SIGNING.md).

## Integrations

| Integration | What PayLadder does | Where | Mainnet state |
|---|---|---|---|
| **Celo mainnet** | All chain reads and writes, chain id checked before signing; balances and receipts via `forno.celo.org` or `CELO_RPC_URL` | [packages/chain](packages/chain) | live reads; ERC-8004 tx sent |
| **ERC-8004** | Tagged `register(agentURI)` from the agent wallet; agent card served from this repo | [scripts/owner/register-agent.ts](scripts/owner/register-agent.ts), [docs/agent-card.json](docs/agent-card.json) | **done: agent #10269** |
| **Textile FX** | RFQ v2: preview, firm quote, submit, status, cancel; Rates feed for the deviation check | [packages/integrations/textile](packages/integrations/textile) | previews only ([docs/evidence/quotes](docs/evidence/quotes)); no conversion yet |
| **Altana** | Owner's EIP-7702 smart wallet; session key with per-token daily caps (USD₮ 40/day), call allowlist, expiry; one-tx revoke; relay `execute` | [packages/integrations/altana](packages/integrations/altana), [scripts/owner](scripts/owner) | wallet created; **no session granted** |
| **ERC-8021 tags** | One Altana client factory and one direct sender append `payladder,<ATTRIBUTION_CODE>`; browser payments append the same; `verifyTag` reads it back from the mined tx; untagged → critical event, AUTO off | [packages/chain/src/tag.ts](packages/chain/src/tag.ts), [direct.ts](packages/chain/src/direct.ts), [browser.ts](packages/chain/src/browser.ts) | verified on the ERC-8004 tx |

**Direct mode.** Because the Altana wallet is EIP-7702, the wallet address *is* the admin key's EOA ([Altana docs](https://docs.altana.network/use-cases/7-onboard-from-browser-wallets)). `WALLET_MODE=direct` lets that key send the same tagged calls as plain transactions, paying gas only. Limits are then checked **off-chain** before signing. That protects against agent mistakes, not against a stolen key. The server refuses direct mode unless it runs on loopback (the owner's own machine). The ERC-8004 registration used this path.

## Hackathon compliance

| Requirement | Implementation | Tests | Mainnet evidence | Remaining |
|---|---|---|---|---|
| Runs on Celo mainnet | chain 42220 everywhere, chain id checked | unit | ERC-8004 tx below | payout |
| Tagged onchain activity (`celo_1cf70e86ddb2`) | shared senders + browser payments; `verifyTag` after mining | unit, guard tests | ERC-8004 tx: tag verified | tagged payouts |
| ERC-8004 identity from the agent wallet | `register-agent.ts --direct` | unit + mainnet dry run | **#10269** ✔ | — |
| Real FX conversion on Textile | RFQ v2 client, quote guards | unit, mocks | previews only | ≥ 1 conversion (≈ 1.0004 USD₮ minimum) |
| Payout to a named independent recipient | onboarding rules, recipient consent fields | unit | none | real recipient + payout |
| Altana wallet + session key under owner's limits | grant/revoke CLI, session wallet, signing guard | unit, mocks | wallet only | session grant (≈ 20 CELO), demo-attack run |
| Repeat use by independent users | wallet payments for authorized wallets | unit, Anvil mainnet-fork E2E | none | real users |

## Mainnet evidence

| Item | Value | Verified |
|---|---|---|
| ERC-8004 Agent ID | **10269**, registry `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` | `ownerOf(10269)` = agent wallet |
| Registration tx | [`0x9f513a1617ea62efecbeda681660797d3c8a176c14efcafdefaa4896fc959236`](https://celoscan.io/tx/0x9f513a1617ea62efecbeda681660797d3c8a176c14efcafdefaa4896fc959236) | receipt `success`, block 84,578,558, from `0xaC93…CB5E`, fee 0.0404 CELO |
| Attribution on that tx | `payladder,celo_1cf70e86ddb2` (ERC-8021 suffix) | `verifyTag` → `tagVerified: true` |
| Evidence file | [docs/evidence/2026-12-05T14-01-54-266Z-erc8004-mainnet.json](docs/evidence/2026-12-05T14-01-54-266Z-erc8004-mainnet.json) | |
| Textile conversion tx | **none yet** | |
| Recipient payout tx | **none yet** | |
| Altana session grant / revoke | **none yet** | |

After the first payouts, `pnpm tsx scripts/gen-evidence.ts [--verify-pages]` writes `docs/EVIDENCE.md` and per-payout pages from the audit log. It re-checks every transaction on Celo and refuses to write one that is not tag-verified.

## Security

| Control | How | State |
|---|---|---|
| Owner key isolation | `OWNER_ADMIN_KEY` only in `.env.owner` on the owner's machine; refused if found in `.env`; direct mode refused off loopback | implemented, tested |
| Session key permissions | Altana session: per-token daily caps, call allowlist (USD₮ `approve`, reactor swap, local `transfer`), expiry, all **enforced onchain** | implemented; **not active on mainnet** (no grant) |
| Signing guard | in front of every agent signer: signer must be `0xaC93…CB5E`; armed check; pause; allowlist; saved recipients only; per-payout maximum; daily cap; one signature at a time | implemented, mock-tested ([signingGuard.ts](apps/server/src/engine/signingGuard.ts)) |
| Spending caps | onchain session caps + guard's `AGENT_USDT_DAILY_CAP` (default 5 USD₮) + policy limits for wallet payments | implemented, tested |
| Replay / double pay | obligation lock + reconcile from the chain before any retry; guard refuses an identical batch for 15 min, also after restart | implemented, tested |
| Audit logging | append-only (DB triggers on PostgreSQL); actor wallet recorded; secrets redacted; nothing signed if the sign request cannot be logged | implemented, tested |
| Emergency stop | Policies → **Pause all payments** (scheduler + guard + wallet payments); `revoke-session.ts` kills the session onchain in one tx; `ENGINE_MODE=off` | implemented, tested; revoke not run on mainnet |
| Broadcast switches | default `DRY_RUN=true`; sending needs `DRY_RUN=false` **and** `MAINNET_ARMED=true`, re-checked on every send | implemented, tested |
| Console access | Sign-In with Ethereum (EIP-4361) by `OWNER_ADDRESSES` only; CORS = `WEB_ORIGIN` | live on the public URL |

Residual risk: a leaked session key can spend up to the remaining onchain caps through allowlisted methods until revoked; in direct mode limits are off-chain only. More: [docs/SECURITY.md](docs/SECURITY.md), [docs/SIGNING.md](docs/SIGNING.md).

## Run locally

Node ≥ 22.13, pnpm 11. Copy [.env.example](.env.example) → `.env` and, on the owner's machine only, [.env.owner.example](.env.owner.example) → `.env.owner`.

```
pnpm install && pnpm -r build && pnpm -r test
pnpm --filter @payladder/server dev    # API on 127.0.0.1:8787 (SQLite)
pnpm --filter @payladder/web dev       # console on http://localhost:3000 (no sign-in on loopback)
```

No chain needed for a demo: start the server with `ENGINE_MODE=fake FAKE_ARMED=true`. Owner CLI ([scripts/owner/README.md](scripts/owner/README.md)): `create-wallet`, `register-agent`, `grant-session`, `revoke-session`, `export-session-secrets`. Each is dry run unless `DRY_RUN=false MAINNET_ARMED=true` (in `.env.owner` or on the command line for one run). Read-only pre-payout checks: `pnpm tsx scripts/preflight.ts <obligationId>`.

## Deploy (Vercel + Render)

Full guide: [docs/DEPLOY.md](docs/DEPLOY.md).
- **Render** (Blueprint [render.yaml](render.yaml)): `payladder-api` + `payladder-db` (PostgreSQL; tables and audit triggers created on start). Set `OWNER_ADDRESSES`, `WEB_ORIGIN`, `ATTRIBUTION_CODE`, `ALTANA_WALLET_ADDRESS`. Defaults: `ENGINE_MODE=off`, `DRY_RUN=true`, `MAINNET_ARMED=false`, `FEATURE_SANDBOX=false`.
- **Vercel** (root `apps/web`): `NEXT_PUBLIC_API_URL` = the Render URL; optional `NEXT_PUBLIC_CELO_RPC_URL`.
- **Agent payouts online** stay off until an Altana session is granted. Then add `AGENT_SESSION_JSON_B64` and `AGENT_SESSION_KEY` as Render secrets (never files, never the owner key), dry-run first, and arm only with the owner's approval ([docs/SIGNING.md](docs/SIGNING.md) §5).

## Status

| Area | Implemented | Unit tested | Mock / fork tested | Sepolia | Mainnet dry run | Executed on mainnet |
|---|---|---|---|---|---|---|
| Money math, planner, state machine | ✔ | ✔ | — | — | — | — |
| Textile client + quote guards | ✔ | ✔ | ✔ fake Textile | — | ✔ firm quote reached balance check | previews only |
| Payout engine (scheduler, executor, reconcile) | ✔ | ✔ | ✔ fakes | — | — | ✘ |
| Altana session wallet, grant / revoke CLI | ✔ | ✔ | ✔ fake | ✘ | fee read from contract ([Q-ALT-12](docs/03_OPEN_QUESTIONS.md)) | ✘ (wallet created only) |
| Direct mode | ✔ | ✔ | ✔ | — | ✔ | ✔ used for ERC-8004 |
| ERC-8004 registration | ✔ | ✔ | — | — | ✔ | **✔ #10269** |
| Signing guard + hosted session secrets | ✔ | ✔ | ✔ | — | — | ✘ (agent off online) |
| Wallet payments (browser wallet, receipt check) | ✔ | ✔ | ✔ Anvil mainnet fork (21 scenarios) | — | — | ✘ |
| Console, policies, approvals, audit, export, assistant | ✔ | ✔ | ✔ browser E2E (24 scenarios) | — | — | live on public URL |
| Compromised-agent demo | ✔ | ✔ | ✔ | ✘ | — | ✘ |
| Test sandbox `/try` (Celo Sepolia mocks) | ✔ | ✔ | ✔ fake chain | ✘ mocks not deployed (faucet unfunded) | — | — |

Tests on 5 Dec 2026: core 133 · chain 101 · altana 58 · erc8004 48 · textile 47 · sandbox 11 · server 262 · web 44 · scripts 84.

## Repository

```
apps/server               Fastify API, scheduler, executor, signing guard, audit (Prisma: SQLite local, PostgreSQL hosted)
apps/web                  Next.js 14 console and public pages
packages/core             bigint money math, obligation states, JIT planner
packages/chain            the only signer/Altana client factory, tokens, tags, sessions, direct sender
packages/integrations/*   textile, altana, erc8004 (+ fakes)
packages/sandbox          Celo Sepolia test sandbox (mock contracts, faucet, attacks)
scripts/                  owner CLI, preflight, evidence, probes
docs/                     architecture, signing, deploy, security, open questions, evidence
```

Docs: [Overview](docs/00_PROJECT_OVERVIEW.md) · [Architecture](docs/01_ARCHITECTURE.md) · [Signing](docs/SIGNING.md) · [Deploy](docs/DEPLOY.md) · [Security](docs/SECURITY.md) · [Open questions](docs/03_OPEN_QUESTIONS.md) · [Recipient onboarding](docs/RECIPIENT_ONBOARDING.md) · [Demo script](docs/DEMO_SCRIPT.md) · [Altana review](docs/ALTANA_REVIEW.md)
