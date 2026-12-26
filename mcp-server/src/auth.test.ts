import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readToolNames } from "./tools.ts";
import {
  type Exchange,
  call,
  configFor,
  fakeSandboxes,
  handlerFor,
  listTools,
  metaFor,
  rpcError,
  send,
} from "./exchange.fixture.ts";
import { mcpHandler, worker } from "./mcp.ts";
import {
  type Overlay,
  type ReadView,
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

const withNote = (body: string): ReadView => {
  const overlay: Overlay = {
    ...emptyOverlay,
    notes: [
      {
        id: 1,
        ticket_id: "T-1007",
        body,
        written_at: "2026-12-26T09:00:00.000Z",
      },
    ],
  };
  return viewOf(overlay);
};

const sandboxViews: Readonly<Record<string, ReadView>> = {
  "test-agent": withNote("Written in the agent's own sandbox."),
  "test-other-agent": withNote("Written in the other agent's sandbox."),
};

const tenancy = () => {
  const touched: string[] = [];
  const handler = handlerFor({
    sandboxes: fakeSandboxes(
      (sandbox) => sandboxViews[sandbox] ?? seedView,
      touched,
    ),
  });
  return { handler, touched };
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
      `Bearer realm="countersign-desk", resource_metadata="${metadataUrl}", scope="desk:write"`,
    );
    expect(exchange.body.error).toBeUndefined();
    expect(exchange.body.error_description).toBe(
      "add_internal_note needs a signed-in caller with the scope desk:write. It is not built yet: entry 8 adds it.",
    );
    expect(exchange.headers.get("access-control-expose-headers")).toBe(
      "WWW-Authenticate",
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
      `Bearer realm="countersign-desk", resource_metadata="${metadataUrl}", scope="desk:write", error="insufficient_scope", error_description="add_internal_note needs the scope desk:write. It is not built yet: entry 8 adds it."`,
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
    expect(await names(testTokens.agent.token)).toEqual(readToolNames);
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
            meta: { sandbox: "test-other-agent", "com.example/role": "admin" },
            headers: { "x-sandbox": "test-other-agent", "x-role": "admin" },
            url: "http://localhost/mcp?sandbox=test-other-agent&role=admin",
          },
        ),
      ),
    ).toEqual(own);
    const named = await call(
      "get_ticket",
      { ticket_id: "T-1007", sandbox: "test-other-agent" },
      options,
    );
    expect(named.body.result?.isError).toBe(true);
    expect(named.text).toContain("get_ticket takes only these fields");
    expect(touched).not.toContain("idFromName test-other-agent");
    expect(new Set(touched)).toEqual(
      new Set(["idFromName test-agent", "get test-agent"]),
    );
  });

  it("gives an anonymous caller the seed, whatever it names, and reaches no Durable Object", async () => {
    const { handler, touched } = tenancy();
    const exchange = await call(
      "get_ticket",
      { ticket_id: "T-1007" },
      {
        handler,
        meta: { sandbox: "test-agent" },
        headers: { "x-sandbox": "test-agent" },
        url: "http://localhost/mcp?sandbox=test-agent",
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

  it("carries the caller's subject to the store's view, and none for the seed", () => {
    expect(seedView.principal).toBeNull();
    expect(
      sandboxView(
        fakeSandboxes(() => seedView),
        {
          sandbox: "test-agent",
          principal: "test-agent",
        },
      ).principal,
    ).toBe("test-agent");
  });

  it("never reaches a Durable Object for a refused request", async () => {
    const { handler, touched } = tenancy();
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
    expect(touched).toEqual([]);
  });
});

describe("what the request cannot set", () => {
  const env = (touched: string[], testTokensSetting: string) =>
    ({
      SITE_HOSTNAMES: "localhost",
      MCP_RESOURCE: testTokenAudience,
      AUTHORIZATION_SERVERS: "",
      TEST_TOKENS: testTokensSetting,
      SANDBOX_LIFETIME_SECONDS: 86400,
      SANDBOX: fakeSandboxes(() => seedView, touched),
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
});

describe("a clock that crosses the expiry during a call", () => {
  it("lets the call finish as the caller it started as, and refuses the next one", async () => {
    const expiresAt = Date.UTC(2030, 0, 1) / 1000;
    let clock = expiresAt * 1000 - 1;
    const view: ReadView = {
      ...seedView,
      ticket: (id) => {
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
