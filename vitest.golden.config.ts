import { defineConfig } from "vitest/config";
import { goldenAgents } from "./vitest.config.ts";

export default defineConfig({
  test: {
    include: [goldenAgents],
    maxWorkers: 1,
    testTimeout: 1_800_000,
    hookTimeout: 1_800_000,
    env: { CLOUDFLARE_CF_FETCH_ENABLED: "false" },
  },
});
