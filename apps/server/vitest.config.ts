import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "server",
    // test/helpers.ts applies the migrations with node:sqlite (Node >= 22.13, no flag), which prints
    // an ExperimentalWarning per worker. Silence only that category.
    execArgv: ["--disable-warning=ExperimentalWarning"],
  },
});
