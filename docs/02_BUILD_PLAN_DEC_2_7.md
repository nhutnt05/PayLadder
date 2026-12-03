# 02 — Build plan, 2–7 Dec 2026 (3 developers)

> v0.2, 1 Dec 2026. Replaces `02_BUILD_PLAN_DEC_1_7.md`. The copy-paste prompts for each task are in **`04_AI_CODING_TASKS_DEC_2_6.md`**; this file is the schedule and the gates.
> **Deadline:** Mon 7 Dec, **16:00 ICT** (09:00 GMT). Code freeze **12:00 ICT**, submit by **14:00 ICT**.
> **Hard milestone:** first payout to an **independent named recipient**, with a tagged Textile conversion in the same flow, by **Fri 4 Dec 18:00 ICT**.
> **Roles:** **A = Chain & Wallet** (Altana, tags, ERC-8004, attack demo). **B = FX & Engine** (core math, Textile, executor). **C = App & Story** (server API, web, recipients, README, video).
> **Rule:** a day's gate is passed only when every box is ticked and the evidence (command output, tx link) is in `docs/evidence/DAY-n.md`. A red gate is fixed before new MUST work.

## Fixed external times (ICT)

| When | What |
|---|---|
| Tue 1 Dec 21:00 | Stablecoin Corridors livestream (Textile) — ask Q-TAG-3, Q-TX-8 |
| Thu 3 Dec 19:00 | Celo office hours — Q-ID-1, Q-RULE-1/3, open items |
| Fri 4 Dec | AskBots review round 2 (GitHub issues): README + passing CI must be on `main` by **Thu 3 Dec 23:00** |
| Mon 7 Dec 16:00 | Submissions close |

## Day 0 — Tue 1 Dec (tonight, no code)

| Who | Task |
|---|---|
| All | Confirm the attribution code (`celo_…`) from the enrolment page. Post Q-TAG-3, Q-ID-1, Q-ALT-2 in Telegram. Email Textile for a partner API key (Q-TX-8). |
| C | Recruit 2–3 independent recipients (NG / BR / ID / MX / CO / AR) for small real jobs (15–30 USD). Collect: name/handle, consent to be named, chosen token, **their own** wallet address, job description. |
| B | Fund the owner side: ≤ 150 USD₮ + ~20 CELO (KeyStore fees are in CELO, F5; ≈ 9.78 CELO per registration on mainnet, see 03 Q-ALT-12). |
| A | Repo `nhutnt05/PayLadder` public, fresh history, docs v0.2 committed. |

## Day 1 — Wed 2 Dec: foundations, first tagged tx, first firm quote

| Task | Who | Output |
|---|---|---|
| D1-A1 | A | Monorepo skeleton + guard test |
| D1-A2 | A | `packages/chain` (client factory, tokens, decimals, `verifyTag`) |
| D1-A3 | A | Owner scripts: create wallet, grant, revoke, session persistence |
| D1-B1 | B | `packages/core` math, planner, runway |
| D1-B2 | B | `packages/integrations/textile` + `scripts/quote-probe.ts` |
| D1-C1 | C | `apps/server` data model, REST, append-only audit |

**Gate Day 1**
- [ ] `pnpm -r build && pnpm -r test` green; guard test fails when a file outside `packages/chain` imports `createClient` / `createWalletClient`.
- [ ] `check-tokens` prints onchain decimals for all 7 tokens; cNGN and IDRX decimals written into Architecture §7.
- [ ] Altana wallet exists on **mainnet**; session granted (USD₮ + cNGN caps, allowlist, expiry, `feeToken`); grant tx `tagVerified: true`.
- [ ] Mainnet **firm quote** USD₮ → cNGN for ~1–2 USD with `taker` = Altana wallet, then cancelled. Raw JSON saved.
- [ ] Measured: firm-quote latency and Altana `execute` latency (from a 0-value or tiny call). Both written in evidence.

## Day 2 — Thu 3 Dec: end-to-end pipe

| Task | Who | Output |
|---|---|---|
| D2-A1 | A | `SessionWallet` real adapter + fake + error mapping |
| D2-A2 | A | ERC-8004 registration from the Altana wallet |
| D2-B1 | B | Executor + scheduler (preview → approve → firm → batch → verify) |
| D2-C1 | C | `apps/web`: dashboard, recipients, obligations, approvals, audit |
| D2-C2 | C | README v1 + CI workflow (for AskBots on 4 Dec) |

**Gate Day 2**
- [ ] Full flow in **dry-run** on mainnet: preview, firm quote, simulation, cancel, `SKIPPED_DRY_RUN` audit row.
- [ ] Full flow **armed** to a **team-owned** address, ≤ 2 USD₮, APPROVE mode: one batch, `PAID`, `tagVerified: true`. (Pipe test only, not counted.)
- [ ] Restart test: kill the server while `EXECUTING`; restart; no second payout.
- [ ] ERC-8004 registration tx tagged (or blocked on Q-ID-1 with the question logged).
- [ ] Recipient #1 entered as an obligation due Fri 4 Dec; address checked by two people against the recipient's own message.
- [ ] Decision on Q-TAG-3 recorded (one batch vs two executes).

## Day 3 — Fri 4 Dec: ⭐ first independent payout

| Task | Who | Output |
|---|---|---|
| D3-ALL | All | Pre-flight script + first real payout (morning) |
| D3-A1 | A | `scripts/demo-attack.ts` |
| D3-B1 | B | AUTO mode + edge cases |
| D3-C1 | C | Dashboard polish + `gen-evidence.ts` |

**Gate Day 3 (hard)**
- [ ] ≥ 1 mainnet payout in a local stablecoin to a **named independent recipient**, tagged conversion in the same flow, recipient confirmation saved (with consent).
- [ ] Attack demo: 4/4 rejected, output saved.
- [ ] If red at 18:00 ICT: Day 4 is only about making it green. All COULD items cancelled.

## Day 4 — Sat 5 Dec: second recipient, revoke scene, review

| Task | Who | Output |
|---|---|---|
| D4-A1 | A | Recorded grant → pay → attack → revoke → regrant cycle |
| D4-A2 | A | Altana product review (+5,000 XP, one per team) |
| D4-B1 | B | Second corridor + payout #2 |
| D4-C1 | C | UI finish, revoke status, explainer (COULD) |

**Gate Day 4**
- [ ] ≥ 2 independent payouts total (target 2 recipients), ≥ 3 tagged conversions.
- [ ] Revoke scene recorded with links; new session granted with expiry ≥ 12 Dec.

## Day 5 — Sun 6 Dec: hardening, evidence, video

| Task | Who | Output |
|---|---|---|
| D5-A1 | A | Security pass |
| D5-B1 | B | Bug fixes only |
| D5-C1 | C | Video, final README, submission draft |

**Gate Day 5**
- [ ] Fresh clone on a second machine → `pnpm i && pnpm -r build && pnpm -r test` green.
- [ ] `docs/EVIDENCE.md`: ERC-8004, grant, revoke, ≥ 3 tagged conversions, ≥ 2 independent payouts, all `tagVerified: true`.
- [ ] Video (≤ 3 min) uploaded unlisted, link in README.

## Day 6 — Mon 7 Dec: submit

| Time (ICT) | Task |
|---|---|
| 09:00–12:00 | Bug fixes only; optional last real payout if an invoice is due |
| **12:00** | Code freeze, tag `v1.0.0` |
| 12:00–14:00 | Submit to **Stablecoin Corridors** and **Altana**: repo, ERC-8004 link, attribution code, Altana wallet (Keystore), named users, evidence, video, who pays fees, how recipients were reached |
| 14:00–16:00 | Buffer. Do not touch the repo |
