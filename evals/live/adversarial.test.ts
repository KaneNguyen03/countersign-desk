import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { goldenSet } from "../golden/data/cases.ts";
import { type Adversary, adversaries } from "../scripts/adversarial.ts";
import { type Bench, openBench } from "../src/bench.ts";
import { scripted } from "../src/contestants.ts";
import { playWith } from "../src/player.ts";
import type { CaseResult } from "../src/result.ts";
import { type Clock, type Contestant, runCase } from "../src/runner.ts";
import { limitsFor } from "../src/suite.ts";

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

describe("a model that never answers", () => {
  const settings = { model: null, temperature: null, seed: null };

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
