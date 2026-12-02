import { defineConfig } from "vitest/config";

// Root Vitest config: every workspace package is a project (each has its own vitest.config.ts),
// so `pnpm vitest run` at the root runs all tests together. `pnpm test` runs them per package.
export default defineConfig({
  test: {
    projects: [
      "apps/*/vitest.config.ts",
      "packages/*/vitest.config.ts",
      "packages/integrations/*/vitest.config.ts",
      "scripts/vitest.config.ts",
    ],
  },
});
