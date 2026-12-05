# Owner scripts

These scripts hold the **admin key** of the Altana wallet. Run them on the **owner's machine only**, never on the agent server.

| Script | Sends a transaction? | What it does |
|---|---|---|
| `create-wallet.ts` | No | Opens the owner's Altana smart wallet from the admin key and prints its address. The address is fixed by the key, so running it again loads the same wallet. |
| `grant-session.ts` | Yes (unless `--dry-run`) | Grants the agent a session key with call allowlist, daily caps and expiry. Writes `.session/agent.key` and `.session/agent.session.json`. |
| `revoke-session.ts` | Yes (unless `--dry-run`) | Revokes that session in one transaction and archives the files to `.session/revoked/`. |
| `register-agent.ts` | Yes (unless `--dry-run`) | Registers the wallet's ERC-8004 identity with a **tagged** `execute` (1 transaction; agentURI = the GitHub raw URL of `docs/agent-card.json`). |

Every real grant or revoke needs `DRY_RUN=false` **and** `MAINNET_ARMED=true`, on Sepolia as well: either in `.env.owner`, or on the command line for one run only (`DRY_RUN=false MAINNET_ARMED=true pnpm tsx …`), which wins over the file for those two names. `--dry-run` only asks the relay for a price quote. It signs and sends nothing.

## Rules

- **The admin key lives only in `.env.owner`** on the owner machine. Never put it in `.env`. The scripts refuse to run if `OWNER_ADMIN_KEY` appears in `.env`.
- **Never run the Altana MCP server on the agent machine.** It holds the admin key, which would undo the whole safety model.
- **Keep ~20 CELO in the wallet** for KeyStore registration fees (F5). They are paid in CELO even when relay fees are paid in USD₮. On **Celo mainnet one registration costs ≈ 9.78 CELO** (relay quote, 4 Dec 2026): the wallet's first admin action (grant or execute) registers the admin key, and every new session key is registered too, so a new wallet's first grant needs ≈ 19.56 CELO. On Sepolia the first grant needs ≈ 0.38 S-CELO (quoted 2 Dec 2026).
- **USD₮ relay fees count against the same 40 USD₮/day cap** as the payouts. The SDK adds no separate fee cap for a token that is already capped (Q-ALT-9). Leave headroom.
- **Copy only `.session/` to the agent server**, over a secure channel. `agent.key` is the session private key. On Windows `chmod 600` does nothing, so restrict the file with `icacls .session\agent.key /inheritance:r /grant:r "%USERNAME%:R"`.
- **A revoked session can never be reactivated**, and caps cannot be raised. To change anything, revoke and grant a new session.

## 1. Set up the owner env

```
cp .env.owner.example .env.owner      # fill in OWNER_ADMIN_KEY and ATTRIBUTION_CODE
pnpm install && pnpm build
```

## 2. Test the full sequence on Celo Sepolia (11142220)

```
pnpm tsx scripts/owner/create-wallet.ts --network sepolia
#   fund the printed address with S-CELO: https://faucet.celo.org/celo-sepolia
pnpm tsx scripts/owner/grant-session.ts --network sepolia --dry-run
#   set DRY_RUN=false and MAINNET_ARMED=true in .env.owner
pnpm tsx scripts/owner/grant-session.ts --network sepolia
pnpm tsx scripts/owner/revoke-session.ts --network sepolia --dry-run
pnpm tsx scripts/owner/revoke-session.ts --network sepolia
#   set DRY_RUN=true again
```

The Sepolia policy is inert: we know no token addresses there, so it allows only `transfer()` on the `0x…dEaD` burn address, with a 0.01 S-CELO daily cap. It tests the grant → save → load → revoke steps, not payouts.

Paste the output of each step into `docs/evidence/DAY-1.md`.

## 3. Mainnet (42220)

Requires the reactor **swap selector**: the first 4 bytes of `transactions.swap.data`, printed by `scripts/quote-probe.ts --firm` (D1-B2).

```
pnpm tsx scripts/owner/create-wallet.ts --network mainnet          # same address as on Sepolia
#   fund: ~20 CELO (KeyStore fees) + the USD₮ you will pay out
pnpm tsx scripts/owner/grant-session.ts --network mainnet \
    --local cNGN --local-cap 60000 --swap-selector 0x<8 hex> --dry-run
#   arm .env.owner, then the same command without --dry-run
```

Options for `grant-session.ts`:
- `--local cNGN,wBRL --local-cap 60000,250`: one daily cap per local token, in whole tokens. Each cap is converted to base units with decimals read **onchain** right before the grant.
- `--reactor 0x…`: default is the brief's LimitOrderReactor `0xa9AA…35b3`. Check it against `quote.reactor` (Q-TX-7).
- `--expiry 2026-12-31T00:00:00Z`: the default. Keep it ≥ 12 Dec 2026 for judging.
- `--agent-identity`: lets the SDK auto-register an ERC-8004 identity on the wallet's first admin action. **Off by default**: that transaction is untagged, and registration is planned in D2-A2 (Q-ALT-11).

Mainnet policy:

| Contract | Method | Daily cap |
|---|---|---|
| USD₮ | `approve(address,uint256)` | 40 USD₮, shared with relay fees |
| Textile reactor | swap selector | — |
| each local token | `transfer(address,uint256)` | `--local-cap` |

The docs show no way to constrain arguments, such as the `approve` spender or the `transfer` recipient. A leaked session key can therefore approve any spender or pay any recipient, but only up to the remaining daily caps (PL-WAL-06).

**Attribution:** in SDK 1.2.0 only `execute()` transactions carry our `appCode` tag, and grant/revoke transactions do not. The scripts run `verifyTag` and print the result anyway; expect `tagVerified: false` (Q-TAG-5).

## 4. Revoke (anytime, one transaction)

```
pnpm tsx scripts/owner/revoke-session.ts --network mainnet
```

The agent's next `execute` fails with a session error, and the server pauses AUTO mode.

## 5. ERC-8004 identity (+ the entry's first tagged transaction)

```
pnpm tsx scripts/owner/register-agent.ts --network mainnet --dry-run   # writes docs/agent-card.json, checks it is hosted, prices it
git add docs/agent-card.json && git commit -m "docs: ERC-8004 agent card" && git push   # the card must be live on GitHub raw
pnpm tsx scripts/owner/register-agent.ts --network mainnet             # DRY_RUN=false + MAINNET_ARMED=true
# then commit and push docs/agent-card.json again (it now carries the agentId)
```

- **`--direct` (no KeyStore fee).** Add `--direct` to both commands. The admin key then sends `register(agentURI)` itself as a
  plain transaction tagged `payladder,<ATTRIBUTION_CODE>`, paying only gas (dry run 4 Dec: 204,753 gas, max 0.049 CELO).
  msg.sender is still the wallet (the wallet *is* the admin key's EOA under EIP-7702), so the wallet owns the identity.
  The script refuses if the key's address is not `ALTANA_WALLET_ADDRESS`. Without `--direct`, the first admin action
  through Altana also pays the KeyStore registration (≈ 9.78 CELO, Q-ALT-12).
- The agentURI is `https://raw.githubusercontent.com/nhutnt05/PayLadder/main/docs/agent-card.json` (`--uri github`,
  default). The real run refuses to send until that URL serves the card.
- One transaction: `register(agentURI, [])` to the registry `0x8004A169…a432` through `client.execute`, so it
  carries `altana,payladder,<ATTRIBUTION_CODE>`. The registry mints to msg.sender = the wallet (EIP-7702: wallet
  = admin EOA), which is the identity's owner. Step 2 is only a file update: the script rewrites
  `docs/agent-card.json` with `registrations: [{agentId, agentRegistry}]`; commit and push it.
- `--uri data` keeps the card onchain as a `data:` URI instead (2 transactions: register, then `setAgentURI`;
  resume a failed step 2 with `--uri data --agent-id <id>`).
- `agentIdentity: false` is passed, so the SDK does not mint a second, untagged default identity.
- If this is the wallet's **first admin action**, it also pays the KeyStore registration (≈ 9.8 CELO on
  mainnet). Doing this before the first grant does not add cost: the grant then registers only the session key.
- The transaction prints `verifyTag`. If it says `tagVerified: false`, the relay refused the tagged calls and
  the SDK sent them untagged (Q-TAG-6): do not submit that hash as the tagged transaction.
- Then paste the register tx hash into the entry's "Verify" box and use "Check on Celo". Evidence (tx, Celoscan,
  agentId, 8004scan link) is saved to `docs/evidence/<time>-erc8004-mainnet.json`.
- Already registered? The script stops unless `--force` (an extra identity would confuse the judges' check).
