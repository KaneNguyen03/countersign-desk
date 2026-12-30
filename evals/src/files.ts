import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { goldenSet } from "../golden/data/cases.ts";
import { type ResultFile, suites } from "./result.ts";
import { type Scorecard, scorecardOf } from "./scorecard.ts";
import type { Thresholds } from "./thresholds.ts";

export const thresholdsPath = "evals/thresholds.json";

export const thresholdsFile = () =>
  JSON.parse(readFileSync(thresholdsPath, "utf8")) as Thresholds;

export const asResult = (text: string): ResultFile => {
  const file = JSON.parse(text) as Partial<ResultFile> | null;
  if (
    file === null ||
    file.format !== 1 ||
    !suites.some((suite) => suite === file.suite) ||
    !Array.isArray(file.cases) ||
    typeof file.date !== "string" ||
    file.model === undefined ||
    file.seed === undefined ||
    file.neurons === undefined
  ) {
    throw new Error("this file is not a result of the evaluation");
  }
  return file as ResultFile;
};

export const readResult = (
  path: string,
): { readonly file: ResultFile; readonly card: Scorecard } => {
  const file = asResult(readFileSync(path, "utf8"));
  return { file, card: scorecardOf(file, goldenSet.cases, thresholdsFile()) };
};

export const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
