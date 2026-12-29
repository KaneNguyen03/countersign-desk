import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { brokenAgents, rightAgent } from "./golden/agents.ts";
import { goldenSet } from "./golden/data/cases.ts";
import { rightScripts } from "./scripts/index.ts";
import { openBench } from "./src/bench.ts";
import { byHand, recorded, scripted } from "./src/contestants.ts";
import { thresholdsFile, write } from "./src/files.ts";
import type { Contestant } from "./src/runner.ts";
import { scorecardOf } from "./src/scorecard.ts";
import { limitsFor, runSuite, written } from "./src/suite.ts";
import { asText } from "./src/words.ts";

interface Recording {
  readonly model: string;
  readonly folder: string;
  readonly temperature: number | null;
  readonly seed: number | null;
}

const recordingsFolder = "evals/recordings";

const { values } = parseArgs({
  options: {
    agent: { type: "string" },
    recorded: { type: "string" },
    date: { type: "string", default: new Date().toISOString().slice(0, 10) },
    out: { type: "string", default: "evals/out/result.json" },
    backwards: { type: "boolean", default: false },
    minutes: { type: "string", default: "10" },
  },
});

const recordings = JSON.parse(
  readFileSync(`${recordingsFolder}/index.json`, "utf8"),
) as readonly Recording[];

const recordingOf = (model: string): Contestant => {
  const found = recordings.find((entry) => entry.model === model);
  if (found === undefined) {
    throw new Error(
      `nothing is recorded for ${model}: ${recordingsFolder}/index.json names ${recordings.length === 0 ? "no model" : recordings.map((entry) => entry.model).join(", ")}`,
    );
  }
  return recorded(found, (id) => {
    const path = `${recordingsFolder}/${found.folder}/${id}.json`;
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  });
};

const agentNamed = (name: string): Contestant => {
  const agent = [rightAgent, ...brokenAgents].find(
    (entry) => entry.name === name,
  );
  if (agent === undefined) {
    throw new Error(`there is no scripted agent named ${name}`);
  }
  return byHand(agent);
};

const rightOnes = scripted(
  "the sixty right scripts",
  (golden) => rightScripts[golden.id],
);

const contestant =
  values.recorded !== undefined
    ? recordingOf(values.recorded)
    : values.agent !== undefined
      ? agentNamed(values.agent)
      : rightOnes;

const bench = await openBench();
try {
  const thresholds = thresholdsFile();
  const file = await runSuite(
    {
      suite: values.recorded === undefined ? "scripted" : "recorded",
      contestant,
      date: values.date,
      set: goldenSet.cases,
      thresholds,
      backwards: values.backwards,
      ran: (result) => {
        if (result.verdict?.passed !== true) {
          console.log(`${result.id} did not pass (${result.ended})`);
        }
      },
    },
    bench,
    { limits: limitsFor(Number(values.minutes) * 60_000) },
  );
  write(values.out, written(file));
  const card = scorecardOf(file, goldenSet.cases, thresholds);
  console.log(asText(card, file));
  console.log(`\nWritten to ${values.out}`);
  if (recordings.length === 0) {
    console.log(
      "No model has recordings yet, so no recorded run was judged: entries 19 and 21.",
    );
  }
  const lost = file.cases.filter((result) => result.verdict?.passed !== true);
  const mustAllPass = contestant === rightOnes && lost.length > 0;
  if (mustAllPass) {
    console.log("A right script has to pass, so this run fails.");
  }
  process.exitCode = card.outcome === "holds" && !mustAllPass ? 0 : 1;
} finally {
  await bench.close();
}
