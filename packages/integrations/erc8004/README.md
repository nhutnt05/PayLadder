# @payladder/erc8004

ERC-8004 agent card and registration calls for the PayLadder Altana wallet (PL-CMP-02, D2-A2).

- `buildAgentCard()`: the registration-v1 record (name, description, repository service, `registrations: []`).
- `buildRegisterCall` / `completeCard` / `buildSetUriCall`: the two-phase registration from
  docs.altana.network/sdk/erc8004, built with the SDK's own call builders (record stored as a `data:` URI).
- `findAgentId(logs, registry, owner)`: the minted id from the `Registered` event, filtered by registry and owner.

Pure: nothing here sends. `scripts/owner/register-agent.ts` sends the calls through the PayLadder Altana
client, so they carry our attribution tag. Registries (SDK `ERC8004_ADDRESSES`, docs.celo.org/build/agents/8004.md):
Celo `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`, Celo Sepolia `0x8004A818BFB912233c491871b3d84c89A494BD9e`.
