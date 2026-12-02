# REMOVED — what RunwayMind requirements are dropped, and why

> ⚠️ **Incomplete source.** RunwayMind's `docs/00–16` and the RTM are not in the workspace and were never committed to the RunwayMind git history. This list was rebuilt from what *is* available: the README (safety rules R1–R6, feature pages, architecture) and requirement IDs cited in code comments (REQ-043, 044, 046, 047, 071, 091). **Action for the team:** paste the old RTM here, and every ID not listed below gets one row. The default for an unlisted ID is **REMOVED**, unless it maps to an obligation, the audit log, or the bounded-agent idea.

Legend: **REMOVED** = gone. **REPLACED** = the idea is kept, but implemented by something else (usually Altana). **KEPT (re-specified)** = the idea is kept and rewritten under a new PL-* ID. No code carries over in any case.

## 1. Safety rules R1–R6

| Old ID | Old requirement | Decision | New ID / reason |
|---|---|---|---|
| R1 | Reserve ratio: idle ≥ obligations due within H + buffer before investing | **REMOVED** | No investing, so there is nothing to keep in reserve. The JIT hold rule (PL-FX-04) is the new timing rule |
| R2 | Withdrawal deadline: funds back H before due date; public `enforceDeadlines()` | **REPLACED** | Becomes the JIT conversion window `[dueAt − leadTime, dueAt − safetyMargin]` (PL-FX-04). No public keeper, because there is no contract |
| R3 | Exposure limit per adapter | **REMOVED** | No adapters or pools |
| R4 | Adapter whitelist (`ACTIVE` / `WITHDRAW_ONLY`) | **REPLACED** | Altana session-key **contract allowlist** (PL-CMP-08, PL-WAL-01) |
| R5 | No external transfer (only `pay()` to a registered recipient) | **REPLACED (partly)** | Altana allowlist plus cap. Recipient-level restriction depends on Altana (PL-WAL-06, Q-ALT-2). Conditional `PayoutRouter` in Architecture §6 |
| R6 | Circuit breaker (agent/admin stop, admin reset) | **REPLACED** | **One-tx revoke** of the session key (PL-WAL-02) plus server-side AUTO pause on anomalies (PL-TAG-02) |

## 2. Requirement IDs found in code

| Old ID | Old requirement (from code comment) | Decision | Reason |
|---|---|---|---|
| REQ-043 | Natural-language obligation parser (COULD; Vietnamese/English text → LLM → JSON) | **REMOVED** | Does not serve either track. Explicitly cut in the brief |
| REQ-044 | AI Explainer: LLM turns a computed decision into text, never produces numbers | **KEPT (re-specified)** | PL-AUD-03 (SHOULD). Explanations of quote acceptance and payout |
| REQ-046 | Auto Mode: agent rules approve and agent key executes; otherwise PENDING_APPROVAL | **KEPT (re-specified)** | PL-WAL-07, APPROVE/AUTO, now bounded by the Altana session key instead of a Treasury role |
| REQ-047 | Keeper loop with a role-less KEEPER key calling public `pay` / `enforceDeadlines` | **REMOVED** | No contract with public keeper functions. Payouts come from the agent scheduler (PL-OPS-03) |
| REQ-071 | Cash Ladder 8-step integration flow (docs/12 §5), Foundry test | **REMOVED** | Tested the invest/reserve/withdraw ladder. Replaced by the payout E2E gate in the plan (Day 3) |
| REQ-091 | `AaveV3Adapter` (SHOULD, fork-test only) | **REMOVED** | Yield farming is out of scope |

## 3. Features, components and platform items

| Old item | Decision | Reason |
|---|---|---|
| Avalanche Fuji (chain 43113), Avalanche C-Chain mainnet plan | **REMOVED** | Celo mainnet 42220 only (PL-CMP-01) |
| Snowtrace links | **REPLACED** | Celoscan links (PL-AUD-01) |
| Core Wallet / RainbowKit Avalanche config | **REMOVED** | Owner connects through Altana and wagmi on Celo |
| Avalanche L1 / ICM ideas | **REMOVED** | Not applicable |
| `Treasury` contract | **REMOVED** | Funds stay in the owner's non-custodial Altana wallet |
| `PolicyEngine` contract | **REPLACED** | Altana session-key policy |
| `ObligationRegistry` contract | **REPLACED** | Obligations live off-chain (Prisma). The onchain record is the tagged payout tx plus the audit log |
| `VaultAdapter`, `IVaultAdapter`, `BenqiAdapter`, `ERC4626Adapter` (mainnet plan) | **REMOVED** | No yield |
| `MockLendingPool`, `MockUSDC`, `timeOffset` demo time | **REMOVED** | Real tokens on mainnet with small amounts. Dry-run replaces mocks for safety |
| Aave V3 integration and mainnet fork tests | **REMOVED** | No yield |
| Pool Risk Score engine and Pool Risk Dashboard page | **REMOVED** | No pools |
| Investable-capital logic, Yield Vault page, Treasury Overview "invested" balances | **REMOVED** | No investing |
| Stress-test engine and runway scenarios | **REMOVED** | Only the single "runway in days" number survives (00 §3) |
| Performance-fee business model | **REMOVED** | No yield to take a fee on. Business model TBD (per-payout fee is a candidate, not in scope) |
| Multi-treasury SaaS | **REMOVED** | One owner wallet per deployment |
| Natural-language Vietnamese input | **REMOVED** | Same as REQ-043 |
| Settings: safety horizon H, emergency buffer, exposure cap, adapter whitelist | **REPLACED** | Settings: lead time, safety margin, max FX deviation, per-payout max (01 §5) |
| Hacked-agent demo (5 attacks reverting on `Treasury`) | **KEPT (re-specified)** | PL-WAL-05, rebuilt against Altana limits |
| Transaction History page | **KEPT (re-specified)** | Merged into the audit log (PL-AUD-01/02) |
| Obligation Management page | **KEPT (re-specified)** | PL-OBL-01…04, local-currency amounts and recipients |
| Dashboard (runway, upcoming obligations, pending approvals) | **KEPT (re-specified)** | PL-OPS-04, PL-WAL-07 |
| SIWE admin sign-in | **KEPT (idea)** | Owner signs in to change recipients and settings |
| Foundry toolchain, `forge` scripts, remappings | **REMOVED** | Zero contracts, unless the Architecture §6 trigger fires |
| CP2 evidence files (`docs/cp2-evidence/*`) | **REMOVED** | Avalanche hackathon artifacts. They must not be in the new repo |
