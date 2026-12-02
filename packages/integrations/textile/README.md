# @payladder/textile

Textile FX RFQ v2 client, taker only, USD₮ → local only (PL-FX-01..03, PL-CMP-07).

- `FxProvider` interface: `preview`, `request`, `submit`, `status`, `cancel`, `referenceRate`.
- `TextileFxProvider`:
  - Base URL `https://api.textilecredit.com/v2`, chain 42220, exact output (`buyAmount`).
  - `request()` needs `TEXTILE_API_KEY` (sent as Bearer), has a 75 s timeout, and never sends `takerProof` or `includeAttribution` (F15). Without a key it throws "TEXTILE_API_KEY required for smart-wallet taker (Q-TX-8)".
  - `no_quote` is a result, not an exception.
  - Errors are `TextileApiError` with `code`, `reason`, `retryable` and `retryAfterSec`.
- `FakeFxProvider`: deterministic, for engine tests. Supports scripted `no_quote`, expiry, the submit/fill lifecycle and claim-token checks.
- `redactSecrets` / `toJson`: strip `claimToken` before anything is logged or saved.
- Rates: `referenceRate("USDT_NGN")` reads the unversioned `/tickers` feed and returns `bid` as a 1e18 "local per USD₮" rate.

Docs (read 2 Dec 2026): fx-docs.textilecredit.com/api/v2/rfq.html, authentication.html, errors.html, /api/rates.html.
Probe: `pnpm tsx scripts/quote-probe.ts [--token cNGN] [--buy-amount 2000] [--firm]`.
