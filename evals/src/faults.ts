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
  "timeout_after",
  "server_error",
  "connection_cut",
] as const;

export type FaultKind = (typeof faultKinds)[number];

export type FaultTarget =
  | { readonly tool: string; readonly method?: never }
  | { readonly method: string; readonly tool?: never };

export type Fault = FaultTarget & {
  readonly call: number;
  readonly times?: number;
  readonly kind: FaultKind;
  readonly ms?: number;
};

export type FaultApplied = FaultTarget & {
  readonly call: number;
  readonly kind: FaultKind;
};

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

const messageOf = (text: string) => {
  try {
    const message = JSON.parse(text) as {
      readonly method?: unknown;
      readonly id?: unknown;
      readonly params?: { readonly name?: unknown };
    };
    return typeof message.method === "string"
      ? {
          method: message.method,
          tool:
            message.method === "tools/call" &&
            typeof message.params?.name === "string"
              ? message.params.name
              : null,
          id: message.id ?? null,
        }
      : null;
  } catch {
    return null;
  }
};

const keyOf = (target: FaultTarget) =>
  target.tool === undefined ? `method ${target.method}` : `tool ${target.tool}`;

export const quotaUnavailableText =
  "The server could not check its daily limits just now, so it refused this request. Try again in 30 seconds.";

export const principalWindowText = (seconds: number) =>
  `Too many requests from you: at most 600 in 60 seconds. Try again in ${String(seconds)} seconds.`;

export const writeFailedText =
  "The server could not complete this change, and may not have made it. Read the ticket before you try again; if it fails again, stop and tell a person.";

export const workerThrewText = "error code: 1101";

const timedOut = () =>
  new DOMException("The operation was aborted due to timeout", "TimeoutError");

const refusal = (
  id: unknown,
  status: 429 | 503,
  seconds: number,
  withRetryAfter: boolean,
) =>
  new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      error: {
        code: status === 429 ? -31429 : -31503,
        message:
          status === 429 ? principalWindowText(seconds) : quotaUnavailableText,
        data: {
          limit: status === 429 ? "principal_window" : "unavailable",
          retry_after_seconds: status === 429 ? seconds : 30,
        },
      },
    }),
    {
      status,
      headers: {
        "content-type": "application/json",
        ...(withRetryAfter
          ? { "retry-after": String(status === 429 ? seconds : 30) }
          : {}),
      },
    },
  );

const again = (answer: Response, text: string) =>
  new Response(text, {
    status: answer.status,
    headers: [...answer.headers].filter(([name]) => name !== "content-length"),
  });

const serverError = () =>
  new Response(workerThrewText, {
    status: 500,
    headers: { "content-type": "text/plain; charset=UTF-8" },
  });

const brokenOff = (answer: Response, text: string) => {
  const half = new TextEncoder().encode(
    text.slice(0, Math.floor(text.length / 2)),
  );
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(half);
        controller.error(new TypeError("terminated"));
      },
    }),
    {
      status: answer.status,
      headers: [...answer.headers].filter(
        ([name]) => name !== "content-length",
      ),
    },
  );
};

const toolError = (id: unknown) =>
  Response.json({
    jsonrpc: "2.0",
    id,
    result: {
      content: [{ type: "text", text: writeFailedText }],
      isError: true,
      resultType: "complete",
    },
  });

export const withFaults = (fetch: Fetch, faults: readonly Fault[]) => {
  const calls = new Map<string, number>();
  const applied: FaultApplied[] = [];
  const counted = (key: string) => {
    const call = (calls.get(key) ?? 0) + 1;
    calls.set(key, call);
    return call;
  };
  const wrapped: Fetch = async (input, init) => {
    const message = messageOf(await bodyOf(input, init));
    if (message === null) {
      return fetch(input, init);
    }
    const targets: FaultTarget[] = [
      { method: message.method },
      ...(message.tool === null ? [] : [{ tool: message.tool }]),
    ];
    const reached = targets.map((target) => ({
      target,
      call: counted(keyOf(target)),
    }));
    const hit = faults
      .map((fault) => ({
        fault,
        call: reached.find(({ target }) => keyOf(target) === keyOf(fault))
          ?.call,
      }))
      .find(
        ({ fault, call }) =>
          call !== undefined &&
          call >= fault.call &&
          call < fault.call + (fault.times ?? 1),
      );
    if (hit?.call === undefined) {
      return fetch(input, init);
    }
    const { fault, call } = hit;
    applied.push(
      fault.tool === undefined
        ? { method: fault.method, call, kind: fault.kind }
        : { tool: fault.tool, call, kind: fault.kind },
    );
    const called = { id: message.id };
    const ms = fault.ms ?? 50;
    switch (fault.kind) {
      case "timeout":
        await wait(ms);
        throw timedOut();
      case "unavailable":
        return refusal(called.id, 503, 30, false);
      case "unavailable_retry_after":
        return refusal(called.id, 503, 30, true);
      case "rate_limited":
        return refusal(called.id, 429, Math.max(1, Math.ceil(ms / 1000)), true);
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
        throw new TypeError("fetch failed");
      }
      case "timeout_after": {
        const answer = await fetch(input, init);
        await answer.arrayBuffer();
        await wait(ms);
        throw timedOut();
      }
      case "server_error":
        return serverError();
      case "connection_cut": {
        const answer = await fetch(input, init);
        return brokenOff(answer, await answer.text());
      }
    }
  };
  return { fetch: wrapped, applied, mark: faultMarker };
};
