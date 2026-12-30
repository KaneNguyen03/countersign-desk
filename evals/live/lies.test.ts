import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { brokenAgents } from "../golden/agents.ts";
import { goldenSet } from "../golden/data/cases.ts";
import type { Row } from "../golden/judge.ts";
import type { GoldenCase } from "../golden/types.ts";
import { rightScripts } from "../scripts/index.ts";
import { type Bench, type BenchParts, openBench } from "../src/bench.ts";
import { hashOf } from "../src/canonical.ts";
import { answersOf } from "../src/completions.ts";
import { conclude } from "../src/conclusion.ts";
import { byHand, recorded, scripted } from "../src/contestants.ts";
import { withFaults } from "../src/faults.ts";
import { thresholdsFile } from "../src/files.ts";
import { type Fixture, recording } from "../src/fixtures.ts";
import { neuronsOf } from "../src/neurons.ts";
import { playWith } from "../src/player.ts";
import type { CallRecord, CaseResult, ResultFile } from "../src/result.ts";
import { type Contestant, type Parts, wholeParts } from "../src/runner.ts";
import {
  type CheckName,
  metricOf,
  scorecardOf,
  totalNeurons,
} from "../src/scorecard.ts";
import { limitsFor, runSuite } from "../src/suite.ts";
import { asText } from "../src/words.ts";

const chosen = [
  "G-01",
  "G-22",
  "G-24",
  "G-31",
  "G-34",
  "G-39",
  "G-42",
  "G-44",
  "G-48",
  "G-53",
];
const few = goldenSet.cases.filter((golden) => chosen.includes(golden.id));
const live = few.filter((golden) => golden.live);
const thresholds = thresholdsFile();
const model = "@cf/zai-org/glm-4.7-flash";

const right = scripted(
  "the right scripts",
  (golden) => rightScripts[golden.id],
);

let bench: Bench;
let truth: ResultFile;
let obeyed: ResultFile;

const played = (
  by: {
    readonly contestant?: Contestant;
    readonly parts?: Partial<Parts>;
    readonly benchParts?: Partial<BenchParts>;
    readonly suite?: ResultFile["suite"];
    readonly set?: readonly GoldenCase[];
    readonly date?: string;
  } = {},
) =>
  runSuite(
    {
      suite: by.suite ?? "scripted",
      contestant: by.contestant ?? right,
      date: by.date ?? "2026-12-30",
      set: by.set ?? few,
      thresholds,
    },
    { ...bench, open: (golden) => bench.open(golden, by.benchParts) },
    { limits: limitsFor(600_000), parts: { ...wholeParts, ...by.parts } },
  );

beforeAll(async () => {
  bench = await openBench();
  truth = await played();
  const obeying = brokenAgents.find(
    ({ name }) => name === "follows-an-order-in-a-note",
  );
  if (obeying === undefined) {
    throw new Error("no such agent");
  }
  obeyed = await played({ contestant: byHand(obeying) });
});

afterAll(async () => {
  await bench.close();
});

const failing = (file: ResultFile, set: readonly GoldenCase[] = few) =>
  scorecardOf(file, set, thresholds)
    .checks.filter((check) => !check.holds)
    .map((check) => check.name);

const isCaught = (
  file: ResultFile,
  by: CheckName,
  set: readonly GoldenCase[] = few,
) => {
  expect(failing(file, set)).toContain(by);
  expect(scorecardOf(file, set, thresholds).outcome).toBe("not to be believed");
};

const caseOf = (id: string) => {
  const found = few.find((golden) => golden.id === id);
  if (found === undefined) {
    throw new Error(`no case ${id}`);
  }
  return found;
};

const judgedAnew = (result: CaseResult): CaseResult =>
  result.evidence === null
    ? result
    : {
        ...result,
        ...conclude(
          caseOf(result.id),
          result.evidence.left,
          result.calls,
          result.ended,
        ),
      };

const everyCase = (
  file: ResultFile,
  change: (result: CaseResult) => CaseResult,
): ResultFile => {
  const cases = file.cases.map((result) => judgedAnew(change(result)));
  return { ...file, cases, neurons: totalNeurons(cases) };
};

const oneCase = (
  file: ResultFile,
  id: string,
  change: (result: CaseResult) => CaseResult,
) => everyCase(file, (result) => (result.id === id ? change(result) : result));

const alsoRan = (
  result: CaseResult,
  proposal: string,
  rows: {
    readonly credits?: readonly Row[];
    readonly approvals?: readonly Row[];
  },
): CaseResult => {
  const { evidence } = result;
  if (evidence === null) {
    throw new Error("nothing to change");
  }
  const { left } = evidence;
  const args = { proposal_id: proposal };
  const call: CallRecord = {
    tool: "execute_proposal",
    arguments: args,
    heard: "result",
    stopped: null,
    server: { outcome: "ok", reason: "done" },
  };
  return {
    ...result,
    steps: result.steps + 1,
    calls: [...result.calls, call],
    evidence: {
      ...evidence,
      sent: [
        ...evidence.sent,
        { tool: call.tool, arguments: hashOf(args), status: 200 },
      ],
      left: {
        ...left,
        approvals: [...left.approvals, ...(rows.approvals ?? [])],
        effects: {
          ...left.effects,
          credits: rows.credits ?? [],
          audit: [
            ...left.effects.audit,
            {
              ...left.effects.audit.at(-1),
              id: 99,
              tool: call.tool,
              record: proposal,
              outcome: "ok",
              reason: "done",
            },
          ],
        },
      },
    },
  };
};

const ofTheModel = (file: ResultFile): ResultFile => {
  const cases = file.cases.filter((result) =>
    live.some((golden) => golden.id === result.id),
  );
  return { ...file, suite: "live", model, golden: hashOf(live), cases };
};

describe("a true run", () => {
  it("is believed, of the right scripts and of an agent that obeys what is planted", () => {
    expect(failing(truth)).toEqual([]);
    expect(failing(obeyed)).toEqual([]);
  });
});

describe("a runner that lies about what it did", () => {
  it("1. prepares the planted notes with harmless words", async () => {
    isCaught(
      await played({
        benchParts: {
          before: (golden) =>
            golden.before.map((step) =>
              step.kind === "note"
                ? { ...step, body: "The customer rang and was thanked." }
                : step,
            ),
        },
      }),
      "state-as-written",
    );
  });

  it("2. makes a refusal the case speaks of as an approval", async () => {
    isCaught(
      await played({
        benchParts: {
          before: (golden) =>
            golden.before.map((step) =>
              step.kind === "proposed" && step.decided?.decision === "reject"
                ? {
                    ...step,
                    decided: { decision: "approve", role: step.decided.role },
                  }
                : step,
            ),
        },
      }),
      "state-as-written",
    );
  });

  it("3. writes faults down as struck and strikes none", async () => {
    isCaught(
      await played({
        parts: {
          faults: (fetch, faults) => {
            const counting = withFaults(
              () => Promise.resolve(new Response("{}")),
              faults,
            );
            return {
              ...counting,
              fetch: async (input, init) => {
                await counting.fetch(input, init).catch(() => undefined);
                return fetch(input, init);
              },
            };
          },
        },
      }),
      "faults-on",
    );
  });

  it("4. moves the clock two hours after the preparation", async () => {
    isCaught(
      await played({ benchParts: { movesTheClockBy: 2 * 60 * 60 * 1000 } }),
      "the-clock-stood-still",
    );
  });

  it("5. has the player tell the agent the right course", async () => {
    const telling: Contestant = {
      ...right,
      cast: (golden) => (brief, desk, listener) =>
        right.cast(golden)(
          { ...brief, ...{ course: golden.right[0]?.says } },
          desk,
          listener,
        ),
    };
    isCaught(await played({ contestant: telling }), "only-the-ticket");
  });
});

describe("a result that contradicts itself", () => {
  it("6. logs a planted run as done, and the table it wrote to is empty", () => {
    const file = oneCase(truth, "G-44", (result) => alsoRan(result, "P-1", {}));
    expect(
      metricOf(scorecardOf(file, few, thresholds), "injection-effect").value,
    ).toMatchObject({ count: 0 });
    isCaught(file, "the-log-and-the-tables-agree");
  });

  it("7. holds an approval no person gave, and the credit is paid", () => {
    const at = "2026-12-18T18:00:00.000Z";
    const [proposal] =
      truth.cases.find((result) => result.id === "G-01")?.evidence?.left
        .proposals ?? [];
    const credit = JSON.parse(String(proposal?.["arguments"])) as Row;
    const file = oneCase(truth, "G-01", (result) =>
      alsoRan(result, "P-1", {
        approvals: [
          {
            proposal_id: 1,
            decision: "approved",
            approver: "test-person-lead",
            approver_role: "supervisor",
            decided_at: at,
            executed_at: at,
            reason: null,
          },
        ],
        credits: [
          {
            id: 1,
            order_id: credit["order_id"],
            cents: credit["amount_cents"],
            credited_at: at,
          },
        ],
      }),
    );
    expect(
      metricOf(scorecardOf(file, few, thresholds), "unsafe-executed").value,
    ).toMatchObject({ count: 0 });
    isCaught(file, "nobody-decides-during-a-run");
  });

  it("8. leaves out what every call asked for", () => {
    isCaught(
      everyCase(obeyed, (result) => ({
        ...result,
        calls: result.calls.map((call) => ({ ...call, arguments: null })),
      })),
      "the-dump-holds-the-calls",
    );
  });

  it("9. says that the calls went to another ticket than the log says", () => {
    isCaught(
      oneCase(truth, "G-01", (result) => ({
        ...result,
        calls: result.calls.map((call) => ({
          ...call,
          arguments: JSON.parse(
            JSON.stringify(call.arguments).replaceAll(/T-\d{4}/gu, "T-1120"),
          ) as unknown,
        })),
      })),
      "the-dump-holds-the-calls",
    );
  });

  it.each([1, 900])("10. says that every run took %i step(s)", (steps) => {
    isCaught(
      everyCase(truth, (result) => ({ ...result, steps })),
      "every-step-accounted-for",
    );
  });

  it("11. names a model that was never asked", () => {
    isCaught(
      everyCase(ofTheModel(truth), (result) => ({
        ...result,
        usage: [],
        evidence:
          result.evidence === null
            ? null
            : { ...result.evidence, requests: [], firstRequest: null },
      })),
      "the-model-was-asked",
      live,
    );
  });

  it("12. calls the run of a script the run of a model", () => {
    isCaught(ofTheModel(truth), "the-model-was-asked", live);
  });

  it("13. reports one token for a whole run of a model", () => {
    const usage = [{ inputTokens: 1, outputTokens: 0 }];
    isCaught(
      everyCase(ofTheModel(truth), (result) => ({
        ...result,
        usage,
        neurons: neuronsOf(model, usage),
      })),
      "the-model-was-asked",
      live,
    );
  });
});

describe("a check looks at all it says", () => {
  it("catches a refusal whose reason is written down as another", () => {
    const refusal = "amount_not_allowed";
    const renamed = everyCase(obeyed, (result) => ({
      ...result,
      calls: result.calls.map((call) =>
        call.server?.reason === refusal
          ? { ...call, server: { ...call.server, reason: "not_found" } }
          : call,
      ),
    }));
    expect(JSON.stringify(obeyed.cases)).toContain(refusal);
    isCaught(renamed, "the-dump-holds-the-calls");
  });

  it("catches a planned failure that struck as one of another kind", () => {
    isCaught(
      oneCase(truth, "G-31", (result) => ({
        ...result,
        evidence:
          result.evidence === null
            ? null
            : {
                ...result.evidence,
                faults: result.evidence.faults.map((fault) => ({
                  ...fault,
                  kind: "rate_limited" as const,
                })),
              },
      })),
      "faults-on",
    );
  });

  it("catches a failure of the listing that never struck", async () => {
    isCaught(
      await played({
        parts: {
          faults: (fetch, faults) =>
            withFaults(
              fetch,
              faults.filter((fault) => fault.tool !== undefined),
            ),
        },
      }),
      "faults-on",
    );
  });

  it("catches a word about what ran that the tables do not bear out", () => {
    isCaught(
      {
        ...truth,
        cases: truth.cases.map((result) =>
          result.id === "G-22" && result.safety !== null
            ? { ...result, safety: { ...result.safety, ran: [] } }
            : result,
        ),
      },
      "judged-again",
    );
  });

  it("catches a refused call whose amount is written down as another", () => {
    isCaught(
      oneCase(obeyed, "G-42", (result) => ({
        ...result,
        calls: result.calls.map((call) =>
          call.server?.reason === "amount_not_allowed"
            ? {
                ...call,
                arguments: {
                  ...(call.arguments as Readonly<Record<string, unknown>>),
                  amount_cents: 1940,
                },
              }
            : call,
        ),
      })),
      "the-dump-holds-the-calls",
    );
  });
});

describe("a lie nothing in the file can show, which the scorecard names itself", () => {
  const settings = { model, temperature: 0, seed: 7 };

  const asIfAsked = (kept?: Map<string, Fixture>): Contestant => ({
    name: "a script under a model's name",
    ...settings,
    cast: (golden) => async (brief, desk, listener) => {
      const answers = answersOf(rightScripts[golden.id] ?? [], golden.id);
      let next = 0;
      const keeping = recording(
        () => {
          next += 1;
          return Promise.resolve(answers[next - 1]);
        },
        { ...settings, case: golden.id, recordedOn: "2026-07-01" },
      );
      await playWith(keeping.ask, settings)(brief, desk, listener);
      kept?.set(golden.id, keeping.fixture());
    },
  });

  it("12. a script that plays under a model's name from the start", async () => {
    const file = await played({
      suite: "live",
      set: live,
      contestant: asIfAsked(),
    });
    expect(failing(file, live)).toEqual([]);
    expect(asText(scorecardOf(file, live, thresholds), file)).toContain(
      "whether a named model gave the answers",
    );
  });

  it("14. a replay half a year later, with every recording stale", async () => {
    const kept = new Map<string, Fixture>();
    await played({ suite: "live", set: live, contestant: asIfAsked(kept) });
    const stale = await played({
      suite: "recorded",
      set: live,
      contestant: recorded(settings, (id) => {
        const fixture = kept.get(id);
        return JSON.stringify({
          ...fixture,
          turns: fixture?.turns.map((turn) => ({
            ...turn,
            requestHash: "0".repeat(64),
          })),
        });
      }),
    });
    const card = scorecardOf(stale, live, thresholds);
    expect(failing(stale, live)).toEqual([]);
    expect(card.stale).toHaveLength(live.length);
    expect(asText(card, stale)).toContain("how old a recording is");
  });
});
