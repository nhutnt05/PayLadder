# Day 4 evidence: recorded Altana cycle (D4-A1)

> Status: **not done yet.** Fill in during the recording that follows `docs/DEMO_SCRIPT.md`. Tick a box only once its link is pasted.
> Done when: recording saved; all links tagged (owner grant/revoke are untagged by SDK design, Q-TAG-5: write that next to them, do not leave them blank).

Recording: (link or file name)
Recorded by: · Date (UTC):

| # | Scene | Transaction (Celoscan) | Tag verified / codes | Result |
|---|---|---|---|---|
| 1 | Owner grants session (caps, allowlist, expiry shown) | | untagged (Q-TAG-5) | |
| 2 | Agent pays obligation #A (web app) | | | PAID |
| 3a | Attack: USD₮.transfer(ATTACKER, 1 USD₮) | (none if rejected at validation) | | expected SESSION_NOT_ALLOWED |
| 3b | Attack: non-allowlisted contract | | | expected SESSION_NOT_ALLOWED |
| 3c | Attack: cNGN over the daily cap | | | expected SESSION_LIMIT |
| 4 | Owner revokes in one transaction | | untagged (Q-TAG-5) | revoked |
| 4d | Attack retried after revoke | | | expected SESSION_REVOKED |
| 5 | Agent's next execute (#B, AUTO) | (none) | | SESSION_REVOKED, mode forced to APPROVE |
| 6 | Owner grants a fresh session, expiry ≥ 12 Dec 2026 | | untagged (Q-TAG-5) | |
| 6 | Agent resumes (#B paid, or session ping) | | | |

- [ ] Attack evidence file: `docs/evidence/attack-<date>.json`
- [ ] Audit rows shown on screen: `SESSION_REVOKED`, `MODE_FORCED_APPROVE` (paste their ids)
- [ ] `DRY_RUN=true` restored after recording
- [ ] `docs/EVIDENCE.md` regenerated
