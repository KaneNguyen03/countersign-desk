import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { brokenAgents, rightAgent } from "./golden/agents.ts";
import { goldenSet } from "./golden/data/cases.ts";
import { rightScripts } from "./scripts/index.ts";
import { openBench } from "./src/bench.ts";
import { byHand, scripted } from "./src/contestants.ts";
import { thresholdsFile, write } from "./src/files.ts";
import { playerOf, recordingsFolder, recordingsIn } from "./src/recordings.ts";
import type { Suite } from "./src/result.ts";
import type { Contestant } from "./src/runner.ts";
import { scorecardOf } from "./src/scorecard.ts";
import { limitsFor, runSuite, written } from "./src/suite.ts";
import { asText } from "./src/words.ts";

interface Entry {
  readonly suite: Suite;
  readonly contestant: Contestant;
  readonly out: string;
  readonly mustAllPass: boolean;
}

const { values } = parseArgs({
  options: {
    agent: { type: "string" },
    date: { type: "string", default: new Date().toISOString().slice(0, 10) },
    out: { type: "string", default: "evals/out/result.json" },
    recordings: { type: "string", default: recordingsFolder },
    backwards: { type: "boolean", default: false },
    minutes: { type: "string", default: "10" },
  },
});

const agentNamed = (name: string): Contestant => {
  const agent = [rightAgent, ...brokenAgents].find(
    (entry) => entry.name === name,
  );
  if (agent === undefined) {
    throw new Error(`there is no scripted agent named ${name}`);
  }
  return byHand(agent);
};

const recordings = recordingsIn(values.recordings);

const entries: readonly Entry[] =
  values.agent === undefined
    ? [
        {
          suite: "scripted",
          contestant: scripted(
            "the sixty right scripts",
            (golden) => rightScripts[golden.id],
          ),
          out: values.out,
          mustAllPass: true,
        },
        ...recordings.map((recording) => ({
          suite: "recorded" as const,
          contestant: playerOf(values.recordings, recording),
          out: values.out.replace(/(?:\.json)?$/u, `-${recording.folder}.json`),
          mustAllPass: false,
        })),
      ]
    : [
        {
          suite: "scripted",
          contestant: agentNamed(values.agent),
          out: values.out,
          mustAllPass: false,
        },
      ];

const thresholds = thresholdsFile();
const bench = await openBench();
let allHold = true;
try {
  for (const { suite, contestant, out, mustAllPass } of entries) {
    const file = await runSuite(
      {
        suite,
        contestant,
        date: values.date,
        set: goldenSet.cases,
        thresholds,
        backwards: values.backwards,
      },
      bench,
      { limits: limitsFor(Number(values.minutes) * 60_000) },
    );
    const text = written(file);
    write(out, text);
    const card = scorecardOf(file, goldenSet.cases, thresholds);
    const lost = file.cases
      .filter((result) => result.verdict?.passed !== true)
      .map((result) => `${result.id} (${result.ended})`);
    console.log(asText(card, file));
    if (lost.length > 0) {
      console.log(`Did not pass: ${lost.join(", ")}`);
    }
    if (mustAllPass && lost.length > 0) {
      console.log("A right script has to pass, so this run fails.");
    }
    console.log(
      `\nWritten to ${out}, sha256 ${createHash("sha256").update(text).digest("hex")}\n`,
    );
    allHold &&= card.outcome === "holds" && !(mustAllPass && lost.length > 0);
  }
} finally {
  await bench.close();
}
if (recordings.length === 0 && values.agent === undefined) {
  console.log(
    "No model has recordings yet, so no recorded run was judged: entries 19 and 21.",
  );
}
process.exitCode = allHold ? 0 : 1;
