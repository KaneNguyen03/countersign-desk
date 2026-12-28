import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    maxWorkers: 2,
    testTimeout: 600_000,
    hookTimeout: 600_000,
    env: { CLOUDFLARE_CF_FETCH_ENABLED: "false" },
  },
});
