import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { findViolations, listSourceFiles, scanSource } from "./guard.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const fixtures = join(here, "fixtures");

describe("signing-client guard (PL-TAG-01)", () => {
  it("no file outside packages/chain imports createClient (Altana) or createWalletClient (viem)", () => {
    const violations = findViolations(repoRoot);
    expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
  });
});

describe("guard fixtures", () => {
  const scanFixture = (dir: string, name: string) =>
    scanSource(name, readFileSync(join(fixtures, dir, name), "utf8"));

  it.each([
    ["named-altana.ts", 1, /imports createClient from "@altananetwork\/sdk"/],
    ["aliased-viem.ts", 1, /imports createWalletClient from "viem"/],
    ["namespace-viem.tsx", 2, /uses viem\.createWalletClient/],
    ["reexport-altana.ts", 1, /re-exports createClient/],
    ["dynamic-viem.ts", 2, /loads "viem" dynamically/],
  ])("catches %s", (name, line, detail) => {
    const v = scanFixture("bad", name);
    expect(v).toHaveLength(1);
    expect(v[0]?.line).toBe(line);
    expect(v[0]?.detail).toMatch(detail);
  });

  it("every bad fixture is caught", () => {
    const files = listSourceFiles(join(fixtures, "bad"));
    expect(files.length).toBe(5);
    for (const f of files) {
      expect(scanSource(f, readFileSync(f, "utf8")), f).not.toEqual([]);
    }
  });

  it("allows reads, other SDK exports, type-only imports and same-named local helpers", () => {
    expect(scanFixture("clean", "allowed.ts")).toEqual([]);
  });

  it("catches subpath imports and ns[\"name\"] access", () => {
    expect(scanSource("a.ts", `import { createClient } from "@altananetwork/sdk/core";`)).toHaveLength(1);
    expect(scanSource("b.ts", `import v from "viem";\nv["createWalletClient"]();`)).toHaveLength(1);
  });
});

describe("repository walk", () => {
  let tmp: string | undefined;
  afterEach(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    tmp = undefined;
  });

  const write = (root: string, rel: string, text: string): void => {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
  };

  it("flags a violation in apps/ and scripts/, but not in packages/chain, node_modules or dist", () => {
    tmp = mkdtempSync(join(tmpdir(), "payladder-guard-"));
    const bad = `import { createWalletClient } from "viem";\n`;
    write(tmp, "apps/server/src/leak.ts", bad);
    write(tmp, "scripts/owner/leak.tsx", `import { createClient } from "@altananetwork/sdk";\n`);
    write(tmp, "packages/chain/src/altanaClient.ts", bad);
    write(tmp, "packages/core/node_modules/x/index.ts", bad);
    write(tmp, "packages/core/dist/index.js", bad);
    write(tmp, "packages/chainlink/src/x.ts", bad); // prefix of packages/chain, must still be scanned

    const files = findViolations(tmp).map((v) => v.file).sort();
    expect(files).toEqual([
      "apps/server/src/leak.ts",
      "packages/chainlink/src/x.ts",
      "scripts/owner/leak.tsx",
    ]);
  });
});
