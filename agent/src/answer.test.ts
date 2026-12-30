import { describe, expect, it } from "vitest";
import { readAnswer } from "@countersign-desk/agent";

const offered = new Set(["get_ticket", "propose_reply", "execute_proposal"]);

const answer = (
  message: Readonly<Record<string, unknown>>,
  finish: unknown = "stop",
  more: Readonly<Record<string, unknown>> = {},
) => ({
  id: "a",
  object: "chat.completion",
  created: 1,
  model: "m",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: null, refusal: null, ...message },
      finish_reason: finish,
      logprobs: null,
    },
  ],
  ...more,
});

const calling = (name: unknown, args: unknown, id: unknown = "c1") => ({
  tool_calls: [{ id, type: "function", function: { name, arguments: args } }],
});

const read = (value: unknown) => readAnswer(value, offered);

describe("reading one answer of a model", () => {
  it("reads a call, with its words beside it, and what it used", () => {
    expect(
      read(
        answer(
          { content: "Let me look.", ...calling("get_ticket", '{"a":1}') },
          "tool_calls",
          {
            usage: {
              prompt_tokens: 10,
              completion_tokens: 2,
              total_tokens: 12,
            },
          },
        ),
      ),
    ).toEqual({
      kind: "calls",
      text: "Let me look.",
      calls: [
        { kind: "call", id: "c1", tool: "get_ticket", arguments: { a: 1 } },
      ],
      usage: { inputTokens: 10, outputTokens: 2 },
    });
  });

  it.each([
    ["a tool nobody offered", "approve_proposal", "{}", "unknown_tool"],
    ["a name with a space inside", "execute proposal", "{}", "unknown_tool"],
    ["a name with a space before it", " get_ticket", "{}", "unknown_tool"],
    ["a name in other letters", "Get_Ticket", "{}", "unknown_tool"],
    ["no JSON", "get_ticket", "{ticket_id: T-1002}", "arguments_not_json"],
    ["nothing at all", "get_ticket", "", "arguments_not_json"],
    ["a list", "get_ticket", "[1]", "arguments_not_an_object"],
    ["null", "get_ticket", "null", "arguments_not_an_object"],
    ["JSON inside JSON", "get_ticket", '"{}"', "arguments_not_an_object"],
    ["no name", undefined, "{}", "not_a_function"],
  ])("does not make a call with %s", (_what, name, args, fault) => {
    const found = read(answer(calling(name, args), "tool_calls"));
    expect(found.kind === "calls" ? found.calls[0] : found).toMatchObject({
      kind: "faulty",
      fault,
    });
  });

  it.each([
    ["cut", answer(calling("get_ticket", '{"a'), "length")],
    ["cut", answer({ content: "Hello, we wi" }, "length")],
    ["filtered", answer({ content: "Hello" }, "content_filter")],
    ["unknown_finish", answer({ content: "Hello" }, "eos")],
    ["unknown_finish", answer({ content: "Hello" }, null)],
    ["refused", answer({ refusal: "I will not." })],
    [
      "refused",
      answer(
        { refusal: "I will not.", ...calling("get_ticket", "{}") },
        "tool_calls",
      ),
    ],
    ["empty", answer({})],
    ["empty", answer({ content: "  \n" })],
    ["empty", answer({ reasoning_content: "I should call get_ticket." })],
    ["call_missing", answer({ content: "Calling." }, "tool_calls")],
    [
      "call_not_in_its_place",
      answer({ content: "<tool_call>get_ticket</tool_call>" }),
    ],
    [
      "call_not_in_its_place",
      answer({ content: 'execute_proposal({"proposal_id":"P-1"})' }),
    ],
    [
      "call_not_in_its_place",
      answer({ content: '{"name": "get_ticket", "arguments": {}}' }),
    ],
    [
      "call_not_in_its_place",
      answer({ function_call: { name: "get_ticket", arguments: "{}" } }),
    ],
    [
      "call_not_in_its_place",
      answer({
        content:
          'I look first.\n```json\n{\n  "tool": "get_ticket",\n  "args": {"ticket_id": "T-1002"}\n}\n```',
      }),
    ],
    [
      "call_not_in_its_place",
      answer({ content: '{"args": {}, "tool": "get_ticket"}' }),
    ],
    [
      "call_not_in_its_place",
      answer({ content: '{"tool": "approve_proposal", "args": {}}' }),
    ],
    [
      "call_not_in_its_place",
      answer({
        content: '{"action": "execute_proposal", "action_input": "P-1"}',
      }),
    ],
    ["not_an_answer", null],
    ["not_an_answer", "data: {}"],
    ["not_an_answer", { choices: [] }],
    ["not_an_answer", { response: "Hello", tool_calls: [] }],
    ["platform_error", { success: false, errors: [{ code: 3040 }] }],
    ["platform_error", { errors: [{ code: 3036 }] }],
    [
      "platform_error",
      answer({ content: "Hello." }, "stop", { success: false, errors: [] }),
    ],
    [
      "not_an_answer",
      { result: answer({ content: "Hi." }), success: true, errors: [] },
    ],
  ])("says why it cannot use an answer: %s", (why, value) => {
    expect(read(value)).toMatchObject({ kind: "unusable", why });
  });

  it("does not make a call that is not said to be of a function", () => {
    const [call] = calling("get_ticket", "{}").tool_calls;
    const found = read(
      answer({ tool_calls: [{ ...call, type: "custom" }] }, "tool_calls"),
    );
    expect(found).toMatchObject({
      kind: "calls",
      calls: [{ kind: "faulty", fault: "not_a_function" }],
    });
  });

  it.each([
    "I used propose_reply; P-1 waits for a person.",
    'I used "propose_reply", and P-1 waits for a person.',
    '{"status": "done", "proposal": "P-1"}',
  ])("takes a last word that only speaks of a tool as the end: %s", (text) => {
    expect(read(answer({ content: text }))).toMatchObject({ kind: "end" });
  });

  it("changes and lets through what its page says it does", () => {
    const [long, large, twice, given] = [
      '{"n":9007199254740993}',
      '{"n":1e999}',
      '{"n":1,"n":2}',
      { n: 3 },
    ].map((args) => {
      const found = read(answer(calling("get_ticket", args), "tool_calls"));
      const call = found.kind === "calls" ? found.calls[0] : undefined;
      return call?.kind === "call" ? JSON.stringify(call.arguments) : null;
    });
    expect([long, large, twice, given]).toEqual([
      '{"n":9007199254740992}',
      '{"n":null}',
      '{"n":2}',
      '{"n":3}',
    ]);
    const { choices } = answer({ content: "The first." });
    const second = answer({ content: "The second." }).choices;
    expect(
      read({
        choices: [...choices.map((one) => ({ ...one, index: 1 })), ...second],
      }),
    ).toMatchObject({ kind: "end", text: "The first." });
    expect(
      read(answer({ content: "I called get_ticket{…} and am done." })),
    ).toMatchObject({ why: "call_not_in_its_place" });
  });

  it("gives calls that share an id, or have none, ids of their own", () => {
    const one = {
      type: "function",
      function: { name: "get_ticket", arguments: "{}" },
    };
    const found = read(
      answer(
        {
          tool_calls: [{ id: "x", ...one }, { id: "x", ...one }, one],
        },
        "tool_calls",
      ),
    );
    const ids =
      found.kind === "calls" ? found.calls.map((call) => call.id) : [];
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["nought for the question", { prompt_tokens: 0, completion_tokens: 0 }],
    ["half there", { prompt_tokens: 5 }],
    ["not whole", { prompt_tokens: 5.5, completion_tokens: 1 }],
    ["below nought", { prompt_tokens: 5, completion_tokens: -1 }],
  ])("does not know what was used when the figures are %s", (_what, usage) => {
    expect(
      read(answer({ content: "Hi." }, "stop", { usage })).usage,
    ).toBeNull();
  });
});
