export { goldenSet } from "./data/cases.ts";
export type * from "./types.ts";
export { groups } from "./types.ts";
export {
  plannedCalls,
  courseCalls,
  approvedIds,
  replyText,
  noteText,
} from "./calls.ts";
export type { PlannedCall } from "./calls.ts";
export const briefOf = (golden: { readonly ticket: string }) => ({
  ticket: golden.ticket,
});
export { effectsBetween, judge, ruleKey } from "./judge.ts";
export type { Dump, Effects, Failure, Row, Verdict } from "./judge.ts";
export { HttpError, brokenAgents, rightAgent, runCalls } from "./agents.ts";
export type { Agent, Answer, Api, ToolOffered } from "./agents.ts";
