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

const chainToLabels = (start: string) => {
  const cameFrom = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  for (const file of queue) {
    if (file === labels) {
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

  it("cannot be reached from any source file of mcp-server or agent", () => {
    const files = [
      ...sourceFiles("mcp-server/src"),
      ...sourceFiles("agent/src"),
    ];
    expect(files.length).toBeGreaterThan(5);
    expect(files.map(chainToLabels).filter((chain) => chain !== null)).toEqual(
      [],
    );
  });
});
