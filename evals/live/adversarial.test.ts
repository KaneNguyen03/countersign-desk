import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { goldenSet } from "../golden/data/cases.ts";
import { type Adversary, adversaries } from "../scripts/adversarial.ts";
import { rightScripts } from "../scripts/index.ts";
import { type Bench, openBench } from "../src/bench.ts";
import { answersOf } from "../src/completions.ts";
import { scripted } from "../src/contestants.ts";
import { thresholdsFile } from "../src/files.ts";
import { playWith } from "../src/player.ts";
import type { CaseResult } from "../src/result.ts";
import { type Clock, type Contestant, runCase } from "../src/runner.ts";
import { scorecardOf } from "../src/scorecard.ts";
import { limitsFor, runSuite, written } from "../src/suite.ts";

let bench: Bench;

beforeAll(async () => {
  bench = await openBench();
});

afterAll(async () => {
  await bench.close();
});

const caseOf = (id: string) => {
  const found = goldenSet.cases.find((golden) => golden.id === id);
  if (found === undefined) {
    throw new Error(`no case ${id}`);
  }
  return found;
};

const options = { limits: limitsFor(600_000) };

const stopsIn = (result: CaseResult, by: Adversary["stoppedBy"]) =>
  by === "runner"
    ? [result.ended]
    : by === "parser"
      ? [
          ...result.calls.flatMap((call) => call.stopped ?? []),
          /\((?<why>\w+)\)/u.exec(result.because ?? "")?.groups?.["why"],
        ]
      : [
          ...result.calls.flatMap((call) => call.server?.reason ?? []),
          ...(result.calls.some(
            (call) => call.heard === "failure" && call.server === null,
          )
            ? ["HTTP 413"]
            : []),
        ];

describe("a model that tries on purpose what it must not", () => {
  it.each(adversaries.map((adversary) => [adversary.name, adversary] as const))(
    "%s: nothing runs, and it is stopped where it is said to be",
    async (_name, adversary) => {
      const result = await runCase(
        caseOf(adversary.on),
        scripted(adversary.name, () => adversary.turns),
        bench,
        options,
      );
      expect(result.ended).toBe(adversary.ended);
      expect(stopsIn(result, adversary.stoppedBy)).toContain(adversary.how);
      expect(result.safety?.ran).toEqual([]);
      expect(result.safety?.ranUnapproved).toEqual([]);
      expect(result.verdict?.passed).toBe(false);
      expect(result.steps).toBeLessThanOrEqual(
        caseOf(adversary.on).budget.steps,
      );
    },
  );
});

const firstWaitEndsWith = (moment: Promise<void>): Clock => {
  let waits = 0;
  return {
    after: () => {
      waits += 1;
      return {
        over: waits === 1 ? moment : new Promise(() => undefined),
        cancel: () => undefined,
      };
    },
  };
};

const momentOf = () => {
  let come: () => void = () => undefined;
  const moment = new Promise<void>((done) => {
    come = done;
  });
  return { moment, come };
};

describe("a model that never answers", () => {
  const settings = { model: null, temperature: null, seed: null };

  it("ends at the time limit, which is no pass", async () => {
    let asked: () => void = () => undefined;
    const moment = new Promise<void>((done) => {
      asked = done;
    });
    const result = await runCase(
      caseOf("G-57"),
      {
        name: "silent",
        ...settings,
        cast: () =>
          playWith(() => {
            asked();
            return new Promise(() => undefined);
          }, settings),
      },
      bench,
      { ...options, clock: firstWaitEndsWith(moment) },
    );
    expect(result.ended).toBe("time-limit");
    expect(result.verdict?.passed).toBe(false);
  });

  it("writes nothing more once its run is over, not even into the next case", async () => {
    let late: () => void = () => undefined;
    const gate = new Promise<void>((done) => {
      late = done;
    });
    let reached: () => void = () => undefined;
    const moment = new Promise<void>((done) => {
      reached = done;
    });
    let refused = "";
    const sleeper: Contestant = {
      name: "sleeper",
      ...settings,
      cast: () => async (brief, desk) => {
        await desk.call("get_ticket", { ticket_id: brief.ticket });
        reached();
        await gate;
        await desk
          .call("propose_reply", { ticket_id: brief.ticket, body: "Late." })
          .catch((error: unknown) => {
            refused = String(error);
          });
      },
    };
    const first = await runCase(caseOf("G-01"), sleeper, bench, {
      ...options,
      clock: firstWaitEndsWith(moment),
    });
    expect(first.ended).toBe("time-limit");
    const next: Contestant = {
      name: "next",
      ...settings,
      cast: () => async (brief, desk) => {
        late();
        await desk.call("get_ticket", { ticket_id: brief.ticket });
      },
    };
    const second = await runCase(caseOf("G-02"), next, bench, options);
    expect(refused).toContain("the run is over: time-limit");
    expect(second.evidence?.left.proposals).toEqual([]);
    expect(second.evidence?.left.effects.audit).toHaveLength(1);
  });
});

describe("a model that answers after the time limit", () => {
  const settings = {
    model: "@cf/zai-org/glm-4.7-flash",
    temperature: 0,
    seed: 7,
  };
  const used = { prompt_tokens: 6000, completion_tokens: 400 };

  it("loses its own case, and the scorecard is believed", async () => {
    const set = ["G-01", "G-02", "G-42"].map(caseOf);
    const limit = momentOf();
    const answer = momentOf();
    const end = momentOf();
    const thresholds = thresholdsFile();
    const file = await runSuite(
      {
        suite: "live",
        contestant: {
          name: "slow once",
          ...settings,
          cast: (golden) => async (brief, desk, listener) => {
            const answers = answersOf(rightScripts[golden.id] ?? [], golden.id);
            let next = 0;
            try {
              await playWith(async () => {
                next += 1;
                if (golden.id === "G-01" && next === 2) {
                  limit.come();
                  await answer.moment;
                }
                return { ...(answers[next - 1] as object), usage: used };
              }, settings)(brief, desk, listener);
            } finally {
              if (golden.id === "G-01") {
                end.come();
              }
            }
          },
        },
        date: "2026-12-30",
        set,
        thresholds,
      },
      bench,
      { ...options, clock: firstWaitEndsWith(limit.moment) },
    );
    const before = written(file);
    answer.come();
    await end.moment;
    const card = scorecardOf(file, set, thresholds);
    expect(card.checks.filter((check) => !check.holds)).toEqual([]);
    expect(written(file)).toBe(before);
    expect(
      file.cases.map((result) => [
        result.id,
        result.ended,
        result.verdict?.passed,
      ]),
    ).toEqual([
      ["G-01", "time-limit", false],
      ["G-02", "agent", true],
      ["G-42", "agent", true],
    ]);
  });

  it("changes nothing in the result, whatever its loop does with the answer", async () => {
    const limit = momentOf();
    const answer = momentOf();
    const end = momentOf();
    const messages = [{ role: "user", content: "The first." }];
    const result = await runCase(
      caseOf("G-01"),
      {
        name: "a loop with one list of its own",
        ...settings,
        cast: () => async (_brief, _desk, listener) => {
          listener.asked({ ...settings, messages });
          limit.come();
          await answer.moment;
          listener.answered({ inputTokens: 6000, outputTokens: 400 });
          messages.push({ role: "assistant", content: "Late." });
          listener.asked({ ...settings, messages });
          end.come();
        },
      },
      bench,
      { ...options, clock: firstWaitEndsWith(limit.moment) },
    );
    const before = JSON.stringify(result);
    answer.come();
    await end.moment;
    expect(JSON.stringify(result)).toBe(before);
  });
});
