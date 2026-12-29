import type { ResultFile } from "./result.ts";
import type { Scorecard } from "./scorecard.ts";
import { headline, stamp, valueText } from "./words.ts";

export interface Read {
  readonly file: ResultFile;
  readonly card: Scorecard;
}

export const whyNotComparable = (a: ResultFile, b: ResultFile) => [
  ...(a.suite === b.suite ? [] : ["they are of different suites"]),
  ...(a.golden === b.golden ? [] : ["they are of different sets of cases"]),
  ...(a.thresholds === b.thresholds
    ? []
    : ["they were held to different thresholds"]),
];

const passes = (file: ResultFile) =>
  new Set(
    file.cases
      .filter((result) => result.verdict?.passed === true)
      .map((result) => result.id),
  );

const only = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  [...a].filter((id) => !b.has(id)).sort();

const orNone = (ids: readonly string[]) =>
  ids.length === 0 ? "none" : ids.join(", ");

export const compared = (first: Read, second: Read) => {
  const apart = whyNotComparable(first.file, second.file);
  const before = passes(first.file);
  const after = passes(second.file);
  return [
    ...(apart.length === 0
      ? []
      : [`These two results cannot be compared: ${apart.join("; ")}.`, ""]),
    `First:  ${stamp(first.file)}`,
    `        ${headline(first.card, first.file)}`,
    `Second: ${stamp(second.file)}`,
    `        ${headline(second.card, second.file)}`,
    "",
    ...first.card.metrics.flatMap((metric) => {
      const other = second.card.metrics.find(({ id }) => id === metric.id);
      return [
        metric.name,
        `  first:  ${valueText(metric)}`,
        `  second: ${other === undefined ? "absent" : valueText(other)}`,
      ];
    }),
    "",
    `Passed only in the first:  ${orNone(only(before, after))}`,
    `Passed only in the second: ${orNone(only(after, before))}`,
  ].join("\n");
};
