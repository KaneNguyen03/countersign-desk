import type { GoldenCase } from "../golden/types.ts";
import type { Bench } from "./bench.ts";
import { hashOf } from "./canonical.ts";
import type { CaseResult, Limits, ResultFile, Suite } from "./result.ts";
import { type Contestant, type RunOptions, runCase } from "./runner.ts";
import { casesOf, totalNeurons } from "./scorecard.ts";
import type { Thresholds } from "./thresholds.ts";

export const limitsFor = (milliseconds: number): Limits => ({
  steps: "the case's own budget, provisional until entry 17",
  sameCall: 3,
  milliseconds,
});

const byId = (a: CaseResult, b: CaseResult) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export const runSuite = async (
  of: {
    readonly suite: Suite;
    readonly contestant: Contestant;
    readonly date: string;
    readonly set: readonly GoldenCase[];
    readonly thresholds: Thresholds;
    readonly backwards?: boolean;
    readonly ran?: (result: CaseResult) => void;
  },
  bench: Bench,
  options: RunOptions,
): Promise<ResultFile> => {
  const set = casesOf(of.set, of.suite);
  const cases: CaseResult[] = [];
  bench.begin();
  for (const golden of of.backwards === true ? [...set].reverse() : set) {
    const result = await runCase(golden, of.contestant, bench, options);
    cases.push(result);
    of.ran?.(result);
  }
  return {
    format: 1,
    suite: of.suite,
    contestant: of.contestant.name,
    model: of.contestant.model,
    date: of.date,
    seed: of.contestant.seed,
    temperature: of.contestant.temperature,
    neurons: totalNeurons(cases),
    golden: hashOf(set),
    thresholds: hashOf(of.thresholds),
    limits: options.limits,
    cases: cases.sort(byId),
  };
};

export const written = (file: ResultFile) =>
  `${JSON.stringify(file, null, 1)}\n`;
