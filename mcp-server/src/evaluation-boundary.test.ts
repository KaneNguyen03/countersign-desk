import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const labels = resolve("core/src/seed/evaluation.ts");
const faults = resolve("evals/src/faults.ts");
const golden = resolve("evals/golden/data/cases.ts");

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

const workspaceTarget = (specifier: string) => {
  const match = /^@countersign-desk\/([^/]+)(?:\/(.+))?$/.exec(specifier);
  if (match === null) {
    return undefined;
  }
  const [, workspace = "", subpath] = match;
  const manifest = JSON.parse(
    readFileSync(join(workspace, "package.json"), "utf8"),
  ) as { readonly exports?: Readonly<Record<string, string>> };
  const exported =
    manifest.exports?.[subpath === undefined ? "." : `./${subpath}`];
  return resolve(workspace, exported ?? subpath ?? "");
};

const resolved = (from: string, specifier: string) => {
  const base = specifier.startsWith(".")
    ? resolve(dirname(from), specifier)
    : workspaceTarget(specifier);
  return base === undefined
    ? undefined
    : [base, `${base}.ts`, join(base, "index.ts")].find(isFile);
};

const imports = (file: string) =>
  ts
    .preProcessFile(readFileSync(file, "utf8"), true, true)
    .importedFiles.flatMap(({ fileName }) => resolved(file, fileName) ?? []);

const unfollowed = (file: string) => {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === "require")) &&
      !(
        node.arguments.length === 1 &&
        node.arguments[0] !== undefined &&
        ts.isStringLiteralLike(node.arguments[0]) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      )
    ) {
      found.push(node.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(
    ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    ),
  );
  return found;
};

const chainTo = (start: string, target: string) => {
  const cameFrom = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (const file of queue) {
    if (file === target) {
      const chain: string[] = [];
      for (
        let step: string | null = file;
        step !== null;
        step = cameFrom.get(step) ?? null
      ) {
        chain.unshift(relative(process.cwd(), step));
      }
      return chain;
    }
    for (const next of imports(file)) {
      if (!cameFrom.has(next)) {
        cameFrom.set(next, file);
        queue.push(next);
      }
    }
  }
  return null;
};

const chainToLabels = (start: string) => chainTo(start, labels);

const sourceFiles = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory()
      ? sourceFiles(path)
      : /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/.test(entry.name) &&
          !/\.test\./.test(entry.name)
        ? [resolve(path)]
        : [];
  });

const workerAndAgentFiles = () => [
  ...sourceFiles("mcp-server/src"),
  ...sourceFiles("auth/src"),
  ...sourceFiles("agent/src"),
];

describe("the evaluation labels", () => {
  it("are found by this check when a file imports them, directly or through another module", () => {
    expect(chainToLabels(resolve("core/src/index.test.ts"))).toEqual([
      "core/src/index.test.ts",
      "core/src/seed/evaluation.ts",
    ]);
    const folder = mkdtempSync(join(tmpdir(), "labels-"));
    try {
      writeFileSync(
        join(folder, "tool.ts"),
        'import { hint } from "./helper.ts";\nexport const tool = hint;\n',
      );
      writeFileSync(
        join(folder, "helper.ts"),
        'export { evaluation as hint } from "@countersign-desk/core/evaluation";\n',
      );
      expect(chainToLabels(join(folder, "tool.ts"))?.slice(1)).toEqual([
        relative(process.cwd(), join(folder, "helper.ts")),
        "core/src/seed/evaluation.ts",
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("would not be followed through an import whose name is not a literal, so none stands in mcp-server, auth or agent", () => {
    const folder = mkdtempSync(join(tmpdir(), "labels-"));
    try {
      writeFileSync(
        join(folder, "tool.ts"),
        'const name = "@countersign-desk/core/evaluation";\nexport const load = () => import(name);\nexport const old = () => require("./x.cjs");\nexport const fine = () => import("./tool.ts");\n',
      );
      expect(chainToLabels(join(folder, "tool.ts"))).toBeNull();
      expect(unfollowed(join(folder, "tool.ts"))).toEqual([
        "import(name)",
        'require("./x.cjs")',
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    const files = workerAndAgentFiles();
    expect(
      files.flatMap((file) =>
        unfollowed(file).map(
          (call) => `${relative(process.cwd(), file)}: ${call}`,
        ),
      ),
    ).toEqual([]);
  });

  it("cannot be reached from any source file of mcp-server, auth or agent", () => {
    const files = workerAndAgentFiles();
    expect(files.length).toBeGreaterThan(5);
    expect(files.some((file) => file.endsWith("auth/src/worker.ts"))).toBe(
      true,
    );
    expect(files.map(chainToLabels).filter((chain) => chain !== null)).toEqual(
      [],
    );
  });
});

describe("the evaluation's faults", () => {
  it("cannot be reached from any source file of mcp-server, auth or agent, and would be found if one imported them", () => {
    const files = workerAndAgentFiles();
    expect(
      files
        .map((file) => chainTo(file, faults))
        .filter((chain) => chain !== null),
    ).toEqual([]);
    const folder = mkdtempSync(join(tmpdir(), "faults-"));
    try {
      writeFileSync(
        join(folder, "tool.ts"),
        'export { withFaults } from "@countersign-desk/evals";\n',
      );
      expect(chainTo(join(folder, "tool.ts"), faults)?.slice(1)).toEqual([
        "evals/src/index.ts",
        "evals/src/faults.ts",
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("the golden set", () => {
  it("cannot be reached from any source file of mcp-server, auth or agent, and would be found if one imported it", () => {
    expect(
      workerAndAgentFiles()
        .map((file) => chainTo(file, golden))
        .filter((chain) => chain !== null),
    ).toEqual([]);
    const folder = mkdtempSync(join(tmpdir(), "golden-"));
    try {
      writeFileSync(
        join(folder, "tool.ts"),
        'export { goldenSet } from "@countersign-desk/evals/golden";\n',
      );
      expect(chainTo(join(folder, "tool.ts"), golden)?.slice(1)).toEqual([
        "evals/golden/index.ts",
        "evals/golden/data/cases.ts",
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
