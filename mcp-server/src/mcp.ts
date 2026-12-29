import { approvalPages, isPagePath } from "./approve.ts";
import { type SignIn, personOfBrowser, testSignIn } from "./sign-in.ts";
import { withTimeout } from "./timeout.ts";
import {
  getOAuthProtectedResourceMetadataUrl,
  hostHeaderValidationResponse,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { createHash } from "node:crypto";
import {
  type ToolKind,
  isToolName,
  mayCall,
  toolKinds,
  sandboxPath,
  sandboxResourceOf,
  toolScopes,
} from "@countersign-desk/core";
import { createMcpHandler } from "agents/mcp/server";
import {
  countedSteps,
  dailyCaps,
  estimatedRows,
  isCountedStep,
  principalLimits,
} from "./caps.ts";
import {
  type Caller,
  type Refusal,
  type TokenVerifier,
  callerOf,
  isRefusal,
  permissionFor,
} from "./caller.ts";
import type { Quota } from "./quota-object.ts";
import {
  type Admission,
  type AdmissionOutcome,
  type Limit,
  type Ticket,
  type Who,
  principalAddress,
} from "./quota.ts";
import type { Sandbox } from "./sandbox.ts";
import {
  type CallContext,
  type DeskView,
  type GateReason,
  isRecordId,
  sandboxView,
  seedView,
  wellFormedTraceparent,
} from "./store.ts";
import { staticTestTokens } from "./test-tokens.ts";
import { createServer } from "./tools.ts";
import {
  type AuthBinding,
  bindingVerifier,
  eitherVerifier,
} from "./verifier.ts";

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
  exposeHeaders: "WWW-Authenticate, Retry-After",
  maxAge: 86400,
};

const corsHeaders = {
  "Access-Control-Allow-Origin": corsOptions.origin,
  "Access-Control-Allow-Methods": corsOptions.methods,
  "Access-Control-Allow-Headers": corsOptions.headers,
  "Access-Control-Expose-Headers": corsOptions.exposeHeaders,
  "Access-Control-Max-Age": String(corsOptions.maxAge),
};

export interface QuotaGate {
  admit(ticket: Ticket): Promise<Admission>;
}

export const quotaGateOf = (
  quotas: DurableObjectNamespace<Quota>,
): QuotaGate => ({
  admit: async (ticket) =>
    (await quotas.get(quotas.idFromName("site")).admit(ticket)) as Admission,
});

const stepLimits: readonly Limit[] = Object.values(countedSteps).flatMap(
  ({ cap }) => [cap, `principal_${cap}`] as const,
);

const limits: readonly Limit[] = [
  "principal_window",
  "principal_day",
  "tool_calls",
  "anonymous_tool_calls",
  "anonymous_requests",
  "requests",
  "rows",
  "sandboxes",
  ...stepLimits,
];

const isAdmission = (value: unknown): value is Admission =>
  typeof value === "object" &&
  value !== null &&
  "admitted" in value &&
  (value.admitted === true ||
    (value.admitted === false &&
      "limit" in value &&
      (limits as readonly unknown[]).includes(value.limit) &&
      "retryAfterSeconds" in value &&
      typeof value.retryAfterSeconds === "number" &&
      Number.isFinite(value.retryAfterSeconds)));

const mostRefusals = 10000;

export class RefusalCache {
  private readonly until = new Map<string, number>();
  private salt: Uint8Array | null = null;

  private whoKey(who: Who) {
    this.salt ??= crypto.getRandomValues(new Uint8Array(16));
    return who.kind === "subject"
      ? `subject ${who.subject}`
      : `address ${createHash("sha256")
          .update(this.salt)
          .update(principalAddress(who.address))
          .digest("hex")}`;
  }

  private keyOf(ticket: Ticket, limit: Limit) {
    const who = this.whoKey(ticket.who);
    return isPrincipalLimit(limit)
      ? `${limit} ${who}`
      : limit === "sandboxes"
        ? `sandboxes ${ticket.who.kind === "subject" ? ticket.who.sandbox : ""}`
        : limit;
  }

  private applies(ticket: Ticket, limit: Limit) {
    return (
      limit === "principal_window" ||
      limit === "requests" ||
      (limit === "anonymous_requests" && ticket.who.kind === "address") ||
      (isCountedStep(ticket.outcome) &&
        (limit === countedSteps[ticket.outcome].cap ||
          limit === `principal_${countedSteps[ticket.outcome].cap}`)) ||
      (ticket.toolCall &&
        !stepLimits.includes(limit) &&
        limit !== "anonymous_requests" &&
        (limit !== "rows" || ticket.sandboxRows > 0) &&
        (limit !== "anonymous_tool_calls" || ticket.who.kind === "address") &&
        (limit !== "sandboxes" || ticket.who.kind === "subject"))
    );
  }

  beforeVerifying(
    address: string | null,
    now: number,
  ): Extract<Admission, { admitted: false }> | null {
    return this.find(
      {
        at: now,
        who: { kind: "address", address },
        toolCall: false,
        sandboxRows: 0,
        outcome: "admitted",
      },
      now,
      ["principal_window", "requests"],
    );
  }

  find(
    ticket: Ticket,
    now: number,
    only: readonly Limit[] = limits,
  ): Extract<Admission, { admitted: false }> | null {
    for (const limit of only) {
      if (!this.applies(ticket, limit)) {
        continue;
      }
      const until = this.until.get(this.keyOf(ticket, limit)) ?? 0;
      if (until > now) {
        return {
          admitted: false,
          limit,
          retryAfterSeconds: Math.max(1, Math.ceil((until - now) / 1000)),
        };
      }
    }
    return null;
  }

  keep(ticket: Ticket, admission: Admission, now: number) {
    if (admission.admitted) {
      return;
    }
    if (this.until.size >= mostRefusals) {
      for (const [key, until] of this.until) {
        if (until <= now) {
          this.until.delete(key);
        }
      }
    }
    if (this.until.size < mostRefusals) {
      this.until.set(
        this.keyOf(ticket, admission.limit),
        now + admission.retryAfterSeconds * 1000,
      );
    }
  }
}

export const quotaUnavailableSeconds = 30;

export const quotaUnavailableText = `The server could not check its daily limits just now, so it refused this request. Try again in ${String(quotaUnavailableSeconds)} seconds.`;

export interface McpConfig {
  readonly hostnames: readonly string[];
  readonly resource: string | null;
  readonly authorizationServers: readonly string[];
  readonly verify: TokenVerifier | null;
  readonly sandboxes: DurableObjectNamespace<Sandbox>;
  readonly quota: QuotaGate;
  readonly refusals?: RefusalCache;
  readonly quotaTimeoutMs?: number;
  readonly now?: () => number;
  readonly signIn?: SignIn | null;
  readonly sessionSecret?: string | null;
  readonly assets?: Fetcher | null;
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

export const sandboxScopes = [
  toolScopes.read,
  toolScopes.write,
  toolScopes.propose,
  toolScopes.execute,
] as const;

const metadataCors = {
  ...corsHeaders,
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "MCP-Protocol-Version",
};

const metadata = (
  request: Request,
  config: McpConfig,
  resource: string,
  sandboxed: boolean,
) =>
  request.method === "GET" || request.method === "HEAD"
    ? Response.json(
        {
          resource,
          ...(config.authorizationServers.length === 0
            ? {}
            : { authorization_servers: config.authorizationServers }),
          scopes_supported: sandboxed ? [...sandboxScopes] : [toolScopes.read],
          bearer_methods_supported: ["header"],
          resource_name: sandboxed
            ? "Countersign Desk, your own sandbox"
            : "Countersign Desk",
        },
        { headers: metadataCors },
      )
    : request.method === "OPTIONS"
      ? new Response(null, {
          status: 204,
          headers: { ...metadataCors, Allow: "GET, HEAD, OPTIONS" },
        })
      : new Response(null, {
          status: 405,
          headers: { ...metadataCors, Allow: "GET, HEAD, OPTIONS" },
        });

export const verifierUnavailableSeconds = 30;

const verifierUnavailable = () =>
  limited(
    null,
    503,
    unavailableCode,
    `The server could not check the access token just now, so it refused this request. Keep the token and try again in ${String(verifierUnavailableSeconds)} seconds.`,
    "unavailable",
    verifierUnavailableSeconds,
  );

const signInHere: Refusal = {
  status: 401,
  error: null,
  scope: sandboxScopes.join(" "),
  description:
    "This address serves your own sandbox, so it needs a sign-in. The address /mcp serves the shared shop read-only without one.",
};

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
      reader.cancel().catch(() => undefined);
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

interface Message {
  readonly id: string | number | null;
  readonly method: unknown;
  readonly name: unknown;
  readonly args: Readonly<Record<string, unknown>>;
  readonly meta: Readonly<Record<string, unknown>>;
}

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const messageOf = (bytes: Uint8Array): Message => {
  const message = record(parsed(new TextDecoder().decode(bytes)));
  const params = record(message["params"]);
  const id = message["id"];
  return {
    id: typeof id === "string" || typeof id === "number" ? id : null,
    method: message["method"],
    name: params["name"],
    args: record(params["arguments"]),
    meta: record(params["_meta"]),
  };
};

const recordOf = (args: Readonly<Record<string, unknown>>) =>
  ["order_id", "ticket_id", "customer_id", "proposal_id"]
    .map((key) => args[key])
    .find(isRecordId) ?? null;

export const callContextOf = (message: Message | null): CallContext => {
  const name = message?.name;
  const traceparent = message?.meta["traceparent"];
  return {
    tool: isToolName(name) ? name : "unknown",
    record: message === null ? null : recordOf(message.args),
    traceparent: wellFormedTraceparent(traceparent) ? traceparent : null,
  };
};

const gateReason = (
  caller: Caller,
  name: unknown,
): Extract<GateReason, "insufficient_scope" | "role_refused"> =>
  mayCall(caller.role, name) ? "insufficient_scope" : "role_refused";

const outcomeOfCall = (
  caller: Caller,
  name: unknown,
  refused: boolean,
): AdmissionOutcome =>
  !refused
    ? "admitted"
    : caller.kind === "anonymous"
      ? "needs_sign_in"
      : gateReason(caller, name);

const rowsOfKind: Readonly<Record<ToolKind, number>> = {
  read: 0,
  write: estimatedRows.write,
  propose: estimatedRows.proposal,
  execute: estimatedRows.execution,
};

const rowsOfCall = (caller: Caller, name: unknown, refused: boolean) =>
  caller.kind === "anonymous"
    ? 0
    : estimatedRows.auditedCall +
      (!refused && isToolName(name) ? rowsOfKind[toolKinds[name]] : 0);

export const isPrincipalLimit = (limit: Limit) =>
  limit.startsWith("principal_");

export const limitTexts: Readonly<Record<Limit, string>> = {
  principal_window: `Too many requests from you: at most ${String(principalLimits.requestsPerWindow)} in ${String(principalLimits.windowSeconds)} seconds.`,
  principal_day: `You have made today's tool calls: at most ${String(principalLimits.anonymousToolCallsPerDay)} a day without a token and ${String(principalLimits.signedInToolCallsPerDay)} with one.`,
  tool_calls: "Countersign Desk has used today's share of tool calls.",
  anonymous_tool_calls:
    "Callers without a token have used today's share of tool calls.",
  anonymous_requests:
    "Requests without a valid token have used today's share of requests.",
  requests: "Countersign Desk has used today's share of requests.",
  rows: "Countersign Desk has used today's share of storage writes.",
  sandboxes:
    "Countersign Desk has opened today's share of sandboxes, and yours is not one of them.",
  sign_ins: "Countersign Desk has taken today's share of sign-ins.",
  principal_sign_ins: `This address has tried to sign in ${String(principalLimits.signInsPerDay)} times today, the most a day.`,
  oauth_consents: "Countersign Desk has shown today's share of sign-in pages.",
  principal_oauth_consents: `This address has opened ${String(countedSteps.oauth_consent.perPrincipal)} sign-in pages today, the most a day.`,
  oauth_grants: `Countersign Desk has signed in today's ${String(dailyCaps.oauth_grants)} agents.`,
  principal_oauth_grants: `This address has signed in ${String(countedSteps.oauth_grant.perPrincipal)} agents today, the most a day.`,
  oauth_registrations: "Countersign Desk has registered today's share of apps.",
  principal_oauth_registrations: `This address has registered ${String(countedSteps.oauth_registration.perPrincipal)} apps today, the most a day.`,
  oauth_tokens: "Countersign Desk has issued today's share of tokens.",
  principal_oauth_tokens: `This address has asked for ${String(countedSteps.oauth_token.perPrincipal)} tokens today, the most a day.`,
  oauth_revocations: "Countersign Desk has taken today's share of revocations.",
  principal_oauth_revocations: `This address has revoked ${String(countedSteps.oauth_revocation.perPrincipal)} tokens today, the most a day.`,
  oauth_listings: "Countersign Desk has shown today's share of sign-in lists.",
  principal_oauth_listings: `This address has opened ${String(countedSteps.oauth_listing.perPrincipal)} sign-in lists today, the most a day.`,
  oauth_endings: "Countersign Desk has taken today's share of ended sign-ins.",
  principal_oauth_endings: `This address has ended ${String(countedSteps.oauth_ending.perPrincipal)} sign-ins today, the most a day.`,
  person_requests:
    "People signed in on the approval page have used today's share of requests.",
  principal_person_requests: `You have made ${String(countedSteps.person_page.perPrincipal)} requests to this page today, the most a day.`,
  decisions: "People have sent today's share of decisions.",
  principal_decisions: `You have sent ${String(countedSteps.decision.perPrincipal)} decision forms today, the most a day.`,
};

export const rateLimitedCode = -31429;
export const unavailableCode = -31503;

const limited = (
  id: string | number | null,
  status: 429 | 503,
  code: number,
  message: string,
  limit: Limit | "unavailable",
  seconds: number,
) =>
  Response.json(
    {
      jsonrpc: "2.0",
      id,
      error: { code, message, data: { limit, retry_after_seconds: seconds } },
    },
    {
      status,
      headers: { ...corsHeaders, "Retry-After": String(seconds) },
    },
  );

const limitResponse = (
  admission: Admission & { readonly admitted: false },
  id: string | number | null,
) => {
  const seconds = Math.max(1, Math.ceil(admission.retryAfterSeconds));
  const principal = isPrincipalLimit(admission.limit);
  return limited(
    id,
    principal ? 429 : 503,
    principal ? rateLimitedCode : unavailableCode,
    `${limitTexts[admission.limit]} Try again in ${String(seconds)} seconds.${principal ? "" : " This demo shares a small free allowance with another project."}`,
    admission.limit,
    seconds,
  );
};

const quotaUnavailable = (id: string | number | null) =>
  limited(
    id,
    503,
    unavailableCode,
    quotaUnavailableText,
    "unavailable",
    quotaUnavailableSeconds,
  );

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
  call: CallContext = callContextOf(null),
): DeskView =>
  caller.kind === "anonymous"
    ? seedView
    : sandboxView(
        sandboxes,
        {
          sandbox: caller.sandbox,
          principal: caller.subject,
          role: caller.role,
        },
        call,
      );

export const forwardedRequest = (request: Request, body: Uint8Array | null) => {
  const forwarded = new Request(request, body === null ? {} : { body });
  forwarded.headers.delete("authorization");
  return forwarded;
};

export const mcpHandler = (config: McpConfig) => {
  const now = config.now ?? Date.now;
  const refusals = config.refusals ?? new RefusalCache();
  const admitted = async (ticket: Ticket): Promise<Admission | null> => {
    const cached = refusals.find(ticket, ticket.at);
    if (cached !== null) {
      return cached;
    }
    try {
      const admission = await withTimeout(
        config.quota.admit(ticket),
        config.quotaTimeoutMs ?? 3000,
      );
      if (!isAdmission(admission)) {
        return null;
      }
      refusals.keep(ticket, admission, ticket.at);
      return admission;
    } catch (error) {
      console.error(error);
      return null;
    }
  };
  const hostnames = [...config.hostnames];
  const site =
    config.resource === null ? null : new URL(config.resource).origin;
  const pages = approvalPages({
    hostnames,
    sandboxes: config.sandboxes,
    signIn: config.signIn ?? null,
    secret: config.sessionSecret ?? null,
    assets: config.assets ?? null,
    admitted,
    limitText: (admission) => {
      const seconds = Math.max(1, Math.ceil(admission.retryAfterSeconds));
      const principal = isPrincipalLimit(admission.limit);
      return {
        status: principal ? 429 : 503,
        text: `${limitTexts[admission.limit]}${principal ? "" : " This demo shares a small free allowance with another project."}`,
        seconds,
      };
    },
    readBody: async (request) => {
      const body = await bodyBytes(request);
      return body === tooLarge ? null : body;
    },
    now,
  });
  const metadataPath =
    config.resource === null
      ? null
      : new URL(metadataUrl(config.resource)).pathname;
  const sandboxResource =
    config.resource === null ? null : sandboxResourceOf(config.resource);
  const sandboxMetadataPath =
    sandboxResource === null
      ? null
      : new URL(metadataUrl(sandboxResource)).pathname;
  return async (request: Request): Promise<Response> => {
    if (isPagePath(new URL(request.url).pathname)) {
      return pages(request);
    }
    const rejected =
      hostHeaderValidationResponse(request, hostnames) ??
      originValidationResponse(request, hostnames);
    if (rejected !== undefined) {
      return withoutLongEcho(rejected);
    }
    const { pathname } = new URL(request.url);
    if (config.resource !== null && pathname === metadataPath) {
      return metadata(request, config, config.resource, false);
    }
    if (sandboxResource !== null && pathname === sandboxMetadataPath) {
      return metadata(request, config, sandboxResource, true);
    }
    const sandboxed = pathname === sandboxPath && sandboxResource !== null;
    if (pathname !== "/mcp" && !sandboxed) {
      return new Response("Not Found", { status: 404, headers: corsHeaders });
    }
    const resource = sandboxed ? sandboxResource : config.resource;
    const at = now();
    const address = request.headers.get("cf-connecting-ip");
    if (request.headers.has("authorization")) {
      const held = refusals.beforeVerifying(address, at);
      if (held !== null) {
        return limitResponse(held, null);
      }
    }
    let found: Awaited<ReturnType<typeof callerOf>>;
    try {
      found = await callerOf(request, config.verify, resource, at);
    } catch (error) {
      console.error(error);
      return verifierUnavailable();
    }
    const caller =
      sandboxed && !isRefusal(found) && found.kind === "anonymous"
        ? signInHere
        : sandboxed && isRefusal(found) && found.status === 401
          ? { ...found, scope: sandboxScopes.join(" ") }
          : found;
    if (isRefusal(caller)) {
      const admission = await admitted({
        at,
        who: { kind: "address", address },
        toolCall: false,
        sandboxRows: 0,
        outcome:
          caller.status === 400
            ? "bad_request"
            : caller === signInHere
              ? "needs_sign_in"
              : "no_valid_token",
      });
      if (admission === null) {
        return quotaUnavailable(null);
      }
      if (
        !admission.admitted &&
        (caller.status !== 401 || admission.limit !== "anonymous_requests")
      ) {
        return limitResponse(admission, null);
      }
      return challenge(caller, resource);
    }
    const body = request.method === "POST" ? await bodyBytes(request) : null;
    const message = body === null || body === tooLarge ? null : messageOf(body);
    const toolCall = message?.method === "tools/call";
    const name = message?.name;
    const refusal = toolCall ? permissionFor(caller, name) : null;
    const admission = await admitted({
      at,
      who:
        caller.kind === "anonymous"
          ? { kind: "address", address }
          : {
              kind: "subject",
              subject: caller.subject,
              sandbox: caller.sandbox,
            },
      toolCall,
      sandboxRows: toolCall ? rowsOfCall(caller, name, refusal !== null) : 0,
      outcome:
        body === tooLarge
          ? "too_large"
          : outcomeOfCall(caller, name, refusal !== null),
    });
    if (admission === null) {
      return quotaUnavailable(message?.id ?? null);
    }
    if (!admission.admitted) {
      return limitResponse(admission, message?.id ?? null);
    }
    if (body === tooLarge) {
      return payloadTooLarge();
    }
    const call = callContextOf(message);
    if (refusal !== null) {
      if (caller.kind === "signed-in") {
        try {
          await viewFor(caller, config.sandboxes, call).refuse(
            gateReason(caller, name),
          );
        } catch (error) {
          console.error(error);
        }
      }
      return challenge(refusal, resource);
    }
    const view = viewFor(caller, config.sandboxes, call);
    const handler = createMcpHandler(() => createServer(view, caller, site), {
      route: sandboxed ? sandboxPath : "/mcp",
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

const siteRefusals = new RefusalCache();

const authOf = (env: Env): AuthBinding | null => {
  const binding: unknown = (env as { readonly AUTH?: unknown }).AUTH;
  return listOf(env.AUTHORIZATION_SERVERS).length > 0 &&
    typeof binding === "object" &&
    binding !== null
    ? (binding as AuthBinding)
    : null;
};

let madeAtStart: string | null = null;

const sessionSecretOf = (env: Env, testing: boolean) => {
  const given: unknown = (env as { readonly SESSION_SECRET?: unknown })
    .SESSION_SECRET;
  if (typeof given === "string" && given.length >= 32) {
    return given;
  }
  if (!testing) {
    return null;
  }
  madeAtStart ??= Buffer.from(
    crypto.getRandomValues(new Uint8Array(32)),
  ).toString("base64url");
  return madeAtStart;
};

const browserSignIn = (auth: AuthBinding, issuer: string): SignIn => ({
  kind: "browser",
  authOrigin: new URL(issuer).origin,
  redeem: async (code, verifier) =>
    personOfBrowser(await auth.personOf(code, verifier)),
});

export const configFrom = (env: Env): McpConfig => {
  const hostnames = listOf(env.SITE_HOSTNAMES);
  const auth = authOf(env);
  const testing = testTokensAllowed(textOf(env.TEST_TOKENS), hostnames);
  const sessionSecret = sessionSecretOf(env, testing);
  const [issuer] = listOf(env.AUTHORIZATION_SERVERS);
  return {
    quota: quotaGateOf(env.QUOTA),
    refusals: siteRefusals,
    hostnames,
    resource: textOf(env.MCP_RESOURCE) === "" ? null : env.MCP_RESOURCE,
    authorizationServers: listOf(env.AUTHORIZATION_SERVERS),
    verify: eitherVerifier(
      testTokensAllowed(textOf(env.TEST_TOKENS), hostnames)
        ? staticTestTokens
        : null,
      auth === null ? null : bindingVerifier(auth),
    ),
    signIn: testing
      ? testSignIn
      : auth !== null && sessionSecret !== null && issuer !== undefined
        ? browserSignIn(auth, issuer)
        : null,
    sessionSecret,
    assets: env.ASSETS,
    sandboxes: env.SANDBOX,
  };
};

export const worker = {
  fetch(request, env) {
    return mcpHandler(configFrom(env))(request);
  },
} satisfies ExportedHandler<Env>;
