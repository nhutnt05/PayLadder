# Day 3 evidence: first independent payout

> Status: **not done yet.** This is the form to fill in during the payout. Do not tick a box until the evidence for it is pasted below.
> Gate box (docs/02 Day 3): ≥ 1 mainnet payout in a local stablecoin to a **named independent recipient**, tagged conversion in the same flow, recipient confirmation saved (with consent).

## 0. Before you start

- [ ] Wallet funded: USD₮ ≥ the preview's takerPays plus the relay fee, and some CELO.
- [ ] Session granted on mainnet (`scripts/owner/grant-session.ts`), `.session/` copied to the agent machine.
- [ ] Recipient entered in the web app with `external=true`, `consentToBeNamed=true`, `fundedByTeam=false`, and an obligation due within the window.
- [ ] `.env` on the agent machine: `DRY_RUN=false`, `MAINNET_ARMED=true` (set these only for this payout, and switch them back afterwards).

## 1. Pre-flight

```
pnpm tsx scripts/preflight.ts <obligationId>
```

Paste the full output (it never prints keys or tokens). The last line must be `READY`, and the exit code must be 0.

```
(paste here)
```

- Time run (UTC):
- Exit code:

## 2. Address check by two people

The pre-flight prints the address after "READ THE ADDRESS ALOUD AND COMPARE WITH THE RECIPIENT'S MESSAGE". One person reads it aloud in groups of four. The other compares it with the recipient's **own** message, not with a copy we made.

| | |
|---|---|
| Recipient (name, country, as they consented to be named) | |
| Address read aloud | |
| Where the recipient's message is (channel, date) | |
| Read by | |
| Compared by | |
| Match? | |

## 3. Owner approval

- [ ] The owner approved it in the web app (Approvals page).
- Preview takerPays (USD₮):
- All-in rate:
- Approved max (USD₮):
- Approved at (UTC):

## 4. PAID

- [ ] The obligation shows `PAID` (Dashboard, or Audit log, PAID row).

Paste the PAID audit entry (Audit log, then Export JSON; just this row):

```json
(paste here)
```

## 5. Celoscan and the tag

- Celoscan link:
- [ ] The transaction shows approve, then swap, then the transfer to the recipient address above, in one transaction.
- [ ] `tagVerified: true` in the audit entry. Decoded codes:
- Amount received by the recipient (local token, from Celoscan):
- USD₮ spent (takerPays + fee):

## 6. Recipient confirmation (with consent)

- [ ] The recipient confirms receipt in their own words.
- [ ] They agreed that the screenshot and their name may be published in the submission.
- Screenshot: `docs/evidence/day3-recipient-confirmation.png`. Crop out anything they did not agree to share.
- Their message (quote it, with the date):

## 7. Afterwards

- [ ] `DRY_RUN=true` again (or `MAINNET_ARMED=false`).
- [ ] Gate box ticked in `docs/02_BUILD_PLAN_DEC_2_7.md`, linking to this file.
- Anything that went differently from the docs goes in `docs/03_OPEN_QUESTIONS.md`:
