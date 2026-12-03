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
| `POST /obligations/:id/approve` `{approvedMaxUsdt?}` | AWAITING_APPROVAL → APPROVED. Omitted = the engine's suggestion (preview × (1 + tolerance)). Above `maxUsdt` → 400. |
| `POST /obligations/:id/reject` `{reason?}` | AWAITING_APPROVAL or APPROVED → CANCELLED |
| `GET /audit?limit=50&before=<id>` | newest first; `nextBefore` cursor, null on the last page |
| `GET /audit/export` | full log as a JSON attachment |
| `GET/PUT /settings` | singleton; PUT takes all six fields, `perPayoutMaxUsdt` as decimal USD₮ |

Errors: `{ error: { code, message, issues? } }`. 400 validation, 401 auth, 404, 409 state conflict.

## Payout engine (`src/engine/`, docs/01 §3)

Started by `pnpm --filter @payladder/server dev` when an agent session is on disk (otherwise the API runs
and the log says `engine disabled: …`). One pass by hand: `pnpm --filter @payladder/server engine:once`.

- **Scheduler**, every 60 s inside one in-process mutex: reconcile every `EXECUTING` row, run core
  `plan()`, then PREPARE / EXECUTE / FAIL one obligation at a time.
- **prepare**: Textile preview (exact output) → `Quote(PREVIEW)` → audit `PREVIEW`. APPROVE mode:
  `AWAITING_APPROVAL` with `approvedMaxUsdt` = suggestion. AUTO: `APPROVED` only if the preview is within
  `perPayoutMaxUsdt`, `maxUsdt` and `maxDeviationBps` against the Rates feed; otherwise it waits for approval.
- **execute**: lock `APPROVED → EXECUTING` (conditional update) → firm quote (taker = wallet) → validate
  (reactor = `TEXTILE_REACTOR`, taker, exact `buyAmount`, `takerPays ≤ approvedMax, maxUsdt`, deviation,
  ≥ 15 s left, no native value) → batch `[approve(reactor,0)?, approve(reactor,takerPays), swap, transfer]`.
  Dry run (anything but `DRY_RUN=false` + `MAINNET_ARMED=true`): simulate, cancel the RFQ, `SKIPPED_DRY_RUN`.
  Armed: execute → submit (3 tries) → `Payout` + `PAID` with tx, Celoscan, tag.
- **Failures**: `no_quote` / rejected quote / relay failure → back to `APPROVED`, retried after
  `retryAfterMs` (else 60 s). Session cap / allowlist / expiry / revoke → `SESSION_LIMIT` or
  `SESSION_REVOKED`, mode forced to APPROVE, back to `APPROVED` (or `FAILED` past the window). Untagged tx
  → `CRITICAL_UNTAGGED`, mode forced to APPROVE. Pending or unknown outcome → stays `EXECUTING`.
- **reconcile** (boot and every tick): transfer from the wallet to the recipient since `lockedAt` → `PAID`;
  RFQ `filled` → `PAID`; RFQ expired/failed and no transfer → `APPROVED`; otherwise wait. Never resends first.
- After a batch, local tokens left in the wallet → `LOCAL_DUST` (reported, never converted back).
- Tokens with no Rates-feed ticker (IDRX, wMXN, wCOP: `TICKER_FOR_LOCAL`) never pass AUTO; in APPROVE mode
  the owner's `approvedMaxUsdt` is their price guard.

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
