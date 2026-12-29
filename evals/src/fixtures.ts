import { hashOf } from "./canonical.ts";
import type { Ask, ModelRequest, Settings } from "./player.ts";
import type { FixtureUse } from "./result.ts";

export interface RecordedTurn {
  readonly requestHash: string;
  readonly answer: unknown;
}

export interface Fixture {
  readonly format: 1;
  readonly model: string;
  readonly case: string;
  readonly recordedOn: string;
  readonly temperature: number | null;
  readonly seed: number | null;
  readonly turns: readonly RecordedTurn[];
}

export const requestHash = (request: ModelRequest) => hashOf(request);

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;

const isTurn = (value: unknown): value is RecordedTurn => {
  const turn = fieldsOf(value);
  return (
    turn !== null &&
    typeof turn["requestHash"] === "string" &&
    /^[0-9a-f]{64}$/u.test(turn["requestHash"]) &&
    "answer" in turn
  );
};

const isNumberOrNull = (value: unknown) =>
  value === null || typeof value === "number";

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

export type ReadFixture =
  | { readonly state: "played"; readonly fixture: Fixture }
  | { readonly state: Exclude<FixtureUse["state"], "played"> };

export const readFixture = (
  text: string | null,
  wanted: { readonly model: string; readonly case: string },
): ReadFixture => {
  if (text === null) {
    return { state: "missing" };
  }
  if (text.trim() === "") {
    return { state: "empty" };
  }
  const file = fieldsOf(parsed(text));
  const turns = file?.["turns"];
  if (
    file === null ||
    file["format"] !== 1 ||
    typeof file["model"] !== "string" ||
    typeof file["case"] !== "string" ||
    typeof file["recordedOn"] !== "string" ||
    !isNumberOrNull(file["temperature"]) ||
    !isNumberOrNull(file["seed"]) ||
    !Array.isArray(turns) ||
    !turns.every(isTurn)
  ) {
    return { state: "unreadable" };
  }
  if (turns.length === 0) {
    return { state: "empty" };
  }
  if (file["model"] !== wanted.model) {
    return { state: "other-model" };
  }
  return file["case"] === wanted.case
    ? { state: "played", fixture: file as unknown as Fixture }
    : { state: "other-case" };
};

export const replaying = (fixture: Fixture) => {
  let next = 0;
  const ask: Ask = () => {
    const turn = fixture.turns[next];
    next += 1;
    return turn === undefined
      ? Promise.reject(new Error("the recording holds no further answer"))
      : Promise.resolve(turn.answer);
  };
  const use: FixtureUse = {
    state: "played",
    recorded: fixture.turns.map((turn) => turn.requestHash),
  };
  return { ask, use };
};

export const recording = (
  ask: Ask,
  of: Settings & { readonly case: string; readonly recordedOn: string },
) => {
  const turns: RecordedTurn[] = [];
  return {
    ask: async (request: ModelRequest) => {
      const answer = await ask(request);
      turns.push({ requestHash: requestHash(request), answer });
      return answer;
    },
    fixture: (): Fixture => ({
      format: 1,
      model: of.model ?? "",
      case: of.case,
      recordedOn: of.recordedOn,
      temperature: of.temperature,
      seed: of.seed,
      turns: [...turns],
    }),
  };
};

export const isStale = (
  recorded: readonly string[],
  asked: readonly string[],
) =>
  recorded.length !== asked.length ||
  recorded.some((hash, index) => hash !== asked[index]);
