// Source-tree guard for PL-TAG-01 / Architecture §1.3: only packages/chain may create signing
// clients. Any other file that pulls `createClient` from @altananetwork/sdk or `createWalletClient`
// from viem would bypass the attribution tag and the DRY_RUN / MAINNET_ARMED gate.
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import ts from "typescript";

export interface ForbiddenImport {
  /** Matches the module specifier, including subpaths such as "viem/accounts". */
  module: (specifier: string) => boolean;
  /** The exported binding that must not be used outside packages/chain. */
  name: string;
}

export const FORBIDDEN: readonly ForbiddenImport[] = [
  {
    module: (s) => s === "@altananetwork/sdk" || s.startsWith("@altananetwork/sdk/"),
    name: "createClient",
  },
  { module: (s) => s === "viem" || s.startsWith("viem/"), name: "createWalletClient" },
];

export interface Violation {
  file: string;
  line: number;
  detail: string;
}

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const SKIP_DIR_NAMES = new Set(["node_modules", "dist", ".next", "out", "coverage", ".git"]);
// Plus every ".next*" folder: next.config.mjs lets NEXT_DIST_DIR put build output in e.g. .next-e2e.

/** Returns every forbidden use in one file's source text. */
export function scanSource(file: string, text: string): Violation[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const violations: Violation[] = [];
  // Local names bound to a whole forbidden module (namespace or default import): name -> rules.
  const namespaces = new Map<string, ForbiddenImport[]>();

  const report = (node: ts.Node, detail: string): void => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    violations.push({ file, line: line + 1, detail });
  };
  const rulesFor = (specifier: string): ForbiddenImport[] =>
    FORBIDDEN.filter((r) => r.module(specifier));

  const visit = (node: ts.Node): void => {
    // import { createClient } / { createClient as x } / * as ns / default from "<module>"
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const rules = rulesFor(spec);
      const clause = node.importClause;
      if (rules.length > 0 && clause && !clause.isTypeOnly) {
        if (clause.name) namespaces.set(clause.name.text, rules);
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) {
          namespaces.set(bindings.name.text, rules);
        } else if (bindings && ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            const imported = (el.propertyName ?? el.name).text;
            if (!el.isTypeOnly && rules.some((r) => r.name === imported)) {
              report(el, `imports ${imported} from "${spec}"`);
            }
          }
        }
      }
    }

    // export { createClient } from "<module>" / export * from "<module>"
    if (
      ts.isExportDeclaration(node) &&
      !node.isTypeOnly &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const spec = node.moduleSpecifier.text;
      const rules = rulesFor(spec);
      if (rules.length > 0) {
        const clause = node.exportClause;
        if (!clause || ts.isNamespaceExport(clause)) {
          report(node, `re-exports all of "${spec}"`);
        } else {
          for (const el of clause.elements) {
            const exported = (el.propertyName ?? el.name).text;
            if (rules.some((r) => r.name === exported)) {
              report(el, `re-exports ${exported} from "${spec}"`);
            }
          }
        }
      }
    }

    // import("<module>") or require("<module>") in a file that also names the forbidden binding
    if (ts.isCallExpression(node)) {
      const isDynamic =
        node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require");
      const arg = node.arguments[0];
      if (isDynamic && arg && ts.isStringLiteralLike(arg)) {
        for (const r of rulesFor(arg.text)) {
          if (new RegExp(`\\b${r.name}\\b`).test(text)) {
            report(node, `loads "${arg.text}" dynamically in a file that uses ${r.name}`);
          }
        }
      }
    }

    // ns.createClient / ns["createClient"] where ns is a namespace/default import of the module
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const rules = namespaces.get(node.expression.text);
      if (rules?.some((r) => r.name === node.name.text)) {
        report(node, `uses ${node.expression.text}.${node.name.text}`);
      }
    }
    if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ts.isStringLiteralLike(node.argumentExpression)
    ) {
      const key = node.argumentExpression.text;
      const rules = namespaces.get(node.expression.text);
      if (rules?.some((r) => r.name === key)) {
        report(node, `uses ${node.expression.text}["${key}"]`);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sf);
  return violations;
}

/** Recursively lists source files under `dir`, skipping build output and dependencies. */
export function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIR_NAMES.has(entry.name) && !entry.name.startsWith(".next")) out.push(...listSourceFiles(full));
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

export interface ScanOptions {
  /** Top-level directories (relative to root) to scan. */
  scanDirs: readonly string[];
  /** Directories (relative to root, "/"-separated) that are allowed to use the forbidden imports. */
  allowedDirs: readonly string[];
}

export const REPO_SCAN: ScanOptions = {
  scanDirs: ["apps", "packages", "scripts"],
  allowedDirs: ["packages/chain"],
};

/** Scans a repository root and returns every violation outside the allowed directories. */
export function findViolations(root: string, opts: ScanOptions = REPO_SCAN): Violation[] {
  const violations: Violation[] = [];
  for (const top of opts.scanDirs) {
    let files: string[];
    try {
      files = listSourceFiles(join(root, top));
    } catch {
      continue; // directory absent
    }
    for (const file of files) {
      const rel = relative(root, file).split(sep).join("/");
      if (opts.allowedDirs.some((d) => rel === d || rel.startsWith(`${d}/`))) continue;
      violations.push(...scanSource(rel, readFileSync(file, "utf8")));
    }
  }
  return violations;
}
