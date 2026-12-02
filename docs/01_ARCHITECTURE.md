# 01 — Architecture: PayLadder

> Design v0.2, 1 Dec 2026. Read with `00_PROJECT_OVERVIEW.md` (facts F1–F16 are referenced as `F#`). Items marked `TO VERIFY` are not confirmed.

## 1. Principles

1. **The wallet is the security boundary, not our code.** Limits live in the Altana session (onchain). Our server is treated as compromisable.
2. **Zero custom contracts.** No Foundry. The old conditional `PayoutRouter` is dropped: per-token spend caps bound the residual risk (00 PL-WAL-06).
3. **One place creates the signing client.** `packages/chain/altanaClient.ts` is the only module that calls Altana's `createClient` (with `appCode`) or viem's `createWalletClient`. Dry-run and the mainnet arm switch also live there.
4. **Engines are pure.** Planning and money math are pure functions over bigint, with no I/O.
5. **Small money, explicit arming.** Dry-run is the default. Broadcast needs `DRY_RUN=false` and `MAINNET_ARMED=true`.
6. **Firm quotes are short-lived.** Humans approve **previews**; the agent requests the firm quote and executes in the same breath (F12).

## 2. Components

```mermaid
flowchart TB
  subgraph Owner["Owner machine (never the server)"]
    ADM["Admin key / passkey"]
    CLI["scripts/grant-session.ts · revoke-session.ts"]
  end
  subgraph Browser["Owner's browser"]
    WEB["apps/web — Next.js 14 + Tailwind"]
  end
  subgraph Server["apps/server — Fastify + Prisma (SQLite)"]
    API["REST /api/v1 (admin password)"]
    SCH["Scheduler (tick 60 s)"]
    PLAN["Planner (pure)"]
    EXE["Executor: firm quote → validate → batch → verify tag"]
    PRE["Pre-checks (mirror, NOT a boundary)"]
    AUD[("Audit log, append-only")]
  end
  subgraph Pkgs["packages/*"]
    CORE["core: bigint math, planner, runway"]
    CHAIN["chain: altanaClient factory, tokens, decimals check, tag verify, celoscan"]
    INT["integrations: textile, altana (SessionWallet), erc8004 (+ fakes)"]
  end
  subgraph Celo["Celo mainnet 42220"]
    AW["Altana smart wallet (owner's; holds USD₮ + some CELO)"]
    SK["Session: per-token caps · contract+method allowlist · expiry"]
    RX["Textile reactor (quote.reactor)"]
    TOK["USD₮ · cNGN · IDRX · wARS · wBRL · wMXN · wCOP"]
    REG["ERC-8004 Identity Registry"]
    KS["Altana KeyStore"]
  end
  REL["Altana intent relay (simulates, sends, fee in USD₮)"]
  TEX["Textile RFQ API v2"]
  REC["Independent recipient wallet"]

  ADM --> CLI -->|"grantSession / revokeSession (tagged)"| AW
  CLI --> KS
  WEB --> API --> SCH --> PLAN --> EXE
  EXE --> PRE
  EXE --> INT --> CHAIN
  INT -->|"preview / request / submit / status"| TEX
  CHAIN -->|"execute(session, calls)"| REL --> AW
  AW --> SK
  AW --> RX --> TOK --> REC
  EXE --> AUD
  CHAIN -->|"register once"| REG
```

| Component | Responsibility | Dev |
|---|---|---|
| `packages/core` | `toBase`, `fromBase`, `mulDivUp/Down`, rate math on Textile's `rateRay` (1e27 fixed point, TO VERIFY orientation), planner, `runwayDays` | B |
| `packages/chain` | `createPayladderAltanaClient()` (the **only** client factory, `appCode` = `["payladder", ATTRIBUTION_CODE]`), `publicClient`, token registry + `assertDecimals()`, `verifyTag(txHash)` using `parseAttribution`, `celoscanTx(hash)` | A |
| `packages/integrations/altana` | `SessionWallet` interface: `status()`, `execute(calls)`; real adapter over SDK `execute`; `FakeSessionWallet` enforcing caps/allowlist/expiry in memory | A |
| `packages/integrations/textile` | `FxProvider`: `preview`, `request`, `submit`, `status`, `cancel`, `referenceRate`; real client (API key or `takerProof`); `FakeFxProvider` | B |
| `packages/integrations/erc8004` | One-time agent registration from the Altana wallet + agent card JSON | A |
| `apps/server` | Prisma models, REST, scheduler, executor, approvals, audit export | B (engine), C (API) |
| `apps/web` | Dashboard, recipients, obligations, approvals (preview + max cost), audit log | C |
| `scripts/` | `grant-session.ts`, `revoke-session.ts` (owner machine, admin key), `register-agent.ts`, `demo-attack.ts`, `check-tokens.ts`, `gen-evidence.ts` | A / C |

Every integration has an interface plus a **fake**, so engine and UI tests never touch mainnet.

Stack: TypeScript strict, pnpm workspaces, viem 2, `@altananetwork/sdk@^1.2.0`, Fastify, Prisma (SQLite), zod, Vitest, Next.js 14, Tailwind. No Foundry, no wagmi requirement (the owner signs grant/revoke with the CLI; a passkey web flow is COULD).

## 3. Sequence: one payout

```mermaid
sequenceDiagram
  autonumber
  participant S as Scheduler
  participant P as Planner (pure)
  participant O as Owner (web)
  participant E as Executor
  participant T as Textile RFQ v2
  participant W as Altana relay + wallet (session)
  participant X as Recipient
  participant A as Audit log

  S->>P: tick(now, obligations)
  P-->>S: #42 enters JIT window
  S->>E: prepare(#42)
  E->>T: POST /rfq/preview {sell USDT, buy cNGN, buyAmount}
  T-->>E: indicative takerPays, rateRay
  E->>A: PREVIEW {takerPays, rate, reference}
  alt APPROVE mode
    E-->>O: #42 AWAITING_APPROVAL (shows preview + approvedMaxUsdt = preview × (1 + tolerance))
    O->>E: approve(#42, approvedMaxUsdt)
  else AUTO mode
    E->>E: preview ≤ perPayoutMaxUsdt and deviation OK → approvedMaxUsdt
  end
  E->>E: lock #42 → EXECUTING (idempotency)
  E->>T: POST /rfq/request {buyAmount, taker = wallet} (timeout 75 s)
  T-->>E: quote {rfqId, claimToken, takerPays, reactor, expiresAt, transactions}
  E->>E: validate: takerPays ≤ approvedMax and ≤ maxUsdt, deviation ≤ bps, ≥ 15 s left
  alt DRY_RUN
    E->>W: simulate batch (TO VERIFY SDK simulate API; else eth_call per call)
    E->>T: POST /rfq/{id}/cancel
    E->>A: SKIPPED_DRY_RUN
  else ARMED
    E->>W: execute([approve 0?], approve(reactor, takerPays), swap, cNGN.transfer(X, amount))
    W->>W: session limits checked; out-of-policy call reverts
    W-->>E: txHash
    W->>X: 25,000 cNGN (inside the same tx)
    E->>T: POST /rfq/{id}/submit {txHash}
    E->>E: verifyTag(txHash) via parseAttribution
    E->>A: PAID {txHash, celoscan, takerPays, buyAmount, fee, rate, tagVerified}
  end
```

**Failure branches.** `no_quote` → back off (honour `retryAfterMs`), retry until `dueAt − safetyMargin`, then `FAILED` + alert. Quote fails validation → `QUOTE_REJECTED`, retry later. Fewer than 15 s left → `cancel`, re-request. Session error (cap, allowlist, expiry, revoked) → `SESSION_LIMIT` / `SESSION_REVOKED`, AUTO paused. Untagged tx → `CRITICAL_UNTAGGED`, mode forced to APPROVE.

**Restart rule (no double pay).** An obligation stuck in `EXECUTING` is never re-sent blindly. The executor first checks `GET /rfq/{id}` (`filled` / `failed` / `expired`; late fills can flip within 24 h) and the recipient's token `Transfer` logs from our wallet since the lock time. Only "not filled and no transfer" allows a fresh quote.

**Batch order and tag.** Altana puts our tag on the **last call that has data** (F6), here the `transfer`. If DevRel says the tag must sit on the swap call (Q-TAG-3), switch to two executes: batch 1 = approvals + swap (swap last → tagged), batch 2 = transfer (tagged). The local token then rests in the wallet for one transaction only.

## 4. Trust boundaries

| Boundary | Threat | Control |
|---|---|---|
| Server → Altana wallet | Leaked session key, malicious code, prompt injection | Onchain per-token daily caps, contract+method allowlist, expiry, one-tx revoke. Worst case = remaining caps on allowlisted methods until revoked |
| Server → recipient address | DB tampering swaps a payout address | Address changes need the admin password and are audited; recipients' addresses are double-checked by two people before the first payout; residual loss ≤ local-token cap |
| Textile API → server | Bad/stale quote | `approvedMax`, `maxUsdt`, deviation check, expiry check, simulation |
| Owner admin key | Theft from the server | Admin key never on the server; grant/revoke run on the owner machine; no Altana MCP server on the agent host |
| RPC → server | Lying RPC | Decimals asserted against config at boot |
| Attribution | Forgetting the tag | Single factory, grep test, `verifyTag` after every tx |

**Compromised-agent scene.** `scripts/demo-attack.ts` restores the agent session and tries (a) `USD₮.transfer(attacker, 1 USD₮)`, (b) a call to a non-allowlisted contract, (c) `cNGN.transfer(attacker, cap + 1)`, (d) any call after the owner revokes. Expected: all four revert at validation (F2). Evidence = the SDK error plus any tx hash or relay status; record exactly what Altana returns.

## 5. Data model (Prisma, summary)

- `Recipient(id, name, country, address, token, external, consentToBeNamed, fundedByTeam, createdAt)`
- `Obligation(id, recipientId, token, amountLocal, dueAt, kind, memo, maxUsdt, status, approvedMaxUsdt?, lockedAt?)`
- `Quote(id, obligationId, kind PREVIEW|FIRM, rfqId?, claimToken?, takerPays, buyAmount, feeAmount, rateRay, expiresAt?, raw JSON)`
- `Payout(id, obligationId, quoteId, txHash, celoscanUrl, tagVerified, tagCodes, dryRun, status)`
- `AuditEvent(id, ts, actor, action, refType, refId, data JSON, txHash?, dryRun)`: no update or delete route
- `Settings(mode APPROVE|AUTO, leadTimeMin, safetyMarginMin, maxDeviationBps, perPayoutMaxUsdt, approveToleranceBps)`

`claimToken` is a credential for cancel/submit/status: store it, never log it in plain text in exports.

## 6. Session policy (granted on the owner machine)

```ts
// Shape per docs.altana.network/sdk/grant-session and /concepts/sessions (confirmed 2 Dec 2026):
// { to, signature } = that method on that contract only. No argument constraints exist.
// Implemented in scripts/owner/policy.mainnet.ts.
permissions: {
  calls: [
    { to: USDT, signature: "approve(address,uint256)" },  // any spender (no argument scoping)
    { to: TEXTILE_REACTOR, signature: "0x<swap selector>" }, // first 4 bytes of transactions.swap.data
    { to: CNGN, signature: "transfer(address,uint256)" },  // …each local token in use
  ],
  spend: [
    { token: USDT, limit: 40n * 10n ** 6n, period: "day" },
    { token: CNGN, limit: <ceil(40 USD × preview rate × 1.1)>, period: "day" },
    // one entry per local token in use, sized the same way
  ],
},
feeToken: USDT,   // relay fees share the 40 USD₮/day cap above (no extra cap is added, Q-ALT-9)
expiry: <after 11 Dec 2026, e.g. 31 Dec 2026 00:00 UTC>,
```

Daily periods reset at 00:00 UTC (07:00 ICT). A session can spend a full cap just before and again just after the reset; the caps are sized for that.

## 7. Configuration and secrets

`.env` (gitignored): `CELO_RPC_URL`, `ATTRIBUTION_CODE`, `ALTANA_WALLET_ADDRESS`, `SESSION_KEY_PATH` (file holding the session private key, mode 600, default `.session/agent.key`; the key is never in `.env`), `SESSION_JSON_PATH` (`serializeSession` output in an envelope, default `.session/agent.session.json`), `TEXTILE_API_KEY` (preferred, F13), `ADMIN_PASSWORD`, `DRY_RUN=true`, `MAINNET_ARMED=false`. The owner's admin key is **not** in this file; it lives only on the owner machine for `grant-session.ts` / `revoke-session.ts`.

Token registry `packages/chain/tokens.mainnet.ts` (addresses from the hackathon brief; decimals read onchain at boot by `assertDecimals()`). All 7 decimals and `symbol()` values confirmed on mainnet on 2 Dec 2026 with `scripts/check-tokens.ts` (forno.celo.org). Note IDRX has **2** decimals.

| Token | Address | Decimals (onchain, 2 Dec 2026) |
|---|---|---|
| USD₮ | `0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e` | 6 |
| cNGN | `0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f` | 6 |
| IDRX | `0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22` | **2** |
| wARS | `0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D` | 18 |
| wBRL | `0xD76f5Faf6888e24D9F04Bf92a0c8B921FE4390e0` | 18 |
| wMXN | `0x337E7456B420bD3481e7FA61fA9850343d610d34` | 18 |
| wCOP | `0x8a1D45e102e886510e891d2Ec656a708991e2D76` | 18 |

Reactor address: take it from each quote's `quote.reactor` and assert it equals the allowlisted address (brief lists LimitOrderReactor `0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3`; check against Textile's address book). A mismatch aborts the payout.
