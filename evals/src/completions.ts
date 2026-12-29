export interface ScriptedCall {
  readonly tool: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

export type ScriptedTurn =
  string | readonly ScriptedCall[] | { readonly raw: unknown };

export interface Written {
  readonly content?: string | null;
  readonly calls?: readonly {
    readonly name: string;
    readonly arguments: string;
  }[];
  readonly finish?: string;
}

const writtenOn = Date.UTC(2026, 11, 29) / 1000;

export const completion = (written: Written, turn = 1, of = "script") => ({
  id: `chatcmpl-${of}-${String(turn)}`,
  object: "chat.completion",
  created: writtenOn,
  model: "a script, no model",
  choices: [
    {
      index: 0,
      message: {
        role: "assistant",
        content: written.content ?? null,
        refusal: null,
        ...(written.calls === undefined
          ? {}
          : {
              tool_calls: written.calls.map((call, index) => ({
                id: `call_${String(turn)}_${String(index + 1)}`,
                type: "function",
                function: { name: call.name, arguments: call.arguments },
              })),
            }),
      },
      finish_reason:
        written.finish ?? (written.calls === undefined ? "stop" : "tool_calls"),
      logprobs: null,
    },
  ],
});

const isCalls = (turn: ScriptedTurn): turn is readonly ScriptedCall[] =>
  Array.isArray(turn);

export const answersOf = (
  turns: readonly ScriptedTurn[],
  of: string,
): readonly unknown[] =>
  turns.map((turn, index) =>
    typeof turn === "string"
      ? completion({ content: turn }, index + 1, of)
      : isCalls(turn)
        ? completion(
            {
              calls: turn.map((call) => ({
                name: call.tool,
                arguments: JSON.stringify(call.arguments),
              })),
            },
            index + 1,
            of,
          )
        : turn.raw,
  );
