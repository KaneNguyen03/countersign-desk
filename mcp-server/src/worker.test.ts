import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { createServer, request as forward } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dailyCaps, principalLimits } from "./caps.ts";
import { localHostnames } from "./mcp.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";

const conformance = resolve(
  "node_modules/@modelcontextprotocol/conformance/dist/index.js",
);
const baseline = resolve("mcp-server/conformance-baseline.yml");

let server: ReturnType<typeof createTestHarness>;
let endpoint: URL;
let awake: ReturnType<typeof setInterval> | undefined;

beforeAll(async () => {
  server = createTestHarness({
    workers: [
      {
        configPath: "mcp-server/wrangler.jsonc",
        vars: {
          SITE_HOSTNAMES: localHostnames.join(","),
          MCP_RESOURCE: testTokenAudience,
          TEST_TOKENS: "enabled",
        },
      },
    ],
  });
  endpoint = new URL("/mcp", (await server.listen()).url);
  const env = await server.getWorker<Env>().getEnv();
  const ledger = env.QUOTA.get(env.QUOTA.idFromName("site"));
  awake = setInterval(() => {
    ledger.report(Date.now()).catch(() => undefined);
  }, 2000);
});

afterAll(async () => {
  clearInterval(awake);
  await server.close();
});

const run = async (args: readonly string[]) => {
  const results = mkdtempSync(join(tmpdir(), "conformance-"));
  try {
    return await new Promise<number | null>((done, fail) => {
      const child = spawn(process.execPath, [conformance, ...args], {
        cwd: results,
        stdio: ["ignore", "inherit", "inherit"],
        env: { ...process.env, NO_COLOR: "1" },
      });
      child.on("error", fail);
      child.on("close", done);
    });
  } finally {
    rmSync(results, { recursive: true, force: true });
  }
};

const withToken = (target: URL, token: string) =>
  new Promise<{ readonly url: URL; readonly close: () => Promise<void> }>(
    (ready) => {
      const proxy = createServer((incoming, outgoing) => {
        const upstream = forward(
          {
            host: target.hostname,
            port: target.port,
            method: incoming.method,
            path: incoming.url,
            headers: { ...incoming.headers, authorization: `Bearer ${token}` },
          },
          (answer) => {
            outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(outgoing);
          },
        );
        incoming.pipe(upstream);
      });
      proxy.listen(0, "127.0.0.1", () => {
        const { port } = proxy.address() as AddressInfo;
        ready({
          url: new URL(`http://127.0.0.1:${String(port)}/mcp`),
          close: () =>
            new Promise<void>((done) => {
              proxy.closeAllConnections();
              proxy.close(() => {
                done();
              });
            }),
        });
      });
    },
  );

const ticketCall = (token?: string) =>
  fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": "get_ticket",
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "get_ticket",
        arguments: { ticket_id: "T-1044" },
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
          sandbox: "test-agent",
        },
      },
    }),
  });

const notesIn = async (response: Response) =>
  (
    (await response.json()) as {
      readonly result: {
        readonly structuredContent: {
          readonly internal_notes: readonly {
            readonly body: { readonly untrusted: string };
          }[];
        };
      };
    }
  ).result.structuredContent.internal_notes.map((note) => note.body.untrusted);

const retriedOnce = { retry: 1, timeout: 600_000 } as const;

describe("the local Worker", () => {
  it("answers a plain JSON-RPC POST over HTTP", async () => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": "get_ticket",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "get_ticket",
          arguments: { ticket_id: "T-1007" },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      result: { structuredContent: { id: "T-1007" } },
    });
  });

  it(
    "passes the MCP conformance suite's 2026-07-28 requirements, apart from the checks listed in conformance-baseline.yml",
    retriedOnce,
    async () => {
      expect(
        await run([
          "server",
          "--url",
          endpoint.href,
          "--requirements",
          "2026-07-28",
          "--expected-failures",
          baseline,
        ]),
      ).toBe(0);
    },
  );

  it(
    "passes the same requirements, against the same baseline, as a signed-in caller",
    retriedOnce,
    async () => {
      const proxy = await withToken(endpoint, testTokens.agent.token);
      try {
        expect(
          await run([
            "server",
            "--url",
            proxy.url.href,
            "--requirements",
            "2026-07-28",
            "--expected-failures",
            baseline,
          ]),
        ).toBe(0);
      } finally {
        await proxy.close();
      }
    },
  );

  it("leaves both conformance runs well inside every limit", async () => {
    const env = await server.getWorker<Env>().getEnv();
    const report = await env.QUOTA.get(env.QUOTA.idFromName("site")).report(
      Date.now(),
    );
    expect(report.busiestWindow).toBeLessThanOrEqual(
      principalLimits.requestsPerWindow / 3,
    );
    expect(report.used.anonymous_tool_calls).toBeLessThanOrEqual(
      principalLimits.anonymousToolCallsPerDay / 3,
    );
    expect(report.used.tool_calls).toBeLessThanOrEqual(
      dailyCaps.tool_calls / 10,
    );
  });

  it("gives each signed-in caller its own Durable Object sandbox, and an anonymous caller the seed", async () => {
    const env = await server.getWorker<Env>().getEnv();
    await env.SANDBOX.get(env.SANDBOX.idFromName("sandbox-agent")).addNote(
      "T-1044",
      "Only the test agent's sandbox holds this note.",
    );
    const [own, other, nobody] = await Promise.all([
      ticketCall(testTokens.agent.token),
      ticketCall(testTokens.otherAgent.token),
      ticketCall(),
    ]);
    expect(await notesIn(own)).toEqual([
      "Only the test agent's sandbox holds this note.",
    ]);
    expect(await notesIn(other)).toEqual([]);
    expect(await notesIn(nobody)).toEqual([]);
  });
});

describe("the Worker with its production configuration", () => {
  const productionWith = async (vars: Record<string, string>) => {
    const production = createTestHarness({
      workers: [{ configPath: "mcp-server/wrangler.jsonc", vars }],
    });
    await production.listen();
    return production;
  };

  const askAsAdmin = (
    production: ReturnType<typeof createTestHarness>,
    host: string,
  ) =>
    production.fetch(`http://${host}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": "get_ticket",
        authorization: `Bearer ${testTokens.admin.token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "get_ticket",
          arguments: { ticket_id: "T-1007" },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });

  const configurations: readonly (readonly [
    string,
    Record<string, string>,
    number,
  ])[] = [
    ["as committed", {}, 403],
    [
      "with the two names entry 26 sets",
      {
        SITE_HOSTNAMES: "desk.example.com",
        MCP_RESOURCE: "https://desk.example.com/mcp",
      },
      401,
    ],
    [
      "with those and TEST_TOKENS enabled by mistake",
      {
        SITE_HOSTNAMES: "desk.example.com",
        MCP_RESOURCE: "https://desk.example.com/mcp",
        TEST_TOKENS: "enabled",
      },
      401,
    ],
    [
      "with the local resource by mistake and TEST_TOKENS off",
      {
        SITE_HOSTNAMES: "desk.example.com",
        MCP_RESOURCE: testTokenAudience,
      },
      401,
    ],
    [
      "with the local resource and TEST_TOKENS enabled, both by mistake",
      {
        SITE_HOSTNAMES: "desk.example.com",
        MCP_RESOURCE: testTokenAudience,
        TEST_TOKENS: "enabled",
      },
      401,
    ],
  ];

  it.each(configurations)(
    "refuses the public admin test token %s",
    async (_label, vars, publicStatus) => {
      const production = await productionWith(vars);
      try {
        const onPublicHost = await askAsAdmin(production, "desk.example.com");
        expect(onPublicHost.status).toBe(publicStatus);
        if (publicStatus === 401) {
          expect(onPublicHost.headers.get("www-authenticate")).toContain(
            'error="invalid_token"',
          );
        }
        expect((await askAsAdmin(production, "localhost")).status).toBe(403);
      } finally {
        await production.close();
      }
    },
    120_000,
  );
});
