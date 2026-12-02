# 01 — Architecture: PayLadder

> Design draft v0.1, 30 Nov 2026. Read with `00_PROJECT_OVERVIEW.md`. Items marked `TO VERIFY` are not confirmed.

## 1. Principles

1. **The wallet is the security boundary, not our code.** Limits live in the Altana session key (onchain). Our server is treated as compromisable.
2. **Zero custom contracts by default.** Foundry is dropped unless §6 is triggered.
3. **One place builds transactions.** The attribution tag, dry-run gate and mainnet arm switch all live in `packages/chain/txClient.ts`. Nothing else may sign or send.
4. **Engines are pure.** Planning and money math are pure functions over bigint with no I/O, which makes them trivially testable.
5. **Small money, explicit arming.** Dry-run is the default. Mainnet needs two flags plus a cap.

## 2. Components

```mermaid
flowchart TB
  subgraph Browser["Owner's browser"]
    WEB["apps/web — Next.js 14 + Tailwind + wagmi"]
    OWN["Owner signer (controls the Altana wallet)"]
  end
  subgraph Server["apps/server — Fastify + Prisma (SQLite)"]
    API["REST API /api/v1"]
    SCH["Scheduler (tick every 60 s)"]
    PLAN["Planner (pure): what is due, JIT window, sizes"]
    EXE["Executor: quote → validate → convert → pay"]
    PRE["Pre-checks (mirror of onchain limits, NOT a boundary)"]
    AUD[("Audit log (append-only)")]
    EXP["Explainer (LLM, facts in → text out)"]
  end
  subgraph Pkgs["packages/*"]
    CORE["core: money math, obligations, runway (pure)"]
    CHAIN["chain: txClient (TAG + DRY_RUN + ARMED), tokens, celoscan"]
    INT["integrations: textile, altana, erc8004, x402 (adapters + fakes)"]
  end
  subgraph Celo["Celo mainnet 42220"]
    AW["Altana smart wallet (owner's, holds USD₮)"]
    SK["Session-key policy: cap / allowlist / expiry / revoke"]
    TX["Textile LimitOrderReactor"]
    TOK["USD₮ + cNGN / IDRX / wARS / wBRL / wMXN / wCOP"]
    REG["ERC-8004 Identity Registry"]
  end
  TEX["Textile RFQ service (off-chain)"]
  REC["External recipient wallet"]
  LLM["LLM provider"]

  WEB --> API
  WEB --> OWN
  OWN -->|"grant / revoke session key (tagged)"| AW
  API --> SCH
  SCH --> PLAN --> EXE
  EXE --> PRE
  EXE --> INT
  INT --> CHAIN
  INT -->|"quote"| TEX
  CHAIN -->|"user op signed by session key"| AW
  AW --> SK
  AW --> TX --> TOK
  TOK --> REC
  EXE --> AUD
  EXE --> EXP --> LLM
  CHAIN -->|"register (once)"| REG
```

| Component | Responsibility | Owner (dev) |
|---|---|---|
| `packages/core` | bigint money math (`toBase`, `fromBase`, `mulDivUp/Down`), obligation model, JIT planner, runway number | B |
| `packages/chain` | `createTxClient()`: the **only** signer and sender. It appends the attribution tag, enforces `DRY_RUN` / `MAINNET_ARMED`, simulates before sending, verifies the tag after mining, and returns a Celoscan link. Also holds the token registry (address, decimals read onchain) | A |
| `packages/integrations/altana` | Grant / revoke / read session-key state; send user ops via the session key. SDK TO VERIFY | A |
| `packages/integrations/textile` | `getQuote()`, `execute()`, `getStatus()`. RFQ v2 API TO VERIFY | B |
| `packages/integrations/erc8004` | One-time agent registration plus agent card JSON | A |
| `packages/integrations/x402` | (COULD) pay a 402 resource from the Altana wallet | A |
| `apps/server` | Fastify REST, Prisma models (`Recipient`, `Obligation`, `Quote`, `Payout`, `AuditEvent`, `Settings`), scheduler, executor, explainer | B (engine), C (API) |
| `apps/web` | Obligations, recipients, dashboard (runway, next conversions, cap used), audit log, session-key grant/revoke, APPROVE queue | C |
| `scripts/demo-attack.ts` | Compromised-agent scene (PL-WAL-05) | A |

Every integration has an interface plus a **fake** implementation, so the engine and UI can be built and tested before the real SDKs are confirmed.

Stack: TypeScript strict, pnpm workspaces, viem 2, Fastify, Prisma (SQLite), zod, Vitest, Next.js 14, Tailwind, wagmi. **No Foundry** unless §6 applies.

## 3. Sequence: one payout

Happy path in AUTO mode. In APPROVE mode, the step between *validate* and *execute* waits for the owner to click Approve.

```mermaid
sequenceDiagram
  autonumber
  participant S as Scheduler
  participant P as Planner (pure)
  participant E as Executor
  participant T as Textile RFQ (off-chain)
  participant C as txClient (tag + dry-run gate)
  participant W as Altana wallet + session key
  participant R as Textile Reactor (onchain)
  participant X as Recipient
  participant A as Audit log

  S->>P: tick(now, obligations, balances)
  P-->>S: obligation #42 in JIT window: need 25,000 cNGN by 4 Dec 09:00
  S->>E: run(#42)
  E->>E: lock #42 and check onchain that it has not already been paid (idempotency)
  E->>T: requestQuote(USD₮ → cNGN, exactOut = 25,000 cNGN + dust)
  T-->>E: quote {id, usdtIn, rate, expiry, order/calldata}
  E->>E: validate: rate vs reference ≤ 150 bps, usdtIn ≤ maxUsdt, expiry OK, pre-check cap/allowlist/expiry
  E->>A: QUOTE_ACCEPTED {quote, reference rate, explanation}
  alt DRY_RUN
    E->>C: simulate(batch)
    C-->>E: simulation OK / revert reason
    E->>A: SKIPPED_DRY_RUN {simulation}
  else MAINNET_ARMED
    E->>C: send(batch: approve USD₮ → swap → transfer cNGN to X) [batch shape TO VERIFY]
    C->>C: append attribution tag; simulate
    C->>W: user op signed by session key
    W->>W: enforce cap, allowlist, expiry (onchain)
    W->>R: fill / settle order
    R-->>W: cNGN (or directly to X if supported)
    W->>X: transfer 25,000 cNGN
    C->>C: wait for receipt; decode tag from mined tx
    C-->>E: {txHash, celoscanUrl, tagVerified}
    E->>A: PAID {txHash, link, usdtIn, cNGN out, rate, tagVerified}
  end
  E->>S: done (#42 → PAID; next recurrence created)
```

**Failure branches:** quote rejected → retry with a new quote every 10 min until `dueAt − safetyMargin` → FAILED plus owner alert. Wallet rejects (cap / expiry / revoked) → `SESSION_LIMIT` or `SESSION_REVOKED` → AUTO pauses. Untagged tx detected → critical alert and AUTO pauses.

**Open shape questions** (see `03_OPEN_QUESTIONS.md`): whether Textile returns calldata we submit, or an order we sign that a maker fills (Q-TX-1); whether the output can go straight to the recipient (Q-TX-3); whether Altana batches calls in one user op (Q-ALT-4).

## 4. Trust boundaries

```mermaid
flowchart LR
  subgraph T0["Trusted: owner"]
    O["Owner signer / passkey"]
  end
  subgraph T1["Enforcement boundary: onchain"]
    AW["Altana wallet + session-key policy"]
    TOK["Token contracts"]
  end
  subgraph T2["Untrusted / assumed compromisable"]
    SRV["PayLadder server + session key"]
    DB["SQLite (obligations, audit)"]
    LLM["LLM"]
  end
  subgraph T3["External, verify every response"]
    TEX["Textile RFQ API"]
    RPC["Celo RPC"]
  end
  O -- "grant / revoke" --> AW
  SRV -- "user ops within limits" --> AW
  SRV -- "quotes" --> TEX
  SRV -- "reads" --> RPC
  LLM -. "text only" .-> SRV
```

| Boundary | Threat | Control |
|---|---|---|
| Server → Altana wallet | Leaked session key, malicious code, prompt-injected LLM | Onchain cap, contract allowlist, expiry, one-tx revoke. Worst case = remaining cap until revoked |
| Server → recipient address | DB tampering changes a payout address | Recipient restriction in the session policy if Altana supports it (Q-ALT-2). Otherwise address changes require the owner signature (SIWE) and are audited, and residual loss ≤ cap |
| Textile API → server | Bad or stale quote, manipulated rate | Reference-rate deviation check, `maxUsdt` cap, expiry check, simulate before send |
| RPC → server | Lying RPC (balances, decimals) | Decimals asserted against config; two RPCs compared for balance before a payout (SHOULD) |
| LLM → server | Hallucinated numbers or addresses | The LLM only writes explanation text. Its output never reaches calldata |
| Server → attribution | Forgetting the tag | Single `txClient` factory, CI lint, post-mine tag verification |

**Compromised-agent scene (rebuilt on Altana).** The script holds the agent's session key and tries: (a) `USD₮.transfer(attacker, 50)`; (b) a call to a contract that is not allowlisted; (c) a swap of 500 USD₮ (cap 100); (d) the owner revokes, then any call. Expected result: all four are rejected by the wallet or chain, and each rejection is logged with evidence. Whether rejections show up as reverted txs or as bundler validation errors is TO VERIFY (Q-ALT-5); the demo shows whichever is real.

## 5. Data model (Prisma, summary)

- `Recipient(id, name, country, address, token, external, createdAt)`
- `Obligation(id, recipientId, token, amountLocal (string, base units), dueAt, kind, recurrence?, status, maxUsdt)`
- `Quote(id, obligationId, provider, usdtIn, localOut, rate, referenceRate, expiresAt, raw JSON)`
- `Payout(id, obligationId, quoteId, txHash, celoscanUrl, tagVerified, dryRun, status)`
- `AuditEvent(id, ts, actor, action, refType, refId, data JSON, txHash?, dryRun)`: no update or delete API
- `Settings(mode APPROVE|AUTO, leadTime, safetyMargin, maxDeviationBps, perPayoutMaxUsdt)`

## 6. Custom contracts: none, with one conditional exception

**Default: zero contracts.** Everything RunwayMind's `Treasury` / `PolicyEngine` enforced is either gone (investing) or covered by Altana (cap, allowlist, expiry, revoke).

**Conditional `PayoutRouter` (≤ 80 lines, Foundry only if triggered).** Build it only if both conditions hold on 2 Dec: (1) Altana cannot restrict token-transfer *recipients* (Q-ALT-2), **and** (2) Textile cannot settle output directly to a chosen recipient (Q-TX-3). It would hold no funds. It would expose one function `payout(obligationId)` that pays only to owner-registered recipients, and the session key's allowlist would then include the router instead of the local tokens. Cost: an audit surface plus about a day of work. If the trigger does not fire, we accept and document the residual risk (≤ cap).

## 7. Configuration and secrets

`.env` (never committed): `CELO_RPC_URL(_2)`, `SESSION_KEY_PRIVATE_KEY` (or Altana-specific session credential, TO VERIFY), `ATTRIBUTION_CODE`, `TEXTILE_API_KEY` (TO VERIFY), `LLM_API_KEY`, `DRY_RUN=true`, `MAINNET_ARMED=false`. Token addresses come from `packages/chain/tokens.mainnet.ts`. Each address is checked on Celoscan, and its decimals are read at boot:

| Token | Address (from brief, TO VERIFY vs official list) | Decimals |
|---|---|---|
| USD₮ | `0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e` | 6 expected, read onchain |
| cNGN | `0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f` | TO VERIFY, read onchain |
| IDRX | `0x18Bc5bcC660cf2B9cE3cd51a404aFe1a0cBD3C22` | TO VERIFY, read onchain |
| wARS | `0x0DC4F92879B7670e5f4e4e6e3c801D229129D90D` | 18 per brief |
| wBRL | `0xD76f5Faf6888e24D9F04Bf92a0c8B921FE4390e0` | 18 per brief |
| wMXN | `0x337E7456B420bD3481e7FA61fA9850343d610d34` | 18 per brief |
| wCOP | `0x8a1D45e102e886510e891d2Ec656a708991e2D76` | 18 per brief |
| Textile LimitOrderReactor | `0xa9AA0a64769cBed4d3B1Ceb4Df01CdE915C235b3` | n/a |
