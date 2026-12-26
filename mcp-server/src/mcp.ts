import {
  getOAuthProtectedResourceMetadataUrl,
  hostHeaderValidationResponse,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { toolScopes } from "@countersign-desk/core";
import { createMcpHandler } from "agents/mcp/server";
import {
  type Caller,
  type Refusal,
  type TokenVerifier,
  callerOf,
  isRefusal,
  permissionFor,
} from "./caller.ts";
import type { Sandbox } from "./sandbox.ts";
import { type ReadView, sandboxView, seedView } from "./store.ts";
import { staticTestTokens } from "./test-tokens.ts";
import { createServer } from "./tools.ts";

export const maxRequestBytes = 16 * 1024;
export const maxErrorMessageLength = 200;

export const localHostnames = ["localhost", "127.0.0.1", "[::1]"];

export const listOf = (configured: string) =>
  configured
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");

export const siteHostnames = listOf;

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

const corsOptions = {
  origin: "*",
  methods: "POST, OPTIONS",
  headers:
    "Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Method, Mcp-Name",
  exposeHeaders: "WWW-Authenticate",
  maxAge: 86400,
};

const corsHeaders = {
  "Access-Control-Allow-Origin": corsOptions.origin,
  "Access-Control-Allow-Methods": corsOptions.methods,
  "Access-Control-Allow-Headers": corsOptions.headers,
  "Access-Control-Expose-Headers": corsOptions.exposeHeaders,
  "Access-Control-Max-Age": String(corsOptions.maxAge),
};

export interface McpConfig {
  readonly hostnames: readonly string[];
  readonly resource: string | null;
  readonly authorizationServers: readonly string[];
  readonly verify: TokenVerifier | null;
  readonly sandboxes: DurableObjectNamespace<Sandbox>;
  readonly now?: () => number;
}

const metadataUrl = (resource: string) =>
  getOAuthProtectedResourceMetadataUrl(new URL(resource));

export const challenge = (refusal: Refusal, resource: string | null) =>
  Response.json(
    {
      ...(refusal.error === null ? {} : { error: refusal.error }),
      error_description: refusal.description,
    },
    {
      status: refusal.status,
      headers: {
        ...corsHeaders,
        "WWW-Authenticate": [
          'Bearer realm="countersign-desk"',
          ...(resource === null
            ? []
            : [`resource_metadata="${metadataUrl(resource)}"`]),
          ...(refusal.scope === null ? [] : [`scope="${refusal.scope}"`]),
          ...(refusal.error === null
            ? []
            : [
                `error="${refusal.error}"`,
                `error_description="${refusal.description}"`,
              ]),
        ].join(", "),
      },
    },
  );

const metadata = (request: Request, config: McpConfig, resource: string) =>
  request.method === "GET" || request.method === "HEAD"
    ? Response.json(
        {
          resource,
          ...(config.authorizationServers.length === 0
            ? {}
            : { authorization_servers: config.authorizationServers }),
          scopes_supported: [toolScopes.read],
          bearer_methods_supported: ["header"],
          resource_name: "Countersign Desk",
        },
        { headers: corsHeaders },
      )
    : new Response(null, {
        status: 405,
        headers: { ...corsHeaders, Allow: "GET, HEAD" },
      });

const tooLarge = Symbol("too large");

const bodyBytes = async (request: Request) => {
  const reader = request.body?.getReader();
  if (reader === undefined) {
    return new Uint8Array();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maxRequestBytes) {
      await reader.cancel();
      return tooLarge;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

const calledTool = (bytes: Uint8Array): unknown => {
  const message = parsed(new TextDecoder().decode(bytes));
  return typeof message === "object" &&
    message !== null &&
    "method" in message &&
    message.method === "tools/call" &&
    "params" in message &&
    typeof message.params === "object" &&
    message.params !== null &&
    "name" in message.params
    ? message.params.name
    : undefined;
};

const payloadTooLarge = () =>
  Response.json(
    {
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: `Payload Too Large: Request body must not exceed ${String(maxRequestBytes)} bytes`,
      },
      id: null,
    },
    { status: 413, headers: corsHeaders },
  );

export const viewFor = (
  caller: Caller,
  sandboxes: DurableObjectNamespace<Sandbox>,
): ReadView =>
  caller.kind === "anonymous"
    ? seedView
    : sandboxView(sandboxes, {
        sandbox: caller.sandbox,
        principal: caller.subject,
      });

export const forwardedRequest = (request: Request, body: Uint8Array | null) => {
  const forwarded = new Request(request, body === null ? {} : { body });
  forwarded.headers.delete("authorization");
  return forwarded;
};

export const mcpHandler = (config: McpConfig) => {
  const now = config.now ?? Date.now;
  const hostnames = [...config.hostnames];
  const metadataPath =
    config.resource === null
      ? null
      : new URL(metadataUrl(config.resource)).pathname;
  return async (request: Request): Promise<Response> => {
    const rejected =
      hostHeaderValidationResponse(request, hostnames) ??
      originValidationResponse(request, hostnames);
    if (rejected !== undefined) {
      return withoutLongEcho(rejected);
    }
    const { pathname } = new URL(request.url);
    if (config.resource !== null && pathname === metadataPath) {
      return metadata(request, config, config.resource);
    }
    if (pathname !== "/mcp") {
      return new Response("Not Found", { status: 404, headers: corsHeaders });
    }
    const caller = await callerOf(
      request,
      config.verify,
      config.resource,
      now(),
    );
    if (isRefusal(caller)) {
      return challenge(caller, config.resource);
    }
    const body = request.method === "POST" ? await bodyBytes(request) : null;
    if (body === tooLarge) {
      return payloadTooLarge();
    }
    const refusal =
      body === null ? null : permissionFor(caller, calledTool(body));
    if (refusal !== null) {
      return challenge(refusal, config.resource);
    }
    const view = viewFor(caller, config.sandboxes);
    const handler = createMcpHandler(() => createServer(view, caller), {
      allowedHostnames: hostnames,
      allowedOriginHostnames: hostnames,
      legacy: "reject",
      maxRequestBodySize: maxRequestBytes,
      corsOptions,
    });
    return withoutLongEcho(
      await handler.fetch(forwardedRequest(request, body)),
    );
  };
};

const textOf = (value: string): string => value;

export const testTokensAllowed = (
  setting: string,
  hostnames: readonly string[],
) =>
  setting === "enabled" &&
  hostnames.every((name) => localHostnames.includes(name));

export const configFrom = (env: Env): McpConfig => {
  const hostnames = listOf(env.SITE_HOSTNAMES);
  return {
    hostnames,
    resource: textOf(env.MCP_RESOURCE) === "" ? null : env.MCP_RESOURCE,
    authorizationServers: listOf(env.AUTHORIZATION_SERVERS),
    verify: testTokensAllowed(textOf(env.TEST_TOKENS), hostnames)
      ? staticTestTokens
      : null,
    sandboxes: env.SANDBOX,
  };
};

export const worker = {
  fetch(request, env) {
    return mcpHandler(configFrom(env))(request);
  },
} satisfies ExportedHandler<Env>;
