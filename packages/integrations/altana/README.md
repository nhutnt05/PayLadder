# @payladder/altana

`SessionWallet`: the executor's view of the agent's Altana session.

- `AltanaSessionWallet` (`createAltanaSessionWallet()`): restores the session from `.session/` (`loadAgentSession`),
  sends through the single PayLadder Altana client (tagged), fee in USD₮ on mainnet. `execute()` calls
  `assertArmed()` first, then `client.execute({ session, calls, feeToken })`, then `verifyTag` on the hash.
  `simulate()` = `client.quoteExecute` (the relay prices and simulates; nothing is signed or sent).
- `FakeSessionWallet`: same limits in memory (per-token caps per fixed UTC period, `{to, selector}` allowlist,
  expiry, revoke, atomic batches, relay fee counted against its token's cap), plus scripted failures.

Errors are `SessionWalletError` with `kind`:

| kind | from |
|---|---|
| `SESSION_LIMIT` | `AltanaError.code` `spend_limit_exceeded`; messages `ExceededSpendLimit` / `NoSpendPermissions` |
| `SESSION_NOT_ALLOWED` | `call_not_permitted` |
| `SESSION_EXPIRED` | `session_expired`, or local expiry check before sending |
| `SESSION_REVOKED` | on-chain FAILED (5xx or no code) and the session key is no longer on the account (`accountHasKey`) |
| `RELAY_FAILED` | FAILED 3xx/4xx (nothing on chain) or 5xx/6xx with the key present; relay/funding/price codes. `statusCode` kept |
| `PENDING` | not confirmed within the SDK's 240 s wait. May still land: reconcile before any retry |
| `UNKNOWN` | anything else |

`status()`: expiry and caps come from the session; `revoked` from the account's keys; `spentThisPeriod` is
**unknown** (no documented read, Q-ALT-13) and listed in `status().unknown`.

Docs: docs.altana.network/sdk/execute, /sdk/errors, /sdk/balances, /sdk/grant-session.
