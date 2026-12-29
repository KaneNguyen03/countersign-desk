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

const workerSources = (folders) =>
  folders.map((folder) => `${folder}/**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}`);

const testsAndFixtures = [
  "**/*.test.*",
  "**/*.spec.*",
  "**/*.test-d.*",
  "**/__tests__/**",
  "**/*.fixture.*",
];

const testFileNames = [
  "\\.(test|spec|test-d|fixture)(\\.[cm]?[jt]sx?)?$",
  "(^|/)__tests__/",
];

const authHarnesses = ["auth/src/harness.ts", "auth/src/person-harness.ts"];

export const outsideCalls = [
  {
    files: workerSources(["mcp-server/src", "agent/src", "core/src"]),
    ignores: testsAndFixtures,
    rules: {
      "local/no-outside-calls": [
        "error",
        { receivers: ["config.assets", "handler"], unlinted: testFileNames },
      ],
    },
  },
  {
    files: workerSources(["auth/src"]),
    ignores: [...testsAndFixtures, ...authHarnesses],
    rules: {
      "local/no-outside-calls": [
        "error",
        {
          receivers: ["deps.assets", "server"],
          unlinted: [...testFileNames, "(^|/)(person-)?harness(\\.ts)?$"],
        },
      ],
    },
  },
];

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
);
