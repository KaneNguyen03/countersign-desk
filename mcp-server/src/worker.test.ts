import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localHostnames } from "./mcp.ts";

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
        vars: { SITE_HOSTNAMES: localHostnames.join(",") },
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
});
