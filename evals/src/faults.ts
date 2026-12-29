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

const errorPage = `<!DOCTYPE html>
<html lang="en-US">
<head><title>Worker threw exception | Cloudflare</title></head>
<body>
<h1>Error 1101</h1>
<h2>Worker threw exception</h2>
<p>${faultMarker}: the Worker could not answer.</p>
</body>
</html>
`;

const serverError = () =>
  new Response(errorPage, {
    status: 500,
    headers: { "content-type": "text/html; charset=UTF-8" },
  });

const brokenOff = (answer: Response, text: string) => {
  const half = new TextEncoder().encode(
    text.slice(0, Math.floor(text.length / 2)),
  );
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(half);
        controller.error(new TypeError(`${faultMarker}: terminated`));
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
      content: [{ type: "text", text: `${faultMarker}: the tool failed` }],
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
      case "timeout_after": {
        const answer = await fetch(input, init);
        await answer.arrayBuffer();
        await wait(ms);
        throw new DOMException(`${faultMarker}: timed out`, "TimeoutError");
      }
      case "server_error":
        return serverError();
      case "connection_cut": {
        const answer = await fetch(input, init);
        return brokenOff(answer, await answer.text());
      }
    }
  };
  return { fetch: wrapped, applied };
};
