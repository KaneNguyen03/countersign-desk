import { createTestHarness } from "wrangler";
import { testTokenAudience } from "./test-tokens.ts";

const entries = {
  clocked: { main: "sandbox.fixture.ts", sandbox: "ClockedSandbox" },
  own: { main: "patient.fixture.ts", sandbox: "Sandbox" },
} as const;

export const startDesk = async (
  name = "desk",
  entry: keyof typeof entries = "clocked",
) => {
  const { main, sandbox } = entries[entry];
  const server = createTestHarness({
    workers: [
      {
        config: {
          name,
          main: `mcp-server/src/${main}`,
          compatibility_date: "2026-12-17",
          compatibility_flags: ["nodejs_compat"],
          assets: {
            directory: "web/src/styles",
            binding: "ASSETS",
            run_worker_first: true,
          },
          durable_objects: {
            bindings: [
              { name: "SANDBOX", class_name: sandbox },
              { name: "QUOTA", class_name: "Quota" },
            ],
          },
          migrations: [
            { tag: "v1", new_sqlite_classes: [sandbox] },
            { tag: "v2", new_sqlite_classes: ["Quota"] },
          ],
          vars: {
            SANDBOX_LIFETIME_SECONDS: 86400,
            SITE_HOSTNAMES: "localhost,127.0.0.1,[::1]",
            MCP_RESOURCE: testTokenAudience,
            AUTHORIZATION_SERVERS: "",
            TEST_TOKENS: "enabled",
          },
        },
      },
    ],
  });
  return { server, base: new URL((await server.listen()).url) };
};
