// pnpm --filter server db:seed
import { createPrisma } from "./db.js";
import { seed } from "./seed.js";

const prisma = createPrisma();
try {
  const { created } = await seed(prisma);
  console.log(created ? "Seeded 2 TEST recipients and 1 obligation." : "TEST recipients already present; nothing to do.");
} finally {
  await prisma.$disconnect();
}
