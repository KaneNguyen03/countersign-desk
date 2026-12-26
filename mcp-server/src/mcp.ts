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
): body is { error: { code: unknown; message: string; data?: unknown } } =>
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

const withheld = "The details are withheld because they are long.";

const adviceByCode = new Map<unknown, string>([
  [
    -32602,
    "The params do not match the method's schema: params._meta must hold io.modelcontextprotocol/protocolVersion and io.modelcontextprotocol/clientCapabilities, and in tools/call arguments must be an object.",
  ],
  [
    -32020,
    "The MCP-Protocol-Version, Mcp-Method and Mcp-Name headers must be present and equal the body's protocol version, method and params.name.",
  ],
  [-32022, "This server speaks only the protocol versions in data.supported."],
]);

const advice = (status: number, code: unknown) =>
  status === 403
    ? "This request's Host or Origin is not one of this site's host names."
    : (adviceByCode.get(code) ??
      `Refused with JSON-RPC error ${String(code)}.`);

const keptData = (code: unknown, data: unknown) =>
  typeof data !== "object" || data === null
    ? {}
    : code === -32022 && "supported" in data
      ? { data: { supported: data.supported } }
      : code === -32602 && "envelope" in data
        ? { data: { envelope: data.envelope } }
        : {};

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
          message: `${advice(response.status, body.error.code)} ${withheld}`,
          ...keptData(body.error.code, body.error.data),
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
