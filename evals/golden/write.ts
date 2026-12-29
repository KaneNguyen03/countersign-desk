import { readFileSync } from "node:fs";
import ts from "typescript";
import { buildGolden, goldenPath, renderGolden } from "./build.ts";
import { checkGolden } from "./check.ts";

const set = buildGolden();
const problems = checkGolden(
  set,
  readFileSync("docs/plan.md", "utf8"),
  readFileSync("docs/golden.md", "utf8"),
);

if (problems.length > 0) {
  ts.sys.write(
    problems
      .map(({ golden, message }) => `refused: ${golden} ${message}\n`)
      .join(""),
  );
  ts.sys.write(
    `${String(problems.length)} ${problems.length === 1 ? "problem" : "problems"}; nothing was written\n`,
  );
  ts.sys.exit(1);
} else {
  const text = renderGolden(set);
  ts.sys.writeFile(goldenPath, text);
  ts.sys.write(
    `${ts.sys.createSHA256Hash?.(text) ?? "no hash"}  ${goldenPath}\n`,
  );
}
