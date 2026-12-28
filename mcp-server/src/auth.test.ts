import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMcpHandler } from "agents/mcp/server";
import { type Caller, anonymous } from "./caller.ts";
import { countedSteps } from "./caps.ts";
import type { Limit, Ticket, Who } from "./quota.ts";
import { toolNames } from "@countersign-desk/core";
import { createServer, readToolNames } from "./tools.ts";
import { testSignIn } from "./sign-in.ts";
import {
  type Exchange,
  call,
  configFor,
  type SandboxCall,
  fakeQuotas,
  recordingQuota,
  fakeSandboxes,
  handlerFor,
  listTools,
  metaFor,
  protocolVersion,
  rpcError,
  send,
} from "./exchange.fixture.ts";
import {
  type QuotaGate,
  RefusalCache,
  callContextOf,
  configFrom,
  forwardedRequest,
  quotaUnavailableSeconds,
  rateLimitedCode,
  unavailableCode,
  maxRequestBytes,
  mcpHandler,
  testTokensAllowed,
  viewFor,
  worker,
} from "./mcp.ts";
import {
  type Overlay,
  type DeskView,
  emptyOverlay,
  sandboxView,
  seedView,
  viewOf,
} from "./store.ts";
import {
  staticTestTokens,
  testTokenAudience,
  testTokens,
} from "./test-tokens.ts";

const metadataPath = "/.well-known/oauth-protected-resource/mcp";
const metadataUrl = `http://localhost:8787${metadataPath}`;

const at = "2026-12-26T09:00:00.000Z";

const note = (body: string) => ({
  id: 1,
  ticket_id: "T-1007",
  body,
  written_at: at,
});

const agentOverlay: Overlay = {
  ...emptyOverlay,
  notes: [note("Written in the agent's own sandbox.")],
  credits: [{ id: 1, order_id: "KC-10482", cents: 1800, credited_at: at }],
  creditItems: [{ credit_id: 1, sku: "KC-GR-02", quantity: 1 }],
  erasures: [{ customer_id: "C-0035", erased_at: at }],
};

const otherOverlay: Overlay = {
  ...emptyOverlay,
  notes: [note("Written in the other agent's sandbox.")],
};

const sandboxViews: Readonly<Record<string, DeskView>> = {
  "sandbox-agent": viewOf(agentOverlay),
  "sandbox-other-agent": viewOf(otherOverlay),
};

const tenancy = () => {
  const touched: string[] = [];
  const calls: SandboxCall[] = [];
  const handler = handlerFor({
    sandboxes: fakeSandboxes(
      (sandbox) => sandboxViews[sandbox] ?? seedView,
      touched,
      calls,
    ),
  });
  return { handler, touched, calls };
};

const noteOf = (exchange: Exchange) => {
  const notes = exchange.body.result?.structuredContent?.["internal_notes"] as
    readonly { readonly body: { readonly untrusted: string } }[] | undefined;
  return notes?.map((note) => note.body.untrusted) ?? [];
};

const challengeOf = (exchange: Exchange) =>
  exchange.headers.get("www-authenticate") ?? "";

describe("a refusal by the specification", () => {
  it("is 401 with a challenge naming the metadata and the scope, and no error code, when an anonymous caller asks for a tool that needs a token", async () => {
    const exchange = await call("add_internal_note", {
      ticket_id: "T-1007",
      body: "x",
    });
    expect(exchange.status).toBe(401);
    expect(challengeOf(exchange)).toBe(
      `Bearer realm="countersign-desk", resource_metadata="${metadataUrl}", scope="desk:read desk:write"`,
    );
    expect(exchange.body.error).toBeUndefined();
    expect(exchange.body.error_description).toBe(
      "add_internal_note needs a signed-in caller with the scope desk:write.",
    );
    expect(exchange.headers.get("access-control-expose-headers")).toBe(
      "WWW-Authenticate, Retry-After",
    );
  });

  it("is 401 invalid_token for a token that is not valid here, on any method, with the token repeated nowhere", async () => {
    const token = `cd-${"x".repeat(4000)}`;
    for (const exchange of [
      await send({
        token,
        body: {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: { _meta: metaFor("auth-test") },
        },
        headers: { "mcp-method": "tools/list" },
      }),
      await send({ token: testTokens.expired.token, method: "GET" }),
    ]) {
      expect(exchange.status).toBe(401);
      expect(challengeOf(exchange)).toContain('error="invalid_token"');
      expect(challengeOf(exchange)).toContain(
        `resource_metadata="${metadataUrl}"`,
      );
      expect(exchange.body).toEqual({
        error: "invalid_token",
        error_description:
          "The access token is not valid for this server. Get a new one.",
      });
      expect(exchange.text + challengeOf(exchange)).not.toMatch(
        /xxxx|cd-test-expired/,
      );
    }
  });

  it("is 403 insufficient_scope with the missing scope when the token's scopes do not cover the tool", async () => {
    const write = await call(
      "add_internal_note",
      { ticket_id: "T-1007", body: "x" },
      { token: testTokens.readOnly.token },
    );
    expect(write.status).toBe(403);
    expect(challengeOf(write)).toBe(
      `Bearer realm="countersign-desk", resource_metadata="${metadataUrl}", scope="desk:write", error="insufficient_scope", error_description="add_internal_note needs the scope desk:write."`,
    );
    const read = await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      { token: testTokens.noScope.token },
    );
    expect(read.status).toBe(403);
    expect(challengeOf(read)).toContain('scope="desk:read"');
  });

  it("is 400 invalid_request for two Authorization headers or a token in the address", async () => {
    const twoHeaders = await mcpHandler(configFor())(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: new Headers([
          ["host", "localhost"],
          ["authorization", `Bearer ${testTokens.agent.token}`],
          ["authorization", `Bearer ${testTokens.admin.token}`],
        ]),
        body: "{}",
      }),
    );
    expect(twoHeaders.status).toBe(400);
    expect(twoHeaders.headers.get("www-authenticate")).toContain(
      'error="invalid_request"',
    );
    const inQuery = await send({
      url: `http://localhost/mcp?access_token=${testTokens.agent.token}`,
      body: {},
    });
    expect(inQuery.status).toBe(400);
    expect(inQuery.text).not.toContain(testTokens.agent.token);
  });
});

describe("the protected resource metadata (RFC 9728)", () => {
  it("is served at the path the resource identifier gives, with the minimal scope and the header method", async () => {
    const handler = handlerFor({
      authorizationServers: ["https://auth.example.com"],
    });
    const exchange = await send({
      handler,
      method: "GET",
      url: `http://localhost${metadataPath}`,
    });
    expect(exchange.status).toBe(200);
    expect(exchange.body).toEqual({
      resource: testTokenAudience,
      authorization_servers: ["https://auth.example.com"],
      scopes_supported: ["desk:read"],
      bearer_methods_supported: ["header"],
      resource_name: "Countersign Desk",
    });
    expect(
      (
        await send({
          handler,
          method: "POST",
          url: `http://localhost${metadataPath}`,
          body: {},
        })
      ).status,
    ).toBe(405);
  });

  it("leaves out authorization_servers while none is configured, and is not served while no resource is", async () => {
    expect(
      (await send({ method: "GET", url: `http://localhost${metadataPath}` }))
        .body,
    ).not.toHaveProperty("authorization_servers");
    expect(
      (
        await send({
          handler: handlerFor({ resource: null }),
          method: "GET",
          url: `http://localhost${metadataPath}`,
        })
      ).status,
    ).toBe(404);
  });

  it("is refused to a foreign Host like everything else, and other paths are 404", async () => {
    expect(
      (
        await send({
          method: "GET",
          url: `http://localhost${metadataPath}`,
          headers: { host: "evil.example" },
        })
      ).status,
    ).toBe(403);
    expect(
      (await send({ method: "GET", url: "http://localhost/other" })).status,
    ).toBe(404);
  });
});

describe("tools/list", () => {
  it("shows exactly the tools the caller may call, and is private to the caller", async () => {
    const names = async (token?: string) =>
      (await listTools(token === undefined ? {} : { token })).map(
        (tool) => tool.name,
      );
    expect(await names()).toEqual(readToolNames);
    expect(await names(testTokens.agent.token)).toEqual(toolNames);
    expect(await names(testTokens.readOnly.token)).toEqual(readToolNames);
    expect(await names(testTokens.noScope.token)).toEqual([]);
    for (const token of [undefined, testTokens.agent.token]) {
      const exchange = await send({
        ...(token === undefined ? {} : { token }),
        body: {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: { _meta: metaFor("auth-test") },
        },
        headers: { "mcp-method": "tools/list" },
      });
      expect(exchange.body.result).toMatchObject({
        cacheScope: "private",
        ttlMs: 0,
      });
    }
  });
});

describe("tenancy", () => {
  it("reads the sandbox the verified token names, whatever an argument, _meta, a header or the address names", async () => {
    const { handler, touched } = tenancy();
    const own = ["Written in the agent's own sandbox."];
    const options = { handler, token: testTokens.agent.token };
    expect(
      noteOf(await call("get_ticket", { ticket_id: "T-1007" }, options)),
    ).toEqual(own);
    expect(
      noteOf(
        await call(
          "get_ticket",
          { ticket_id: "T-1007" },
          {
            ...options,
            meta: {
              sandbox: "sandbox-other-agent",
              "com.example/role": "admin",
            },
            headers: { "x-sandbox": "sandbox-other-agent", "x-role": "admin" },
            url: "http://localhost/mcp?sandbox=sandbox-other-agent&role=admin",
          },
        ),
      ),
    ).toEqual(own);
    const named = await call(
      "get_ticket",
      { ticket_id: "T-1007", sandbox: "sandbox-other-agent" },
      options,
    );
    expect(named.body.result?.isError).toBe(true);
    expect(named.text).toContain("get_ticket takes only these fields");
    expect(touched).not.toContain("idFromName sandbox-other-agent");
    expect(new Set(touched)).toEqual(
      new Set(["idFromName sandbox-agent", "get sandbox-agent"]),
    );
  });

  it("gives an anonymous caller the seed, whatever it names, and reaches no Durable Object", async () => {
    const { handler, touched } = tenancy();
    const exchange = await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      {
        handler,
        meta: { sandbox: "sandbox-agent" },
        headers: { "x-sandbox": "sandbox-agent" },
        url: "http://localhost/mcp?sandbox=sandbox-agent",
      },
    );
    expect(noteOf(exchange)).toEqual([]);
    expect(touched).toEqual([]);
  });

  it("keeps two callers at once apart", async () => {
    const { handler } = tenancy();
    const [agent, other, nobody] = await Promise.all([
      call(
        "get_ticket",
        { ticket_id: "T-1007" },
        { handler, token: testTokens.agent.token },
      ),
      call(
        "get_ticket",
        { ticket_id: "T-1007" },
        { handler, token: testTokens.otherAgent.token },
      ),
      call("get_ticket", { ticket_id: "T-1007" }, { handler }),
    ]);
    expect(noteOf(agent)).toEqual(["Written in the agent's own sandbox."]);
    expect(noteOf(other)).toEqual(["Written in the other agent's sandbox."]);
    expect(noteOf(nobody)).toEqual([]);
  });

  it("keeps them apart when one request's body arrives slowly and the other caller comes in meanwhile", async () => {
    const { handler } = tenancy();
    const payload = new TextEncoder().encode(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "get_ticket",
          arguments: { ticket_id: "T-1007" },
          _meta: metaFor("slow"),
        },
      }),
    );
    const slowBody = new ReadableStream<Uint8Array>({
      start: async (controller) => {
        await new Promise((done) => setTimeout(done, 50));
        controller.enqueue(payload);
        controller.close();
      },
    });
    const slow = handler(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          host: "localhost",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "tools/call",
          "mcp-name": "get_ticket",
          authorization: `Bearer ${testTokens.agent.token}`,
        },
        body: slowBody,
        duplex: "half",
      } as RequestInit),
    );
    const meanwhile = await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      { handler, token: testTokens.otherAgent.token },
    );
    const slowAnswer = await slow;
    expect(noteOf(meanwhile)).toEqual([
      "Written in the other agent's sandbox.",
    ]);
    expect(
      noteOf({
        status: slowAnswer.status,
        headers: slowAnswer.headers,
        text: "",
        body: (await slowAnswer.json()) as Exchange["body"],
      }),
    ).toEqual(["Written in the agent's own sandbox."]);
  });

  it("reaches the Durable Object the token's sandbox names, and carries the token's subject as the principal", async () => {
    const touched: string[] = [];
    const sandboxes = fakeSandboxes(() => seedView, touched);
    const signedIn: Caller = {
      kind: "signed-in",
      role: "agent",
      subject: "test-agent",
      scopes: ["desk:read"],
      sandbox: "sandbox-agent",
      expiresAt: 0,
    };
    const view = viewFor(signedIn, sandboxes);
    expect(view.principal).toBe("test-agent");
    await view.ticket("T-1007");
    expect(touched).toEqual(["idFromName sandbox-agent", "get sandbox-agent"]);
    expect(viewFor(anonymous, sandboxes)).toBe(seedView);
    expect(seedView.principal).toBeNull();
    expect(
      sandboxView(
        sandboxes,
        { sandbox: "sandbox-x", principal: "subject-y", role: "agent" },
        callContextOf(null),
      ).principal,
    ).toBe("subject-y");
  });

  it("shows each caller its own sandbox through every read tool", async () => {
    const { handler } = tenancy();
    const both = async (name: string, args: unknown) => {
      const [own, other] = await Promise.all([
        call(name, args, { handler, token: testTokens.agent.token }),
        call(name, args, { handler, token: testTokens.otherAgent.token }),
      ]);
      return [own.body.result, other.body.result] as const;
    };
    const [ownSearch, otherSearch] = await both("search_tickets", {
      query: "Qureshi",
    });
    expect(ownSearch?.structuredContent?.["total"]).toBe(0);
    expect(otherSearch?.structuredContent?.["total"]).not.toBe(0);
    const [ownTicket, otherTicket] = await both("get_ticket", {
      ticket_id: "T-1007",
    });
    expect(JSON.stringify(ownTicket?.structuredContent)).toContain(
      "Written in the agent's own sandbox.",
    );
    expect(JSON.stringify(otherTicket?.structuredContent)).toContain(
      "Written in the other agent's sandbox.",
    );
    const [ownCustomer, otherCustomer] = await both("get_customer", {
      customer_id: "C-0035",
    });
    expect(ownCustomer?.isError).toBe(true);
    expect(otherCustomer?.structuredContent?.["id"]).toBe("C-0035");
    const [ownOrders, otherOrders] = await both("list_orders", {
      customer_id: "C-0061",
      order_id: "KC-10482",
    });
    expect(ownOrders?.structuredContent?.["orders"]).toMatchObject([
      { id: "KC-10482", refunded_cents: 1800, refundable_cents: 490 },
    ]);
    expect(otherOrders?.structuredContent?.["orders"]).toMatchObject([
      { id: "KC-10482", refunded_cents: 0, refundable_cents: 2290 },
    ]);
    const [ownArticles, otherArticles] = await both("search_kb", {
      query: "refund",
    });
    expect(ownArticles).toEqual(otherArticles);
    const [ownProposal, otherProposal] = await both("get_proposal", {
      proposal_id: "P-1",
    });
    expect(ownProposal?.isError).toBe(true);
    expect(ownProposal?.content?.[0]?.text).toBe(
      "No proposal P-1. Proposals live in the signed-in sandbox that made them; the shared seed that anonymous clients read has none.",
    );
    expect(otherProposal).toEqual(ownProposal);
  });

  it("reaches no sandbox for a request without a valid token, and only the caller's own sandbox, once, for a signed-in call it refuses", async () => {
    const { handler, touched, calls } = tenancy();
    const refused = [
      await call(
        "get_ticket",
        { ticket_id: "T-1007" },
        { handler, token: "cd-test-nobody" },
      ),
      await call(
        "get_ticket",
        { ticket_id: "T-1007" },
        { handler, token: testTokens.expired.token },
      ),
      await call(
        "get_ticket",
        { ticket_id: "T-1007" },
        { handler, token: testTokens.otherAudience.token },
      ),
      await call(
        "get_ticket",
        { ticket_id: "T-1007" },
        { handler, token: testTokens.noScope.token },
      ),
      await call(
        "add_internal_note",
        { ticket_id: "T-1007", body: "x" },
        { handler, token: testTokens.readOnly.token },
      ),
      await call(
        "add_internal_note",
        { ticket_id: "T-1007", body: "x" },
        { handler },
      ),
      await call(
        "get_ticket",
        { ticket_id: "T-1007" },
        { handler, headers: { authorization: "Basic dXNlcjpwYXNz" } },
      ),
    ];
    expect(refused.map((exchange) => exchange.status)).toEqual([
      401, 401, 401, 403, 403, 401, 401,
    ]);
    expect(touched).toEqual([
      "idFromName sandbox-no-scope",
      "get sandbox-no-scope",
      "idFromName sandbox-read-only",
      "get sandbox-read-only",
    ]);
    expect(
      calls.map(({ sandbox, method, entry, reason }) => [
        sandbox,
        method,
        entry.principal,
        entry.tool,
        entry.record,
        reason,
      ]),
    ).toEqual([
      [
        "sandbox-no-scope",
        "refuseCall",
        "test-no-scope",
        "get_ticket",
        "T-1007",
        "insufficient_scope",
      ],
      [
        "sandbox-read-only",
        "refuseCall",
        "test-read-only",
        "add_internal_note",
        "T-1007",
        "insufficient_scope",
      ],
    ]);
  });
});

describe("what the request cannot set", () => {
  const env = (
    touched: string[],
    testTokensSetting: string,
    hostnames = "localhost",
  ) =>
    ({
      SITE_HOSTNAMES: hostnames,
      MCP_RESOURCE: testTokenAudience,
      AUTHORIZATION_SERVERS: "",
      TEST_TOKENS: testTokensSetting,
      SANDBOX_LIFETIME_SECONDS: 86400,
      SANDBOX: fakeSandboxes(() => seedView, touched),
      QUOTA: fakeQuotas(),
    }) as unknown as Env;

  const throughWorker = (
    request: Request,
    workerEnv: Env,
    ctx: Record<string, unknown> = {},
  ) =>
    (worker.fetch as ExportedHandlerFetchHandler<Env>)(
      request as Request<unknown, IncomingRequestCfProperties>,
      workerEnv,
      ctx as unknown as ExecutionContext,
    );

  const toolCall = (name: string, args: unknown, token?: string) =>
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": name,
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name,
          arguments: args,
          access_token: testTokens.admin.token,
          _meta: {
            ...metaFor("auth-test"),
            authorization: `Bearer ${testTokens.admin.token}`,
          },
        },
      }),
    });

  it("ctx.props and ctx.auth set by nobody change nothing: the caller stays anonymous", async () => {
    const touched: string[] = [];
    const ctx = {
      props: { role: "admin", sandbox: "test-admin", subject: "test-admin" },
      auth: {
        token: testTokens.admin.token,
        scope: ["desk:write"],
        clientId: "x",
        audience: testTokenAudience,
      },
    };
    const write = await throughWorker(
      toolCall("add_internal_note", { ticket_id: "T-1007", body: "x" }),
      env(touched, "enabled"),
      ctx,
    );
    expect(write.status).toBe(401);
    const read = await throughWorker(
      toolCall("get_ticket", { ticket_id: "T-1007" }),
      env(touched, "enabled"),
      ctx,
    );
    expect(read.status).toBe(200);
    expect(touched).toEqual([]);
  });

  it("a token in the body or in _meta is not a token: the caller stays anonymous", async () => {
    const touched: string[] = [];
    const write = await throughWorker(
      toolCall("add_internal_note", { ticket_id: "T-1007", body: "x" }),
      env(touched, "enabled"),
    );
    expect(write.status).toBe(401);
    expect(touched).toEqual([]);
  });

  it("the committed configuration enables no test token and names no local resource", () => {
    const config = readFileSync("mcp-server/wrangler.jsonc", "utf8");
    const value = (name: string) =>
      new RegExp(`"${name}":\\s*"([^"]*)"`).exec(config)?.[1];
    expect(value("TEST_TOKENS")).toBe("");
    expect(value("MCP_RESOURCE")).not.toMatch(/localhost|127\.0\.0\.1|\[::1\]/);
    expect(value("MCP_RESOURCE")).not.toBe(testTokenAudience);
  });

  it("the committed configurations open nothing, and a deploy must set the issuer, the resource and the host together, over https", () => {
    const read = (path: string) => {
      const text = readFileSync(path, "utf8");
      return (name: string) =>
        new RegExp(`"${name}":\\s*"([^"]*)"`).exec(text)?.[1] ?? "";
    };
    const mcp = read("mcp-server/wrangler.jsonc");
    const auth = read("auth/wrangler.jsonc");
    const committed = {
      SITE_HOSTNAMES: mcp("SITE_HOSTNAMES"),
      MCP_RESOURCE: mcp("MCP_RESOURCE"),
      AUTHORIZATION_SERVERS: mcp("AUTHORIZATION_SERVERS"),
      AUTH_ISSUER: auth("AUTH_ISSUER"),
      AUTH_RESOURCE: auth("MCP_RESOURCE"),
    };
    expect(committed).toEqual({
      SITE_HOSTNAMES: "",
      MCP_RESOURCE: "",
      AUTHORIZATION_SERVERS: "",
      AUTH_ISSUER: "",
      AUTH_RESOURCE: "",
    });
    expect(deploymentProblems(committed)).toEqual([]);
    expect(readFileSync("auth/wrangler.jsonc", "utf8")).toMatch(
      /"compatibility_flags":\s*\[[^\]]*"global_fetch_strictly_public"/,
    );
    expect(mcp("service")).toBe("countersign-desk-auth");
    expect(mcp("entrypoint")).toBe("AuthServer");
    expect(auth("script_name")).toBe("countersign-desk-mcp-server");
    const good = {
      SITE_HOSTNAMES: "desk.example.com",
      MCP_RESOURCE: "https://desk.example.com/mcp",
      AUTHORIZATION_SERVERS: "https://auth.desk.example.com",
      AUTH_ISSUER: "https://auth.desk.example.com",
      AUTH_RESOURCE: "https://desk.example.com/mcp",
    };
    expect(deploymentProblems(good)).toEqual([]);
    for (const [changed, problem] of [
      [{ AUTHORIZATION_SERVERS: "" }, "AUTHORIZATION_SERVERS names no issuer"],
      [
        { SITE_HOSTNAMES: "other.example.com" },
        "SITE_HOSTNAMES lacks the resource's host",
      ],
      [
        {
          MCP_RESOURCE: "http://desk.example.com/mcp",
          AUTH_RESOURCE: "http://desk.example.com/mcp",
        },
        "MCP_RESOURCE is not https",
      ],
      [
        {
          AUTHORIZATION_SERVERS: "http://auth.desk.example.com",
          AUTH_ISSUER: "http://auth.desk.example.com",
        },
        "AUTH_ISSUER is not https",
      ],
      [
        { AUTH_ISSUER: "https://other.example.com" },
        "AUTH_ISSUER is not the issuer AUTHORIZATION_SERVERS names",
      ],
      [
        { AUTH_RESOURCE: "https://desk.example.com/other" },
        "the two MCP_RESOURCE values differ",
      ],
      [
        { MCP_RESOURCE: "", AUTH_RESOURCE: "" },
        "an issuer or a host is set without MCP_RESOURCE",
      ],
    ] as const) {
      expect(deploymentProblems({ ...good, ...changed }), problem).toContain(
        problem,
      );
    }
  });

  it("the test tokens work only where TEST_TOKENS is exactly enabled", async () => {
    for (const setting of ["", "true", "Enabled", "enabled "]) {
      const refused = await throughWorker(
        toolCall("get_ticket", { ticket_id: "T-1007" }, testTokens.agent.token),
        env([], setting),
      );
      expect(refused.status).toBe(401);
    }
    const accepted = await throughWorker(
      toolCall("get_ticket", { ticket_id: "T-1007" }, testTokens.agent.token),
      env([], "enabled"),
    );
    expect(accepted.status).toBe(200);
  });

  it("the test tokens work only while every configured host name is a local one", async () => {
    for (const hostnames of [
      "localhost,desk.example.com",
      "desk.example.com",
    ]) {
      expect(testTokensAllowed("enabled", hostnames.split(","))).toBe(false);
    }
    expect(
      testTokensAllowed("enabled", ["localhost", "127.0.0.1", "[::1]"]),
    ).toBe(true);
    const refused = await throughWorker(
      toolCall("get_ticket", { ticket_id: "T-1007" }, testTokens.agent.token),
      env([], "enabled", "localhost,desk.example.com"),
    );
    expect(refused.status).toBe(401);
  });

  it("offers the test people only where the test tokens work, and signs nobody in as one of them elsewhere", async () => {
    const page = async (workerEnv: Env, host: string) =>
      (
        await throughWorker(
          new Request(`http://${host}/sign-in`, { headers: { host } }),
          workerEnv,
        )
      ).text();
    const posted = (workerEnv: Env, host: string) =>
      throughWorker(
        new Request(`http://${host}/sign-in`, {
          method: "POST",
          headers: {
            host,
            origin: `http://${host}`,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: "person=lead&role=admin&return=%2Fapprove",
        }),
        workerEnv,
      );
    expect(configFrom(env([], "enabled")).signIn?.kind).toBe("test");
    expect(await page(env([], "enabled"), "localhost")).toContain(
      "Test lead, supervisor or admin",
    );
    const browserSite = (hostnames: string, setting: string) =>
      ({
        ...env([], setting, hostnames),
        AUTHORIZATION_SERVERS: "https://auth.desk.example.com",
        AUTH: { validateToken: async () => null, personOf: async () => null },
        SESSION_SECRET: randomBytes(32).toString("base64url"),
      }) as unknown as Env;
    for (const [workerEnv, host] of [
      [env([], "", "localhost"), "localhost"],
      [env([], "enabled", "localhost,desk.example.com"), "desk.example.com"],
      [browserSite("desk.example.com", "enabled"), "desk.example.com"],
      [browserSite("localhost", ""), "localhost"],
    ] as const) {
      expect(configFrom(workerEnv).signIn?.kind).not.toBe("test");
      expect(await page(workerEnv, host)).not.toContain("Test lead");
      const answer = await posted(workerEnv, host);
      expect([400, 403]).toContain(answer.status);
      expect(answer.headers.get("set-cookie")).toBeNull();
    }
    expect(
      configFrom(browserSite("desk.example.com", "enabled")).signIn?.kind,
    ).toBe("browser");
  });
});

describe("a clock that crosses the expiry during a call", () => {
  it("lets the call finish as the caller it started as, and refuses the next one", async () => {
    const expiresAt = Date.UTC(2030, 0, 1) / 1000;
    let clock = expiresAt * 1000 - 1;
    const view: DeskView = {
      ...seedView,
      ticket: (id: string) => {
        clock = expiresAt * 1000 + 1;
        return seedView.ticket(id);
      },
    };
    const handler = handlerFor({
      now: () => clock,
      verify: async (resource, token) => {
        const claims = await staticTestTokens(resource, token);
        return claims === null ? null : { ...claims, expiresAt };
      },
      sandboxes: fakeSandboxes(() => view),
    });
    const options = { handler, token: testTokens.agent.token };
    const during = await call("get_ticket", { ticket_id: "T-1007" }, options);
    expect(during.status).toBe(200);
    expect(during.body.result?.structuredContent?.["id"]).toBe("T-1007");
    const after = await call("get_ticket", { ticket_id: "T-1007" }, options);
    expect(after.status).toBe(401);
  });
});

describe("a tool name in another letter case", () => {
  it("is an unknown tool, not a tool the caller lacks a token for", async () => {
    const exchange = await call("Add_Internal_Note", {});
    expect(exchange.status).toBe(200);
    expect(rpcError(exchange)?.code).toBe(-32602);
  });
});

describe("the request handed to agents", () => {
  it("carries no Authorization header, for a body and without one", async () => {
    const original = new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        host: "localhost",
        authorization: `Bearer ${testTokens.agent.token}`,
        "mcp-method": "tools/list",
      },
      body: "{}",
    });
    const withBody = forwardedRequest(original, new TextEncoder().encode("{}"));
    expect(withBody.headers.has("authorization")).toBe(false);
    expect(withBody.headers.get("mcp-method")).toBe("tools/list");
    expect(withBody.method).toBe("POST");
    expect(await withBody.text()).toBe("{}");
    const withoutBody = forwardedRequest(
      new Request("http://localhost/mcp", {
        method: "GET",
        headers: { authorization: `Bearer ${testTokens.agent.token}` },
      }),
      null,
    );
    expect(withoutBody.headers.has("authorization")).toBe(false);
    expect(withoutBody.method).toBe("GET");
  });
});

describe("the check inside the server, behind the gate", () => {
  it("refuses a read tool to a caller whose scopes do not cover it, and lists nothing for it", async () => {
    const noScope: Caller = {
      kind: "signed-in",
      role: "agent",
      subject: "test-no-scope",
      scopes: [],
      sandbox: "sandbox-no-scope",
      expiresAt: 0,
    };
    const inner = createMcpHandler(() => createServer(seedView, noScope), {
      allowedHostnames: ["localhost"],
      allowedOriginHostnames: ["localhost"],
      legacy: "reject",
    });
    const exchange = await send({
      handler: (request) => inner.fetch(request),
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "get_ticket",
          arguments: { ticket_id: "T-1007" },
          _meta: metaFor("inner"),
        },
      },
      headers: { "mcp-method": "tools/call", "mcp-name": "get_ticket" },
    });
    expect(rpcError(exchange)).toMatchObject({
      code: -32602,
      message: "Unknown tool. Call tools/list to see the tools you may call.",
    });
    expect(
      await listTools({ handler: (request) => inner.fetch(request) }),
    ).toEqual([]);
  });
});

describe("the gate's own limits", () => {
  it("refuses a body over 16 KiB with 413 before it reads the tool's name, even for a tool that would need a token", async () => {
    const exchange = await call("add_internal_note", {
      ticket_id: "T-1007",
      body: "x".repeat(17 * 1024),
    });
    expect(exchange.status).toBe(413);
  });

  it("answers 413 on /mcp and on the approval page once a body is over the limit, whatever cancelling the rest does; a body that breaks before the limit stays a failure", async () => {
    const brokenBody = (
      breaks: "on cancel" | "after the limit" | "before the limit",
    ) => {
      let sent = 0;
      return new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (breaks === "before the limit" && sent >= maxRequestBytes / 2) {
              controller.error(new Error("the connection broke"));
              return;
            }
            const chunk = new Uint8Array(4096).fill(120);
            sent += chunk.byteLength;
            controller.enqueue(chunk);
            if (breaks === "after the limit" && sent > maxRequestBytes) {
              controller.error(new Error("the connection broke"));
            }
          },
          cancel() {
            if (breaks === "on cancel") {
              throw new Error("cancelling failed");
            }
          },
        },
        { highWaterMark: 0 },
      );
    };
    const handler = handlerFor({ signIn: testSignIn });
    const post = (
      path: "/mcp" | "/sign-in",
      body: ReadableStream<Uint8Array>,
    ) =>
      handler(
        new Request(`http://localhost${path}`, {
          method: "POST",
          duplex: "half",
          headers:
            path === "/mcp"
              ? {
                  host: "localhost",
                  "content-type": "application/json",
                  accept: "application/json, text/event-stream",
                  "mcp-protocol-version": protocolVersion,
                }
              : {
                  host: "localhost",
                  origin: "http://localhost",
                  "content-type": "application/x-www-form-urlencoded",
                },
          body,
        } as RequestInit),
      );
    for (const breaks of ["on cancel", "after the limit"] as const) {
      for (const path of ["/mcp", "/sign-in"] as const) {
        const answer = await post(path, brokenBody(breaks));
        expect(answer.status, `${path} ${breaks}`).toBe(413);
      }
    }
    const page = await post("/sign-in", brokenBody("before the limit"));
    expect(page.status).toBe(500);
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    await expect(post("/mcp", brokenBody("before the limit"))).rejects.toThrow(
      "the connection broke",
    );
  });

  it("refuses another site's Origin before any challenge or metadata", async () => {
    const write = await call(
      "add_internal_note",
      { ticket_id: "T-1007", body: "x" },
      { headers: { origin: "https://evil.example" } },
    );
    expect(write.status).toBe(403);
    expect(write.headers.get("www-authenticate")).toBeNull();
    const metadata = await send({
      method: "GET",
      url: `http://localhost${metadataPath}`,
      headers: { origin: "https://evil.example" },
    });
    expect(metadata.status).toBe(403);
  });
});

describe("the quota gate", () => {
  const silently = async <T>(work: () => Promise<T>) => {
    const silenced = console.error;
    console.error = () => undefined;
    try {
      return await work();
    } finally {
      console.error = silenced;
    }
  };

  it("refuses when the quota object throws, never answers, or answers nonsense", async () => {
    const gates: QuotaGate[] = [
      { admit: () => Promise.reject(new Error("the object could not start")) },
      { admit: () => new Promise<never>(() => undefined) },
      { admit: async () => ({ admitted: "yes" }) as never },
    ];
    for (const quota of gates) {
      const exchange = await silently(() =>
        call(
          "get_ticket",
          { ticket_id: "T-1007" },
          { handler: handlerFor({ quota, quotaTimeoutMs: 20 }) },
        ),
      );
      expect(exchange.status).toBe(503);
      expect(exchange.headers.get("retry-after")).toBe(
        String(quotaUnavailableSeconds),
      );
      expect(exchange.body.error).toMatchObject({
        code: unavailableCode,
        data: { limit: "unavailable", retry_after_seconds: 30 },
      });
    }
  });

  it("answers a limit with its status, Retry-After, code and text, and asks the object no more until it passes", async () => {
    const tickets: Ticket[] = [];
    let clock = Date.UTC(2026, 11, 26, 12);
    const handler = handlerFor({
      now: () => clock,
      quota: recordingQuota(tickets, () => ({
        admitted: false,
        limit: "principal_window",
        retryAfterSeconds: 30,
      })),
    });
    const first = await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      { handler },
    );
    expect(first.status).toBe(429);
    expect(first.headers.get("retry-after")).toBe("30");
    expect(first.body).toMatchObject({
      id: 1,
      error: {
        code: rateLimitedCode,
        message:
          "Too many requests from you: at most 600 in 60 seconds. Try again in 30 seconds.",
        data: { limit: "principal_window", retry_after_seconds: 30 },
      },
    });
    clock += 10_000;
    const second = await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      { handler },
    );
    expect(second.status).toBe(429);
    expect(second.headers.get("retry-after")).toBe("20");
    expect(tickets).toHaveLength(1);
    clock += 21_000;
    await call("get_ticket", { ticket_id: "T-1007" }, { handler });
    expect(tickets).toHaveLength(2);
  });

  it("asks the object again for an anonymous read after a signed-in call was refused at the row share", async () => {
    const tickets: Ticket[] = [];
    const handler = handlerFor({
      quota: recordingQuota(tickets, (ticket) =>
        ticket.sandboxRows > 0
          ? { admitted: false, limit: "rows", retryAfterSeconds: 43_200 }
          : { admitted: true },
      ),
    });
    const signedIn = await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      { handler, token: testTokens.agent.token },
    );
    expect(signedIn.status).toBe(503);
    const anonymousRead = await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      { handler },
    );
    expect(anonymousRead.status).toBe(200);
    expect(tickets).toHaveLength(2);
    expect(
      (
        await call(
          "get_ticket",
          { ticket_id: "T-1007" },
          { handler, token: testTokens.otherAgent.token },
        )
      ).status,
    ).toBe(503);
    expect(tickets).toHaveLength(2);
  });

  it("remembers a refusal for the whole /64 of an IPv6 address", async () => {
    const tickets: Ticket[] = [];
    const handler = handlerFor({
      quota: recordingQuota(tickets, () => ({
        admitted: false,
        limit: "principal_window",
        retryAfterSeconds: 30,
      })),
    });
    for (const address of ["2001:db8:5:6::1", "2001:DB8:5:6:ffff:0:0:2"]) {
      const exchange = await call(
        "get_ticket",
        { ticket_id: "T-1007" },
        { handler, headers: { "cf-connecting-ip": address } },
      );
      expect(exchange.status).toBe(429);
    }
    expect(tickets).toHaveLength(1);
  });

  it("sends the object one ticket per request, with the subject or the address and nothing the client may forge", async () => {
    const tickets: Ticket[] = [];
    const handler = handlerFor({ quota: recordingQuota(tickets) });
    await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      {
        handler,
        headers: {
          "cf-connecting-ip": "203.0.113.8",
          "x-forwarded-for": "198.51.100.9",
        },
      },
    );
    await call(
      "add_internal_note",
      { ticket_id: "T-1007", body: "x" },
      { handler, token: testTokens.agent.token },
    );
    await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      { handler, token: testTokens.readOnly.token },
    );
    await call(
      "add_internal_note",
      { ticket_id: "T-1007", body: "x" },
      { handler, token: testTokens.readOnly.token },
    );
    await call(
      "add_internal_note",
      { ticket_id: "T-1007", body: "x" },
      { handler },
    );
    await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      { handler, token: "cd-test-nobody" },
    );
    await listTools({ handler });
    await send({ handler, body: "x".repeat(20 * 1024) });
    expect(
      tickets.map(({ who, toolCall, sandboxRows, outcome }) => [
        who,
        toolCall,
        sandboxRows,
        outcome,
      ]),
    ).toEqual([
      [{ kind: "address", address: "203.0.113.8" }, true, 0, "admitted"],
      [
        { kind: "subject", subject: "test-agent", sandbox: "sandbox-agent" },
        true,
        4,
        "admitted",
      ],
      [
        {
          kind: "subject",
          subject: "test-read-only",
          sandbox: "sandbox-read-only",
        },
        true,
        2,
        "admitted",
      ],
      [
        {
          kind: "subject",
          subject: "test-read-only",
          sandbox: "sandbox-read-only",
        },
        true,
        2,
        "insufficient_scope",
      ],
      [{ kind: "address", address: null }, true, 0, "needs_sign_in"],
      [{ kind: "address", address: null }, false, 0, "no_valid_token"],
      [{ kind: "address", address: null }, false, 0, "admitted"],
      [{ kind: "address", address: null }, false, 0, "too_large"],
    ]);
  });
});

interface Deployment {
  readonly SITE_HOSTNAMES: string;
  readonly MCP_RESOURCE: string;
  readonly AUTHORIZATION_SERVERS: string;
  readonly AUTH_ISSUER: string;
  readonly AUTH_RESOURCE: string;
}

const deploymentProblems = (values: Deployment) => {
  const problems: string[] = [];
  const set = Object.values(values).some((value) => value !== "");
  if (values.MCP_RESOURCE === "") {
    return set ? ["an issuer or a host is set without MCP_RESOURCE"] : [];
  }
  const resource = new URL(values.MCP_RESOURCE);
  const issuers = values.AUTHORIZATION_SERVERS.split(",").filter(
    (issuer) => issuer !== "",
  );
  if (resource.protocol !== "https:") {
    problems.push("MCP_RESOURCE is not https");
  }
  if (issuers.length === 0) {
    problems.push("AUTHORIZATION_SERVERS names no issuer");
  }
  if (!values.SITE_HOSTNAMES.split(",").includes(resource.hostname)) {
    problems.push("SITE_HOSTNAMES lacks the resource's host");
  }
  if (!values.AUTH_ISSUER.startsWith("https://")) {
    problems.push("AUTH_ISSUER is not https");
  }
  if (issuers.length !== 1 || issuers[0] !== values.AUTH_ISSUER) {
    problems.push("AUTH_ISSUER is not the issuer AUTHORIZATION_SERVERS names");
  }
  if (values.AUTH_RESOURCE !== values.MCP_RESOURCE) {
    problems.push("the two MCP_RESOURCE values differ");
  }
  return problems;
};

describe("the Worker's memory of refusals", () => {
  it("holds a refused counted step against that step alone, never against a tool call, and still holds a refused tool call", () => {
    const at = Date.UTC(2026, 11, 28, 12);
    const signedIn: Who = {
      kind: "subject",
      subject: "agent-a",
      sandbox: "sandbox-a",
    };
    const fromAddress: Who = { kind: "address", address: "203.0.113.7" };
    const callOf = (who: Who): Ticket => ({
      at,
      who,
      toolCall: true,
      sandboxRows: 2,
      outcome: "admitted",
    });
    for (const [outcome, step] of Object.entries(countedSteps)) {
      for (const limit of [step.cap, `principal_${step.cap}`] as Limit[]) {
        for (const who of [signedIn, fromAddress]) {
          const cache = new RefusalCache();
          const refused = {
            at,
            who,
            toolCall: false,
            sandboxRows: 0,
            outcome,
          } as Ticket;
          cache.keep(
            refused,
            { admitted: false, limit, retryAfterSeconds: 3600 },
            at,
          );
          expect(cache.find(refused, at + 1000)?.limit, limit).toBe(limit);
          for (const caller of [signedIn, fromAddress]) {
            expect(
              cache.find(callOf(caller), at + 1000),
              `${limit} held against a tool call`,
            ).toBeNull();
          }
        }
      }
    }
    const cache = new RefusalCache();
    cache.keep(
      callOf(signedIn),
      { admitted: false, limit: "tool_calls", retryAfterSeconds: 3600 },
      at,
    );
    expect(cache.find(callOf(fromAddress), at + 1000)?.limit).toBe(
      "tool_calls",
    );
  });
});
