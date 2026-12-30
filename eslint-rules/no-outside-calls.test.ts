import { readFileSync } from "node:fs";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const passWithoutInlineConfig = new ESLint({
  overrideConfigFile: "eslint.no-comments.config.js",
});

const refusals = async (filePath: string, code: string) =>
  (await passWithoutInlineConfig.lintText(code, { filePath }))
    .flatMap((result) => result.messages)
    .filter((message) => message.ruleId === "local/no-outside-calls")
    .map((message) => message.message);

const refused = [
  ["a global fetch", 'export const send = () => fetch("https://example.com");'],
  ["fetch passed on", "export const send = [fetch];"],
  ["an alias", 'const call = fetch;\nexport const send = () => call("/");'],
  ["globalThis.fetch", 'export const send = () => globalThis.fetch("/");'],
  ["self.fetch", 'export const send = () => self.fetch("/");'],
  ["window.fetch", 'export const send = () => window.fetch("/");'],
  [
    'globalThis["fetch"]',
    'export const send = () => globalThis["fetch"]("/");',
  ],
  [
    "globalThis[`fetch`]",
    'export const send = () => globalThis[`fetch`]("/");',
  ],
  [
    "a destructured fetch",
    "const { fetch: call } = globalThis;\nexport const send = call;",
  ],
  [
    "Reflect.apply",
    'export const send = () => Reflect.apply(fetch, undefined, ["/"]);',
  ],
  [
    "Reflect.get",
    'export const send = () => Reflect.get(globalThis, "fetch");',
  ],
  [
    "a WebSocket",
    'export const open = () => new WebSocket("wss://example.com");',
  ],
  ["an EventSource", 'export const open = () => new EventSource("/");'],
  ["XMLHttpRequest", "export const open = () => new XMLHttpRequest();"],
  [
    "caches",
    'export const read = () => caches.default.match("https://example.com");',
  ],
  [
    "navigator.sendBeacon",
    'export const send = () => navigator.sendBeacon("/", "x");',
  ],
  [
    "cloudflare:sockets",
    'import { connect } from "cloudflare:sockets";\nexport const open = () => connect("example.com:443");',
  ],
  [
    "cloudflare:email",
    'import { EmailMessage } from "cloudflare:email";\nexport const mail = EmailMessage;',
  ],
  [
    "node:https",
    'import { request } from "node:https";\nexport const send = request;',
  ],
  ["a re-export of node:net", 'export { connect } from "node:net";'],
  [
    "a binding's fetch not on the list",
    'export const send = (env: { OTHER: Fetcher }) => env.OTHER.fetch("https://example.com");',
  ],
  [
    "an import whose name is computed",
    "export const load = (name: string) => import(`./${name}.ts`);",
  ],
  [
    "an import of a string sum",
    'export const load = (name: string) => import("./" + name);',
  ],
  ["require", 'export const load = () => require("./x.cjs");'],
  [
    "createRequire",
    'import { createRequire } from "node:module";\nexport const load = createRequire;',
  ],
  [
    "a literal import of cloudflare:sockets",
    'export const load = () => import("cloudflare:sockets");',
  ],
  [
    "process.getBuiltinModule",
    'export const load = () => process.getBuiltinModule("node:https");',
  ],
  [
    "a fetch under a disable comment that names the rule",
    '// eslint-disable-next-line local/no-outside-calls -- probe\nexport const send = () => fetch("/");',
  ],
  [
    "an import of a fixture",
    'import { send } from "./outbound.fixture.ts";\nexport const pass = send;',
  ],
  ["a re-export of a test file", 'export * from "./probe.test.ts";'],
] as const;

const allowed = [
  [
    "the assets binding",
    'export const read = (config: { assets: Fetcher }) => config.assets.fetch("https://site/a.css");',
  ],
  [
    "the MCP handler",
    "export const pass = (handler: { fetch(r: Request): Promise<Response> }, r: Request) => handler.fetch(r);",
  ],
  [
    "a Worker's own fetch handler",
    "export default { fetch(request: Request) { return new Response(request.url); } };",
  ],
  ["a literal import", 'export const load = () => import("./tools.ts");'],
  [
    "a local name fetch",
    "const fetch = (n: number) => n;\nexport const twice = fetch(2);",
  ],
] as const;

describe("local/no-outside-calls", () => {
  it.each(refused)("refuses %s in mcp-server", async (_label, code) => {
    expect(await refusals("mcp-server/src/probe.ts", code)).not.toEqual([]);
  });

  it.each(allowed)("allows %s in mcp-server", async (_label, code) => {
    expect(await refusals("mcp-server/src/probe.ts", code)).toEqual([]);
  });

  it.each(["mts", "cts", "js", "mjs", "cjs", "tsx"])(
    "reads a .%s file of mcp-server as it reads a .ts file",
    async (extension) => {
      expect(
        await refusals(
          `mcp-server/src/probe.${extension}`,
          'export const send = () => fetch("/");',
        ),
      ).not.toEqual([]);
    },
  );

  it("holds agent and a wrapper function in core as it holds mcp-server", async () => {
    const wrapper = "export const get = (url: string) => fetch(url);";
    expect(await refusals("agent/src/probe.ts", wrapper)).not.toEqual([]);
    expect(await refusals("core/src/probe.ts", wrapper)).not.toEqual([]);
  });

  const exported = Object.entries(
    (
      JSON.parse(readFileSync("mcp-server/package.json", "utf8")) as {
        readonly exports: Readonly<Record<string, string>>;
      }
    ).exports,
  );

  it("knows the three names mcp-server gives to the tests of others", () => {
    expect(exported.map(([name]) => name)).toEqual([
      "./desk",
      "./patience",
      "./test-tokens",
    ]);
  });

  it.each(exported)(
    "refuses %s of mcp-server in source, by its export and by its path",
    async (name, target) => {
      for (const from of [
        `@countersign-desk/mcp-server${name.slice(1)}`,
        `../../mcp-server${target.slice(1)}`,
      ]) {
        for (const code of [
          `import ${JSON.stringify(from)};`,
          `export * from ${JSON.stringify(from)};`,
          `export const load = () => import(${JSON.stringify(from)});`,
        ]) {
          for (const path of [
            "auth/src/probe.ts",
            "agent/src/probe.ts",
            "core/src/probe.ts",
            "mcp-server/src/probe.ts",
          ]) {
            expect(await refusals(path, code), `${path}: ${code}`).toHaveLength(
              1,
            );
          }
        }
      }
      expect(
        await refusals(
          "auth/src/auth.fixture.ts",
          `import "@countersign-desk/mcp-server${name.slice(1)}";`,
        ),
      ).toEqual([]);
    },
  );

  it("holds auth to its own two receivers, and leaves tests and fixtures alone", async () => {
    expect(
      await refusals(
        "auth/src/probe.ts",
        'export const send = () => fetch("/");',
      ),
    ).not.toEqual([]);
    expect(
      await refusals(
        "auth/src/probe.ts",
        'export const read = (deps: { assets: Fetcher }) => deps.assets.fetch("https://site/a.css");',
      ),
    ).toEqual([]);
    expect(
      await refusals(
        "auth/src/probe.ts",
        'export const read = (config: { assets: Fetcher }) => config.assets.fetch("https://site/a.css");',
      ),
    ).not.toEqual([]);
    expect(
      await refusals(
        "auth/src/probe.ts",
        'import { startWorkers } from "./harness.ts";\nexport const start = startWorkers;',
      ),
    ).not.toEqual([]);
    for (const path of [
      "mcp-server/src/probe.test.ts",
      "mcp-server/src/probe.fixture.mts",
      "mcp-server/src/probe.fixture.ts",
      "auth/src/harness.ts",
      "evals/src/probe.ts",
    ]) {
      expect(
        await refusals(path, 'export const send = () => fetch("/");'),
        path,
      ).toEqual([]);
    }
  });
});
