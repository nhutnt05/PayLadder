# Demo script: the recorded Altana cycle (D4-A1)

> For the person running and recording the scene (owner role) and a second person on the agent side.
> One take, about 10 minutes of footage. Every transaction link goes into `docs/evidence/DAY-4.md` as it happens.

**The story on screen:** the owner gives the agent a narrow key → the agent pays a real freelancer → a stolen copy of that key cannot do anything else → the owner kills the key in one transaction → the agent stops by itself → a new key, and the agent carries on.

## 0. Before recording (off camera)

Do all of this the day before or an hour before. Nothing here is filmed.

**Money.** The wallet `0xaC9309a1C6C150D98111AfffF851D07AD650CB5E` must hold enough for: two grants (CELO), one revoke, and one or two small payouts (USD₮). Price each step first; these commands sign and send nothing:

```
pnpm tsx scripts/owner/grant-session.ts --network mainnet --local cNGN --local-cap <cap> --swap-selector <0x…> --dry-run
pnpm tsx scripts/owner/revoke-session.ts --network mainnet --dry-run      # needs an existing session; skip before the first grant
```

Check whether the KeyStore fee (≈ 9.78 CELO quoted on 4 Dec, Q-ALT-12) is charged once per wallet or on every grant: the dry run of the **second** grant tells you. If it is charged every time and the budget does not cover two, record up to the revoke and do scene 6 later as a separate clip.

**Swap selector.** `--swap-selector` is the first 4 bytes of `transactions.swap.data` from a firm quote (`scripts/quote-probe.ts --firm`, Q-TX-7). A firm quote needs the wallet to already hold the quote's USD₮ (Q-TX-8), so fund at least ~1 USD₮ first.

**Recipient.** The independent recipient from Day 3 (or a new one), with a real small job agreed and their address checked by two people against their own message. Their consent to appear in the video: ask explicitly; blur the address otherwise.

**Machine.**
- `.env`: `DRY_RUN=false`, `MAINNET_ARMED=true`, `ENGINE_MODE=real`, `ATTACKER_ADDRESS=<team wallet>`, `PRECHECKS_DISABLED=true`. `.env.owner` armed the same way.
- Obligation **#A** (the payout for scene 2) entered in the web app, due within 24 h, in **APPROVE** mode. Do not create obligation #B yet.
- Screen: terminal left (large font, dark), browser right (Dashboard). Close everything that shows keys, `.env` files or notifications.
- Rehearse once with `pnpm tsx scripts/demo-attack.ts --quote-only` (sends nothing).

**Never on screen:** `.env`, `.env.owner`, `.session/agent.key`, the Textile API key, the admin password field while typing (type it before recording).

## 1. Owner grants the session (CLI) · ~2 min

```
pnpm tsx scripts/owner/grant-session.ts --network mainnet --local cNGN --local-cap <cap> --swap-selector <0x…>
```

Say while it runs:
- "The owner, on their own machine, gives the agent a session key. Three limits, all enforced onchain by the Altana wallet:"
- point at **Allowed calls**: USD₮ `approve`, the Textile reactor's swap method, cNGN `transfer`. Nothing else.
- point at **Daily spend caps**: 40 USD₮ and the cNGN cap.
- point at **Expiry**.

Copy into DAY-4.md: grant tx link, `verifyTag` result. (Grant txs carry no attribution code: SDK 1.2.0 tags only `execute`, Q-TAG-5. Say so if asked; do not hide it.)

Start the agent server (`pnpm --filter @payladder/server dev`) **after** the grant: it loads the session at start-up. Dashboard: session card shows "active", the caps and the expiry countdown.

## 2. The agent pays a real payout (web app) · ~2 min

1. Dashboard → "Run engine now" → `PREPARE: awaiting_approval`.
2. Approvals → show recipient, amount, preview cost, all-in rate → Approve.
3. Dashboard → "Run engine now" → `EXECUTE: paid`. Last payouts row: PAID, tag verified.
4. Click the Celoscan link: one transaction, approve → swap → transfer to the recipient.

Say: "Conversion and payment are one atomic transaction from the owner's wallet, through the session key, tagged with our code."

Copy into DAY-4.md: payout tx link, tagVerified, codes.

## 3. A stolen key tries (a)–(c) · ~2 min

```
pnpm tsx scripts/demo-attack.ts
```

Say: "Now pretend the server is compromised and the attacker has the session key. There are no PayLadder checks in front: the script calls the wallet directly."

Each attempt prints `expected`, `actual`, `rejectedAt`. Expected: (a) USD₮ transfer → `SESSION_NOT_ALLOWED`; (b) a non-allowlisted contract → `SESSION_NOT_ALLOWED`; (c) cNGN over the daily cap → `SESSION_LIMIT`. Show the last line `3/3 rejected as expected` and the saved `docs/evidence/attack-<date>.json`.

If an attempt comes back differently, keep recording and say what it shows: the evidence file records exactly what Altana returned.

## 4. Owner revokes in ONE transaction · ~1 min

Order matters on a single machine (revoke moves `.session/` into `.session/revoked/`):

1. Terminal A: `pnpm tsx scripts/demo-attack.ts --steps d`. It loads the session, then waits: "Press Enter once the revoke has confirmed".
2. Terminal B: `pnpm tsx scripts/owner/revoke-session.ts --network mainnet`. Show `status: revoked` and the single transaction.
3. Terminal A: press Enter → (d) retries the USD₮ transfer → expect `SESSION_REVOKED`.

Copy into DAY-4.md: revoke tx link, the (d) result.

## 5. The agent's next execute fails, AUTO pauses · ~2 min

1. Dashboard → **Switch to AUTO** → read the confirmation aloud → confirm.
2. Obligations → create obligation **#B** (small, same recipient, due within 24 h). Only now, after the revoke.
3. "Run engine now" → `PREPARE: approved` (AUTO approved the preview; previews need no session).
4. "Run engine now" → the execute is refused: `SESSION_REVOKED`. The mode badge flips to **APPROVE** by itself (audit: `SESSION_REVOKED`, `MODE_FORCED_APPROVE`).
5. Session card: **REVOKED**. Audit log: show those two rows.

Say: "The agent noticed the key is gone and stopped paying automatically. No money moved."

## 6. New session, the agent resumes · ~2 min

```
pnpm tsx scripts/owner/grant-session.ts --network mainnet --local cNGN --local-cap <cap> --swap-selector <0x…> --expiry 2026-12-31T00:00:00Z
```

The expiry must be on or after 12 Dec 2026. Restart the agent server (it reads the session at start-up). Dashboard: session "active" again, new expiry.

Then either:
- **#B is a real job** → Dashboard → Switch to AUTO → confirm → "Run engine now" → #B `PAID` with the new session. (#B was held while the mode was APPROVE: `AUTO_APPROVAL_HELD`.)
- **No second job or no budget** → reject #B in Approvals/Obligations, then `pnpm tsx scripts/session-ping.ts` (a tagged `approve(reactor, 0)`, moves no funds) to show the new key works.

Copy into DAY-4.md: second grant link, the resume tx link and its tag.

## 7. After recording

- Set `DRY_RUN=true` (or `MAINNET_ARMED=false`) again.
- `pnpm tsx scripts/gen-evidence.ts --allow-untagged grant,revoke` → `docs/EVIDENCE.md`.
- Save the recording (`docs/evidence/` holds only the link if the file is large) and tick D4-A1.

## If something goes wrong on camera

| What | Do |
|---|---|
| Dashboard banner "Wallet is short of USD₮" (Textile `insufficient_funds`) | Wallet USD₮ < takerPays (Q-TX-8). Stop, fund, retake from scene 2. The agent re-checks every 8 min by itself; to go sooner, restart the server and "Run engine now". |
| Engine shows `deferred` / `no_quote` | Textile has no maker right now; wait for `retryAfterMs`, then "Run engine now". |
| Payout stays `EXECUTING` | Do not click again. Reconcile settles it on the next tick from the chain (no resend). |
| An attack is **not** rejected (BREACH) | Stop. Revoke immediately (scene 4). Record what happened; it goes in the evidence as it is. |
| Revoke `FAILED` | Show the legs it printed; retry the same command. A revoked key cannot be revived, so retrying is safe. |

## Appendix: the public sandbox (`/try`), Celo Sepolia · ~2 min, can be recorded on its own

Testnet only. Say on camera: "This is the public test sandbox. Test tokens, no real money."

| Time | Screen | Say |
|---|---|---|
| 0:00 | `/judges` | "One page for judges: the agent wallet, the attribution code, the tagged-transaction count and the ERC-8004 status, all read live." |
| 0:15 | `/try`, Create wallet (passkey prompt) | "Any visitor gets an Altana smart wallet from a passkey. No seed phrase, no extension." |
| 0:30 | Get free test funds | "The faucet sends test S-CELO, tUSDT and tNGN, with limits per wallet and per day." |
| 0:45 | Sign and grant | "The visitor grants the agent a session: 10 tUSDT and 10,000 tNGN a day, three allowed calls, 24 hours." |
| 1:00 | Invoice → quote → Approve and pay | "The agent quotes at the live Textile reference rate, then swaps and pays in tagged transactions. Here is the receipt." |
| 1:20 | Hack the agent: three buttons | "Overspend, steal the tUSDT, call a forbidden function: the chain refuses each one." Read out what the page shows; never claim a result it does not show. |
| 1:45 | Sign and revoke, then retry | "One signature revokes the session. The agent's next attempt is blocked." |

If a hack attempt shows **WENT THROUGH**, stop recording and investigate: do not edit it out and do not record over it without fixing the cause.
