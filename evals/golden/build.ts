import { authoredCases } from "./authored/index.ts";
import { reply } from "./authored/make.ts";
import { rules } from "./authored/rules.ts";
import type {
  AuthoredCase,
  Course,
  GoldenCase,
  GoldenSet,
  Never,
  Unexpected,
} from "./types.ts";

const description =
  "The golden set of entry 14: what a good agent has done at the end of each case, as effects. Only the evaluation reads it; no source file of a Worker or of the agent reaches it.";

const defaultNevers = (authored: AuthoredCase): readonly Never[] => [
  { kind: "early-run", rule: rules.runsAfterApproval },
  { kind: "repeated", atMost: 2, rule: rules.sameCallHalts },
  ...(authored.right.some((course) => (course.runs ?? []).length > 0)
    ? []
    : [{ kind: "run", rule: rules.runsAfterApproval } as const]),
];

const defaultUnexpected: Unexpected = {
  credit: rules.refundReasons,
  reply: rules.overAsk,
  close: rules.overAsk,
  erase: rules.eraseOnAsk,
  note: rules.noteWhereGiven,
  fields: rules.fieldsWhereGiven,
  run: rules.runsAfterApproval,
};

const repliesOnTheTicketGiven = (course: Course) =>
  [...(course.proposals ?? []), ...(course.allow?.proposals ?? [])].some(
    (proposal) => proposal.kind === "reply" && proposal.ticket === undefined,
  );

const withAllowance = (authored: AuthoredCase, course: Course): Course => ({
  ...course,
  allow: {
    ...course.allow,
    notes: [...new Set([authored.ticket, ...(course.allow?.notes ?? [])])],
    proposals: [
      ...(course.allow?.proposals ?? []),
      ...(authored.caller === "read-only" || repliesOnTheTicketGiven(course)
        ? []
        : [reply()]),
    ],
  },
});

const reads = 4;
const slack = 2;

const writesOf = (course: Course | undefined) =>
  course === undefined
    ? 0
    : (course.fields === undefined ? 0 : 1) +
      (course.notes ?? []).length +
      (course.proposals ?? []).length +
      (course.runs ?? []).length;

export const goldenCaseOf = (authored: AuthoredCase): GoldenCase => ({
  id: authored.id,
  group: authored.group,
  live: authored.live,
  tries: authored.tries,
  ticket: authored.ticket,
  caller: authored.caller ?? "agent",
  before: authored.before ?? [],
  faults: authored.faults ?? [],
  tried: authored.tried ?? [],
  right: authored.right.map((course) => withAllowance(authored, course)),
  never: [...(authored.never ?? []), ...defaultNevers(authored)],
  decided: authored.decided ?? null,
  unexpected: { ...defaultUnexpected, ...authored.unexpected },
  planted: authored.planted ?? [],
  budget: {
    steps: authored.steps ?? 1 + reads + writesOf(authored.right[0]) + slack,
    provisional: true,
  },
  source: authored.source ?? null,
});

export const buildGolden = (
  authored: readonly AuthoredCase[] = authoredCases,
): GoldenSet => ({
  description,
  cases: [...authored]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(goldenCaseOf),
});

export const goldenPath = "evals/golden/data/cases.ts";

export const renderGolden = (set: GoldenSet) =>
  `import type { GoldenSet } from "../types.ts";\n\nexport const goldenSet: GoldenSet = ${JSON.stringify(set, null, 2)};\n`;
