# @payladder/web

Owner console (Next.js 14 app router + Tailwind). It talks only to `apps/server` (`/api/v1`).

**On this computer: no sign-in.** The console first asks `GET /auth/mode`. When the API listens on loopback
(the default) it answers `localOpen: true`, the console opens straight away, marks every request
`x-payladder-local: 1` and shows a "This computer" chip in the nav. The server also checks the Origin, the Host
and the peer address. `REQUIRE_SIGN_IN=true` in `.env` turns this off.

**Otherwise: owner wallet (SIWE, EIP-4361).** "Connect wallet & sign in" asks the browser wallet
(EIP-1193: MetaMask, Rabby…) for its account, gets a one-time message from `POST /auth/challenge`, signs it
with `personal_sign` and sends the signature to `POST /auth/verify`. It is a message, not a transaction: no
gas, no funds move. The server accepts only addresses in `OWNER_ADDRESSES` (.env), checks the signature by
ECDSA recovery (EOA signers; ERC-1271 contract signatures are not supported) and returns a 12 h bearer
token kept in `sessionStorage` (a reload keeps you in; closing the tab signs you out). The wallet is used
only to sign in: grant and revoke stay on the owner machine (`scripts/owner/`).

| Page | What it shows |
|---|---|
| Dashboard | USD₮ balance, runway days, session card (expiry countdown, a used/left bar per token cap, revoked), last 5 payouts with Celoscan links, next conversions (due, window opens), mode badge and APPROVE/AUTO switch with a confirmation, engine badge, "Run engine now". With a real session, "used" is estimated from today's live payouts in the audit log (Q-ALT-13) and marked as such |
| Dashboard (first run) | a 4-step checklist (recipient → obligation → approve → first payout) until the first payout; a copyable plain-text receipt per payout (simulated / dry-run receipts say no money moved) |
| Recipients | search, list + add/edit in a dialog; copy address; "Pay" opens a new obligation for that recipient; a toast names the audit entry a save wrote |
| Obligations | status chips with counts, search, cancel with confirmation; form with quick due dates and a plain-language summary; local amount as a decimal string, due date typed in ICT and shown with UTC |
| Approvals | each AWAITING_APPROVAL payout: recipient, local amount, preview cost, fee, all-in rate, share of the ceiling, editable suggested max with "Suggested"/"Ceiling" quick fills and warnings, Approve / Reject (confirmed) |
| Audit log | action, amounts from base units, Celoscan link, tag-verified and dry-run/live badges, text filter, "only payouts and transactions", Export JSON |

Amounts are formatted from base units with the token's decimals (`@payladder/core` `fromBase`, bigint only).
Light and dark follow the OS setting.

## Run

```
pnpm --filter @payladder/server dev        # API on 127.0.0.1:8787 (WEB_ORIGIN must be http://localhost:3000; no sign-in needed on loopback)
pnpm --filter @payladder/web dev           # http://localhost:3000
```

`NEXT_PUBLIC_API_URL` overrides the API address (default `http://127.0.0.1:8787`).

### Click through the APPROVE flow without mainnet

Start the server with the in-memory engine (`ENGINE_MODE=fake`; `FAKE_ARMED=true` lets the fake wallet
"pay" so the flow ends PAID; nothing touches a chain). Use a throwaway database if you do not want demo
rows in `prisma/dev.db` (`DATABASE_URL=file:/abs/path/demo.db`, created from the migrations).

1. Recipients → Add recipient. 2. Obligations → New obligation due within 24 h (the window opens 24 h
before due and closes 2 h before). 3. Dashboard → Run engine now → `PREPARE: awaiting_approval`.
4. Approvals → adjust the max → Approve. 5. Dashboard → Run engine now → `EXECUTE: paid` (or
`SKIPPED_DRY_RUN` without `FAKE_ARMED`). 6. Audit log → the PAID row with Celoscan link and "tag verified".

With the real engine (`ENGINE_MODE=real`, a granted session, `DRY_RUN=true`) the same clicks end in
`SKIPPED_DRY_RUN`: firm quote requested, batch simulated, quote released, nothing sent.
