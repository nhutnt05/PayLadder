# @payladder/core

Pure TypeScript, no I/O, bigint only. Requirements: PL-FX-02, PL-FX-04, PL-FX-06, PL-OBL-04, PL-WAL-07.

| Module | Exports |
|---|---|
| `money.ts` | `toBase` (strict: rejects `-1`, `1e3`, `1.`, `.5`, too many fraction digits), `fromBase`, `mulDivDown`, `mulDivUp` |
| `rate.ts` | `effectiveRate` (local per 1 USD₮, 1e18, rounded down), `deviationBps` (rounded up), `rayBuyPerSellToRate` / `raySellPerBuyToRate`, and `RATE_RAY_ORIENTATION`, the single switch (`"UNVERIFIED"` until Q-TX-9; until then `rateFromRay` throws) |
| `obligation.ts` | `Obligation`, `ObligationStatus`, `TRANSITIONS`, `assertTransition` |
| `planner.ts` | `plan(now, obligations, settings)` over the window `[dueAt − leadTime, dueAt − safetyMargin]` (inclusive). EXECUTING past the window gets WAIT, not FAIL: reconcile decides (PL-OPS-03) |
| `runway.ts` | `runwayDays(balance, outflows30d)`: floor(balance × 30 / outflows), `null` when nothing is due |
| `approval.ts` | `approvedMaxFromPreview(preview, toleranceBps)`, rounded up |

Owner: Dev B. Tests: `pnpm --filter core test`.
