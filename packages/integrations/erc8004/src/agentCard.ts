// The PayLadder agent card: the ERC-8004 registration file stored as the identity token's URI.
// Shape: SDK 1.2.0 `Erc8004RegistrationFile` (docs.altana.network/sdk/erc8004), which matches the
// registration-v1 file on https://docs.celo.org/build/agents/8004.md (type, name, description,
// image, services, registrations).
import type { Erc8004RegistrationFile } from "@altananetwork/sdk";

export const PAYLADDER_REPO_URL = "https://github.com/nhutnt05/PayLadder";
/** Repo path of the card. Served as-is by GitHub raw once committed and pushed. */
export const AGENT_CARD_PATH = "docs/agent-card.json";

/**
 * Stable https URL of the card on GitHub raw. docs.celo.org/build/agents/8004.md: the registration file
 * may live at "any HTTPS URL, IPFS, or a data: URI".
 */
export function githubRawUrl(repoUrl = PAYLADDER_REPO_URL, branch = "main", path = AGENT_CARD_PATH): string {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)\/?$/.exec(repoUrl);
  if (!m) throw new Error(`not a github.com repo URL: ${repoUrl}`);
  return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${branch}/${path}`;
}
export const REGISTRATION_V1 = "https://eips.ethereum.org/EIPS/eip-8004#registration-v1" as const;

export const PAYLADDER_DESCRIPTION =
  "PayLadder pays people in their own local stablecoin on Celo. It converts USD₮ just in time through " +
  "Textile FX and pays the recipient in the same Altana session-key transaction, within onchain " +
  "per-token caps, a contract and method allowlist and an expiry set by the wallet owner, who can " +
  "revoke it in one transaction.";

export interface AgentCardOptions {
  name?: string;
  description?: string;
  repoUrl?: string;
  /** https URL of a logo; omitted when not given. */
  image?: string;
  /** Extra service endpoints (e.g. a public dashboard later). */
  services?: Erc8004RegistrationFile["services"];
}

/**
 * Phase-1 record: `registrations: []`, because the agentId is assigned by the mint
 * (docs.altana.network/sdk/erc8004, "Registration is two-phase").
 */
export function buildAgentCard(opts: AgentCardOptions = {}): Erc8004RegistrationFile {
  const name = (opts.name ?? "PayLadder").trim();
  const description = (opts.description ?? PAYLADDER_DESCRIPTION).trim();
  const repoUrl = opts.repoUrl ?? PAYLADDER_REPO_URL;
  if (name.length === 0 || name.length > 64) throw new Error("agent name must be 1-64 characters");
  if (description.length === 0 || description.length > 500) throw new Error("agent description must be 1-500 characters");
  for (const url of [repoUrl, ...(opts.image ? [opts.image] : []), ...(opts.services ?? []).map((s) => s.endpoint)]) {
    if (!/^https:\/\/\S+$/.test(url)) throw new Error(`agent card URLs must be https: ${url}`);
  }
  return {
    type: REGISTRATION_V1,
    name,
    description,
    ...(opts.image ? { image: opts.image } : {}),
    services: [{ name: "repository", endpoint: repoUrl }, ...(opts.services ?? [])],
    registrations: [],
  };
}
