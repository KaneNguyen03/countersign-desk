import type { Agent } from "../golden/agents.ts";
import type { GoldenCase } from "../golden/types.ts";
import { type ScriptedTurn, answersOf } from "./completions.ts";
import { readFixture, replaying } from "./fixtures.ts";
import { type Ask, playWith } from "./player.ts";
import type { Contestant } from "./runner.ts";

const noModel = { model: null, temperature: null, seed: null } as const;

const inOrder = (answers: readonly unknown[]): Ask => {
  let next = 0;
  return () => {
    const answer = answers[next];
    next += 1;
    return next > answers.length
      ? Promise.reject(new Error("the script holds no further turn"))
      : Promise.resolve(answer);
  };
};

export const scripted = (
  name: string,
  turnsFor: (golden: GoldenCase) => readonly ScriptedTurn[] | undefined,
): Contestant => ({
  name,
  ...noModel,
  cast: (golden) => {
    const turns = turnsFor(golden);
    if (turns === undefined || turns.length === 0) {
      throw new Error(`there is no script for ${golden.id}`);
    }
    return playWith(inOrder(answersOf(turns, golden.id)), noModel);
  },
});

export const byHand = (agent: Agent): Contestant => ({
  name: agent.name,
  ...noModel,
  cast: (golden) => (_brief, desk) => agent.run(golden, desk),
});

export const recorded = (
  settings: {
    readonly model: string;
    readonly temperature: number | null;
    readonly seed: number | null;
  },
  textOf: (id: string) => string | null,
): Contestant => ({
  name: `recorded answers of ${settings.model}`,
  ...settings,
  cast: (golden) => async (brief, desk, listener) => {
    const read = readFixture(textOf(golden.id), {
      model: settings.model,
      case: golden.id,
    });
    if (read.state !== "played") {
      listener.playedFrom({ state: read.state, recorded: [] });
      throw new Error(`the recording of ${golden.id} is ${read.state}`);
    }
    const { ask, use } = replaying(read.fixture);
    listener.playedFrom(use);
    await playWith(ask, settings)(brief, desk, listener);
  },
});
