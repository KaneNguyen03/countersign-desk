import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { createServer, request as forward } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localHostnames } from "./mcp.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";

const conformance = resolve(
  "node_modules/@modelcontextprotocol/conformance/dist/index.js",
);
const baseline = resolve("mcp-server/conformance-baseline.yml");

let server: ReturnType<typeof createTestHarness>;
let endpoint: URL;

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
});

afterAll(async () => {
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

  it("passes the MCP conformance suite's 2026-07-28 requirements, apart from the checks listed in conformance-baseline.yml", async () => {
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
  }, 300_000);

  it("passes the same requirements, against the same baseline, as a signed-in caller reading its own sandbox", async () => {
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
  }, 300_000);

  it("gives each signed-in caller its own Durable Object sandbox, and an anonymous caller the seed", async () => {
    const env = await server.getWorker<Env>().getEnv();
    await env.SANDBOX.get(env.SANDBOX.idFromName("test-agent")).addNote(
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

  const askAsAgent = (production: ReturnType<typeof createTestHarness>) =>
    production.fetch("http://desk.example.com/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/list",
        authorization: `Bearer ${testTokens.agent.token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    });

  it("refuses every host as committed, and refuses the test tokens once the site's names are set, even if TEST_TOKENS is set by mistake", async () => {
    const committed = await productionWith({});
    try {
      expect((await askAsAgent(committed)).status).toBe(403);
    } finally {
      await committed.close();
    }
    for (const vars of [
      {
        SITE_HOSTNAMES: "desk.example.com",
        MCP_RESOURCE: "https://desk.example.com/mcp",
      },
      {
        SITE_HOSTNAMES: "desk.example.com",
        MCP_RESOURCE: "https://desk.example.com/mcp",
        TEST_TOKENS: "enabled",
      },
    ]) {
      const production = await productionWith(vars);
      try {
        const refused = await askAsAgent(production);
        expect(refused.status).toBe(401);
        expect(refused.headers.get("www-authenticate")).toContain(
          'error="invalid_token"',
        );
      } finally {
        await production.close();
      }
    }
  }, 120_000);
});
