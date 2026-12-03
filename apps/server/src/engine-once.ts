// One engine pass with the real dependencies, then exit: reconcile EXECUTING rows, then one tick.
//   pnpm --filter @payladder/server engine:once
// Honours DRY_RUN / MAINNET_ARMED from the repo-root .env: with DRY_RUN=true an executable payout
// ends SKIPPED_DRY_RUN (firm quote requested, batch simulated, quote released, nothing sent).
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadSafetyFlags, SessionLoadError } from "@payladder/chain";
import { createPrisma } from "./db.js";
import { createEngineFromEnv } from "./engine/wire.js";
import { Scheduler } from "./engine/scheduler.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const rootEnv = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const flags = loadSafetyFlags();
console.log(`DRY_RUN=${flags.DRY_RUN} MAINNET_ARMED=${flags.MAINNET_ARMED} -> ${!flags.DRY_RUN && flags.MAINNET_ARMED ? "ARMED: payouts broadcast" : "dry run"}`);
const prisma = createPrisma();
try {
  const engine = createEngineFromEnv({ prisma, baseDir: repoRoot, log: (m) => console.log(m) });
  console.log(`Wallet ${engine.wallet.address}`);
  const scheduler = new Scheduler(engine, prisma, { log: (m) => console.log(m) });
  const report = await scheduler.tick();
  console.log(JSON.stringify(report, null, 2));
} catch (e) {
  if (!(e instanceof SessionLoadError)) throw e;
  console.error(`No agent session: ${e.message}
Grant one on the owner machine: pnpm tsx scripts/owner/grant-session.ts --network mainnet`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
