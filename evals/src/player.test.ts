import { describe, expect, it } from "vitest";
import { answersOf } from "./completions.ts";
import { requestHash } from "./fixtures.ts";
import { type ModelRequest, playWith } from "./player.ts";
import type { Desk, Listener } from "./runner.ts";

const tool = {
  name: "get_ticket",
  description: "Read one ticket.",
  inputSchema: { type: "object" },
};

const desk: Desk = {
  list: () =>
    Promise.resolve({ isError: false, structured: null, tools: [tool] }),
  call: () =>
    Promise.resolve({
      isError: false,
      structured: {},
      text: '{"id":"T-1002"}',
    }),
  stop: () => undefined,
};

const listenerTo = (requests: unknown[]): Listener => ({
  asked: (request) => {
    requests.push(request);
  },
  answered: () => undefined,
  playedFrom: () => undefined,
});

const settings = { model: "@cf/a/b", temperature: 0, seed: 7 };

const turns = answersOf(
  [[{ tool: "get_ticket", arguments: { ticket_id: "T-1002" } }], "Done."],
  "test",
);

const inOrder = () => {
  let next = 0;
  return () => {
    next += 1;
    return Promise.resolve(turns[next - 1]);
  };
};

describe("what a model is sent", () => {
  it("is the ticket, what the tools answered, the tools and the settings, and nothing else", async () => {
    const requests: unknown[] = [];
    await playWith(inOrder(), settings)(
      { ticket: "T-1002" },
      desk,
      listenerTo(requests),
    );
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({
      ...settings,
      tool_choice: "auto",
      messages: [
        { role: "user", content: '{"ticket":"T-1002"}' },
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_1_1",
              type: "function",
              function: {
                name: "get_ticket",
                arguments: '{"ticket_id":"T-1002"}',
              },
            },
          ],
        },
        {
          role: "tool",
          tool_call_id: "call_1_1",
          content: '{"id":"T-1002"}',
        },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "get_ticket",
            description: "Read one ticket.",
            parameters: { type: "object" },
          },
        },
      ],
    });
  });

  it("does not change with where a recording is kept", async () => {
    const live: unknown[] = [];
    await playWith(inOrder(), settings)(
      { ticket: "T-1002" },
      desk,
      listenerTo(live),
    );
    const kept: unknown[] = [];
    await playWith(inOrder(), { ...settings, ...{ folder: "anywhere" } })(
      { ticket: "T-1002" },
      desk,
      listenerTo(kept),
    );
    expect(kept.map((one) => requestHash(one as ModelRequest))).toEqual(
      live.map((one) => requestHash(one as ModelRequest)),
    );
  });
});
