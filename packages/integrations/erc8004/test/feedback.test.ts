import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionData, stringToHex, toFunctionSelector, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import {
  buildFeedbackRequest,
  FeedbackError,
  feedbackEnabled,
  IDENTITY_REGISTRY_CELO,
  readAgentAuthority,
  REPUTATION_ABI,
  REPUTATION_REGISTRY_CELO,
  verifyFeedbackTx,
  type AgentAuthority,
  type FeedbackParams,
  type MinedFeedbackTx,
} from "../src/index.js";

// Test data only: a made-up recipient address, not a real person.
const RECIPIENT: Address = "0x1111111111111111111111111111111111111111";
const OWNER: Address = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const ON: Record<string, string> = { FEATURE_RECIPIENT_FEEDBACK: "true" };
const OK: AgentAuthority = { exists: true, recipientIsOwnerOrOperator: false };
const P: FeedbackParams = {
  agentId: "42",
  recipient: RECIPIENT,
  value: 5n,
  valueDecimals: 0,
  tag1: "payout",
  tag2: "cNGN",
  endpoint: "",
  feedbackURI: "",
};

const code = (e: unknown) => (e as FeedbackError).code;
function thrown(f: () => unknown): unknown {
  try {
    f();
  } catch (e) {
    return e;
  }
  throw new Error("did not throw");
}

describe("recipient feedback: request (FEATURE_RECIPIENT_FEEDBACK)", () => {
  it("valid feedback: exact giveFeedback calldata to the Celo Reputation Registry, from the recipient, no tag", () => {
    const r = buildFeedbackRequest(P, OK, ON);
    expect(r).toMatchObject({ chainId: 42220, from: RECIPIENT, to: REPUTATION_REGISTRY_CELO, value: 0n });
    expect(r.to).toBe("0x8004BAa17C55a88189AE136b182e5fdA19dE9b63");
    expect(r.data.slice(0, 10)).toBe(toFunctionSelector("giveFeedback(uint256,int128,uint8,string,string,string,string,bytes32)"));
    const d = decodeFunctionData({ abi: REPUTATION_ABI, data: r.data });
    expect(d.args).toEqual([42n, 5n, 0, "payout", "cNGN", "", "", `0x${"0".repeat(64)}`]);
    // Nothing after the ABI-encoded call: no ERC-8021 suffix of ours.
    expect(r.data).toBe(encodeFunctionData({ abi: REPUTATION_ABI, functionName: "giveFeedback", args: d.args }));
  });

  it("disabled feature flag: refuses before anything else", () => {
    expect(feedbackEnabled({})).toBe(false);
    expect(feedbackEnabled({ FEATURE_RECIPIENT_FEEDBACK: "1" })).toBe(false);
    expect(code(thrown(() => buildFeedbackRequest(P, OK, {})))).toBe("DISABLED");
    expect(code(thrown(() => buildFeedbackRequest(P, OK, { FEATURE_RECIPIENT_FEEDBACK: "false" })))).toBe("DISABLED");
  });

  it("self-feedback: the agent's owner or an operator is refused (the registry would revert)", () => {
    const e = thrown(() => buildFeedbackRequest({ ...P, recipient: OWNER }, { exists: true, recipientIsOwnerOrOperator: true }, ON));
    expect(code(e)).toBe("SELF_FEEDBACK");
    expect((e as Error).message).toMatch(/self-feedback/);
  });

  it.each([["0"], ["-1"], ["1.5"], ["abc"], [""], [(2n ** 256n).toString()]])("invalid agent ID %s", (id) => {
    expect(code(thrown(() => buildFeedbackRequest({ ...P, agentId: id }, OK, ON)))).toBe("INVALID_AGENT_ID");
  });

  it("an agent ID the Identity Registry does not know is invalid", () => {
    expect(code(thrown(() => buildFeedbackRequest(P, { exists: false, recipientIsOwnerOrOperator: false }, ON)))).toBe("INVALID_AGENT_ID");
  });

  it.each([
    ["lowercase (unchecksummed) address", { recipient: "0xac9309a1c6c150d98111afff851d07ad650cb5e1" }, "INVALID_RECIPIENT"],
    ["zero address", { recipient: "0x0000000000000000000000000000000000000000" }, "INVALID_RECIPIENT"],
    ["not an address", { recipient: "ada.eth" }, "INVALID_RECIPIENT"],
    ["valueDecimals > 18", { valueDecimals: 19 }, "INVALID_PARAMS"],
    ["value beyond 1e38", { value: 10n ** 38n + 1n }, "INVALID_PARAMS"],
    ["http endpoint", { endpoint: "http://example.com" }, "INVALID_PARAMS"],
    ["over-long tag", { tag1: "x".repeat(65) }, "INVALID_PARAMS"],
    ["control characters", { tag2: "a\nb" }, "INVALID_PARAMS"],
    ["short feedbackHash", { feedbackHash: "0x1234" as Hex }, "INVALID_PARAMS"],
  ] as const)("refuses %s", (_name, over, c) => {
    expect(code(thrown(() => buildFeedbackRequest({ ...P, ...over }, OK, ON)))).toBe(c);
  });

  it("negative scores within range are allowed", () => {
    expect(buildFeedbackRequest({ ...P, value: -3n }, OK, ON).args.value).toBe(-3n);
  });
});

describe("recipient feedback: reading the Identity Registry", () => {
  it("unknown agent: ownerOf reverts -> exists false, isAuthorizedOrOwner not asked", async () => {
    const calls: string[] = [];
    const a = await readAgentAuthority(
      {
        readContract: async (x) => {
          calls.push(x.functionName);
          throw new Error("ERC721NonexistentToken");
        },
      },
      7n,
      RECIPIENT,
    );
    expect(a).toEqual({ exists: false, recipientIsOwnerOrOperator: false });
    expect(calls).toEqual(["ownerOf"]);
  });

  it("existing agent: asks the registry whether the recipient owns or operates it", async () => {
    const seen: unknown[] = [];
    const a = await readAgentAuthority(
      {
        readContract: async (x) => {
          seen.push([x.address, x.functionName, x.args]);
          return x.functionName === "ownerOf" ? OWNER : true;
        },
      },
      7n,
      OWNER,
    );
    expect(a).toEqual({ exists: true, recipientIsOwnerOrOperator: true });
    expect(seen).toEqual([
      [IDENTITY_REGISTRY_CELO, "ownerOf", [7n]],
      [IDENTITY_REGISTRY_CELO, "isAuthorizedOrOwner", [OWNER, 7n]],
    ]);
  });
});

describe("recipient feedback: checking the transaction the recipient sent", () => {
  const req = buildFeedbackRequest(P, OK, ON);
  const event = {
    address: REPUTATION_REGISTRY_CELO,
    topics: encodeEventTopics({ abi: REPUTATION_ABI, eventName: "NewFeedback", args: { agentId: 42n, clientAddress: RECIPIENT, indexedTag1: "payout" } }) as Hex[],
    data: encodeAbiParameters(
      [{ type: "uint64" }, { type: "int128" }, { type: "uint8" }, { type: "string" }, { type: "string" }, { type: "string" }, { type: "string" }, { type: "bytes32" }],
      [1n, 5n, 0, "payout", "cNGN", "", "", `0x${"0".repeat(64)}`],
    ),
  };
  const mined = (over: Partial<MinedFeedbackTx> = {}): MinedFeedbackTx => ({
    hash: `0x${"ab".repeat(32)}`,
    from: RECIPIENT,
    to: REPUTATION_REGISTRY_CELO,
    input: req.data,
    status: "success",
    logs: [event],
    ...over,
  });
  const expected = { agentId: 42n, recipient: RECIPIENT, ourAttributionCode: "celo_testcode" };

  it("valid: from the recipient, to the registry, NewFeedback with index 1", () => {
    expect(verifyFeedbackTx(mined(), expected)).toEqual({ ok: true, txHash: `0x${"ab".repeat(32)}`, agentId: 42n, feedbackIndex: 1n, value: 5n, valueDecimals: 0, tag1: "payout", tag2: "cNGN", trailingBytes: 0 });
  });

  it.each([
    ["reverted", { status: "reverted" as const, logs: [] }, /reverted/],
    ["wrong sender", { from: OWNER }, /not sent from the payout's recipient/],
    ["wrong contract", { to: IDENTITY_REGISTRY_CELO }, /not the Reputation Registry/],
    ["not giveFeedback", { input: "0xdeadbeef" as Hex }, /not a giveFeedback call/],
    ["no event", { logs: [] }, /no NewFeedback event/],
    ["carries our tag", { input: `${req.data}${stringToHex("celo_testcode").slice(2)}` as Hex }, /must not be tagged by us/],
  ])("refuses: %s", (_n, over, re) => {
    const v = verifyFeedbackTx(mined(over), expected);
    expect(v.ok).toBe(false);
    expect((v as { problems: string[] }).problems.join("; ")).toMatch(re);
  });

  it("feedback for another agent is refused", () => {
    const v = verifyFeedbackTx(mined(), { ...expected, agentId: 43n });
    expect(v.ok).toBe(false);
  });

  it("a wallet's own suffix (not ours) is reported, not refused", () => {
    const v = verifyFeedbackTx(mined({ input: `${req.data}cafe` as Hex }), expected);
    expect(v).toMatchObject({ ok: true, trailingBytes: 2 });
  });
});
