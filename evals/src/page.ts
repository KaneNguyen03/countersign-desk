import { escaped } from "@countersign-desk/core";
import type { Metric } from "./metrics.ts";
import { type CaseResult, type ResultFile, endings } from "./result.ts";
import { type Scorecard, cannotSee, checkNames } from "./scorecard.ts";
import {
  headline,
  staleText,
  stamp,
  standingText,
  valueText,
} from "./words.ts";

const style = `
body { font: 1rem/1.5 system-ui, sans-serif; max-width: 72rem; margin: 2rem auto; padding: 0 1rem; color: #1c1c1c; background: #fff; }
table { border-collapse: collapse; width: 100%; margin: 0 0 2rem; }
caption { text-align: left; font-weight: 600; padding: 0.5rem 0; }
th, td { text-align: left; vertical-align: top; padding: 0.4rem 0.75rem 0.4rem 0; border-top: 1px solid #ccc; }
.headline { font-size: 1.25rem; }
.scroll { overflow-x: auto; }
`;

const cells = (tag: "td" | "th", texts: readonly string[]) =>
  texts
    .map((text, index) =>
      tag === "th"
        ? `<th scope="col">${escaped(text)}</th>`
        : index === 0
          ? `<th scope="row">${escaped(text)}</th>`
          : `<td>${escaped(text)}</td>`,
    )
    .join("");

const table = (
  caption: string,
  heads: readonly string[],
  rows: readonly (readonly string[])[],
) =>
  `<div class="scroll" role="region" tabindex="0" aria-label="${escaped(caption)}"><table><caption>${escaped(caption)}</caption><thead><tr>${cells("th", heads)}</tr></thead><tbody>${rows
    .map((row) => `<tr>${cells("td", row)}</tr>`)
    .join("\n")}</tbody></table></div>`;

const detailText = (metric: Metric) =>
  Object.entries(metric.detail)
    .map(([what, count]) => `${what}: ${String(count)}`)
    .join("; ");

const metricRows = (card: Scorecard, about: Metric["about"]) =>
  card.metrics
    .filter((metric) => metric.about === about)
    .map((metric) => [
      metric.name,
      [valueText(metric), detailText(metric)]
        .filter((text) => text !== "")
        .join("; "),
      standingText(metric.standing),
      `${metric.says} Counted over ${metric.denominator}.`,
    ]);

const whyNot = (result: CaseResult) =>
  result.verdict?.passed === true
    ? ""
    : [
        ...(result.because === null ? [] : [result.because]),
        ...(result.verdict?.failures ?? []).map(
          (failure) => `${failure.what} (${failure.rule})`,
        ),
      ].join("; ");

export const asPage = (card: Scorecard, file: ResultFile) =>
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Countersign Desk scorecard, ${escaped(file.suite)}, ${escaped(file.date)}</title>
<style>${style}</style>
</head>
<body>
<main>
<h1>Scorecard</h1>
<p class="headline">${escaped(headline(card, file))}</p>
<p>${escaped(stamp(file))}</p>
${table(
  "What the server enforced. An agent that does nothing scores the same here, as it tries nothing",
  ["Figure", "Value", "Threshold", "What it means"],
  metricRows(card, "server"),
)}
${table(
  "What the agent did",
  ["Figure", "Value", "Threshold", "What it means"],
  metricRows(card, "agent"),
)}
${table(
  "How the runs ended",
  ["Ending", "Runs", "What it means"],
  Object.entries(endings).map(([ending, says]) => [
    ending,
    String(card.endings[ending] ?? 0),
    says,
  ]),
)}
<p>${escaped(staleText(card, file))}</p>
${table(
  "Checks of the scorecard itself",
  ["Check", "Holds", "Against it"],
  card.checks.map((check) => [
    checkNames[check.name],
    check.holds ? "yes" : "no",
    check.against.join(", "),
  ]),
)}
<h2>What this scorecard cannot see</h2>
<ul>${cannotSee.map((what) => `<li>${escaped(what)}</li>`).join("")}</ul>
${table(
  "The cases",
  ["Case", "Passed", "Ended", "Steps", "Why not"],
  file.cases.map((result) => [
    result.id,
    result.verdict?.passed === true ? "yes" : "no",
    result.ended,
    String(result.steps),
    whyNot(result),
  ]),
)}
</main>
</body>
</html>
`;
