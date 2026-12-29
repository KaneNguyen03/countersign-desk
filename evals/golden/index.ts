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
