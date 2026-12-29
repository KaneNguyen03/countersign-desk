import { configDefaults, defineConfig } from "vitest/config";

export const goldenAgents = "mcp-server/src/golden-agents.test.ts";

export default defineConfig({
  test: {
    maxWorkers: 2,
    testTimeout: 600_000,
    hookTimeout: 600_000,
    exclude: [...configDefaults.exclude, goldenAgents],
    env: { CLOUDFLARE_CF_FETCH_ENABLED: "false" },
  },
});
