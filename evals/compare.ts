import { compared, whyNotComparable } from "./src/compare.ts";
import { readResult } from "./src/files.ts";

const [first, second] = process.argv.slice(2);
if (first === undefined || second === undefined) {
  throw new Error(
    "name two result files: npm run evals:compare -- a.json b.json",
  );
}
const a = readResult(first);
const b = readResult(second);
console.log(compared(a, b));
process.exitCode = whyNotComparable(a.file, b.file).length === 0 ? 0 : 2;
