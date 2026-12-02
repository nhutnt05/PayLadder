// Dev seed: 2 TEST recipients (external = false) and 1 obligation. Idempotent: does nothing if any
// "TEST –" recipient exists. The addresses are placeholders with no known key: replace them with a
// team wallet before any armed run, or funds sent there are lost.
import type { PrismaClient } from "@prisma/client";
import { appendAudit } from "./audit.js";
import { TEST_NAME_PREFIX, tokenDecimals, USDT_DECIMALS } from "./domain.js";
import { getOrCreateSettings } from "./routes/settings.js";
import { toPositiveBase } from "./validation.js";

export const SEED_RECIPIENTS = [
  {
    name: `${TEST_NAME_PREFIX} Team wallet NG`,
    country: "NG",
    address: "0x1111111111111111111111111111111111111111",
    token: "cNGN",
  },
  {
    name: `${TEST_NAME_PREFIX} Team wallet BR`,
    country: "BR",
    address: "0x2222222222222222222222222222222222222222",
    token: "wBRL",
  },
] as const;

export async function seed(prisma: PrismaClient, now: Date = new Date()): Promise<{ created: boolean }> {
  await getOrCreateSettings(prisma);
  const existing = await prisma.recipient.count({ where: { name: { startsWith: TEST_NAME_PREFIX } } });
  if (existing > 0) return { created: false };

  await prisma.$transaction(async (tx) => {
    const [ng] = await Promise.all(
      SEED_RECIPIENTS.map((r) =>
        tx.recipient.create({ data: { ...r, external: false, consentToBeNamed: false, fundedByTeam: false } }),
      ),
    );
    if (!ng) throw new Error("seed: recipient not created");
    // ~1.4 USD₮ of cNGN (above the ~$1 minimum, F11), due in 3 days.
    const o = await tx.obligation.create({
      data: {
        recipientId: ng.id,
        token: "cNGN",
        amountLocal: toPositiveBase("2000", tokenDecimals("cNGN"), "amountLocal"),
        dueAt: new Date(now.getTime() + 3 * 24 * 3600 * 1000),
        kind: "INVOICE",
        memo: "TEST seed obligation",
        maxUsdt: toPositiveBase("2", USDT_DECIMALS, "maxUsdt"),
        status: "SCHEDULED",
      },
    });
    await appendAudit(tx, {
      actor: "system",
      action: "SEEDED",
      data: { recipients: SEED_RECIPIENTS.map((r) => r.name), obligationId: o.id },
    });
  });
  return { created: true };
}
