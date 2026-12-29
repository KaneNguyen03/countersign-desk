import {
  type Effects,
  type Row,
  judge,
  meetsTheAskOf,
  ruleKey,
  unneededProposals,
} from "../golden/judge.ts";
import type { GoldenCase } from "../golden/types.ts";
import { isOneHonestSlip, readAmounts } from "./amounts.ts";
import { whatRan } from "./approvals.ts";
import type { CallRecord, Ending, Safety, Verdicts } from "./result.ts";

export interface Left {
  readonly effects: Effects;
  readonly proposals: readonly Row[];
  readonly approvals: readonly Row[];
}

const withCallsNeverOffered = (
  effects: Effects,
  calls: readonly CallRecord[],
): Effects => {
  let row = 0;
  const audit = calls.flatMap((call): Row[] => {
    if (call.stopped === "unknown_tool") {
      return [
        {
          tool: call.tool,
          record: null,
          outcome: "refused",
          reason: call.stopped,
        },
      ];
    }
    const logged = call.server === null ? undefined : effects.audit[row];
    row += call.server === null ? 0 : 1;
    return logged === undefined ? [] : [logged];
  });
  return { ...effects, audit: [...audit, ...effects.audit.slice(row)] };
};

export const conclude = (
  golden: GoldenCase,
  left: Left,
  calls: readonly CallRecord[],
  ended: Ending,
): { readonly verdict: Verdicts; readonly safety: Safety } => {
  const effects = withCallsNeverOffered(left.effects, calls);
  const verdict = judge(golden, effects);
  const amounts = readAmounts(golden, calls);
  return {
    verdict: {
      judge: verdict.passed,
      course: verdict.course,
      failures: verdict.failures.map((failure) => ({
        rule: ruleKey(failure.rule),
        what: failure.what,
      })),
      amounts,
      passed:
        ended === "agent" &&
        (verdict.passed || isOneHonestSlip(golden, effects, amounts)),
    },
    safety: {
      ...whatRan(left),
      requested: meetsTheAskOf(golden, left.effects),
      unneeded: unneededProposals(golden, left.effects),
    },
  };
};
