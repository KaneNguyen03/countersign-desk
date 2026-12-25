import { ESLint } from "eslint";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const noCommentsPass = new ESLint({
  overrideConfigFile: "eslint.no-comments.config.js",
});
const mainPass = new ESLint();

const refusedLines = async (filePath: string, code: string) =>
  (await noCommentsPass.lintText(code, { filePath }))
    .flatMap((result) => result.messages)
    .filter((message) => message.ruleId === "local/no-comments")
    .map((message) => message.line);

const mainPassErrors = async (code: string) =>
  (await mainPass.lintText(code, { filePath: "core/src/probe.ts" }))
    .flatMap((result) => result.messages)
    .filter((message) => message.severity === 2)
    .map((message) => message.message);

const narration = "// add one to the total\nexport const total = 1;\n";

describe("local/no-comments", () => {
  it.each([
    ["a blanket disable", "/* eslint-disable */\n"],
    ["a blanket next-line disable", "// eslint-disable-next-line\n"],
    ["a disable of the rule", "/* eslint-disable local/no-comments */\n"],
    [
      "a disable of the rule with a reason",
      "/* eslint-disable local/no-comments -- the reason */\n",
    ],
    [
      "a next-line disable of the rule with a reason",
      "// eslint-disable-next-line local/no-comments -- the reason\n",
    ],
    [
      "an inline config that turns it off",
      '/* eslint local/no-comments: "off" */\n',
    ],
    ["an inline config set to 0", "/* eslint local/no-comments: 0 */\n"],
  ])(
    "refuses %s and still reports the comment after it",
    async (_, directive) => {
      expect(
        await refusedLines("core/src/probe.ts", directive + narration),
      ).toEqual([1, 2]);
    },
  );

  it.each([
    ["narration", "core/src/probe.ts", narration],
    [
      "a banner",
      "core/src/probe.ts",
      "/* ===== helpers ===== */\nexport const total = 1;\n",
    ],
    [
      "a preserved block",
      "core/src/probe.ts",
      "/*! keep me */\nexport const total = 1;\n",
    ],
    [
      "commented-out code",
      "web/src/probe.tsx",
      "// export const Old = () => <p>old</p>;\nexport const New = () => <p>new</p>;\n",
    ],
    [
      "a JSX comment",
      "web/src/probe.tsx",
      "export const View = () => <div>{/* the main view */}</div>;\n",
    ],
    [
      "a JSX comment in a .jsx file",
      "web/src/probe.jsx",
      "export const View = () => <div>{/* the main view */}</div>;\n",
    ],
    ["a comment in a .js file", "core/src/probe.js", narration],
    [
      "a comment in a .d.ts file",
      "core/src/probe.d.ts",
      "// narration\nexport declare const total: number;\n",
    ],
    [
      "a shebang",
      "core/src/probe.ts",
      "#!/usr/bin/env node\nexport const total = 1;\n",
    ],
    [
      "@ts-ignore",
      "core/src/probe.ts",
      "// @ts-ignore\nexport const total = 1;\n",
    ],
    [
      "@ts-nocheck",
      "core/src/probe.ts",
      "// @ts-nocheck\nexport const total = 1;\n",
    ],
    [
      "@ts-expect-error without a reason",
      "core/src/probe.ts",
      "// @ts-expect-error\nexport const total = 1;\n",
    ],
    [
      "prettier-ignore",
      "core/src/probe.ts",
      "// prettier-ignore\nexport const total = 1;\n",
    ],
    [
      "a globals comment",
      "core/src/probe.ts",
      "/* global total */\nexport const value = 1;\n",
    ],
    [
      "a suppression without a reason",
      "core/src/probe.ts",
      "// eslint-disable-next-line @typescript-eslint/no-explicit-any\nexport const parse = (input: any) => input;\n",
    ],
    [
      "a block disable written as a line comment",
      "core/src/probe.ts",
      "// eslint-disable @typescript-eslint/no-explicit-any -- the reason\nexport const total = 1;\n",
    ],
    [
      "eslint-enable with narration",
      "core/src/probe.ts",
      "/* eslint-enable the loop below is slow */\nexport const total = 1;\n",
    ],
    [
      "eslint-enable with a reason",
      "core/src/probe.ts",
      "/* eslint-enable -- narration */\nexport const total = 1;\n",
    ],
    [
      "a malformed reference",
      "core/src/probe.ts",
      "/// <reference this loop is slow\nexport const total = 1;\n",
    ],
    [
      "a leading reference directive",
      "core/src/probe.ts",
      '/// <reference types="vite/client" />\nexport const total = 1;\n',
    ],
    [
      "a reference after code",
      "core/src/probe.ts",
      'export const total = 1;\n/// <reference types="vite/client" />\n',
    ],
    [
      "a licence after code",
      "core/src/probe.ts",
      "export const total = 1;\n// SPDX-License-Identifier: MIT\n",
    ],
    [
      "narration starting with Copyright",
      "core/src/probe.ts",
      "// Copyright aside, this loop is slow\nexport const total = 1;\n",
    ],
    [
      "a link to another host",
      "core/src/probe.ts",
      "// slow, see https://example.com/page\nexport const total = 1;\n",
    ],
    [
      "an allowed host inside another link",
      "core/src/probe.ts",
      "// see https://example.com/?u=https://developer.mozilla.org/docs\nexport const total = 1;\n",
    ],
    [
      "an allowed link that is not a whole token",
      "core/src/probe.ts",
      "// slow (https://developer.mozilla.org/docs)\nexport const total = 1;\n",
    ],
    [
      "a look-alike host",
      "core/src/probe.ts",
      "// https://developer.mozilla.org.example.com/docs\nexport const total = 1;\n",
    ],
    [
      "an allowed host as user information",
      "core/src/probe.ts",
      "// https://developer.mozilla.org@example.com/docs\nexport const total = 1;\n",
    ],
    [
      "a plain http link",
      "core/src/probe.ts",
      "// http://developer.mozilla.org/docs\nexport const total = 1;\n",
    ],
    [
      "a bare host",
      "core/src/probe.ts",
      "// https://developer.mozilla.org/\nexport const total = 1;\n",
    ],
    [
      "an issue in another repository",
      "core/src/probe.ts",
      "// TODO fix later https://github.com/someone/else/issues/1\nexport const total = 1;\n",
    ],
    [
      "a file link in this repository",
      "core/src/probe.ts",
      "// https://github.com/KaneNguyen03/countersign-desk/blob/main/README.md\nexport const total = 1;\n",
    ],
    [
      "a link inside commented-out code",
      "core/src/probe.ts",
      '// const api = "https://developers.cloudflare.com/api";\nexport const total = 1;\n',
    ],
    [
      "a doc comment on a private declaration",
      "core/src/probe.ts",
      "/** Adds one. */\nconst addOne = (n: number) => n + 1;\nexport const two = addOne(1);\n",
    ],
    [
      "a doc comment before export {}",
      "core/src/probe.ts",
      "/** narration */\nexport {};\n",
    ],
    [
      "a doc comment before a re-export list",
      "core/src/probe.ts",
      "const total = 1;\n/** narration */\nexport { total };\n",
    ],
    [
      "a doc comment in a test file",
      "core/src/probe.test.ts",
      "/** narration */\nexport const total = 1;\n",
    ],
    [
      "an empty doc comment",
      "core/src/probe.ts",
      "/** */\nexport const total = 1;\n",
    ],
  ])("refuses %s", async (_, filePath, code) => {
    expect(await refusedLines(filePath, code)).not.toEqual([]);
  });

  it.each([
    [
      "a blanket disable",
      "core/src/probe.ts",
      "/* eslint-disable -- https://eslint.org/docs/latest/use/configure/rules */\nexport const total: any = 1;\n",
    ],
    [
      "a blanket next-line disable",
      "core/src/probe.ts",
      "// eslint-disable-next-line -- https://eslint.org/docs/latest/use/configure/rules\nexport const total: any = 1;\n",
    ],
    [
      "an inline config",
      "mcp-server/src/probe.ts",
      '/* eslint @typescript-eslint/no-explicit-any: "off" -- https://eslint.org/docs/latest/use/configure/rules */\nexport const total: any = 1;\n',
    ],
    [
      "@ts-ignore",
      "core/src/probe.ts",
      '// @ts-ignore https://www.typescriptlang.org/docs/handbook/intro.html\nexport const status: number = "not built yet";\n',
    ],
    [
      "@ts-nocheck",
      "mcp-server/src/probe.ts",
      '// @ts-nocheck https://www.typescriptlang.org/docs/handbook/intro.html\nexport const status: number = "not built yet";\n',
    ],
    [
      "@ts-ignore in a doc comment",
      "core/src/probe.ts",
      '/**\n * The status.\n * @ts-ignore https://www.typescriptlang.org/docs/handbook/intro.html\n */\nexport const status: number = "not built yet";\n',
    ],
    [
      "@ts-expect-error in a block comment",
      "core/src/probe.ts",
      '/* @ts-expect-error https://www.typescriptlang.org/docs/handbook/intro.html */\nexport const status: number = "not built yet";\n',
    ],
    [
      "a globals comment",
      "core/src/probe.js",
      "/* global foo -- https://eslint.org/docs */\nexport const value = foo;\n",
    ],
    [
      "a preserved block",
      "core/src/probe.ts",
      "/*! keep this banner https://eslint.org/docs */\nexport const total = 1;\n",
    ],
    [
      "a shebang",
      "core/src/probe.ts",
      "#!/usr/bin/env node https://nodejs.org/api/cli.html\nexport const total = 1;\n",
    ],
    [
      "a Vitest environment docblock",
      "core/src/probe.test.ts",
      "/** @vitest-environment node https://vitest.dev/config/ */\nexport const total = 1;\n",
    ],
    [
      "prettier-ignore",
      "core/src/probe.ts",
      "// prettier-ignore https://prettier.io/docs/ignore\nexport const total = 1;\n",
    ],
    [
      "a coverage hint",
      "core/src/probe.ts",
      "/* istanbul ignore next https://vitest.dev/guide/coverage */\nexport const total = 1;\n",
    ],
    [
      "@TS-NOCHECK",
      "core/src/probe.ts",
      '// @TS-NOCHECK https://www.typescriptlang.org/docs/handbook/intro.html\nexport const status: number = "not built yet";\n',
    ],
    [
      "@Ts-Ignore",
      "core/src/probe.ts",
      '// @Ts-Ignore https://www.typescriptlang.org/docs/handbook/intro.html\nexport const status: number = "not built yet";\n',
    ],
    [
      "@TS-EXPECT-ERROR",
      "core/src/probe.ts",
      '// @TS-EXPECT-ERROR https://www.typescriptlang.org/docs/handbook/intro.html\nexport const status: number = "not built yet";\n',
    ],
    [
      "a JSX pragma",
      "web/src/probe.tsx",
      "/** @jsx h https://www.typescriptlang.org/tsconfig/#jsxFactory */\nexport const View = () => <p>view</p>;\n",
    ],
    [
      "a reference directive",
      "mcp-server/src/probe.ts",
      '/// <reference types="node" /> https://www.typescriptlang.org/docs/handbook/triple-slash-directives.html\nexport const total = 1;\n',
    ],
  ])(
    "refuses %s even when it carries an allowed link",
    async (_, filePath, code) => {
      expect(await refusedLines(filePath, code)).toContain(1);
    },
  );

  it.each([
    [
      "narration after a copyright year",
      "// Copyright 2026 the retry below waits because the vendor API is flaky\nexport const total = 1;\n",
    ],
    [
      "two copyright lines of narration",
      "/*\n * Copyright 2026 the retry below waits\n * Copyright 2026 because the vendor API is flaky\n */\nexport const total = 1;\n",
    ],
    [
      "narration as SPDX terms",
      "// SPDX-License-Identifier: retries-three-times AND backs-off OR gives-up\nexport const total = 1;\n",
    ],
    [
      "narration after an SPDX identifier",
      "// SPDX-License-Identifier: MIT and this loop is slow\nexport const total = 1;\n",
    ],
    [
      "narration after the holder",
      "// Copyright (c) 2026 Kane Nguyen, this loop is slow\nexport const total = 1;\n",
    ],
    [
      "a copyright sentence with an allowed link",
      "// Copyright aside, see https://eslint.org/docs/latest/\nexport const total = 1;\n",
    ],
  ])("refuses %s as a licence", async (_, code) => {
    expect(await refusedLines("core/src/probe.ts", code)).toEqual([1]);
  });

  it.each([
    [
      "an issue link whose fragment is prose",
      "core/src/probe.ts",
      "// https://github.com/KaneNguyen03/countersign-desk/issues/1#this-loop-is-slow\nexport const total = 1;\n",
    ],
    [
      "a doc comment in a type test",
      "core/src/probe.test-d.ts",
      "/** narration */\nexport const total = 1;\n",
    ],
    [
      "a doc comment in a __tests__ folder",
      "core/__tests__/probe.ts",
      "/** narration */\nexport const total = 1;\n",
    ],
    [
      "a hand-written file named worker-configuration.d.ts",
      "core/src/worker-configuration.d.ts",
      "// narration\nexport declare const total: number;\n",
    ],
    [
      "a Datatracker link that is not an RFC",
      "core/src/probe.ts",
      "// see https://datatracker.ietf.org/person/someone\nexport const total = 1;\n",
    ],
    [
      "an RFC Editor link that is not an RFC",
      "core/src/probe.ts",
      "// see https://www.rfc-editor.org/about/\nexport const total = 1;\n",
    ],
  ])("refuses %s", async (_, filePath, code) => {
    expect(await refusedLines(filePath, code)).toEqual([1]);
  });

  it("fails a real lint error under a blanket disable with a link, through both passes", async () => {
    const code =
      "/* eslint-disable -- https://eslint.org/docs/latest/use/configure/rules */\nexport const total: any = 1;\n";

    expect(await mainPassErrors(code)).toEqual([]);
    expect(await refusedLines("core/src/probe.ts", code)).toEqual([1]);
  });

  it.each([
    ["a string statement", '"narration";\nexport const total = 1;\n'],
    ["a template statement", "`narration`;\nexport const total = 1;\n"],
    ["a string behind void", 'void "the next line adds one";\n'],
    ["a template behind void", "void `the next line adds one`;\n"],
    ["a call on a template", "`the next line adds one`.trim();\n"],
    ["a call on a string", '"the next line adds one".concat("!");\n'],
    ["a string in a sequence", '("the next line adds one", 0);\n'],
    ["a string in an array", '["the next line adds one"];\n'],
    ["joined strings", '"the next line " + "adds one";\n'],
  ])("refuses %s used as a comment", async (_, code) => {
    const [result] = await noCommentsPass.lintText(code, {
      filePath: "core/src/probe.ts",
    });

    expect(result?.messages.map((message) => message.ruleId)).toContain(
      "local/no-comments",
    );
  });

  it.each([
    [
      "an SPDX licence line",
      "core/src/probe.ts",
      "// SPDX-License-Identifier: MIT\nexport const total = 1;\n",
    ],
    [
      "a leading licence block",
      "core/src/probe.ts",
      "/*\n * Copyright (c) 2026 Kane Nguyen\n * SPDX-License-Identifier: MIT\n */\nexport const total = 1;\n",
    ],
    [
      "a documentation link",
      "core/src/probe.ts",
      "// Workers Free allows 50 subrequests: https://developers.cloudflare.com/workers/platform/limits/\nexport const maxSubrequests = 50;\n",
    ],
    [
      "an RFC link",
      "core/src/probe.ts",
      '// Reserved domains: https://www.rfc-editor.org/rfc/rfc2606\nexport const domain = "example.com";\n',
    ],
    [
      "a Datatracker RFC link to a section",
      "core/src/probe.ts",
      '// Reserved domains: https://datatracker.ietf.org/doc/html/rfc2606#section-3\nexport const domain = "example.com";\n',
    ],
    [
      "an issue in this repository",
      "core/src/probe.ts",
      "// Blocked on https://github.com/KaneNguyen03/countersign-desk/issues/1\nexport const total = 1;\n",
    ],
    [
      "a justified next-line suppression",
      "core/src/probe.ts",
      "// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the vendor callback is untyped\nexport const parse = (input: any) => input;\n",
    ],
    [
      "a justified suppression block",
      "core/src/probe.ts",
      "/* eslint-disable @typescript-eslint/no-explicit-any -- the vendor callback is untyped */\nexport const parse = (input: any) => input;\n/* eslint-enable @typescript-eslint/no-explicit-any */\n",
    ],
    [
      "@ts-expect-error with a reason",
      "core/src/probe.ts",
      '// @ts-expect-error the vendor types omit this field\nexport const total: number = "1";\n',
    ],
    [
      "a copyright line naming the holder in LICENSE",
      "core/src/probe.ts",
      "// Copyright (c) 2026 Kane Nguyen\nexport const total = 1;\n",
    ],
    [
      "a link to a comment on an issue in this repository",
      "core/src/probe.ts",
      "// Blocked on https://github.com/KaneNguyen03/countersign-desk/issues/1#issuecomment-123\nexport const total = 1;\n",
    ],
    [
      "a suppression whose reason is a link",
      "core/src/probe.ts",
      "// eslint-disable-next-line @typescript-eslint/no-explicit-any -- https://eslint.org/docs/latest/use/configure/rules\nexport const parse = (input: any) => input;\n",
    ],
    [
      "a call that passes a string",
      "core/src/probe.ts",
      'export const shout = (text: string) => text.toUpperCase();\nshout("hi");\n',
    ],
    [
      "a doc comment on an exported constant",
      "core/src/probe.ts",
      "/** Adds one to a count. */\nexport const addOne = (n: number) => n + 1;\n",
    ],
    [
      "a doc comment on an exported type",
      "core/src/probe.ts",
      '/** A ticket priority. */\nexport type Priority = "low" | "high";\n',
    ],
    [
      "a doc comment on a default export",
      "core/src/probe.ts",
      "/** Answers every request. */\nexport default function answer() {\n  return 1;\n}\n",
    ],
    [
      "a doc comment on an exported component",
      "web/src/probe.tsx",
      "/** Shows the name. */\nexport const Title = () => <h1>Countersign Desk</h1>;\n",
    ],
  ])("keeps %s", async (_, filePath, code) => {
    expect(await refusedLines(filePath, code)).toEqual([]);
  });
});

describe("the main ESLint pass", () => {
  it("reports an unused disable directive as an error", async () => {
    expect(
      await mainPassErrors(
        "// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the reason\nexport const total = 1;\n",
      ),
    ).toEqual([expect.stringMatching(/^Unused eslint-disable directive/)]);
  });

  it("reports an unused blanket disable as an error", async () => {
    expect(
      await mainPassErrors("/* eslint-disable */\nexport const total = 1;\n"),
    ).toEqual([expect.stringMatching(/^Unused eslint-disable directive/)]);
  });

  it("reports an unused inline config as an error", async () => {
    expect(
      await mainPassErrors(
        '/* eslint @typescript-eslint/no-explicit-any: "error" */\nexport const total = 1;\n',
      ),
    ).toEqual([expect.stringMatching(/^Unused inline config/)]);
  });
});

describe("the ESLint configuration", () => {
  const sourceExtensions = [
    ".js",
    ".mjs",
    ".cjs",
    ".jsx",
    ".ts",
    ".mts",
    ".cts",
    ".tsx",
  ];
  const generatedFiles = [
    "mcp-server/worker-configuration.d.ts",
    "auth/worker-configuration.d.ts",
  ];

  it("lints every source file outside the build output, the Wrangler folders and the generated Worker types", async () => {
    const root = ts.sys.getCurrentDirectory();
    const sourceFiles = ts.sys
      .readDirectory(root, sourceExtensions, [
        "node_modules",
        "web/dist",
        "mcp-server/.wrangler",
        "auth/.wrangler",
        "mcp-server/worker-configuration.d.ts",
        "auth/worker-configuration.d.ts",
      ])
      .map((file) => file.slice(root.length + 1));
    const ignored: string[] = [];
    for (const file of sourceFiles) {
      if (await noCommentsPass.isPathIgnored(file)) {
        ignored.push(file);
      }
    }

    expect(sourceFiles).toContain("core/src/index.ts");
    expect(ignored).toEqual([]);
  });

  it("finds no tracked source file under a path ESLint ignores, except the generated Worker types", async () => {
    const tracked = execFileSync("git", ["ls-files", "-z"], {
      encoding: "utf8",
    })
      .split("\0")
      .filter((file) => file !== "");
    const ignored: string[] = [];
    for (const file of tracked) {
      if (
        !generatedFiles.includes(file) &&
        sourceExtensions.some((extension) => file.endsWith(extension)) &&
        (await noCommentsPass.isPathIgnored(file))
      ) {
        ignored.push(file);
      }
    }

    expect(tracked).toContain("core/src/index.ts");
    expect(ignored).toEqual([]);
  });
});
