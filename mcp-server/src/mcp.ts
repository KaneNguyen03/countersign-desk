import { createMcpHandler } from "agents/mcp/server";
import { type ReadView, seedView } from "./store.ts";
import { createServer } from "./tools.ts";

export const maxRequestBytes = 16 * 1024;
export const maxErrorMessageLength = 200;

export const localHostnames = ["localhost", "127.0.0.1", "[::1]"];

export const siteHostnames = (configured: string) =>
  configured
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");

const tooLong = (
  body: unknown,
): body is { error: { code: unknown; message: string } } =>
  typeof body === "object" &&
  body !== null &&
  "error" in body &&
  typeof body.error === "object" &&
  body.error !== null &&
  "message" in body.error &&
  typeof body.error.message === "string" &&
  body.error.message.length > maxErrorMessageLength;

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const withoutLongEcho = async (response: Response) => {
  if (!response.headers.get("content-type")?.startsWith("application/json")) {
    return response;
  }
  const text = await response.text();
  const body = parsed(text);
  const rewritten = tooLong(body)
    ? JSON.stringify({
        ...body,
        error: {
          code: body.error.code,
          message: `Refused with JSON-RPC error ${String(body.error.code)}. The details are withheld because they would repeat a long part of the request. Check the MCP-Protocol-Version, Mcp-Method and Mcp-Name headers against the body.`,
        },
      })
    : text;
  return new Response(rewritten, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};

export const mcpHandler = (
  hostnames: readonly string[],
  view: ReadView = seedView,
) => {
  const handler = createMcpHandler(() => createServer(view), {
    allowedHostnames: [...hostnames],
    allowedOriginHostnames: [...hostnames],
    legacy: "reject",
    maxRequestBodySize: maxRequestBytes,
  });
  return async (request: Request, env: unknown, ctx: ExecutionContext) =>
    withoutLongEcho(await handler(request, env, ctx));
};
