import { describe, expect, it } from "vitest";
import { TOKENS } from "@payladder/chain";
import type { AuditExport } from "../evidence/build.js";
import { agentIdFromEvidence, payoutCandidates, renderVerifyIndex, verifyPayoutPage, type AgentFacts, type TxFacts } from "../evidence/verify.js";

// Test data only: made-up hashes, recipient and amounts; not a real payout.
const WALLET = "0xaC9309a1C6C150D98111AfffF851D07AD650CB5E";
const RECIPIENT = "0x1111111111111111111111111111111111111111";
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const SWAP = tx(0xa1);
const PAY = tx(0xa2);
const CNGN = TOKENS.cNGN.address;
const USDT = TOKENS.USDT.address;
const agent: AgentFacts = { agentId: 42n, owner: WALLET };
const ctx = { wallet: WALLET, generatedAt: "2026-12-05T10:00:00.000Z", celoscanTx: (h: string) => `https://celoscan.io/tx/${h}`, agentPage: (id: bigint) => `https://example.test/agent/${id}` } as const;

const paidData = (over: Record<string, unknown> = {}) => ({
  takerPays: "1035943",
  buyAmount: "1500000000",
  feeAmount: "207",
  rateWad: "1447955939",
  referenceWad: "1450000000000000000000",
  deviationBps: "15",
  token: "cNGN",
  recipient: RECIPIENT,
  split: true,
  txHash: PAY,
  swapTxHash: SWAP,
  tagVerified: true,
  codes: ["altana", "payladder", "celo_testcode"],
  ...over,
});
const exportOf = (...events: { action: string; data: unknown; dryRun?: boolean; refId?: string }[]): AuditExport => ({
  exportedAt: "2026-12-05T09:00:00.000Z",
  events: events.map((e, i) => ({ id: i + 1, ts: `2026-12-05T0${i}:00:00.000Z`, action: e.action, refType: "Obligation", refId: e.refId ?? "7", data: e.data, txHash: null, dryRun: e.dryRun ?? false })),
});

const tagged = { found: true, status: "success" as const, tagVerified: true, codes: ["altana", "payladder", "celo_testcode"] };
function facts(over: { swap?: Partial<TxFacts>; pay?: Partial<TxFacts> } = {}): Map<string, TxFacts> {
  return new Map<string, TxFacts>([
    [SWAP, { ...tagged, transfers: [{ token: USDT, from: WALLET, to: "0x2222222222222222222222222222222222222222", value: 1035943n }, { token: USDT, from: WALLET, to: "0x3333333333333333333333333333333333333333", value: 4000n }], ...over.swap }],
    [PAY, { ...tagged, transfers: [{ token: CNGN, from: WALLET, to: RECIPIENT, value: 1500000000n }], ...over.pay }],
  ]);
}
const only = (exp: AuditExport) => payoutCandidates(exp)[0]!;

describe("verify pages (gen-evidence --verify-pages)", () => {
  it("successful verified payout: page with links, tag, codes, agent, onchain amounts, rate vs bid and bps", () => {
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData() })), facts(), agent, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.file).toBe("payout-7.md");
    const m = r.markdown;
    expect(m).toContain(`[${SWAP}](https://celoscan.io/tx/${SWAP})`);
    expect(m).toContain(`[${PAY}](https://celoscan.io/tx/${PAY})`);
    expect(m).toMatch(/\| success \| yes \| `altana` `payladder` `celo_testcode` \|/);
    expect(m).toContain("| Delivered to the recipient | 1500 cNGN |");
    expect(m).toContain("| USD₮ that left our wallet | 1.039943 USD₮ |");
    expect(m).toContain("| of which Textile fee (inside `takerPays`) | 0.000207 USD₮ |");
    expect(m).toContain("| Other USD₮ out (relay fee and any other charge) | 0.004 USD₮ |");
    expect(m).toMatch(/Execution rate .*\*\*1447\.95\d{4} cNGN per USD₮\*\*/);
    expect(m).toContain("Reference bid, Textile Rates feed (`/tickers`) at quote time: 1450.000000 cNGN per USD₮");
    expect(m).toMatch(/Deviation from the bid: \*\*15 bps\*\*, worse than the bid/);
    expect(m).toContain("ERC-8004 agent ID **42**");
  });

  it("never shows the recipient's address, or anything from the audit beyond the listed figures", () => {
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData({ claimToken: "secret-claim", name: "Ada" }) })), facts(), agent, ctx);
    expect(r.ok).toBe(true);
    const m = (r as { markdown: string }).markdown;
    expect(m.toLowerCase()).not.toContain(RECIPIENT.toLowerCase());
    expect(m).not.toContain("secret-claim");
    expect(m).not.toContain("Ada");
  });

  it("simulated payouts never get a page: dry-run PAID and SKIPPED_DRY_RUN", () => {
    for (const e of [{ action: "PAID", data: paidData(), dryRun: true }, { action: "SKIPPED_DRY_RUN", data: paidData() }]) {
      const r = verifyPayoutPage(only(exportOf(e)), facts(), agent, ctx);
      expect(r).toMatchObject({ ok: false, reasons: ["simulated or dry-run payout: not a real payout"] });
    }
  });

  it("a fake-engine payout (live-looking PAID, tx not on chain) is refused", () => {
    const f = new Map<string, TxFacts>([[SWAP, { found: false, transfers: [] }], [PAY, { found: false, transfers: [] }]]);
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData() })), f, agent, ctx);
    expect(r.ok).toBe(false);
    expect((r as { reasons: string[] }).reasons.join(";")).toMatch(/not found on Celo mainnet/);
  });

  it.each([
    ["swap untagged", { swap: { tagVerified: false } }, /attribution tag not verified/],
    ["payout untagged", { pay: { tagVerified: false } }, /attribution tag not verified/],
    ["payout reverted", { pay: { status: "reverted" as const } }, /did not succeed onchain/],
  ])("unverified tags or failed txs are refused: %s", (_n, over, re) => {
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData() })), facts(over), agent, ctx);
    expect(r.ok).toBe(false);
    expect((r as { reasons: string[] }).reasons.join(";")).toMatch(re);
  });

  it.each([
    ["no tx hash", { txHash: undefined }, /payout transaction hash/],
    ["no takerPays", { takerPays: undefined }, /takerPays/],
    ["no fee", { feeAmount: undefined }, /Textile feeAmount/],
    ["no recipient", { recipient: undefined }, /recorded recipient/],
    ["USD₮ token", { token: "USDT" }, /local token/],
  ])("missing evidence is refused: %s", (_n, over, re) => {
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData(over) })), facts(), agent, ctx);
    expect(r.ok).toBe(false);
    expect((r as { reasons: string[] }).reasons[0]).toMatch(/^missing evidence: /);
    expect((r as { reasons: string[] }).reasons[0]).toMatch(re);
  });

  it("not checked onchain (e.g. --no-rpc) is refused", () => {
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData() })), new Map(), agent, ctx);
    expect((r as { reasons: string[] }).reasons.join(";")).toMatch(/not checked onchain/);
  });

  it.each([
    ["wrong amount", { pay: { transfers: [{ token: CNGN, from: WALLET, to: RECIPIENT, value: 1n }] } }, /exactly buyAmount/],
    ["wrong recipient", { pay: { transfers: [{ token: CNGN, from: WALLET, to: "0x4444444444444444444444444444444444444444", value: 1500000000n }] } }, /exactly buyAmount/],
    ["USD₮ out below takerPays", { swap: { transfers: [] } }, /less than takerPays/],
  ])("onchain amounts must match the record: %s", (_n, over, re) => {
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData() })), facts(over as never), agent, ctx);
    expect((r as { reasons: string[] }).reasons.join(";")).toMatch(re);
  });

  it("the ERC-8004 agent must exist and be owned by our wallet", () => {
    const c = only(exportOf({ action: "PAID", data: paidData() }));
    expect((verifyPayoutPage(c, facts(), null, ctx) as { reasons: string[] }).reasons.join(";")).toMatch(/agent ID unknown/);
    expect((verifyPayoutPage(c, facts(), { agentId: 42n, owner: null }, ctx) as { reasons: string[] }).reasons.join(";")).toMatch(/not owned by our wallet/);
    expect((verifyPayoutPage(c, facts(), { agentId: 42n, owner: RECIPIENT }, ctx) as { reasons: string[] }).reasons.join(";")).toMatch(/not owned by our wallet/);
  });

  it("no reference bid (e.g. IDRX has no ticker): says so instead of inventing a deviation", () => {
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData({ referenceWad: undefined, noReference: "no Rates-feed ticker for cNGN" }) })), facts(), agent, ctx);
    expect((r as { markdown: string }).markdown).toContain("Reference bid: not available (no Rates-feed ticker for cNGN)");
    expect((r as { markdown: string }).markdown).not.toMatch(/bps/);
  });

  it("single execute (no split): one transaction carries swap and transfer", () => {
    const f = new Map<string, TxFacts>([[PAY, { ...tagged, transfers: [{ token: USDT, from: WALLET, to: RECIPIENT, value: 1035943n }, { token: CNGN, from: WALLET, to: RECIPIENT, value: 1500000000n }] }]]);
    const r = verifyPayoutPage(only(exportOf({ action: "PAID", data: paidData({ swapTxHash: undefined }) })), f, agent, ctx);
    expect(r.ok).toBe(true);
    expect((r as { markdown: string }).markdown).toContain("approve + Textile swap + cNGN transfer");
  });

  it("agent ID comes from the newest register-agent evidence file; index lists only written pages", () => {
    expect(agentIdFromEvidence([])).toBeUndefined();
    expect(
      agentIdFromEvidence([
        { name: "2026-12-05T01-erc8004-mainnet.json", json: { agentId: "41" } },
        { name: "2026-12-06T01-erc8004-mainnet.json", json: { agentId: "42" } },
        { name: "2026-12-07T01-erc8004-sepolia.json", json: { agentId: "99" } },
        { name: "2026-12-08T01-erc8004-mainnet.json", json: { register: {} } },
      ]),
    ).toBe(42n);
    expect(renderVerifyIndex([], "t")).toContain("No payout is proven onchain yet.");
    expect(renderVerifyIndex([{ obligationId: "7", file: "payout-7.md" }], "t")).toContain("- [Obligation #7](payout-7.md)");
  });
});
