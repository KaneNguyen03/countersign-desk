import { configDefaults, defineConfig } from "vitest/config";

export const live = "evals/live/**";
export const goldenAgents = "evals/live/golden-agents.test.ts";

export default defineConfig({
  test: {
    setupFiles: ["mcp-server/src/held-stubs.fixture.ts"],
    maxWorkers: 2,
    testTimeout: 600_000,
    hookTimeout: 600_000,
    exclude: [...configDefaults.exclude, live],
    env: { CLOUDFLARE_CF_FETCH_ENABLED: "false" },
  },
});
