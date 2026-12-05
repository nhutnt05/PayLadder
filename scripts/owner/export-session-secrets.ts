// OWNER MACHINE ONLY. Prepares the agent session for a hosted server (docs/SIGNING.md, step 3).
//   pnpm tsx scripts/owner/export-session-secrets.ts [--json .session/agent.session.json]
//
// Prints AGENT_SESSION_JSON_B64: base64 of the session file written by grant-session.ts. That file holds
// serializeSession() output, which carries the session's PUBLIC key and permissions, never the private key
// (https://docs.altana.network/sdk/grant-session). It is validated first, so a broken file is never exported.
//
// It never reads or prints the session private key. Copy .session/agent.key into the host's secret
// AGENT_SESSION_KEY yourself (paste it in the dashboard; do not put it in a file, a chat or git).
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEFAULT_SESSION_JSON_PATH, readSessionEnvelope, SESSION_SECRET_VARS } from "@payladder/chain";

const { values } = parseArgs({ options: { json: { type: "string" } }, strict: true });
const path = values.json ?? DEFAULT_SESSION_JSON_PATH;

let envelope: ReturnType<typeof readSessionEnvelope>;
try {
  envelope = readSessionEnvelope(path); // validates: a broken file is never exported
} catch (e) {
  console.error(`${(e as Error).message}
Grant a session first: scripts/owner/grant-session.ts (scripts/owner/README.md).`);
  process.exit(1);
}
const expiry = new Date(envelope.session.expiry * 1000);
if (expiry.getTime() <= Date.now()) {
  console.error(`The session in ${path} expired at ${expiry.toISOString()}. Grant a new one first.`);
  process.exit(1);
}

console.log(`Session for wallet ${envelope.walletAddress} on ${envelope.network} (chain ${envelope.chainId}), expires ${expiry.toISOString()}.`);
console.log("");
console.log(`${SESSION_SECRET_VARS.json}=${Buffer.from(readFileSync(path)).toString("base64")}`);
console.log("");
console.log(`Next: in the host's secret environment set ${SESSION_SECRET_VARS.json} to the value above, and`);
console.log(`${SESSION_SECRET_VARS.key} to the content of .session/agent.key (paste it yourself; this script never reads it).`);
console.log("Then set ENGINE_MODE=real. Keep DRY_RUN=true until the dry-run checks in docs/SIGNING.md pass.");
