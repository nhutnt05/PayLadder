// Evidence table for the submission (D3-C1). Pure: scripts/gen-evidence.ts fetches the audit export and
// reads docs/evidence/*.json, this turns them into rows, totals and docs/EVIDENCE.md.
// Sources of mainnet transactions:
//   payout        live PAID entries in GET /api/v1/audit/export (recipient and obligation replayed
//                 from RECIPIENT_* / OBLIGATION_* entries in the same export)
//   grant/revoke  docs/evidence/<stamp>-grant-mainnet.json / -revoke-mainnet.json (owner scripts)
//   register      docs/evidence/<stamp>-erc8004-mainnet.json (register-agent.ts)
//   attack        docs/evidence/attack-<date>.json: only attempts that reached the chain have a tx
//   session ping  docs/evidence/<stamp>-session-ping.json (session-ping.ts)
import { TOKENS, type TokenSymbol } from "@payladder/chain";
import { fromBase } from "@payladder/core";

export type Purpose = "payout" | "grant" | "revoke" | "register" | "set agent URI" | "attack" | "session ping";

export interface EvidenceRow {
  at: string;
  purpose: Purpose;
  corridor: string | null;
  recipient: string | null;
  localAmount: string | null;
  usdtCost: string | null;
  txHash: string;
  celoscan: string;
  /** null = not recorded (to be checked onchain by the CLI). */
  tagVerified: boolean | null;
  codes: string[];
  source: string;
  /** Payout bookkeeping for the totals. */
  recipientKey?: string;
  independent?: boolean;
}

export interface AttackAttempt {
  file: string;
  at: string;
  attack: string;
  expected: string;
  actual: string;
  rejectedAt: string | null;
  pass: boolean;
}

export interface AuditExport {
  exportedAt: string;
  events: { id: number; ts: string; action: string; refType: string | null; refId: string | null; data: unknown; txHash: string | null; dryRun: boolean }[];
}

export interface EvidenceFile {
  name: string;
  json: unknown;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const codesOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const tagOf = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const TX = /^0x[0-9a-fA-F]{64}$/;
const BASE = /^[0-9]+$/;

function decimalsOf(sym: string): number | null {
  return sym in TOKENS ? TOKENS[sym as TokenSymbol].expectedDecimals : null;
}

/** Recipient and obligation state replayed from the audit log (the export holds nothing else). */
function replay(events: AuditExport["events"]) {
  const recipients = new Map<string, Record<string, unknown>>();
  const obligations = new Map<string, Record<string, unknown>>();
  for (const e of events) {
    const d = obj(e.data);
    if (e.refId === null) continue;
    if (e.action === "RECIPIENT_CREATED") recipients.set(e.refId, { ...d });
    if (e.action === "RECIPIENT_UPDATED") {
      const r = recipients.get(e.refId);
      if (r) for (const [k, c] of Object.entries(obj(d["changes"]))) r[k] = obj(c)["new"];
    }
    if (e.action === "RECIPIENT_ADDRESS_CHANGED") {
      const r = recipients.get(e.refId);
      if (r) r["address"] = d["new"];
    }
    if (e.action === "OBLIGATION_CREATED") obligations.set(e.refId, { ...d });
    if (e.action === "OBLIGATION_UPDATED") {
      const o = obligations.get(e.refId);
      if (o) for (const [k, c] of Object.entries(obj(d["changes"]))) o[k] = obj(c)["new"];
    }
  }
  return { recipients, obligations };
}

export function payoutRows(exp: AuditExport, celoscanTx: (h: string) => string): EvidenceRow[] {
  const { recipients, obligations } = replay(exp.events);
  const rows: EvidenceRow[] = [];
  for (const e of exp.events) {
    if (e.action !== "PAID" || e.dryRun) continue;
    const d = obj(e.data);
    const txHash = str(d["txHash"]) ?? e.txHash ?? "";
    if (!TX.test(txHash)) continue;
    const o = e.refId ? obligations.get(e.refId) : undefined;
    const r = o ? recipients.get(String(o["recipientId"])) : undefined;
    const sym = str(d["token"]) ?? str(o?.["token"]) ?? "?";
    const dec = decimalsOf(sym);
    const buy = str(d["buyAmount"]);
    const pays = str(d["takerPays"]);
    let recipient: string | null = null;
    if (r) {
      const named = r["consentToBeNamed"] === true;
      const who = named ? `${String(r["name"])}${r["country"] ? ` (${String(r["country"])})` : ""}` : "not named (no consent)";
      recipient = r["external"] === true ? who : `${who}, team wallet`;
    }
    rows.push({
      at: e.ts,
      purpose: "payout",
      corridor: `USD₮ → ${sym}`,
      recipient,
      localAmount: buy && BASE.test(buy) && dec !== null ? `${fromBase(BigInt(buy), dec)} ${sym}` : null,
      usdtCost: pays && BASE.test(pays) ? fromBase(BigInt(pays), 6) : null,
      txHash,
      celoscan: str(d["celoscan"]) ?? celoscanTx(txHash),
      tagVerified: tagOf(d["tagVerified"]),
      codes: codesOf(d["codes"]),
      source: `audit #${e.id}`,
      ...(o ? { recipientKey: String(o["recipientId"]) } : {}),
      independent: r ? r["external"] === true && r["fundedByTeam"] === false : false,
    });
  }
  return rows;
}

export function fileRows(files: readonly EvidenceFile[], celoscanTx: (h: string) => string): { rows: EvidenceRow[]; attacks: AttackAttempt[] } {
  const rows: EvidenceRow[] = [];
  const attacks: AttackAttempt[] = [];
  const base = (purpose: Purpose, at: string, txHash: string, celoscan: string | undefined, tag: unknown, codes: unknown, source: string): EvidenceRow => ({
    at,
    purpose,
    corridor: null,
    recipient: null,
    localAmount: null,
    usdtCost: null,
    txHash,
    celoscan: celoscan ?? celoscanTx(txHash),
    tagVerified: tagOf(tag),
    codes: codesOf(codes),
    source,
  });

  for (const f of files) {
    const j = obj(f.json);
    const at = str(j["at"]) ?? "";
    const kind = str(j["kind"]);
    if ((kind === "grant" || kind === "revoke") && j["network"] === "mainnet") {
      const tx = str(j["tx"]);
      if (tx && TX.test(tx)) rows.push(base(kind, at, tx, str(j["celoscan"]), j["tagVerified"], j["codes"], f.name));
    } else if (/-erc8004-mainnet\.json$/.test(f.name)) {
      for (const [key, purpose] of [["register", "register"], ["setAgentURI", "set agent URI"]] as const) {
        const t = obj(j[key]);
        const tx = str(t["tx"]);
        if (tx && TX.test(tx)) rows.push(base(purpose, at, tx, str(t["celoscan"]), t["tagVerified"], t["codes"], f.name));
      }
    } else if (/^attack-.*\.json$/.test(f.name) && j["network"] === "mainnet") {
      for (const r of Array.isArray(j["results"]) ? j["results"] : []) {
        const a = obj(r);
        attacks.push({
          file: f.name,
          at: str(a["at"]) ?? at,
          attack: str(a["attack"]) ?? "?",
          expected: str(a["expected"]) ?? "?",
          actual: str(a["actual"]) ?? "?",
          rejectedAt: str(a["rejectedAt"]) ?? null,
          pass: a["pass"] === true,
        });
        const tx = str(obj(a["evidence"])["txHash"]);
        if (tx && TX.test(tx)) rows.push({ ...base("attack", str(a["at"]) ?? at, tx, undefined, undefined, undefined, f.name), recipient: str(a["attack"]) ?? null });
      }
    } else if (/-session-ping\.json$/.test(f.name)) {
      const tx = str(j["txHash"]);
      if (tx && TX.test(tx)) rows.push(base("session ping", at, tx, undefined, j["tagVerified"], j["codes"], f.name));
    }
  }
  return { rows, attacks };
}

/** Oldest first; the same tx from two sources appears once. */
export function mergeRows(...lists: EvidenceRow[][]): EvidenceRow[] {
  const seen = new Set<string>();
  const out: EvidenceRow[] = [];
  for (const r of lists.flat().sort((a, b) => a.at.localeCompare(b.at))) {
    const k = r.txHash.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

export function totals(rows: readonly EvidenceRow[]) {
  const payouts = rows.filter((r) => r.purpose === "payout");
  return {
    transactions: rows.length,
    conversions: payouts.length,
    independentRecipients: new Set(payouts.filter((r) => r.independent && r.recipientKey).map((r) => r.recipientKey)).size,
    corridors: [...new Set(payouts.map((r) => r.corridor).filter((c): c is string => c !== null))].sort(),
  };
}

/** Rows that block the file: not tag-verified, unless their purpose is explicitly allowed. */
export function untagged(rows: readonly EvidenceRow[], allow: ReadonlySet<Purpose>): EvidenceRow[] {
  return rows.filter((r) => r.tagVerified !== true && !allow.has(r.purpose));
}

const cell = (v: string | null) => (v === null || v === "" ? "—" : v.replace(/\|/g, "\\|"));
const shortHash = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;

export function renderMarkdown(rows: readonly EvidenceRow[], attacks: readonly AttackAttempt[], o: { generatedAt: string; exportedAt: string; allowed: ReadonlySet<Purpose> }): string {
  const t = totals(rows);
  const L: string[] = [];
  L.push("# PayLadder evidence (Celo mainnet)", "");
  L.push(`Generated ${o.generatedAt} by \`scripts/gen-evidence.ts\` from the audit log export (${o.exportedAt}) and \`docs/evidence/*.json\`. Do not edit by hand.`, "");
  L.push("## Totals", "");
  L.push(`- Mainnet transactions listed: **${t.transactions}**`);
  L.push(`- Conversions (USD₮ → local stablecoin, paid in the same transaction): **${t.conversions}**`);
  L.push(`- Independent recipients paid (external, not funded by the team): **${t.independentRecipients}**`);
  L.push(`- Corridors: **${t.corridors.length}**${t.corridors.length ? ` (${t.corridors.join(", ")})` : ""}`, "");
  L.push("## Transactions", "");
  if (rows.length === 0) {
    L.push("_No mainnet transactions yet._", "");
  } else {
    L.push("| Date (UTC) | Purpose | Corridor | Recipient | Local amount | USD₮ cost | Transaction | Tag verified | Codes |");
    L.push("|---|---|---|---|---|---|---|---|---|");
    for (const r of rows) {
      const tag = r.tagVerified === true ? "yes" : r.tagVerified === false ? "**no**" : "unknown";
      L.push(
        `| ${r.at.replace("T", " ").slice(0, 19)} | ${r.purpose} | ${cell(r.corridor)} | ${cell(r.recipient)} | ${cell(r.localAmount)} | ${cell(r.usdtCost)} | [${shortHash(r.txHash)}](${r.celoscan}) | ${tag} | ${r.codes.length ? r.codes.map((c) => `\`${c}\``).join(" ") : "—"} |`,
      );
    }
    L.push("");
  }
  const allowedHere = [...o.allowed].filter((p) => rows.some((r) => r.purpose === p && r.tagVerified !== true));
  if (allowedHere.length) {
    L.push(
      `> Not tagged, listed on purpose: ${allowedHere.join(", ")}. SDK 1.2.0 passes our attribution code only to \`execute\`, not to grant or revoke (docs/03_OPEN_QUESTIONS.md, Q-TAG-5).`,
      "",
    );
  }
  if (attacks.length) {
    L.push("## Compromised-agent demo", "");
    L.push("Each attempt used the real session key with no PayLadder checks in front of Altana (`scripts/demo-attack.ts`).", "");
    L.push("| Date (UTC) | Attack | Expected | Actual | Rejected at | As expected |");
    L.push("|---|---|---|---|---|---|");
    for (const a of attacks) {
      L.push(`| ${a.at.replace("T", " ").slice(0, 19)} | ${cell(a.attack)} | ${a.expected} | ${a.actual} | ${a.rejectedAt ?? "not rejected"} | ${a.pass ? "yes" : "**no**"} |`);
    }
    L.push("");
  }
  return `${L.join("\n")}\n`;
}
