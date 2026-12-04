# @payladder/sandbox

Public test sandbox for PayLadder on **Celo Sepolia (chain 11142220)**. A visitor runs the whole agent flow with their own passkey wallet and test tokens. Nothing here touches mainnet, the owner's wallet or real money, and every page and receipt labels it **TEST**.

## What is in it

| File | What |
|---|---|
| `contracts/MockToken.sol` | ERC-20 with 6 decimals, an owner and minters. Deployed twice: **tUSDT** and **tNGN**. |
| `contracts/MockReactor.sol` | `swap(sellToken, sellAmount, buyToken, buyAmount, quoteId)`: pulls tUSDT, mints tNGN. A **simulated** FX swap standing in for Textile's mainnet reactor; the sandbox never calls Textile except to read the public reference rate. |
| `scripts/compile.mjs` | solc-js 0.8.28 → `src/artifacts.ts` (committed, so no compiler is needed at runtime). |
| `src/index.ts` | Limits, faucet drop, session permissions, mock quote (live Textile `USDT_NGN` reference rate), payout calls, the three "hack the agent" calls. |

Fixed values (`src/index.ts`):

| | Value |
|---|---|
| Faucet drop | 0.6 S-CELO, 50 tUSDT, 20,000 tNGN |
| Session caps | 10 tUSDT/day, 10,000 tNGN/day, 0.1 S-CELO/day of fees, 24 h expiry |
| Allowlist | `tUSDT.approve`, `reactor.swap`, `tNGN.transfer` |
| Max invoice | 5,000 tNGN |

Attacks: **over_cap** (a 15,000 tNGN transfer against the 10,000 cap), **steal_usdt** (`tUSDT.transfer`, not allowlisted), **forbidden_call** (`tNGN.approve(sink, max)`, not allowlisted), **after_revoke** (1 tNGN after the session is revoked). The UI shows what the chain actually did: "Refused" or "WENT THROUGH". Results are never assumed.

## Deploy (once)

```
pnpm tsx scripts/sandbox/deploy-mocks.ts --check   # prints the faucet address and its S-CELO balance
# fund it from https://faucet.celo.org/celo-sepolia (Celo Sepolia network)
pnpm tsx scripts/sandbox/deploy-mocks.ts           # deploys tUSDT, tNGN, reactor; writes deployment.celo-sepolia.json
```

The script refuses to run unless the RPC reports chain 11142220. The faucet key (`.sandbox/faucet.key`) and the secret that encrypts session keys at rest (`.sandbox/session-secret.key`) are git-ignored and never printed.

## Server side

`apps/server/src/sandbox/` serves `/api/v1/sandbox/*`:
- A separate SQLite file (`node:sqlite`), apart from the mainnet database.
- Each visitor gets a bearer token (`x-sandbox-token`); only its hash is stored.
- The session private key is encrypted with AES-256-GCM. The browser only ever receives its public half.
- The grant and the revoke are checked onchain before they are recorded.
- Rate limits: per IP and per wallet. Faucet limits: per wallet, per IP per day, and a daily budget.

Flags: `FEATURE_SANDBOX`, `FEATURE_FAUCET` (see `.env.example`).

## Tests

`pnpm --filter @payladder/sandbox test` (unit), `apps/server/test/sandbox.test.ts` (API against a fake chain), and `apps/web/e2e/sandbox.e2e.mjs` (real Sepolia, Chrome, virtual passkey). The E2E writes `docs/evidence/sandbox/e2e-<time>.json` and a screenshot.
