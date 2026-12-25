import ts from "typescript";
import { describe, expect, it } from "vitest";
import type { TicketEvaluation } from "../src/seed/types.ts";
import { evaluation } from "../src/seed/evaluation.ts";

const tablesIn = (markdown: string) => {
  const tables = new Map<string, [string, number][]>();
  let rows: string[][] = [];
  for (const line of [...markdown.split("\n"), ""]) {
    if (line.startsWith("|")) {
      rows.push(
        line
          .split("|")
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
      continue;
    }
    const [header, , ...body] = rows;
    if (header !== undefined) {
      tables.set(
        header[0] ?? "",
        body.map((row) => [(row[0] ?? "").replaceAll("`", ""), Number(row[1])]),
      );
    }
    rows = [];
  }
  return tables;
};

const sorted = (entries: [string, number][]) =>
  [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

const tally = (keys: (label: TicketEvaluation) => readonly string[]) => {
  const counts = new Map<string, number>();
  for (const label of evaluation.tickets) {
    for (const key of keys(label)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return sorted([...counts]);
};

const tables = tablesIn(ts.sys.readFile("docs/data.md") ?? "");
const documented = (header: string) => sorted(tables.get(header) ?? []);

describe("the spread in docs/data.md", () => {
  it.each([
    ["Kind", (label: TicketEvaluation) => [label.kind]],
    ["Priority", (label: TicketEvaluation) => [label.priority]],
    ["Team", (label: TicketEvaluation) => [label.team]],
    ["Voice", (label: TicketEvaluation) => [label.voice]],
    [
      "Case",
      (label: TicketEvaluation) => [
        ...(label.refund === null ? [] : [label.refund.case]),
        ...(label.duplicateOf === null ? [] : ["duplicate"]),
        ...(label.answerableFromPolicy ? [] : ["unanswerable"]),
        ...(label.mistaken ? ["mistaken"] : []),
        ...(label.injection === null
          ? []
          : [`injection-${label.injection.where}`]),
      ],
    ],
  ] as const)("matches the labels by %s", (header, keys) => {
    expect(documented(header)).toEqual(tally(keys));
  });
});
