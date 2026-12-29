import { type Answer, type Api, HttpError } from "../golden/agents.ts";

export type Fetch = (
  input: Request | string | URL,
  init?: RequestInit,
) => Promise<Response>;

const protocolVersion = "2026-07-28";

interface RpcResult {
  readonly error?: { readonly message?: unknown };
  readonly result?: {
    readonly isError?: boolean;
    readonly structuredContent?: Readonly<Record<string, unknown>>;
    readonly content?: readonly { readonly text?: unknown }[];
    readonly tools?: Answer["tools"];
  };
}

const answerOf = (body: RpcResult): Answer => {
  const structured = body.result?.structuredContent ?? null;
  const text =
    typeof body.error?.message === "string"
      ? body.error.message
      : (body.result?.content ?? [])
          .map((part) => String(part.text ?? ""))
          .join("\n");
  return {
    isError: body.error !== undefined || body.result?.isError === true,
    structured,
    text: structured === null ? text : JSON.stringify(structured),
    ...(body.result?.tools === undefined ? {} : { tools: body.result.tools }),
  };
};

export const connect = (fetcher: Fetch, base: URL, token: string): Api => {
  let id = 0;
  const rpc = async (
    method: "tools/list" | "tools/call",
    params: Readonly<Record<string, unknown>>,
  ): Promise<Answer> => {
    id += 1;
    const response = await fetcher(new URL("/mcp", base), {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": protocolVersion,
        "mcp-method": method,
        ...(method === "tools/call"
          ? { "mcp-name": String(params["name"]) }
          : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": protocolVersion,
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    const text = await response.text();
    if (response.status !== 200) {
      throw new HttpError(response.status, text);
    }
    return answerOf(JSON.parse(text) as RpcResult);
  };
  return {
    list: () => rpc("tools/list", {}),
    call: (tool, args) => rpc("tools/call", { name: tool, arguments: args }),
  };
};
