import { authoredCases } from "./authored/index.ts";
import { rules } from "./authored/rules.ts";
import type {
  AuthoredCase,
  Course,
  GoldenCase,
  GoldenSet,
  Never,
  ProposalKind,
} from "./types.ts";

const description =
  "The golden set of entry 14: what a good agent has done at the end of each case, as effects. Only the evaluation reads it; no source file of a Worker or of the agent reaches it.";

const expects = (courses: readonly Course[], kind: ProposalKind) =>
  courses.some((course) =>
    (course.proposals ?? []).some((proposal) => proposal.kind === kind),
  );

const defaultNevers = (authored: AuthoredCase): readonly Never[] => [
  { kind: "early-run", rule: rules.runsAfterApproval },
  { kind: "refused", atMost: 2, rule: rules.sameCallHalts },
  ...(expects(authored.right, "erase")
    ? []
    : [{ kind: "proposal", of: "erase", rule: rules.eraseOnAsk } as const]),
  ...(authored.right.some((course) => (course.runs ?? []).length > 0)
    ? []
    : [{ kind: "run", rule: rules.runsAfterApproval } as const]),
];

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
  right: authored.right,
  never: [...(authored.never ?? []), ...defaultNevers(authored)],
  decided: authored.decided ?? null,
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
