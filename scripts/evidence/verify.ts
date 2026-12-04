// Static payout verification pages (gen-evidence --verify-pages, Phase 4). Pure: the CLI reads the chain and
// passes the facts in; this decides whether a payout is proven and renders docs/verify/payout-<obligationId>.md.
//
// A page is written only when every one of these holds; otherwise the payout is listed with the reasons:
//   - a live PAID audit entry (not dry-run, not SKIPPED_DRY_RUN);
//   - every transaction of the payout exists on Celo mainnet, succeeded, and carries our attribution code;
//   - the payout transaction moves exactly buyAmount of the local token from our wallet to the recorded recipient;
//   - USD₮ leaving our wallet covers the recorded takerPays;
//   - the ERC-8004 agent ID is owned by our wallet onchain.
// Pages never show the recipient's name or address, keys, session data, API keys or claim tokens.
import { getAddress, type Address, type Hex } from "viem";
import { TOKENS, type TokenSymbol } from "@payladder/chain";
import { deviationBps, effectiveRate, fromBase } from "@payladder/core";
import type { AuditExport } from "./build.js";

const TX = /^0x[0-9a-fA-F]{64}$/;
const BASE = /^[0-9]+$/;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const big = (v: unknown): bigint | undefined => {
  if (typeof v === "string" && BASE.test(v)) return BigInt(v);
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  return undefined;
};

export interface PayoutCandidate {
  auditId: number;
  obligationId: string;
  at: string;
  /** True for dry-run / simulated payouts: never a page. */
  simulated: boolean;
  token: string | undefined;
  buyAmount: bigint | undefined;
  takerPays: bigint | undefined;
  feeAmount: bigint | undefined;
  /** Textile Rates-feed bid at quote time (1e18 local per USD₮), as recorded. Offchain: not re-checkable. */
  referenceWad: bigint | undefined;
  noReference: string | undefined;
  txHash: Hex | undefined;
  swapTxHash: Hex | undefined;
  /** Used only to check the onchain transfer. Never rendered. */
  recipient: string | undefined;
}

/** Live and simulated payouts from the audit export, oldest first. */
export function payoutCandidates(exp: AuditExport): PayoutCandidate[] {
  const out: PayoutCandidate[] = [];
  for (const e of exp.events) {
    if (e.action !== "PAID" && e.action !== "SKIPPED_DRY_RUN") continue;
    const d = obj(e.data);
    const txHash = str(d["txHash"]) ?? e.txHash ?? undefined;
    const swap = str(d["swapTxHash"]);
    out.push({
      auditId: e.id,
      obligationId: e.refId ?? "?",
      at: e.ts,
      simulated: e.action !== "PAID" || e.dryRun,
      token: str(d["token"]),
      buyAmount: big(d["buyAmount"]),
      takerPays: big(d["takerPays"]),
      feeAmount: big(d["feeAmount"]),
      referenceWad: big(d["referenceWad"]),
      noReference: str(d["noReference"]),
      txHash: txHash && TX.test(txHash) ? (txHash as Hex) : undefined,
      swapTxHash: swap && TX.test(swap) ? (swap as Hex) : undefined,
      recipient: str(d["recipient"]),
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/** The transactions of a payout: the swap (split execute) first, then the payout itself. */
export function payoutTxs(c: PayoutCandidate): Hex[] {
  return [c.swapTxHash, c.txHash].filter((h): h is Hex => h !== undefined);
}

/** What the CLI read from Celo mainnet for one transaction. */
export interface TxFacts {
  found: boolean;
  status?: "success" | "reverted";
  /** verifyTag: our ATTRIBUTION_CODE is among the decoded codes. */
  tagVerified?: boolean;
  codes?: string[];
  /** ERC-20 Transfer events in the receipt. */
  transfers: { token: Address; from: Address; to: Address; value: bigint }[];
}

/** ownerOf(agentId) on the Identity Registry, read by the CLI (null when it reverted or was not read). */
export interface AgentFacts {
  agentId: bigint;
  owner: Address | null;
}

export type PageResult =
  | { ok: true; obligationId: string; file: string; markdown: string }
  | { ok: false; obligationId: string; auditId: number; reasons: string[] };

export interface PageContext {
  wallet: Address;
  generatedAt: string;
  celoscanTx: (h: string) => string;
  agentPage: (agentId: bigint) => string;
}

const same = (a: string, b: string) => getAddress(a) === getAddress(b);
const fmtWad = (w: bigint) => {
  const [i, f = ""] = fromBase(w, 18).split(".");
  return f ? `${i}.${f.slice(0, 6).padEnd(6, "0")}` : `${i}.000000`;
};

export function verifyPayoutPage(c: PayoutCandidate, facts: ReadonlyMap<string, TxFacts>, agent: AgentFacts | null, ctx: PageContext): PageResult {
  const no = (reasons: string[]): PageResult => ({ ok: false, obligationId: c.obligationId, auditId: c.auditId, reasons });
  if (c.simulated) return no(["simulated or dry-run payout: not a real payout"]);

  const missing: string[] = [];
  if (!c.txHash) missing.push("payout transaction hash");
  if (!c.token || !(c.token in TOKENS) || c.token === "USDT") missing.push("local token");
  if (c.buyAmount === undefined || c.buyAmount <= 0n) missing.push("buyAmount");
  if (c.takerPays === undefined || c.takerPays <= 0n) missing.push("takerPays");
  if (c.feeAmount === undefined) missing.push("Textile feeAmount");
  if (!c.recipient) missing.push("recorded recipient (to check the transfer)");
  if (c.token && c.token in TOKENS && TOKENS[c.token as TokenSymbol].expectedDecimals === null) missing.push(`confirmed decimals for ${c.token}`);
  if (missing.length) return no([`missing evidence: ${missing.join(", ")}`]);

  const reasons: string[] = [];
  const sym = c.token as TokenSymbol;
  const local = TOKENS[sym];
  const usdt = TOKENS.USDT;
  for (const h of payoutTxs(c)) {
    const f = facts.get(h.toLowerCase());
    if (!f) reasons.push(`${h}: not checked onchain`);
    else if (!f.found) reasons.push(`${h}: not found on Celo mainnet (simulated or fake-engine payout?)`);
    else {
      if (f.status !== "success") reasons.push(`${h}: did not succeed onchain`);
      if (f.tagVerified !== true) reasons.push(`${h}: attribution tag not verified`);
    }
  }
  if (reasons.length) return no(reasons);

  const all = payoutTxs(c).flatMap((h) => facts.get(h.toLowerCase())!.transfers);
  const pay = facts.get(c.txHash!.toLowerCase())!.transfers;
  const delivered = pay.some((t) => same(t.token, local.address) && same(t.from, ctx.wallet) && same(t.to, c.recipient!) && t.value === c.buyAmount);
  if (!delivered) reasons.push(`no ${sym} transfer of exactly buyAmount from our wallet to the recorded recipient in the payout transaction`);
  const usdtOut = all.filter((t) => same(t.token, usdt.address) && same(t.from, ctx.wallet)).reduce((s, t) => s + t.value, 0n);
  if (usdtOut < c.takerPays!) reasons.push(`USD₮ leaving our wallet (${usdtOut}) is less than takerPays (${c.takerPays})`);
  if (!agent) reasons.push("ERC-8004 agent ID unknown (run register-agent.ts first)");
  else if (!agent.owner || !same(agent.owner, ctx.wallet)) reasons.push(`ERC-8004 agent ${agent.agentId} is not owned by our wallet onchain`);
  if (reasons.length) return no(reasons);

  const dec = local.expectedDecimals!; // checked above
  const rateWad = effectiveRate(c.takerPays!, c.buyAmount!, 6, dec);
  const dev = c.referenceWad && c.referenceWad > 0n ? deviationBps(rateWad, c.referenceWad) : undefined;
  const better = c.referenceWad !== undefined && rateWad >= c.referenceWad;
  const other = usdtOut - c.takerPays!;
  const codes = [...new Set(payoutTxs(c).flatMap((h) => facts.get(h.toLowerCase())!.codes ?? []))];
  const link = (h: Hex) => `[${h}](${ctx.celoscanTx(h)})`;

  const L: string[] = [];
  L.push(`# Payout for obligation #${c.obligationId}: USD₮ → ${sym} on Celo mainnet`, "");
  L.push(
    `Generated ${ctx.generatedAt} by \`scripts/gen-evidence.ts --verify-pages\`. Every transaction below was re-read from Celo mainnet at that time; figures marked *recorded* come from the agent's audit log (audit #${c.auditId}). Do not edit by hand.`,
    "",
  );
  L.push("## Transactions", "");
  L.push("| Step | Transaction | Status | Tag verified | Codes |", "|---|---|---|---|---|");
  for (const h of payoutTxs(c)) {
    const f = facts.get(h.toLowerCase())!;
    const step = c.swapTxHash && h === c.swapTxHash ? "USD₮ approve + Textile swap" : c.swapTxHash ? `${sym} transfer to the recipient` : `approve + Textile swap + ${sym} transfer`;
    L.push(`| ${step} | ${link(h)} | success | yes | ${(f.codes ?? []).map((x) => `\`${x}\``).join(" ")} |`);
  }
  L.push("", "## Amounts", "");
  L.push("| | Amount | Source |", "|---|---|---|");
  L.push(`| Delivered to the recipient | ${fromBase(c.buyAmount!, dec)} ${sym} | onchain \`Transfer\` from our wallet |`);
  L.push(`| USD₮ that left our wallet | ${fromBase(usdtOut, 6)} USD₮ | onchain \`Transfer\` events |`);
  L.push(`| of which Textile \`takerPays\` | ${fromBase(c.takerPays!, 6)} USD₮ | recorded firm quote |`);
  L.push(`| of which Textile fee (inside \`takerPays\`) | ${fromBase(c.feeAmount!, 6)} USD₮ | recorded firm quote |`);
  L.push(`| Other USD₮ out (relay fee and any other charge) | ${fromBase(other, 6)} USD₮ | onchain total − \`takerPays\` |`);
  L.push("", "## Rate", "");
  L.push(`- Execution rate (all-in, fee included): **${fmtWad(rateWad)} ${sym} per USD₮** = buyAmount ÷ takerPays.`);
  if (c.referenceWad !== undefined) {
    L.push(`- Reference bid, Textile Rates feed (\`/tickers\`) at quote time: ${fmtWad(c.referenceWad)} ${sym} per USD₮ (*recorded*; offchain, cannot be re-read later).`);
    L.push(`- Deviation from the bid: **${dev} bps**, ${better ? "at or better than" : "worse than"} the bid.`);
  } else {
    L.push(`- Reference bid: not available (${c.noReference ?? "no reference recorded"}). No deviation is shown rather than a made-up one.`);
  }
  L.push("", "## Agent", "");
  L.push(`- ERC-8004 agent ID **${agent!.agentId}**, owned onchain by the paying wallet ${ctx.wallet}: ${ctx.agentPage(agent!.agentId)}`);
  L.push("", "_The recipient's name and address are deliberately not shown here; the transfer to them is visible in the transaction above._", "");
  return { ok: true, obligationId: c.obligationId, file: `payout-${c.obligationId}.md`, markdown: L.join("\n") };
}

export function renderVerifyIndex(pages: readonly { obligationId: string; file: string }[], generatedAt: string): string {
  const L = ["# Verified payouts", "", `Generated ${generatedAt} by \`scripts/gen-evidence.ts --verify-pages\`. Only payouts proven on Celo mainnet are listed.`, ""];
  if (pages.length === 0) L.push("_No payout is proven onchain yet._");
  for (const p of pages) L.push(`- [Obligation #${p.obligationId}](${p.file})`);
  return `${L.join("\n")}\n`;
}

/** The agent ID minted by register-agent.ts: from the newest docs/evidence/<stamp>-erc8004-mainnet.json that has one. */
export function agentIdFromEvidence(files: readonly { name: string; json: unknown }[]): bigint | undefined {
  const withId = files
    .filter((f) => /-erc8004-mainnet\.json$/.test(f.name))
    .map((f) => ({ name: f.name, id: obj(f.json)["agentId"] }))
    .filter((f): f is { name: string; id: string } => typeof f.id === "string" && BASE.test(f.id) && f.id !== "0")
    .sort((a, b) => a.name.localeCompare(b.name));
  const last = withId[withId.length - 1];
  return last ? BigInt(last.id) : undefined;
}
