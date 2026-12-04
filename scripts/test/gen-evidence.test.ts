import { describe, expect, it } from "vitest";
import { fileRows, mergeRows, payoutRows, renderMarkdown, totals, untagged, type AuditExport, type Purpose } from "../evidence/build.js";

const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const scan = (h: string) => `https://celoscan.io/tx/${h}`;
let id = 0;
const ev = (action: string, refType: string | null, refId: string | null, data: unknown, extra: Partial<AuditExport["events"][number]> = {}) => ({
  id: ++id,
  ts: `2026-12-04T0${Math.min(id, 9)}:00:00.000Z`,
  action,
  refType,
  refId,
  data,
  txHash: null,
  dryRun: true,
  ...extra,
});

function exportWith(): AuditExport {
  id = 0;
  return {
    exportedAt: "2026-12-04T10:00:00.000Z",
    events: [
      ev("RECIPIENT_CREATED", "Recipient", "1", { id: 1, name: "Tunde", country: "NG", address: "0xabc", token: "cNGN", external: true, consentToBeNamed: false, fundedByTeam: false }),
      ev("RECIPIENT_UPDATED", "Recipient", "1", { changes: { consentToBeNamed: { old: false, new: true } } }),
      ev("RECIPIENT_CREATED", "Recipient", "2", { id: 2, name: "Team Bob", country: "VN", address: "0xdef", token: "cNGN", external: false, consentToBeNamed: true, fundedByTeam: true }),
      ev("OBLIGATION_CREATED", "Obligation", "7", { recipientId: 1, token: "cNGN", amountLocal: "25000000000", maxUsdt: "20000000" }),
      ev("OBLIGATION_CREATED", "Obligation", "8", { recipientId: 2, token: "cNGN", amountLocal: "1000000", maxUsdt: "1000000" }),
      ev("OBLIGATION_CREATED", "Obligation", "9", { recipientId: 1, token: "IDRX", amountLocal: "1000000", maxUsdt: "1000000" }),
      ev("SKIPPED_DRY_RUN", "Obligation", "7", { takerPays: "1" }),
      ev("PAID", "Obligation", "7", { takerPays: "16736668", buyAmount: "25000000000", token: "cNGN", txHash: tx(1), celoscan: scan(tx(1)), tagVerified: true, codes: ["payladder", "celo_x"] }, { dryRun: false, txHash: tx(1) }),
      ev("PAID", "Obligation", "8", { takerPays: "700", buyAmount: "1000000", token: "cNGN", txHash: tx(2), tagVerified: true, codes: ["celo_x"] }, { dryRun: false }),
      // reconciled: no token in the entry, taken from the obligation
      ev("PAID", "Obligation", "9", { reconciled: true, takerPays: "55", buyAmount: "1000000", txHash: tx(3), tagVerified: true, codes: [] }, { dryRun: false }),
      ev("PAID", "Obligation", "7", { txHash: tx(4), tagVerified: true }, { dryRun: true }), // dry run: never listed
    ],
  };
}

describe("gen-evidence: payouts from the audit export", () => {
  it("live PAID only, with recipient (consent replayed), corridor, amounts from base units", () => {
    const rows = payoutRows(exportWith(), scan);
    expect(rows.map((r) => r.txHash)).toEqual([tx(1), tx(2), tx(3)]);
    expect(rows[0]).toMatchObject({
      purpose: "payout",
      corridor: "USD₮ → cNGN",
      recipient: "Tunde (NG)",
      localAmount: "25000 cNGN",
      usdtCost: "16.736668",
      celoscan: scan(tx(1)),
      tagVerified: true,
      codes: ["payladder", "celo_x"],
      independent: true,
    });
    expect(rows[1]).toMatchObject({ recipient: "Team Bob (VN), team wallet", independent: false, celoscan: scan(tx(2)) });
    expect(rows[2]).toMatchObject({ corridor: "USD₮ → IDRX", localAmount: "10000 IDRX" });
  });

  it("a recipient without consent is not named", () => {
    const e = exportWith();
    e.events = e.events.filter((x) => x.action !== "RECIPIENT_UPDATED");
    expect(payoutRows(e, scan)[0]!.recipient).toBe("not named (no consent)");
  });

  it("totals: conversions, independent recipients (distinct), corridors", () => {
    expect(totals(payoutRows(exportWith(), scan))).toEqual({ transactions: 3, conversions: 3, independentRecipients: 1, corridors: ["USD₮ → IDRX", "USD₮ → cNGN"] });
  });
});

describe("gen-evidence: evidence files", () => {
  const files = [
    { name: "2026-12-03T10-00-00-000Z-grant-mainnet.json", json: { kind: "grant", at: "2026-12-03T10:00:00Z", network: "mainnet", tx: tx(10), celoscan: scan(tx(10)), tagVerified: false, codes: [] } },
    { name: "2026-12-03T09-00-00-000Z-grant-sepolia.json", json: { kind: "grant", at: "2026-12-03T09:00:00Z", network: "sepolia", tx: tx(11), tagVerified: false, codes: [] } },
    { name: "2026-12-03T11-00-00-000Z-erc8004-mainnet.json", json: { at: "2026-12-03T11:00:00Z", register: { tx: tx(12), celoscan: scan(tx(12)), tagVerified: true, codes: ["celo_x"] } } },
    {
      name: "attack-2026-12-04.json",
      json: {
        network: "mainnet",
        at: "2026-12-04T05:00:00Z",
        results: [
          { attack: "USD₮.transfer(ATTACKER, 1 USD₮)", expected: "SESSION_NOT_ALLOWED", actual: "SESSION_NOT_ALLOWED", rejectedAt: "validation", evidence: { error: "x" }, pass: true, at: "2026-12-04T05:00:01Z" },
          { attack: "cNGN.transfer(ATTACKER, dailyCap + 1)", expected: "SESSION_LIMIT", actual: "SESSION_LIMIT", rejectedAt: "onchain", evidence: { txHash: tx(13) }, pass: true, at: "2026-12-04T05:00:02Z" },
        ],
      },
    },
    { name: "2026-12-03T08-00-00-000Z-session-ping.json", json: { at: "2026-12-03T08:00:00Z", txHash: tx(14), tagVerified: true, codes: ["celo_x"] } },
    { name: "notes.json", json: { anything: true } },
  ];

  it("mainnet rows only; attack attempts kept, only onchain ones become rows (tag unknown)", () => {
    const { rows, attacks } = fileRows(files, scan);
    expect(rows.map((r) => [r.purpose, r.txHash])).toEqual([
      ["grant", tx(10)],
      ["register", tx(12)],
      ["attack", tx(13)],
      ["session ping", tx(14)],
    ]);
    expect(rows.find((r) => r.purpose === "attack")!.tagVerified).toBeNull();
    expect(attacks).toHaveLength(2);
    expect(attacks[0]).toMatchObject({ actual: "SESSION_NOT_ALLOWED", rejectedAt: "validation", pass: true });
  });

  it("merge: oldest first, duplicates once", () => {
    const { rows } = fileRows(files, scan);
    const merged = mergeRows(payoutRows(exportWith(), scan), rows, rows);
    expect(merged).toHaveLength(7);
    expect(merged.map((r) => r.at)).toEqual([...merged.map((r) => r.at)].sort());
  });

  it("untagged rows block the file unless their purpose is allowed; unknown counts as untagged", () => {
    const { rows } = fileRows(files, scan);
    expect(untagged(rows, new Set()).map((r) => r.purpose)).toEqual(["grant", "attack"]);
    expect(untagged(rows, new Set<Purpose>(["grant"])).map((r) => r.purpose)).toEqual(["attack"]);
  });

  it("renders totals, a linked transaction table, the Q-TAG-5 note and the attack table", () => {
    const { rows, attacks } = fileRows(files, scan);
    const merged = mergeRows(payoutRows(exportWith(), scan), rows.filter((r) => r.purpose !== "attack"));
    const md = renderMarkdown(merged, attacks, { generatedAt: "2026-12-04T10:00:00Z", exportedAt: "2026-12-04T09:59:00Z", allowed: new Set<Purpose>(["grant"]) });
    expect(md).toContain("Conversions (USD₮ → local stablecoin, paid in the same transaction): **3**");
    expect(md).toContain("Independent recipients paid (external, not funded by the team): **1**");
    expect(md).toContain(`| payout | USD₮ → cNGN | Tunde (NG) | 25000 cNGN | 16.736668 | [0x00000000…000001](${scan(tx(1))}) | yes | \`payladder\` \`celo_x\` |`);
    expect(md).toContain("Not tagged, listed on purpose: grant");
    expect(md).toContain("| cNGN.transfer(ATTACKER, dailyCap + 1) | SESSION_LIMIT | SESSION_LIMIT | onchain | yes |");
  });

  it("an empty log renders a clear placeholder", () => {
    const md = renderMarkdown([], [], { generatedAt: "g", exportedAt: "e", allowed: new Set() });
    expect(md).toContain("_No mainnet transactions yet._");
    expect(md).toContain("Corridors: **0**");
  });
});
