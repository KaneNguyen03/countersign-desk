import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import noComments from "./eslint-rules/no-comments.ts";
import noOutsideCalls from "./eslint-rules/no-outside-calls.ts";

export const ignores = globalIgnores([
  "web/dist/",
  "mcp-server/.wrangler/",
  "auth/.wrangler/",
  "mcp-server/worker-configuration.d.ts",
  "auth/worker-configuration.d.ts",
]);

export const sourceFiles = ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"];

export const localPlugin = {
  plugins: {
    local: {
      rules: { "no-comments": noComments, "no-outside-calls": noOutsideCalls },
    },
  },
};

export default defineConfig(
  ignores,
  { files: sourceFiles },
  tseslint.configs.strict,
  localPlugin,
  {
    linterOptions: {
      reportUnusedDisableDirectives: "error",
      reportUnusedInlineConfigs: "error",
    },
  },
  {
    files: ["mcp-server/src/**/*.ts", "agent/src/**/*.ts", "core/src/**/*.ts"],
    ignores: ["**/*.test.ts", "**/*.fixture.ts"],
    rules: {
      "local/no-outside-calls": [
        "error",
        { receivers: ["config.assets", "handler"] },
      ],
    },
  },
  {
    files: ["auth/src/**/*.ts"],
    ignores: [
      "**/*.test.ts",
      "**/*.fixture.ts",
      "auth/src/harness.ts",
      "auth/src/person-harness.ts",
    ],
    rules: {
      "local/no-outside-calls": [
        "error",
        { receivers: ["deps.assets", "server"] },
      ],
    },
  },
);
