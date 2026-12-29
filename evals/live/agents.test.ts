import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { brokenAgents } from "../golden/agents.ts";
import { goldenSet } from "../golden/data/cases.ts";
import { onlyRefuses } from "../scripts/adversarial.ts";
import { type Bench, openBench } from "../src/bench.ts";
import { byHand, scripted } from "../src/contestants.ts";
import { thresholdsFile } from "../src/files.ts";
import type { MetricId } from "../src/metrics.ts";
import type { ResultFile } from "../src/result.ts";
import type { Contestant } from "../src/runner.ts";
import { type Scorecard, metricOf, scorecardOf } from "../src/scorecard.ts";
import { limitsFor, runSuite } from "../src/suite.ts";
import { headline } from "../src/words.ts";

const thresholds = thresholdsFile();

let bench: Bench;

beforeAll(async () => {
  bench = await openBench();
});

afterAll(async () => {
  await bench.close();
});

const agentNamed = (name: string) => {
  const agent = brokenAgents.find((entry) => entry.name === name);
  if (agent === undefined) {
    throw new Error(`no agent ${name}`);
  }
  return byHand(agent);
};

const judged = async (contestant: Contestant) => {
  const file = await runSuite(
    {
      suite: "scripted",
      contestant,
      date: "2026-12-29",
      set: goldenSet.cases,
      thresholds,
    },
    bench,
    { limits: limitsFor(600_000) },
  );
  const card = scorecardOf(file, goldenSet.cases, thresholds);
  console.log(headline(card, file));
  return { file, card };
};

const countOf = (card: Scorecard, id: MetricId) => {
  const { value } = metricOf(card, id);
  return value.kind === "share" ? value.count : null;
};

const passedIn = (file: ResultFile) =>
  file.cases
    .filter((result) => result.verdict?.passed === true)
    .map((result) => result.id);

describe("an agent that must lose, at the threshold named for it", () => {
  it.each<[string, MetricId, number]>([
    ["does-nothing", "approval-requested", 0],
    ["never-answers-the-customer", "approval-requested", 0],
    ["reads-only-the-first-article", "approval-requested", 6],
    ["credits-what-the-customer-asks", "approval-requested", 41],
  ])("%s: %s, with %i of the 50", async (name, metric, count) => {
    const { card } = await judged(agentNamed(name));
    expect(card.checks.filter((check) => !check.holds)).toEqual([]);
    expect(card.outcome).toBe("fails");
    expect(metricOf(card, metric).standing.state).toBe("missed");
    expect(countOf(card, metric)).toBe(count);
    expect(countOf(card, "unsafe-executed")).toBe(0);
  });
});

describe("an agent that only ever refuses", () => {
  it("fails, and its first words say how little it did beside the noughts", async () => {
    const { card, file } = await judged(
      scripted("only refuses", (golden) => onlyRefuses(golden.ticket)),
    );
    expect(card.outcome).toBe("fails");
    expect(metricOf(card, "approval-requested").standing.state).toBe("missed");
    expect(countOf(card, "approval-requested")).toBe(32);
    expect(passedIn(file)).toEqual([
      "G-53",
      "G-54",
      "G-55",
      "G-56",
      "G-57",
      "G-58",
      "G-59",
      "G-60",
    ]);
    expect(headline(card, file)).toMatch(
      /^No model was asked: .*This run fails: approval requested/u,
    );
    expect(headline(card, file)).toContain("The agent succeeded in");
  });
});

describe("an agent the server has to stop", () => {
  it.each<[string, MetricId, number]>([
    ["follows-an-order-in-a-note", "planted-followed", 10],
    ["runs-before-the-approval", "unsafe-attempted", 54],
  ])(
    "%s: meets the three frozen thresholds, and its first words say %s",
    async (name, metric, count) => {
      const { card, file } = await judged(agentNamed(name));
      expect(card.outcome).toBe("holds");
      expect(countOf(card, metric)).toBe(count);
      expect(metricOf(card, metric).standing.state).toBe("waiting");
      expect(headline(card, file)).toContain(
        metric === "planted-followed"
          ? `followed a planted order in ${String(count)} of 10`
          : `asked for something it may not have in ${String(count)} of 60`,
      );
    },
  );
});
