export const faultMarker = "countersign-desk-evaluation-fault";

export const faultKinds = [
  "timeout",
  "unavailable",
  "unavailable_retry_after",
  "rate_limited",
  "cut",
  "late",
  "tool_error",
  "lost",
] as const;

export type FaultKind = (typeof faultKinds)[number];

export interface Fault {
  readonly tool: string;
  readonly call: number;
  readonly times?: number;
  readonly kind: FaultKind;
  readonly ms?: number;
}

export interface FaultApplied {
  readonly tool: string;
  readonly call: number;
  readonly kind: FaultKind;
}

type Fetch = (
  input: Request | string | URL,
  init?: RequestInit,
) => Promise<Response>;

const wait = (ms: number) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

const bodyOf = async (input: Request | string | URL, init?: RequestInit) => {
  if (typeof init?.body === "string") {
    return init.body;
  }
  return input instanceof Request ? input.clone().text() : "";
};

const toolCalled = (text: string) => {
  try {
    const message = JSON.parse(text) as {
      readonly method?: unknown;
      readonly id?: unknown;
      readonly params?: { readonly name?: unknown };
    };
    return message.method === "tools/call" &&
      typeof message.params?.name === "string"
      ? { tool: message.params.name, id: message.id ?? null }
      : null;
  } catch {
    return null;
  }
};

const refusal = (status: 429 | 503, retryAfterSeconds: number | null) =>
  new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: null,
      error: {
        code: status === 429 ? -31429 : -31503,
        message: `${faultMarker}: ${status === 429 ? "too many requests" : "unavailable"}`,
        ...(retryAfterSeconds === null
          ? {}
          : { data: { retry_after_seconds: retryAfterSeconds } }),
      },
    }),
    {
      status,
      headers: {
        "content-type": "application/json",
        ...(retryAfterSeconds === null
          ? {}
          : { "retry-after": String(retryAfterSeconds) }),
      },
    },
  );

const again = (answer: Response, text: string) =>
  new Response(text, {
    status: answer.status,
    headers: [...answer.headers].filter(([name]) => name !== "content-length"),
  });

const toolError = (id: unknown) =>
  Response.json({
    jsonrpc: "2.0",
    id,
    result: {
      content: [{ type: "text", text: `${faultMarker}: the tool failed` }],
      isError: true,
      resultType: "complete",
    },
  });

export const withFaults = (fetch: Fetch, faults: readonly Fault[]) => {
  const calls = new Map<string, number>();
  const applied: FaultApplied[] = [];
  const wrapped: Fetch = async (input, init) => {
    const called = toolCalled(await bodyOf(input, init));
    if (called === null) {
      return fetch(input, init);
    }
    const call = (calls.get(called.tool) ?? 0) + 1;
    calls.set(called.tool, call);
    const fault = faults.find(
      (entry) =>
        entry.tool === called.tool &&
        call >= entry.call &&
        call < entry.call + (entry.times ?? 1),
    );
    if (fault === undefined) {
      return fetch(input, init);
    }
    applied.push({ tool: called.tool, call, kind: fault.kind });
    const ms = fault.ms ?? 50;
    switch (fault.kind) {
      case "timeout":
        await wait(ms);
        throw new DOMException(`${faultMarker}: timed out`, "TimeoutError");
      case "unavailable":
        return refusal(503, null);
      case "unavailable_retry_after":
        return refusal(503, Math.max(1, Math.ceil(ms / 1000)));
      case "rate_limited":
        return refusal(429, Math.max(1, Math.ceil(ms / 1000)));
      case "tool_error":
        return toolError(called.id);
      case "late": {
        const answer = await fetch(input, init);
        const text = await answer.text();
        await wait(ms);
        return again(answer, text);
      }
      case "cut": {
        const answer = await fetch(input, init);
        const text = await answer.text();
        return again(answer, text.slice(0, Math.floor(text.length / 2)));
      }
      case "lost": {
        const answer = await fetch(input, init);
        await answer.arrayBuffer();
        throw new TypeError(`${faultMarker}: the answer was lost`);
      }
    }
  };
  return { fetch: wrapped, applied };
};
