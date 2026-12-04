# Building PayLadder with Altana: product review

> **DRAFT, not yet submitted.** One per team (D4-A2). Finish section 4 after the live grant / payout / revoke run, then submit through the channel named on the Altana track page.

**Team:** PayLadder (Celo "Agents Open for Business", Stablecoin Corridors + Altana tracks)
**SDK:** `@altananetwork/sdk` 1.2.0, Celo mainnet (42220) and Celo Sepolia
**What we built:** an agent that pays overseas freelancers in their local stablecoin. It converts USD₮ through Textile FX and pays the recipient in one atomic `execute` from the owner's Altana wallet, under a session key. The owner grants and revokes from a CLI on their own machine; the agent server only ever holds the session.
**How far we got:** we created a mainnet wallet, priced every owner action with the `quote*` calls, and wrote and tested the session wallet against the documented behaviour. At the time of writing we had not run a grant, payout or revoke on mainnet: funding the KeyStore fees was our blocker (see 2.4).

## 1. What worked well

- **The session model fits the problem.** Per-token daily caps, a contract-and-method allowlist and an expiry, all onchain, were exactly the security boundary we wanted. Our safety story is "the wallet is the boundary, our server is not", and that was easy to explain because revoke is one transaction and a revoked key can never come back.
- **Dry-run everything.** `quoteExecute`, `quoteGrantSession` and `quoteRevokeSession` price an action without signing. We built our whole "dry run by default" mode on them, and that is how we found the mainnet fees before spending anything.
- **Session persistence is safe by default.** `serializeSession` / `deserializeSession` keep the private key out of the JSON, and `deserializeSession` refuses a signer that does not match the stored public key. We store the two halves separately and never had to invent anything.
- **Errors are well structured.** The `AltanaError` code table, `altanaErrorOf` (which works across duplicated package copies, unlike `instanceof`), and the EIP-5792 status-code bands (3xx = nothing reached the chain, 5xx = landed and reverted) let us decide when it is safe to retry and when we must reconcile from the chain first.
- **Attribution is built in.** `appCode` on `execute` plus `parseAttribution` gave us a simple "verify the tag after every transaction" check.

## 2. Friction

1. **Tagged calls can silently fall back to untagged.** In 1.2.0, when the relay refuses the tagged calls, `prepareTaggedIntent` retries the same calls untagged and reports success. For a hackathon where every transaction must carry the team's code, that is a quiet failure: we now re-read every transaction and treat a missing tag as critical.
2. **Not every transaction can carry our code.** `grantSession`, `revokeSession` and the automatic agent-identity registration do not receive `appCode`, so the owner's grant and revoke transactions are untagged. That conflicts with "every mainnet transaction we originate is tagged".
3. **`agentIdentity` is on by default.** `createClient` registers the wallet in the ERC-8004 registry after its first admin action, in a separate and untagged transaction. We found it in `dist/client.d.ts`, not on the setup or attribution pages. A side transaction like that should be opt-in, or at least prominent in the docs.
4. **KeyStore fees on mainnet are a surprise.** About 9.78 CELO per registration, so about 19.56 CELO for a new wallet's first grant (admin key plus session key), against about 0.19 S-CELO per registration on Sepolia. The docs say the fee is in CELO but not how large it is on mainnet. For a small team this was the single biggest blocker.
5. **There is no read for "spent this period".** Without one, a dashboard cannot show how much of a cap is left, and an agent cannot check its remaining budget before acting. We estimate it from our own audit log, which misses anything spent outside our app.
6. **Method scoping has no argument constraints.** We can allow `transfer` on a token, but we cannot pin the recipient, and we cannot pin `approve`'s spender. A leaked session can therefore send a local token, up to its cap, to anyone. We document that as residual risk.
7. **Fees and caps interact in hidden ways.** When the fee token is already capped, relay fees silently come out of the same cap, with no separate fee cap. A cap too small for the fee shows up later as `FAILED` with status 300, not at quote time.
8. **Some errors are undocumented or ambiguous.**
   - What an execute returns after a revoke is not documented (the revoke page only says it "reverts at validation"), so we read the account's keys to tell a revoke apart from other refusals.
   - Whether `quoteExecute` runs the allowlist and cap checks, or is only a fee quote, is not stated.
   - `relay_unreachable` does not say whether the bundle may already have been accepted, so we treat it as "maybe sent" and reconcile before any retry.
9. **Permissions have easy footguns.** Omitting `calls` allows every target, and a `{ signature }`-only rule allows that method on any contract. Both are legal and easy to write by accident.

## 3. Suggestions

- Add an option to **fail instead of falling back to untagged**, or at least a `tagged: false` flag on the result.
- **Accept `appCode` on `grantSession`, `revokeSession` and identity registration.**
- **Make `agentIdentity` opt-in**, and document it on the setup page.
- **Publish the KeyStore fee per network** next to the grant docs, and say whether it is charged per key or per wallet.
- **Add a read for spent-this-period per token** (and the period's reset time).
- **Support argument constraints in `permissions.calls`**: an allowed recipient list for `transfer`, an allowed spender for `approve`.
- **Offer a separate, explicit fee cap**, and have `quoteExecute` report the cap left after fees.
- **Add a distinct `session_revoked` error code**, and document what `quoteExecute` validates.
- **Require explicit opt-in for wildcard permissions** (omitted `calls`, signature-only rules), for example `allowAnyTarget: true`.

## 4. Live run notes (add after Day 4)

_To fill in with what actually happened: grant latency and cost, the first real payout (tagged or not), the exact errors returned for the out-of-policy attempts and after revoke, and how long revoke took to take effect. Keep only what we saw._
