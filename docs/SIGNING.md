# Agent transaction signing in production

How PayLadder signs agent payouts on a hosted server without any file from the owner's computer, and
how to switch it on. Status on 5 Dec 2026: **implemented and tested with mocks; not enabled on Render**
(`ENGINE_MODE=off`). No mainnet transaction was sent while building it.

## 1. Decision

| Option | What it would mean here | Verdict |
|---|---|---|
| Altana remote signing / KeyStore | Altana holds no keys ("Altana holds no keys at any point", Altana track brief). The KeyStore is an onchain registry of keys and permissions, not a signing service. SDK 1.2.0 signers are a raw secp256k1 key or a passkey (`internal/signer.d.ts`). | Not available |
| Cloud KMS / HSM | The SDK `Signer` is `{ address, publicKey, signDigest }`, so a KMS-backed signer is possible in principle, but that is unverified for session execution and needs a cloud account, ≈ $1+/month per key and days of work. | Later |
| Separate signing service | A second Render service holding the key behind HMAC. On the free plan it would be public and in the same account as the API, so it adds a network hop but little isolation. | Not now |
| Direct mode (owner's admin key) | `OWNER_ADMIN_KEY` controls everything in `0xaC93…CB5E`; limits are off-chain only. On a host, a leaked environment means total loss. | **Refused off loopback** (already in code) |
| **Altana session key from host secrets + signing guard** | The owner key stays on the owner's machine. The host holds only a session key whose spend caps, allowlist and expiry are enforced **onchain** by Altana, revocable in one transaction. PayLadder's signing guard checks every batch again before the session key signs. | **Chosen** |

The owner chose (5 Dec 2026) to build this but keep the agent **off** online for now: the first session
grant costs ≈ 20 CELO in KeyStore fees (docs/03 Q-ALT-12) and the wallet holds ≈ 1.24 CELO.

## 2. Architecture

```
 Owner's machine (offline for the server)          Render (hosted API)                      Celo mainnet
 ─────────────────────────────────────────         ───────────────────────────────────      ─────────────
 OWNER_ADMIN_KEY (.env.owner)                       Executor (scheduler, approvals, quotes)
   │ grant-session.ts  ── grant tx (caps,              │ batch of calls
   │                      allowlist, expiry) ──────────┼──────────────────────────────────▶ Altana KeyStore
   │ revoke-session.ts ── revoke tx ───────────────────┼──────────────────────────────────▶ (onchain limits)
   │                                                   ▼
   └ export-session-secrets.ts                      Signing guard (signingGuard.ts)
       prints AGENT_SESSION_JSON_B64 (public)         signer = 0xaC93…? armed? paused?
       you paste AGENT_SESSION_KEY yourself           allowlist · saved recipient · max amount
           │                                          daily cap · replay · one at a time · audit
           ▼                                           │
     Render secret env ─────────────────────────▶   Altana session wallet (session key)
                                                      simulate · gas/fee quote · ERC-8021 tag
                                                       │  execute ────────────────────────▶ relay → tx
                                                       ◀── receipt + tag verified ◀───────────────
 Browser wallet (each user)                         Wallet payments: user signs in their own
   signs its own payments ───────────────────────▶  wallet; API verifies the receipt (unchanged)
```

Roles never mix:

| Role | Key | Where | Can do |
|---|---|---|---|
| User wallet | each user's browser wallet | the user's device | sign that user's wallet payments |
| Console sign-in | same wallet, SIWE message | the user's device | prove the user is in `OWNER_ADDRESSES`; no transaction |
| Owner authority | `OWNER_ADMIN_KEY` | owner's machine only | grant / revoke sessions, register the agent |
| Agent signer | Altana session key | host secret `AGENT_SESSION_KEY` | only what the session allows, behind the guard |
| Orchestration | none | API | build batches; it cannot sign anything itself |

## 3. What is checked, and where

| Requirement | Where | Status |
|---|---|---|
| No local files on a host | `wire.ts`: on a non-loopback `SERVER_HOST`, session mode needs the two secrets and never reads a path | implemented, tested |
| Secrets in the host's secret store | `AGENT_SESSION_JSON_B64`, `AGENT_SESSION_KEY` (`packages/chain/src/session.ts`) | implemented, tested |
| Signer = registered wallet | `EXPECTED_AGENT_WALLET` (default `0xaC93…CB5E`) must equal `ALTANA_WALLET_ADDRESS` and the session's wallet; the guard refuses any other signer | implemented, tested |
| Key matches the session | `deserializeSession` refuses a key that does not match the stored public key | implemented, tested |
| Owner key not on the host | direct mode refused when `SERVER_HOST` is not loopback | implemented, tested |
| Authorization of each request | only the executor reaches the signer; it signs only obligations approved by the owner (or AUTO within policy). The AI assistant has no path to the signer | existing |
| Independent validation | signing guard re-reads settings and recipients from the database for every batch | implemented, tested |
| Destination allowlist | USD₮ `approve` only to the Textile reactor, the reactor, local-token `transfer` only; plus the session's onchain allowlist | implemented, tested |
| Saved recipients only | every `transfer` recipient must be a saved recipient | implemented, tested |
| Maximum amount | USD₮ approved ≤ per-payout maximum + approve tolerance (Policies page) | implemented, tested |
| Daily limit | `AGENT_USDT_DAILY_CAP` minus today's live spend; plus the session's onchain daily cap | implemented, tested |
| Replay / duplicate prevention | batch fingerprint (keccak256); an identical batch is refused for 15 min after it was sent or while uncertain, also after a restart (audit log). The executor's per-obligation lock and reconcile remain the primary guard | implemented, tested |
| Nonce management | one signature at a time (mutex); the Altana relay or viem picks the nonce. Never resent after an uncertain outcome | implemented, tested |
| Audit | `AGENT_SIGN_REQUEST / _SENT / _PENDING / _FAILED / _REFUSED` with fingerprint, signer, tx hash. If the request cannot be logged, nothing is signed | implemented, tested |
| Simulation, gas / fee estimate | session: Altana relay quote (simulates); direct: `eth_estimateGas`. The executor simulates in DRY_RUN | existing |
| ERC-8021 tag `payladder,celo_1cf70e86ddb2` | added by the shared senders (Altana client codes, `direct.ts` suffix), verified on the mined tx (`verifyTag`); untagged ⇒ `CRITICAL_UNTAGGED` and AUTO is switched off | existing, tested |
| Receipt verification | senders wait for the receipt and check status + tag; the executor reconciles uncertain sends from the chain | existing, tested |
| Emergency pause | Policies → "Pause all payments": scheduler stops and the guard refuses every batch; `revoke-session.ts` kills the key onchain | implemented, tested |
| DRY_RUN | default `true`; guard and senders sign nothing unless `DRY_RUN=false` **and** `MAINNET_ARMED=true` | existing + guard |
| Signer failure | definite failure ⇒ audited, may retry; uncertain (timeout, crash) ⇒ audited as pending, no replay, reconcile decides | implemented, tested |

## 4. Environment variables (new)

| Variable | Where | Value | Secret |
|---|---|---|---|
| `AGENT_SESSION_JSON_B64` | Render | output of `export-session-secrets.ts` | no (public key + permissions), keep it out of git anyway |
| `AGENT_SESSION_KEY` | Render | content of `.session/agent.key` | **yes** |
| `EXPECTED_AGENT_WALLET` | Render (optional) | `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` (default) | no |
| `AGENT_USDT_DAILY_CAP` | Render | USD₮ base units per UTC day, e.g. `5000000` | no |

Template (placeholders only):

```
ENGINE_MODE=real
WALLET_MODE=session
ALTANA_WALLET_ADDRESS=0xaC9309a1C6C150D98111AfffF851D07AD650CB5E
EXPECTED_AGENT_WALLET=0xaC9309a1C6C150D98111AfffF851D07AD650CB5E
AGENT_SESSION_JSON_B64=<from export-session-secrets.ts>
AGENT_SESSION_KEY=<paste from .session/agent.key in the Render dashboard>
AGENT_USDT_DAILY_CAP=5000000
TEXTILE_API_KEY=<Textile key, Render secret>
DRY_RUN=true
MAINNET_ARMED=false
```

Configurations: **local** (default) reads `.session/` files or uses direct mode on loopback; **staging**
is the same as production with `DRY_RUN=true` permanently (or a Celo Sepolia session); **production**
uses the template above.

## 5. Turning it on (controlled activation)

Each step needs the owner. Steps 1 and 6 spend real CELO / USD₮ and need the owner's explicit "đồng ý gửi".

1. Fund `0xaC93…CB5E` with ≈ 20.05 CELO (KeyStore fees) and grant the session on the owner's machine:
   `pnpm tsx scripts/owner/grant-session.ts --network mainnet …` (scripts/owner/README.md). Keep the caps small.
2. `pnpm tsx scripts/owner/export-session-secrets.ts` → copy `AGENT_SESSION_JSON_B64`.
3. Render → payladder-api → Environment: add `AGENT_SESSION_JSON_B64`, `AGENT_SESSION_KEY` (paste from
   `.session/agent.key`), `AGENT_USDT_DAILY_CAP`, `TEXTILE_API_KEY`; set `ENGINE_MODE=real`. Leave
   `DRY_RUN=true`, `MAINNET_ARMED=false`.
4. After the deploy: the dashboard shows the session (not "Engine off"). Run one obligation: the audit log
   shows `SKIPPED_DRY_RUN` with a simulation and fee estimate, and no `AGENT_SIGN_*` entries.
5. Check refusals in dry run: pause → nothing prepared; an unsaved recipient → refused.
6. Only with the owner's approval: set `DRY_RUN=false` and `MAINNET_ARMED=true`, run one small payout,
   check `AGENT_SIGN_SENT`, the Celoscan tx and the decoded tag, then decide whether to keep it armed.

Rollback: set `ENGINE_MODE=off` (instant), Pause all payments, or `revoke-session.ts` (onchain, one tx).

## 6. Security analysis

- **Host compromise**: the attacker gets the session key, which can only make calls the session allows, up
  to its onchain daily caps, until expiry or revoke. The owner key and the rest of the wallet's authority
  are not on the host. Keep caps and expiry small.
- **Malicious or buggy orchestration / AI**: the guard re-validates every batch from the database; the AI
  assistant cannot reach the signer; onchain limits still apply even if the guard were bypassed.
- **Config tampering**: changing `ALTANA_WALLET_ADDRESS` alone is refused (must equal
  `EXPECTED_AGENT_WALLET`); a session for another wallet is refused.
- **Replays**: identical batches refused for the window; uncertain sends are reconciled from the chain,
  never resent.
- **Secret leakage**: errors name variables, never values (tested); the guard and audit hold no key; the
  export script never reads the key file.
- **Residual risks**: Render free plan has no private networking or HSM; Render staff and anyone with the
  Render account can read env vars; the replay window lives in the audit table (a DB wipe resets it); the
  15-minute window does not replace the executor's reconcile; direct mode on the owner's machine keeps
  off-chain-only limits.

## 7. Tests

Automated, mocks only (no network, no funds):

- `apps/server/test/signingGuard.test.ts` (19): signer mismatch, not armed, pause, allowlist (5 cases),
  saved recipients, maximum amount, daily cap, replay incl. after restart and after the window,
  concurrency = 1, definite / uncertain / crash failures, fail closed when the audit log is down, simulation.
- `apps/server/test/engineWire.test.ts` (+4): Render-like env without secrets (reason names the
  variables, no disk path), with valid secrets (real engine behind the guard, no file), signer mismatch,
  direct mode refused on a host.
- `packages/chain/test/sessionSecrets.test.ts` (6): load from secrets, missing / malformed values without
  echoing them, wrong key, wrong wallet / network, expiry.
- Existing: `direct.test.ts` and Altana adapter tests (simulation, tag, receipt), `tagHelpers.test.ts`,
  executor tests (dry run, reconcile, untagged), `apps/web/test/attention.test.ts` (+2 hints).

Not production-verified: no session exists on mainnet yet, so the session path has not signed a real
transaction from Render.

## 8. Migration from the local setup

1. Today (local): `.session/` files or `WALLET_MODE=direct` on loopback. Unchanged and still supported.
2. Hosted: grant a session (≈ 20 CELO), export the two secrets, set them on Render, `ENGINE_MODE=real`,
   dry run first (section 5). The local machine is then needed only to grant, renew or revoke sessions.
3. Wallet payments are unaffected in every step.

## 9. Remaining external requirements and costs

- ≈ 20.05 CELO in `0xaC93…CB5E` for the first session grant (≈ 9.12 CELO for each later one) plus relay fees.
- USD₮ for payouts (Textile's minimum firm order ≈ 1 USD₮).
- `TEXTILE_API_KEY` as a Render secret for firm quotes.
- Optional: Render paid plan (private services, no sleep), a KMS signer for the session key.
