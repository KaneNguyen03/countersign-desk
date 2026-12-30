import { configDefaults, defineConfig } from "vitest/config";
import { goldenAgents, live } from "./vitest.config.ts";

export default defineConfig({
  test: {
    include: [`${live}/*.test.ts`],
    exclude: [...configDefaults.exclude, goldenAgents],
    maxWorkers: 1,
    testTimeout: 1_800_000,
    hookTimeout: 1_800_000,
    env: { CLOUDFLARE_CF_FETCH_ENABLED: "false" },
  },
});
