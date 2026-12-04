# Security

How PayLadder limits what can go wrong with other people's money, what is still possible, and how to stop it. Last reviewed **5 Dec 2026** (D5-A1).

## The model in one paragraph

The owner's **Altana smart wallet is the security boundary, not our server.** The agent server holds only a **session key**, and the wallet itself enforces that key's limits onchain:
- per-token daily spend caps;
- a contract-and-method allowlist;
- an expiry.

The owner can revoke the key in one transaction. The admin key never leaves the owner's machine. Everything on the agent server, including our own code, the database and the Textile responses, is treated as possibly compromised.

## Threat model

From [01_ARCHITECTURE.md](01_ARCHITECTURE.md) §4.

| Boundary | Threat | Control |
|---|---|---|
| Server → Altana wallet | Leaked session key, malicious code, prompt injection | Onchain per-token daily caps, contract+method allowlist, expiry, one-transaction revoke. Worst case: the remaining caps, on allowlisted methods, until revoked |
| Server → recipient address | Database tampering swaps a payout address | Address changes need the admin password and are audited; two people check each recipient's address against the recipient's own message before the first payout; residual loss ≤ the local-token cap |
| Textile API → server | Bad or stale quote | Owner's approved max, obligation `maxUsdt`, rate deviation ≤ 150 bps against the Rates feed, ≥ 15 s of quote life at send time, allowlisted reactor, exact `buyAmount` and `taker`, simulation in dry run |
| Owner admin key | Theft from the server | The admin key is never on the server: grant and revoke run on the owner's machine (`scripts/owner/`); no Altana MCP server on the agent host |
| RPC → server | Lying RPC | Token decimals asserted against the registry; payouts settled from the chain after a crash, never resent blindly |
| Attribution | Forgetting the tag | One Altana client factory; a test fails the build if anything else creates a client; `verifyTag` after every transaction, untagged → critical audit event and AUTO off |

**Session policy (mainnet).** Defined in [scripts/owner/policy.mainnet.ts](../scripts/owner/policy.mainnet.ts).
- **Allowed calls:** USD₮ `approve`, the Textile reactor's swap method, and `transfer` on each local token in use.
- **Spend caps:** 40 USD₮ per UTC day, plus a cap on each local token sized to about 40 USD at the preview rate. Relay fees come out of the same USD₮ cap.
- **Expiry:** 31 Dec 2026 by default (`--expiry`; must be ≥ 12 Dec 2026 for judging).

**Safety switches.** Nothing is broadcast unless `DRY_RUN=false` **and** `MAINNET_ARMED=true`, checked again inside every execute. APPROVE mode is the default; AUTO falls back to APPROVE on any session error or untagged transaction.

## Residual risk

These remain even with every control working:

- **A leaked session key can spend the remaining daily caps until the owner revokes it.** That is at most about 40 USD₮ plus about 40 USD worth of each allowlisted local token per UTC day, and only through the allowlisted methods. Session permissions cannot restrict call arguments, so within those methods the attacker can approve USD₮ to any spender and transfer a local token, up to its cap, to any address. We accept this in exchange for using standard Altana sessions instead of a custom contract.
- **A tampered recipient address loses at most one payout**, up to the local-token cap. The two-person address check and the audited address changes are the controls.
- **Spent-this-period is estimated from our own audit log** (Altana has no read for it, Q-ALT-13). The dashboard can therefore overstate what is left if the wallet spent through another app. The onchain cap still holds.
- **Owner grant and revoke transactions are not tagged.** SDK 1.2.0 passes our attribution code only to `execute` (Q-TAG-5).

## How to revoke

On the **owner machine**, with `DRY_RUN=false` and `MAINNET_ARMED=true` in `.env.owner`:

```
pnpm tsx scripts/owner/revoke-session.ts --network mainnet --dry-run   # price only, sends nothing
pnpm tsx scripts/owner/revoke-session.ts --network mainnet             # one transaction
```

The script prints the transaction, checks it, saves evidence to `docs/evidence/`, and moves the session files to `.session/revoked/`. From then on:
- every execute by the agent is refused;
- the agent records `SESSION_REVOKED` and switches AUTO to APPROVE;
- the dashboard shows a red banner with the next step.

A revoked key can never be reactivated. To resume, grant a new session (`grant-session.ts`) and restart the agent server.

**Revoke at once if** the agent server or its `.session/` folder may have been copied, a payout went somewhere unexpected, or `demo-attack.ts` reports a BREACH.

## Secrets

| Secret | Where it lives | Never |
|---|---|---|
| Owner admin key (`OWNER_ADMIN_KEY`) | `.env.owner` on the owner machine | on the server; the owner scripts refuse to run if it appears in `.env` |
| Session private key | `.session/agent.key` (mode 600), separate from the public `agent.session.json` | in logs or JSON; `serializeSession` never includes it |
| Textile API key, admin password | `.env` on the agent server | in the browser or URLs (the password is held in React state only) |
| Textile claim tokens | database `Quote.claimToken` | in exports or the audit view (redacted) |

`.env`, `.env.owner`, `.session/` and the SQLite database are gitignored. [.env.example](../.env.example) and [.env.owner.example](../.env.owner.example) list every variable, without values.

## Audit of 5 Dec 2026 (D5-A1)

- **Git history:** we searched the full history (`git log --all -p`) for the actual values of every secret in the local `.env` and `.env.owner`. **0 hits**, and 0 in tracked files.
  - `.env`, `.env.owner` and `.session/` were never committed.
  - The task's grep (`private|secret|api_key|claimToken|BEGIN`) matches only identifiers, documentation and test fixtures, such as the claim tokens in `audit.test.ts` and the Textile tests.
  - No PEM blocks, and no private-key-shaped values near "key".
- **Environment files:** every variable the code reads is listed in an example file.
- **Admin key isolation:** the admin key is read only in `scripts/owner/`. The server and web app reference that folder only in comments and help text. Only `packages/chain` creates the Altana or viem wallet client (guarded by a test).
- **Lockfile:** `pnpm-lock.yaml` is committed, `pnpm install --frozen-lockfile` passes, CI installs with `--frozen-lockfile`, and pnpm is pinned (`packageManager: pnpm@11.5.2`).
- **Session values:** the default expiry (31 Dec) and the 40 USD₮/day cap meet "expiry ≥ 12 Dec, small caps". The granted session itself is to be checked once it exists: `pnpm tsx scripts/session-status.ts`.
- **Dependency audit:** `pnpm audit --prod` reports 33 advisories. 26 are in **Next.js 14**, including 3 critical: remote code execution on Windows-hosted servers, and in the image optimizer with AVIF or SVG. They are fixed only in Next 15.5+, and we stay on Next 14 for the hackathon. Mitigations applied:
  - the owner console listens on **127.0.0.1 only** (`next dev/start -H 127.0.0.1`);
  - the image optimizer is switched off (`images.unoptimized`; `/_next/image` returns 404);
  - the app has no server actions, route handlers or middleware;
  - the console must not be exposed to a network.

  The rest are not reachable in our setup:
  - `postcss` (build-time, our own CSS only);
  - `ws` (pulled in by viem; we use HTTP transports only);
  - `deepmerge-ts` and `effect` (Prisma tooling).

  After the hackathon: upgrade to Next 15.5+.
