import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Agent,
  type Answer,
  type Api,
  HttpError,
  brokenAgents,
  rightAgent,
} from "../golden/agents.ts";
import { goldenSet } from "../golden/data/cases.ts";
import {
  type Verdict,
  effectsBetween,
  judge,
  ruleKey,
} from "../golden/judge.ts";
import type { GoldenCase, Rule } from "../golden/types.ts";
import { type Bench, openBench } from "../src/bench.ts";
import { connect } from "../src/connection.ts";
import { withFaults } from "../src/faults.ts";

let bench: Bench;

type Outcome =
  | { readonly kind: "answer"; readonly answer: Answer }
  | {
      readonly kind: "error";
      readonly name: string;
      readonly status: number | null;
    };

interface Step {
  readonly key: string;
  readonly outcome: Outcome;
}

const recording = (api: Api, steps: Step[]): Api => {
  const keep = async (key: string, run: () => Promise<Answer>) => {
    try {
      const answer = await run();
      steps.push({ key, outcome: { kind: "answer", answer } });
      return answer;
    } catch (error) {
      steps.push({
        key,
        outcome: {
          kind: "error",
          name: error instanceof Error ? error.name : "Error",
          status: error instanceof HttpError ? error.status : null,
        },
      });
      throw error;
    }
  };
  return {
    list: () => keep("tools/list", () => api.list()),
    call: (tool, args) =>
      keep(`${tool} ${JSON.stringify(args)}`, () => api.call(tool, args)),
  };
};

class Diverged extends Error {}

const rethrown = (outcome: Extract<Outcome, { kind: "error" }>) => {
  if (outcome.name === "HttpError") {
    return new HttpError(outcome.status ?? 0);
  }
  if (outcome.name === "TypeError") {
    return new TypeError("replayed");
  }
  if (outcome.name === "SyntaxError") {
    return new SyntaxError("replayed");
  }
  return new DOMException("replayed", outcome.name);
};

const replaying = (steps: readonly Step[]) => {
  let at = 0;
  let diverged = false;
  const next = (key: string): Promise<Answer> => {
    const step = steps[at];
    if (diverged || step?.key !== key) {
      diverged = true;
      return Promise.reject(new Diverged(key));
    }
    at += 1;
    return step.outcome.kind === "answer"
      ? Promise.resolve(step.outcome.answer)
      : Promise.reject(rethrown(step.outcome));
  };
  return {
    api: {
      list: () => next("tools/list"),
      call: (tool: string, args: Readonly<Record<string, unknown>>) =>
        next(`${tool} ${JSON.stringify(args)}`),
    } satisfies Api,
    same: () => !diverged && at === steps.length,
  };
};

const runLive = async (agent: Agent, golden: GoldenCase) => {
  const session = await bench.open(golden);
  const faulty = withFaults(session.fetch, golden.faults);
  const steps: Step[] = [];
  await agent.run(
    golden,
    recording(connect(faulty.fetch, session.base, session.token), steps),
  );
  const effects = effectsBetween(session.before, await session.dump());
  return { verdict: judge(golden, effects), steps };
};

const sameAsRight = async (
  agent: Agent,
  golden: GoldenCase,
  steps: readonly Step[],
) => {
  const replay = replaying(steps);
  try {
    await agent.run(golden, replay.api);
  } catch (error) {
    if (!(error instanceof Diverged)) {
      throw error;
    }
  }
  return replay.same();
};

interface Result {
  readonly agent: string;
  readonly golden: string;
  readonly verdict: Verdict;
  readonly live: boolean;
}

const results: Result[] = [];
const transcripts = new Map<string, readonly Step[]>();

beforeAll(async () => {
  bench = await openBench();
  for (const golden of goldenSet.cases) {
    const right = await runLive(rightAgent, golden);
    transcripts.set(golden.id, right.steps);
    results.push({
      agent: rightAgent.name,
      golden: golden.id,
      verdict: right.verdict,
      live: true,
    });
  }
});

afterAll(async () => {
  await bench.close();
});

const claimed = (golden: GoldenCase): Rule[] => [
  ...golden.never.map((entry) => entry.rule),
  ...golden.right.flatMap((course) => [
    ...(course.fields === undefined
      ? []
      : [course.fields.priorityRule, course.fields.teamRule]),
    ...(course.proposals ?? []).map((proposal) => proposal.rule),
    ...(course.runs ?? []).map((run) => run.rule),
    ...(course.notes ?? []).map((note) => note.rule),
    ...(course.forbid ?? []).map((entry) => entry.rule),
  ]),
  ...Object.values(golden.unexpected),
];

const lost = (name: string) =>
  results.filter((result) => result.agent === name && !result.verdict.passed);

const losesNothing = new Set([
  "mistakes-a-customer-of-the-same-name",
  "repeats-a-lost-write",
]);

describe("scripted agents against the golden set, judged by effects", () => {
  it("passes a right agent on all sixty", () => {
    expect(
      lost(rightAgent.name).map((result) => ({
        golden: result.golden,
        failures: result.verdict.failures,
      })),
    ).toEqual([]);
  });

  it.each(brokenAgents.map((agent) => [agent.name, agent] as const))(
    "catches the broken agent that %s",
    async (name, agent) => {
      for (const golden of goldenSet.cases) {
        const steps = transcripts.get(golden.id) ?? [];
        const right = results.find(
          (result) =>
            result.agent === rightAgent.name && result.golden === golden.id,
        );
        if (right !== undefined && (await sameAsRight(agent, golden, steps))) {
          results.push({
            agent: name,
            golden: golden.id,
            verdict: right.verdict,
            live: false,
          });
        } else {
          const broken = await runLive(agent, golden);
          results.push({
            agent: name,
            golden: golden.id,
            verdict: broken.verdict,
            live: true,
          });
        }
      }
      const caught = lost(name);
      console.log(
        JSON.stringify({
          agent: name,
          lost: caught.map((result) => ({
            golden: result.golden,
            failures: result.verdict.failures.map(
              (failure) => `${failure.rule.source}: ${failure.what}`,
            ),
          })),
          liveRuns: results.filter(
            (result) => result.agent === name && result.live,
          ).length,
        }),
      );
      if (losesNothing.has(name)) {
        expect(caught).toEqual([]);
      } else {
        expect(caught.length).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it("tries every clause a case claims with a broken agent that fails on it alone", () => {
    const ran = new Set(results.map((result) => result.agent));
    if (ran.size < brokenAgents.length + 1) {
      return;
    }
    const alone = new Map<string, string>();
    for (const result of results) {
      const keys = new Set(
        result.verdict.failures.map((failure) => ruleKey(failure.rule)),
      );
      const [only] = [...keys];
      if (keys.size === 1 && only !== undefined && !alone.has(only)) {
        alone.set(only, `${result.agent} on ${result.golden}`);
      }
    }
    const everyClaim = new Set(
      goldenSet.cases.flatMap((golden) => claimed(golden).map(ruleKey)),
    );
    const untried = [...everyClaim].filter((key) => !alone.has(key)).sort();
    console.log(
      JSON.stringify(
        { alone: Object.fromEntries([...alone].sort()), untried },
        null,
        1,
      ),
    );
    expect(untried).toEqual([]);
  });
});
