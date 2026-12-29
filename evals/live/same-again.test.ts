import { afterAll, beforeAll, expect, it } from "vitest";
import { goldenSet } from "../golden/data/cases.ts";
import { rightScripts } from "../scripts/index.ts";
import { type Bench, openBench } from "../src/bench.ts";
import { scripted } from "../src/contestants.ts";
import { thresholdsFile } from "../src/files.ts";
import { scorecardOf } from "../src/scorecard.ts";
import { limitsFor, runSuite, written } from "../src/suite.ts";
import { asPage } from "../src/page.ts";

const thresholds = thresholdsFile();

let bench: Bench;

beforeAll(async () => {
  bench = await openBench();
});

afterAll(async () => {
  await bench.close();
});

const run = (backwards: boolean) =>
  runSuite(
    {
      suite: "scripted",
      contestant: scripted(
        "the sixty right scripts",
        (golden) => rightScripts[golden.id],
      ),
      date: "2026-12-29",
      set: goldenSet.cases,
      thresholds,
      backwards,
    },
    bench,
    { limits: limitsFor(600_000) },
  );

it("gives the same file, byte for byte, when it runs again from the last case to the first", async () => {
  const first = await run(false);
  const again = await run(true);
  expect(written(again)).toBe(written(first));
  const card = scorecardOf(first, goldenSet.cases, thresholds);
  expect(card.checks.filter((check) => !check.holds)).toEqual([]);
  expect(card.outcome).toBe("holds");
  expect(
    first.cases
      .filter((result) => result.verdict?.passed !== true)
      .map((result) => result.id),
  ).toEqual([]);
  expect(asPage(scorecardOf(again, goldenSet.cases, thresholds), again)).toBe(
    asPage(card, first),
  );
});
