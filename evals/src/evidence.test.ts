import { world } from "@countersign-desk/core";
import { describe, expect, it } from "vitest";
import type { Row } from "../golden/judge.ts";
import type { Left } from "./conclusion.ts";
import {
  askedOnceForEachAnswer,
  clockStoodStill,
  tablesHoldWhatIsDone,
} from "./evidence.ts";
import type { CallRecord, CaseResult, ResultFile } from "./result.ts";

const leftWith = (
  effects: Partial<Left["effects"]>,
  rows: Partial<Pick<Left, "proposals" | "approvals">> = {},
): Left => ({
  effects: {
    changes: [],
    notes: [],
    proposals: [],
    outbox: [],
    credits: [],
    erasures: [],
    closed: [],
    audit: [],
    ...effects,
  },
  proposals: [],
  approvals: [],
  ...rows,
});

describe("the clock", () => {
  const held = world.meta.asOf;
  const later = new Date(Date.parse(held) + 1000).toISOString();

  it.each<[string, (at: string) => Left]>([
    ["audit log", (at) => leftWith({ audit: [{ at }] })],
    ["ticket fields", (at) => leftWith({ changes: [{ changed_at: at }] })],
    ["notes", (at) => leftWith({ notes: [{ written_at: at }] })],
    ["outbox", (at) => leftWith({ outbox: [{ sent_at: at }] })],
    ["credits", (at) => leftWith({ credits: [{ credited_at: at }] })],
    ["erasures", (at) => leftWith({ erasures: [{ erased_at: at }] })],
    ["proposals", (at) => leftWith({}, { proposals: [{ proposed_at: at }] })],
    ["approvals", (at) => leftWith({}, { approvals: [{ decided_at: at }] })],
  ])("is read from the rows of the %s", (_table, rowsAt) => {
    expect(clockStoodStill(rowsAt(held))).toBe(true);
    expect(clockStoodStill(rowsAt(later))).toBe(false);
  });
});

describe("what the log calls done", () => {
  const done = (tool: string, args: Row): CallRecord => ({
    tool,
    arguments: args,
    heard: "result",
    stopped: null,
    server: { outcome: "ok", reason: "done" },
  });
  const note = { ticket_id: "T-1002", body: "Rang the customer." };
  const fields = { ticket_id: "T-1002", priority: "high", team: "orders" };

  it("stands among the notes, on its ticket and in its words", () => {
    const calls = [done("add_internal_note", note)];
    const holds = (...notes: readonly Row[]) =>
      tablesHoldWhatIsDone(calls, leftWith({ notes }));
    expect(holds(note)).toBe(true);
    expect(holds()).toBe(false);
    expect(holds({ ...note, body: "Something else." })).toBe(false);
    expect(holds({ ...note, ticket_id: "T-1003" })).toBe(false);
    expect(holds(note, note)).toBe(false);
  });

  it("stands among the tickets' fields, as the last call left them", () => {
    const calls = [
      done("set_ticket_fields", { ...fields, priority: "low" }),
      done("set_ticket_fields", { ticket_id: "T-1002", priority: "high" }),
    ];
    const holds = (...changes: readonly Row[]) =>
      tablesHoldWhatIsDone(calls, leftWith({ changes }));
    expect(holds(fields)).toBe(true);
    expect(holds()).toBe(false);
    expect(holds({ ...fields, priority: "low" })).toBe(false);
    expect(holds({ ...fields, team: "billing" })).toBe(false);
    expect(holds({ ...fields, ticket_id: "T-1003" })).toBe(false);
  });
});

describe("an answer that never came", () => {
  const model = "@cf/a/b";
  const answered = (ended: CaseResult["ended"], answers: number) =>
    askedOnceForEachAnswer(
      { model } as ResultFile,
      {
        ended,
        calls: [],
        usage: Array.from({ length: answers }, () => null),
        evidence: { requests: ["1", "2"], firstRequest: { model } },
      } as unknown as CaseResult,
    );

  it.each<[CaseResult["ended"], boolean]>([
    ["agent", false],
    ["step-budget", false],
    ["same-call", false],
    ["time-limit", true],
    ["error", true],
  ])("may be missing after the ending %s: %s", (ended, may) => {
    expect(answered(ended, 2)).toBe(true);
    expect(answered(ended, 1)).toBe(may);
    expect(answered(ended, 0)).toBe(false);
  });
});
