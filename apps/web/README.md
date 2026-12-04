# @payladder/web

Owner console (Next.js 14 app router + Tailwind). It talks only to `apps/server` (`/api/v1`). No wallet
connection: grant and revoke stay on the owner machine (`scripts/owner/`). The admin password is typed
once and kept in React state only: a reload signs you out.

| Page | What it shows |
|---|---|
| Dashboard | USD₮ balance, runway days, session card (expiry countdown, a used/left bar per token cap, revoked), last 5 payouts with Celoscan links, next conversions (due, window opens), mode badge and APPROVE/AUTO switch with a confirmation, engine badge, "Run engine now". With a real session, "used" is estimated from today's live payouts in the audit log (Q-ALT-13) and marked as such |
| Recipients | list + add/edit; address with a "verify with recipient" reminder; after a save, the audit entry it wrote |
| Obligations | list (status filter, cancel) + form: local amount as a decimal string, due date typed in ICT and shown with UTC |
| Approvals | each AWAITING_APPROVAL payout: recipient, local amount, preview cost, fee, all-in rate, editable suggested max, Approve / Reject |
| Audit log | action, amounts from base units, Celoscan link, tag-verified and dry-run/live badges, Export JSON |

Amounts are formatted from base units with the token's decimals (`@payladder/core` `fromBase`, bigint only).
Light and dark follow the OS setting.

## Run

```
pnpm --filter @payladder/server dev        # API on 127.0.0.1:8787 (WEB_ORIGIN must be http://localhost:3000)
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
