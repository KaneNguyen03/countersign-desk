import ts from "typescript";
import { buildSeed, publicFigureKeys, render } from "./assemble.ts";
import { readSeedInput } from "./inputs.ts";
import { validateSeed } from "./validate.ts";

const sha256 = (text: string) => {
  if (ts.sys.createSHA256Hash === undefined) {
    throw new Error("This runtime cannot hash; run npm run seed with Node");
  }
  return ts.sys.createSHA256Hash(text);
};

const input = readSeedInput();
const seed = buildSeed(input);
const problems = validateSeed({
  ...seed,
  publicFigures: publicFigureKeys(input.publicFigureLists),
});

if (problems.length > 0) {
  ts.sys.write(
    problems
      .map(({ validator, message }) => `refused by ${validator}: ${message}\n`)
      .join(""),
  );
  ts.sys.write(
    `${String(problems.length)} ${problems.length === 1 ? "problem" : "problems"}; nothing was written\n`,
  );
  ts.sys.exit(1);
} else {
  const files = render(seed);
  for (const file of files) {
    ts.sys.writeFile(file.path, file.text);
    ts.sys.write(`${sha256(file.text)}  ${file.path}\n`);
  }
  ts.sys.write(
    `${sha256(files.map((file) => file.text).join(""))}  seed hash (both files)\n`,
  );
}
