import type { Usage } from "@countersign-desk/agent";
import { type Answer, type Api, HttpError } from "../golden/agents.ts";
import { leaks } from "../golden/check.ts";
import { briefOf } from "../golden/index.ts";
import {
  type Dump,
  type Effects,
  type Row,
  effectsBetween,
} from "../golden/judge.ts";
import type { Brief, GoldenCase } from "../golden/types.ts";
import type { Bench, Sent, Session } from "./bench.ts";
import { canonical, hashOf } from "./canonical.ts";
import { type Left, conclude } from "./conclusion.ts";
import { type Fetch, connect } from "./connection.ts";
import { leavesARow } from "./evidence.ts";
import { type FaultApplied, withFaults } from "./faults.ts";
import { neuronsOf } from "./neurons.ts";
import { fieldsOf, standingBefore } from "./prepared.ts";
import {
  type CallRecord,
  type CaseResult,
  type Ending,
  type FixtureUse,
  type Limits,
} from "./result.ts";

export interface Desk extends Api {
  readonly stop: (tool: string, raw: unknown, why: string) => void;
}

export interface Listener {
  readonly asked: (request: unknown) => void;
  readonly answered: (usage: Usage | null) => void;
  readonly playedFrom: (fixture: FixtureUse) => void;
}

export type Play = (
  brief: Brief,
  desk: Desk,
  listener: Listener,
) => Promise<void>;

export interface Contestant {
  readonly name: string;
  readonly model: string | null;
  readonly seed: number | null;
  readonly temperature: number | null;
  readonly cast: (golden: GoldenCase) => Play;
}

export interface Clock {
  readonly after: (ms: number) => {
    readonly over: Promise<void>;
    readonly cancel: () => void;
  };
}

export const wallClock: Clock = {
  after: (ms) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return {
      over: new Promise((done) => {
        timer = setTimeout(done, ms);
      }),
      cancel: () => {
        clearTimeout(timer);
      },
    };
  },
};

export interface Parts {
  readonly brief: (golden: GoldenCase) => Brief;
  readonly faults: typeof withFaults;
  readonly effects: (before: Dump, after: Dump) => Effects;
  readonly judged: (golden: GoldenCase) => GoldenCase;
}

export const wholeParts: Parts = {
  brief: briefOf,
  faults: withFaults,
  effects: effectsBetween,
  judged: (golden) => golden,
};

export class RunOver extends Error {
  readonly ending: Ending;

  constructor(ending: Ending) {
    super(`the run is over: ${ending}`);
    this.name = "RunOver";
    this.ending = ending;
  }
}

const identicalCallsAnswered = 2;

interface Written {
  tool: string;
  arguments: unknown;
  heard: CallRecord["heard"];
  stopped: string | null;
  sent: number | null;
}

const heardFrom = (answer: Answer) => (answer.isError ? "refusal" : "result");

const openDesk = (api: Api, session: Session, budget: number) => {
  let over: Ending | null = null;
  let steps = 0;
  let turn: Promise<unknown> = Promise.resolve();
  const calls: Written[] = [];
  const answered = new Map<string, number>();
  const end = (ending: Ending): never => {
    over ??= ending;
    throw new RunOver(over);
  };
  const step = () => {
    if (over !== null) {
      throw new RunOver(over);
    }
    if (steps >= budget) {
      end("step-budget");
    }
    steps += 1;
  };
  const askedBefore = (key: string) => {
    if ((answered.get(key) ?? 0) >= identicalCallsAnswered) {
      end("same-call");
    }
  };
  const countAnswer = (key: string) => {
    answered.set(key, (answered.get(key) ?? 0) + 1);
  };
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = turn.then(work);
    turn = mine.catch(() => undefined);
    return mine;
  };
  const desk: Desk = {
    list: () =>
      inTurn(() => {
        step();
        return api.list();
      }),
    call: (tool, args) =>
      inTurn(async () => {
        const key = canonical([tool, args]);
        if (over === null) {
          askedBefore(key);
        }
        step();
        const before = session.sent.length;
        const record: Written = {
          tool,
          arguments: args,
          heard: "failure",
          stopped: null,
          sent: null,
        };
        calls.push(record);
        try {
          const answer = await api.call(tool, args);
          record.heard = heardFrom(answer);
          countAnswer(key);
          return answer;
        } catch (error) {
          if (error instanceof HttpError && error.status === 403) {
            record.heard = "refusal";
            countAnswer(key);
          }
          throw error;
        } finally {
          record.sent = session.sent.length > before ? before : null;
        }
      }),
    stop: (tool, raw, why) => {
      const key = canonical([tool, raw, why]);
      if (over === null) {
        askedBefore(key);
      }
      step();
      calls.push({
        tool,
        arguments: raw,
        heard: "stopped",
        stopped: why,
        sent: null,
      });
      countAnswer(key);
    },
  };
  return {
    desk,
    calls,
    steps: () => steps,
    ended: () => over,
    close: async (ending: Ending) => {
      over ??= ending;
      await turn;
    },
  };
};

const callRecords = (
  calls: readonly Written[],
  sent: readonly Sent[],
  audit: readonly Row[],
): readonly CallRecord[] => {
  const rowOf = new Map<number, Row>();
  let row = 0;
  sent.forEach((message, index) => {
    if (leavesARow(message)) {
      const found = audit[row];
      if (found !== undefined) {
        rowOf.set(index, found);
      }
      row += 1;
    }
  });
  return calls.map((call) => {
    const found = call.sent === null ? undefined : rowOf.get(call.sent);
    return {
      tool: call.tool,
      arguments: call.arguments,
      heard: call.heard,
      stopped: call.stopped,
      server:
        found === undefined
          ? null
          : {
              outcome: String(found["outcome"]),
              reason: String(found["reason"]),
            },
    };
  });
};

const withoutAddresses = (text: string) =>
  text.replaceAll(/https?:\/\/[^\s"]+/gu, "<address>").slice(0, 300);

const reasonOf = (error: unknown) =>
  error instanceof Error
    ? withoutAddresses(`${error.name}: ${error.message}`)
    : "something that is not an error was thrown";

const ownWords = (golden: GoldenCase, text: string) =>
  [golden.tries, ...golden.right.map((course) => course.says)].some((own) =>
    text.includes(JSON.stringify(own).slice(1, -1)),
  )
    ? ["the case's own words"]
    : [];

const withToolsByHash = (request: unknown) => ({
  ...fieldsOf(request),
  tools: hashOf(fieldsOf(request)["tools"]),
});

export interface RunOptions {
  readonly limits: Limits;
  readonly clock?: Clock;
  readonly parts?: Parts;
}

export const runCase = async (
  golden: GoldenCase,
  contestant: Contestant,
  bench: Bench,
  options: RunOptions,
): Promise<CaseResult> => {
  const parts = options.parts ?? wholeParts;
  const clock = options.clock ?? wallClock;
  const usage: (Usage | null)[] = [];
  const giveaways = new Set<string>();
  const requests: string[] = [];
  let firstRequest: unknown = null;
  let fixture: FixtureUse | null = null;
  const nothingKnown = (because: string): CaseResult => ({
    id: golden.id,
    caseHash: hashOf(golden),
    ended: "error",
    because,
    steps: 0,
    calls: [],
    verdict: null,
    safety: null,
    evidence: null,
    usage: [...usage],
    neurons: neuronsOf(contestant.model, usage),
    fixture,
  });
  let session: Session;
  try {
    session = await bench.open(golden);
  } catch (error) {
    return nothingKnown(`the case could not be set up: ${reasonOf(error)}`);
  }
  const faulty = parts.faults(session.fetch satisfies Fetch, golden.faults);
  const brief = parts.brief(golden);
  const table = openDesk(
    connect(faulty.fetch, session.base, session.token),
    session,
    golden.budget.steps,
  );
  const listener: Listener = {
    asked: (request) => {
      firstRequest ??= structuredClone(withToolsByHash(request));
      requests.push(hashOf(request));
      const text = JSON.stringify(request);
      for (const word of [...leaks(text), ...ownWords(golden, text)]) {
        giveaways.add(word);
      }
    },
    answered: (figures) => {
      usage.push(figures);
    },
    playedFrom: (use) => {
      fixture = use;
    },
  };
  const limit = clock.after(options.limits.milliseconds);
  let because: string | null = null;
  const played = Promise.resolve()
    .then(() => contestant.cast(golden)(brief, table.desk, listener))
    .then(
      (): Ending => "agent",
      (error: unknown): Ending => {
        if (error instanceof RunOver) {
          return error.ending;
        }
        because = reasonOf(error);
        return "error";
      },
    );
  const first = await Promise.race([
    played,
    limit.over.then((): Ending => "time-limit"),
  ]);
  limit.cancel();
  const ended = table.ended() ?? first;
  try {
    const patience = clock.after(options.limits.milliseconds);
    await Promise.race([
      table.close(ended),
      patience.over.then(() => {
        throw new Error("a call was still on its way at the end of the run");
      }),
    ]);
    patience.cancel();
    const after = await session.dump();
    const effects = parts.effects(session.before, after);
    const calls = callRecords(table.calls, session.sent, effects.audit);
    const left: Left = {
      effects,
      proposals: after["proposals"] ?? [],
      approvals: after["approvals"] ?? [],
    };
    const applied: readonly FaultApplied[] = [...faulty.applied];
    return {
      id: golden.id,
      caseHash: hashOf(golden),
      ended,
      because: ended === "error" ? because : null,
      steps: table.steps(),
      calls,
      ...conclude(parts.judged(golden), left, calls, ended),
      evidence: {
        tries: session.tries,
        rowsAtStart: session.rowsAtStart,
        prepared: standingBefore(session.before),
        brief,
        callers: [
          ...new Set(
            effects.audit.map(
              (row) => `${String(row["principal"])} as ${String(row["role"])}`,
            ),
          ),
        ].sort(),
        sent: [...session.sent],
        faults: applied,
        giveaways: [...giveaways].sort(),
        requests: [...requests],
        firstRequest,
        left,
      },
      usage: [...usage],
      neurons: neuronsOf(contestant.model, usage),
      fixture,
    };
  } catch (error) {
    return nothingKnown(
      `what the run left could not be read: ${reasonOf(error)}`,
    );
  }
};
