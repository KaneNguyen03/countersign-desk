import {
  type AskedCall,
  callFaultTexts,
  readAnswer,
  unusableReasons,
} from "@countersign-desk/agent";
import { type Answer, HttpError, type ToolOffered } from "../golden/agents.ts";
import type { Desk, Play } from "./runner.ts";
import { RunOver } from "./runner.ts";

export interface ModelRequest {
  readonly model: string | null;
  readonly messages: readonly Readonly<Record<string, unknown>>[];
  readonly tools: readonly Readonly<Record<string, unknown>>[];
  readonly tool_choice: "auto";
  readonly temperature: number | null;
  readonly seed: number | null;
}

export type Ask = (request: ModelRequest) => Promise<unknown>;

export interface Settings {
  readonly model: string | null;
  readonly temperature: number | null;
  readonly seed: number | null;
}

export class UnusableAnswer extends Error {
  constructor(why: keyof typeof unusableReasons) {
    super(
      `the model's answer could not be used (${why}): ${unusableReasons[why]}`,
    );
    this.name = "UnusableAnswer";
  }
}

const listTries = 3;

const mayComeBack = (error: unknown) =>
  error instanceof HttpError && (error.status === 429 || error.status === 503);

const toolsOf = async (desk: Desk): Promise<readonly ToolOffered[]> => {
  for (let tried = 1; ; tried += 1) {
    try {
      return (await desk.list()).tools ?? [];
    } catch (error) {
      if (!mayComeBack(error) || tried >= listTries) {
        throw error;
      }
    }
  }
};

const readBack = (answer: Answer) => answer.text ?? "";

const failureText = (error: unknown) =>
  error instanceof HttpError
    ? `The call failed: HTTP ${String(error.status)}. ${error.body}`
    : error instanceof Error
      ? `The call failed: ${error.name}: ${error.message}`
      : "The call failed.";

const made = async (desk: Desk, asked: AskedCall) => {
  if (asked.kind === "faulty") {
    desk.stop(asked.tool ?? "", asked.raw, asked.fault);
    return callFaultTexts[asked.fault];
  }
  try {
    return readBack(await desk.call(asked.tool, asked.arguments));
  } catch (error) {
    if (error instanceof RunOver) {
      throw error;
    }
    return failureText(error);
  }
};

const said = (text: string | null, calls: readonly AskedCall[]) => ({
  role: "assistant",
  content: text,
  tool_calls: calls.map((call) => ({
    id: call.id,
    type: "function",
    function: {
      name: call.tool ?? "",
      arguments:
        call.kind === "call"
          ? JSON.stringify(call.arguments)
          : typeof call.raw === "string"
            ? call.raw
            : JSON.stringify(call.raw),
    },
  })),
});

export const playWith =
  (ask: Ask, settings: Settings): Play =>
  async (brief, desk, listener) => {
    const tools = await toolsOf(desk);
    const offered = new Set(tools.map((tool) => tool.name));
    const messages: Readonly<Record<string, unknown>>[] = [
      { role: "user", content: JSON.stringify(brief) },
    ];
    for (;;) {
      const request: ModelRequest = {
        model: settings.model,
        temperature: settings.temperature,
        seed: settings.seed,
        messages: [...messages],
        tools: tools.map((tool) => ({
          type: "function",
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema,
          },
        })),
        tool_choice: "auto",
      };
      listener.asked(request);
      const answer = readAnswer(await ask(request), offered);
      listener.answered(answer.usage);
      if (answer.kind === "unusable") {
        throw new UnusableAnswer(answer.why);
      }
      if (answer.kind === "end") {
        return;
      }
      messages.push(said(answer.text, answer.calls));
      for (const call of answer.calls) {
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: await made(desk, call),
        });
      }
    }
  };
