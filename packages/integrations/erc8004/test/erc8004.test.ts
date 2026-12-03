import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, parseAbi, toFunctionSelector, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import {
  AGENT_CARD_PATH,
  buildAgentCard,
  buildRegisterCall,
  buildRegisterUrlCall,
  githubRawUrl,
  buildSetUriCall,
  completeCard,
  decodeErc8004AgentUri,
  erc8004Registry,
  findAgentId,
  REGISTERED_EVENT_ABI,
} from "../src/index.js";

const CELO = 42220;
const CELO_SEPOLIA = 11142220;
const REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432"; // docs.celo.org/build/agents/8004.md
const WALLET = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const OTHER = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

describe("agent card", () => {
  it("is a registration-v1 record with no registrations yet", () => {
    const card = buildAgentCard();
    expect(card).toMatchObject({
      type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
      name: "PayLadder",
      services: [{ name: "repository", endpoint: "https://github.com/nhutnt05/PayLadder" }],
      registrations: [],
    });
    expect(card.description.length).toBeGreaterThan(50);
    expect("image" in card).toBe(false);
  });

  it.each([
    [{ name: " " }, /name/],
    [{ description: "x".repeat(501) }, /description/],
    [{ repoUrl: "http://github.com/x" }, /https/],
    [{ image: "ipfs://abc" }, /https/],
  ])("rejects %j", (opts, err) => expect(() => buildAgentCard(opts)).toThrow(err));
});

describe("registry calls", () => {
  it("uses the documented registry addresses", () => {
    expect(erc8004Registry(CELO)).toBe(REGISTRY);
    expect(erc8004Registry(CELO_SEPOLIA)).toBe("0x8004A818BFB912233c491871b3d84c89A494BD9e");
  });

  it("phase 1 calls register(string,(string,bytes)[]) with the card as a data: URI and no value", () => {
    const card = buildAgentCard();
    const call = buildRegisterCall(CELO, card);
    expect(call.to).toBe(REGISTRY);
    expect(call.value ?? 0n).toBe(0n); // nonpayable: only gas
    expect(call.data?.slice(0, 10)).toBe(toFunctionSelector("register(string,(string,bytes)[])"));
    const { args } = decodeFunctionData({
      abi: parseAbi(["function register(string agentURI, (string metadataKey, bytes metadataValue)[] metadata)"]),
      data: call.data!,
    });
    expect(args[0]).toMatch(/^data:application\/json;base64,/);
    expect(decodeErc8004AgentUri(args[0])).toEqual(card);
    expect(args[1]).toEqual([]);
  });

  it("refuses a phase-1 card that already claims an id", () => {
    const done = completeCard(buildAgentCard(), 7n, CELO);
    expect(() => buildRegisterCall(CELO, done)).toThrow(/registrations/);
  });

  it("phase 2 binds the record to this registry and writes it with setAgentURI", () => {
    const done = completeCard(buildAgentCard(), 10072n, CELO);
    expect(done.registrations).toEqual([{ agentId: 10072, agentRegistry: `eip155:${CELO}:${REGISTRY}` }]);
    const call = buildSetUriCall(CELO, 10072n, done);
    expect(call.to).toBe(REGISTRY);
    const { args } = decodeFunctionData({ abi: parseAbi(["function setAgentURI(uint256 agentId, string newURI)"]), data: call.data! });
    expect(args[0]).toBe(10072n);
    expect(decodeErc8004AgentUri(args[1])).toEqual(done);
  });

  it("URL mode registers the GitHub raw URL of docs/agent-card.json as the agentURI", () => {
    const url = githubRawUrl();
    expect(url).toBe("https://raw.githubusercontent.com/nhutnt05/PayLadder/main/docs/agent-card.json");
    expect(AGENT_CARD_PATH).toBe("docs/agent-card.json");
    const call = buildRegisterUrlCall(CELO, url);
    expect(call.to).toBe(REGISTRY);
    const { args } = decodeFunctionData({
      abi: parseAbi(["function register(string agentURI, (string metadataKey, bytes metadataValue)[] metadata)"]),
      data: call.data!,
    });
    expect(args).toEqual([url, []]);
  });

  it("githubRawUrl takes a branch and a trailing slash, and refuses non-GitHub URLs", () => {
    expect(githubRawUrl("https://github.com/a/b/", "dev")).toBe("https://raw.githubusercontent.com/a/b/dev/docs/agent-card.json");
    expect(() => githubRawUrl("https://gitlab.com/a/b")).toThrow(/github/);
  });

  it.each(["http://example.com/card.json", "ipfs://abc", "data:application/json;base64,e30="])(
    "URL mode refuses %s",
    (u) => expect(() => buildRegisterUrlCall(CELO, u)).toThrow(/https/),
  );
});

describe("findAgentId", () => {
  const registeredLog = (address: string, agentId: bigint, owner: `0x${string}`) => ({
    address: address as `0x${string}`,
    topics: encodeEventTopics({ abi: REGISTERED_EVENT_ABI, eventName: "Registered", args: { agentId, owner } }) as Hex[],
    data: encodeAbiParameters([{ type: "string" }], ["data:application/json;base64,e30="]),
  });
  const transferLog = {
    address: REGISTRY as `0x${string}`,
    topics: encodeEventTopics({
      abi: parseAbi(["event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"]),
      eventName: "Transfer",
      args: { from: "0x0000000000000000000000000000000000000000", to: WALLET, tokenId: 5n },
    }) as Hex[],
    data: "0x" as Hex,
  };

  it("reads the id minted to our wallet at the registry", () => {
    expect(findAgentId([transferLog, registeredLog(REGISTRY, 5n, WALLET)], REGISTRY, WALLET)).toBe(5n);
  });

  it("ignores another wallet's mint in the same bundle and look-alike events elsewhere", () => {
    const logs = [registeredLog(REGISTRY, 4n, OTHER), registeredLog(OTHER, 9n, WALLET), registeredLog(REGISTRY, 6n, WALLET)];
    expect(findAgentId(logs, REGISTRY, WALLET)).toBe(6n);
    expect(findAgentId(logs.slice(0, 2), REGISTRY, WALLET)).toBeUndefined();
  });

  it("matches addresses case-insensitively", () => {
    expect(findAgentId([registeredLog(REGISTRY.toLowerCase(), 3n, WALLET)], REGISTRY, WALLET.toLowerCase() as `0x${string}`)).toBe(3n);
  });
});
