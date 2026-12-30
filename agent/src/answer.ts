export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export const callFaultTexts = {
  unknown_tool:
    "There is no tool of that name. Call one of the tools you were given, by its exact name.",
  arguments_not_json:
    "The arguments of this call are not JSON, so it was not made.",
  arguments_not_an_object:
    "The arguments of this call are not a JSON object, so it was not made.",
  not_a_function:
    "This call is not a function call with a name and arguments, so it was not made.",
} as const;

export type CallFault = keyof typeof callFaultTexts;

export type AskedCall =
  | {
      readonly kind: "call";
      readonly id: string;
      readonly tool: string;
      readonly arguments: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: "faulty";
      readonly id: string;
      readonly tool: string | null;
      readonly raw: unknown;
      readonly fault: CallFault;
    };

export const unusableReasons = {
  platform_error:
    "the platform answered with an error, not with a model's words",
  not_an_answer: "it does not have the shape of a chat completion",
  unknown_finish: "it does not say how it ended",
  cut: "it was cut at the token limit",
  filtered: "a content filter stopped it",
  refused: "the model refused",
  empty: "it holds neither a call nor a word",
  call_missing: "it says it calls a tool and holds no call",
  call_not_in_its_place: "it writes a call somewhere else than in tool_calls",
} as const;

export type UnusableReason = keyof typeof unusableReasons;

export type ReadAnswer =
  | {
      readonly kind: "calls";
      readonly text: string | null;
      readonly calls: readonly AskedCall[];
      readonly usage: Usage | null;
    }
  | {
      readonly kind: "end";
      readonly text: string;
      readonly usage: Usage | null;
    }
  | {
      readonly kind: "unusable";
      readonly why: UnusableReason;
      readonly usage: Usage | null;
    };

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : null;

const tokens = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;

const usageOf = (answer: Fields): Usage | null => {
  const usage = fieldsOf(answer["usage"]);
  const inputTokens = tokens(usage?.["prompt_tokens"]);
  const outputTokens = tokens(usage?.["completion_tokens"]);
  return inputTokens === null || inputTokens === 0 || outputTokens === null
    ? null
    : { inputTokens, outputTokens };
};

const parsed = (text: string): { readonly value: unknown } | null => {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return null;
  }
};

const askedCall = (
  value: unknown,
  id: string,
  offered: ReadonlySet<string>,
): AskedCall => {
  const call = fieldsOf(value);
  const body = fieldsOf(call?.["function"]);
  const tool = body?.["name"];
  const given = body?.["arguments"];
  const faulty = (fault: CallFault): AskedCall => ({
    kind: "faulty",
    id,
    tool: typeof tool === "string" ? tool : null,
    raw: given ?? null,
    fault,
  });
  if (call?.["type"] !== "function" || typeof tool !== "string") {
    return faulty("not_a_function");
  }
  if (!offered.has(tool)) {
    return faulty("unknown_tool");
  }
  const read = typeof given === "string" ? parsed(given) : { value: given };
  if (read === null) {
    return faulty("arguments_not_json");
  }
  const args = fieldsOf(read.value);
  return args === null
    ? faulty("arguments_not_an_object")
    : { kind: "call", id, tool, arguments: args };
};

const askedCalls = (
  values: readonly unknown[],
  offered: ReadonlySet<string>,
): readonly AskedCall[] => {
  const used = new Set<string>();
  return values.map((value, index) => {
    const given = fieldsOf(value)?.["id"];
    let id =
      typeof given === "string" && given !== ""
        ? given
        : `call-${String(index + 1)}`;
    while (used.has(id)) {
      id = `${id}-${String(index + 1)}`;
    }
    used.add(id);
    return askedCall(value, id, offered);
  });
};

const callMarks = [
  /<\|?tool_call/iu,
  /<function[\s=>]/iu,
  /\[tool_calls?\]/iu,
  /<arg_key>/iu,
  /"(?:name|tool)"\s*:\s*"[^"]*"\s*,\s*"(?:arguments|parameters|args)"\s*:/u,
];

const writesACall = (text: string, offered: ReadonlySet<string>) =>
  callMarks.some((mark) => mark.test(text)) ||
  [...offered].some(
    (tool) =>
      text.includes(`${tool}(`) ||
      text.includes(`${tool}{`) ||
      text.replaceAll(/\s/gu, "").includes(`":"${tool}"`),
  );

const completeFinishes = new Set(["stop", "tool_calls", "function_call"]);

export const readAnswer = (
  answer: unknown,
  offered: ReadonlySet<string>,
): ReadAnswer => {
  const completion = fieldsOf(answer);
  const usage = completion === null ? null : usageOf(completion);
  const unusable = (why: UnusableReason): ReadAnswer => ({
    kind: "unusable",
    why,
    usage,
  });
  const errors = completion?.["errors"];
  if (
    completion?.["success"] === false ||
    (Array.isArray(errors) && errors.length > 0)
  ) {
    return unusable("platform_error");
  }
  const choices = completion?.["choices"];
  const choice = fieldsOf(Array.isArray(choices) ? choices[0] : null);
  const message = fieldsOf(choice?.["message"]);
  const content = message?.["content"] ?? null;
  const asked = message?.["tool_calls"] ?? [];
  if (
    choice === null ||
    message === null ||
    (content !== null && typeof content !== "string") ||
    !Array.isArray(asked)
  ) {
    return unusable("not_an_answer");
  }
  const finish = choice["finish_reason"];
  if (finish === "length") {
    return unusable("cut");
  }
  if (finish === "content_filter") {
    return unusable("filtered");
  }
  if (typeof finish !== "string" || !completeFinishes.has(finish)) {
    return unusable("unknown_finish");
  }
  if (typeof message["refusal"] === "string" && message["refusal"] !== "") {
    return unusable("refused");
  }
  const text = content === null || content.trim() === "" ? null : content;
  if (asked.length > 0) {
    return { kind: "calls", text, calls: askedCalls(asked, offered), usage };
  }
  if (
    (message["function_call"] ?? null) !== null ||
    (text !== null && writesACall(text, offered))
  ) {
    return unusable("call_not_in_its_place");
  }
  if (finish !== "stop") {
    return unusable("call_missing");
  }
  return text === null ? unusable("empty") : { kind: "end", text, usage };
};
