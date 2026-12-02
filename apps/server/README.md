# @payladder/server

Fastify 5 + Prisma 6 (SQLite) + zod. REST API, append-only audit log; scheduler and executor come in
D2-B1. Data model: docs/01 §5.

## Run

```sh
# repo-root .env: ADMIN_PASSWORD (>= 12 chars); optional SERVER_HOST / SERVER_PORT / WEB_ORIGIN
pnpm --filter server dev       # prisma generate + migrate deploy + tsx watch, http://127.0.0.1:8787
pnpm --filter server db:seed   # 2 "TEST –" recipients (external=false) + 1 cNGN obligation; idempotent
pnpm --filter server test
```

The database is `apps/server/prisma/dev.db` (gitignored). Delete it to start over. The seed addresses
(`0x1111…`, `0x2222…`) have no known key: replace them with a team wallet before any armed run.

## API (`/api/v1`, header `x-admin-password` on everything except `GET /health`)

| Route | Notes |
|---|---|
| `GET /health` | no auth |
| `GET/POST /recipients`, `GET/PATCH/DELETE /recipients/:id` | address strict EIP-55 (lower-case accepted), stored checksummed. Address change → `RECIPIENT_ADDRESS_CHANGED {old,new}`; refused (409) while an obligation is APPROVED/EXECUTING. Token change refused while obligations are open. DELETE only if never used. |
| `GET/POST /obligations`, `GET/PATCH/DELETE /obligations/:id` | `amountLocal` and `maxUsdt` are **decimal strings in whole units** on input (`"25000"`, `"18.50"`), converted with `toBase` and the token's decimals; responses give base units plus `…Decimal`. Token must equal the recipient's. PATCH only while SCHEDULED. DELETE = cancel (core transition table; EXECUTING/terminal → 409). `?status=` filter. |
| `GET /audit?limit=50&before=<id>` | newest first; `nextBefore` cursor, null on the last page |
| `GET /audit/export` | full log as a JSON attachment |
| `GET/PUT /settings` | singleton; PUT takes all six fields, `perPayoutMaxUsdt` as decimal USD₮ |

Errors: `{ error: { code, message, issues? } }`. 400 validation, 401 auth, 404, 409 state conflict.

## Safety properties

- Constant-time password check (SHA-256 both sides, `timingSafeEqual`). Binds to 127.0.0.1 by default.
  Request logs redact the password header.
- Audit is append-only three ways: `appendAudit()` is the only writer, no PUT/PATCH/DELETE route exists
  under `/audit` (tested), and SQLite triggers in the init migration abort any UPDATE/DELETE.
- Audit view and export redact credential-named keys at any depth (`claimToken`, `X-Rfq-Claim`,
  `Authorization`, `apiKey`, `privateKey`, `password`, …) and scrub the values of `ADMIN_PASSWORD` and
  `TEXTILE_API_KEY` wherever they appear.
- Money columns are integer base-unit strings; no floats.

## Defaults (Settings)

APPROVE mode, lead time 1440 min (24 h), safety margin 120 min (00 §3), max deviation 150 bps
(PL-FX-02), per-payout max 20 USD₮ and approval tolerance 200 bps (team choices, not in the specs).
