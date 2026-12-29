# AGENTS.md

Countersign Desk is a helpdesk ticket-triage agent for a fictional online tea shop.
It works through a custom MCP server with role-based permissions and stops for a person's approval before any risky action.
It runs on Cloudflare's free tier with Workers AI only, plays recorded runs by default, and publishes traces and an evaluation scorecard.
It is built one plan entry at a time: [docs/plan.md](docs/plan.md), section 7, lists the entries.
All documents are indexed in [docs/README.md](docs/README.md).

## Layout

The repository is a set of npm workspaces, one per part of the architecture in plan section 2. Each is a placeholder until its plan entry builds it.

- `web/`: the front end, built with Vite. Today it is one static page.
- `mcp-server/`: the MCP server Worker. It serves the six read tools at `/mcp`, to anonymous callers from the seed and to callers with a verified token from their own sandbox, and every tool at `/sandbox/mcp`, which asks every caller without a token to sign in; it verifies tokens through the `auth` Worker over a service binding; and the two write tools, the four proposal tools and `execute_proposal` to signed-in callers, running a proposal only after a person approved it on the approval page it also serves, whose address it hands the person through a URL elicitation or beside a pending result; it records each signed-in call it takes up in the sandbox's audit log and counts every request in the `quota` Durable Object; [docs/mcp.md](docs/mcp.md) describes it.
- `auth/`: the demo authorization server Worker, on `@cloudflare/workers-oauth-provider`. It signs an agent's client in for its own sandbox: metadata, `/authorize` with its consent page, `/oauth/token` with refresh and revocation, Dynamic Client Registration, Client ID Metadata Documents, and `validateToken` over a service binding for `mcp-server`; it counts every request and every step that writes to its KV in the `quota` Durable Object; [docs/connect.md](docs/connect.md) describes it.
- `agent/`: the agent's core loop and its drivers.
- `core/`: code shared by the other workspaces, and the seeded world: `core/seed/` holds the builder, its authored input and the name-check lists; `core/src/seed/` holds the types and the two generated data files. [docs/data.md](docs/data.md) describes them.
- `evals/`: the golden set and the eval runner. Today it holds the faults of the evaluation, a wrapper of a client's `fetch` that no Worker imports ([docs/mcp.md](docs/mcp.md#faults-of-the-evaluation)).
- `eslint-rules/`: the local ESLint rules `no-comments` and `no-outside-calls`, and their tests.
- `docs/`: every document. `docs/qa/` holds the test logs.
- The root holds the workspace list, the scripts and the pinned development dependencies (`package.json`, `package-lock.json`), the shared strict compiler options (`tsconfig.base.json`), the project references (`tsconfig.json`, `tsconfig.tools.json`), the two ESLint configurations, `vitest.config.ts` and CI (`.github/workflows/ci.yml`).

Each workspace has a `package.json` named `@countersign-desk/<workspace>` and a `tsconfig.json` that extends `tsconfig.base.json` and is listed in the root `tsconfig.json`. A library workspace exports `src/index.ts`. A Worker workspace also has `wrangler.jsonc`, its generated `worker-configuration.d.ts`, and the scripts `worker-types` and `worker-types:check`.

## Commands

Use Node 26 and npm, from the repository root.

- Install: `npm ci`.
- Lint: `npm run lint`. It runs ESLint, then ESLint again with only `local/no-comments` and `local/no-outside-calls` and with inline configuration ignored, then `prettier --check`. Fix formatting with `npm run format`.
- Type-check: `npm run typecheck`. It runs `wrangler types --check` in each Worker workspace, then `tsc -b`.
- Test: `npm test`. Vitest runs every `*.test.*` file. The `web` test builds the placeholder page. The `mcp-server` tests start the Worker on the local `workerd` runtime, run the MCP conformance suite against it, and build its bundle.
- Build the web placeholder: `npm run build`.
- Rebuild the seeded world: `npm run seed`. It validates the world, writes `core/src/seed/world.ts` and `core/src/seed/evaluation.ts` only if every validator passes, and prints their SHA-256. Never edit those two files by hand; commit them with the authored input that produced them.

CI runs `npm ci` and then one of these in each of its jobs: `lint` runs `npm run lint`, `types` runs `npm run typecheck`, and `test` runs `npm test`.

Run every Wrangler command with `WRANGLER_SEND_METRICS=false`, as the workspace scripts and CI do. After a change to a `wrangler.jsonc`, run `npm run worker-types` and commit the regenerated `worker-configuration.d.ts`. A new binding, or a new outside host in a Worker's code, goes on the lists in `mcp-server/src/bundle.test.ts` in the same commit, or that test fails; the second ESLint pass runs `local/no-outside-calls` on the source of `mcp-server`, `agent`, `core` and `auth`, in every source extension ([docs/security.md](docs/security.md#outside-fetch)). Never edit that file by hand: `wrangler types --check` compares only the hash in its header, not its body.

When Wrangler regenerates the runtime types or runs a Worker locally, it writes a `.wrangler/` folder in that workspace. The folder holds a cached `cf.json` with the network location of the machine that ran Wrangler. It is git-ignored; never commit it.

Pin every dependency to an exact version and commit `package-lock.json` with it. `npm ci` fails on a stale lock.

## Rules for every pull request

1. One plan entry per pull request. Build exactly that entry.
2. No code comments. Make the code say it through names, types and structure. `npm run lint` fails on any comment outside the keep list below.
   - The boundary of the check:
     - Checked: every `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.mts`, `.cts` and `.tsx` file, `.d.ts` included, by the ESLint rule `local/no-comments` (`eslint-rules/no-comments.ts`). It runs in its own pass (`eslint.no-comments.config.js`) that ignores inline configuration, so no comment can switch it off. The main ESLint pass reports an unused disable directive or an unused inline config as an error.
     - Excluded from ESLint, and only these paths: `node_modules/` at any depth, which ESLint skips by default, the build output `web/dist/`, the Wrangler folders `mcp-server/.wrangler/` and `auth/.wrangler/`, and the two generated files `mcp-server/worker-configuration.d.ts` and `auth/worker-configuration.d.ts`. `tsc -b` reads the two generated files, and reads a file in a nested `node_modules/` folder once a source file imports it. Importing a file from the other excluded folders fails with `TS6307`, because every project in `tsconfig.json` is composite and lists its own files. Two tests in `eslint-rules/no-comments.test.ts` keep every other tracked source file linted. The first fails when git tracks a source file under any path ESLint ignores, other than the two generated files; it asks ESLint which paths it ignores, and fails if git gives no answer. The second fails when a source file on disk is not linted, outside the root `node_modules/`, the three excluded folders and the two generated files. A new Worker workspace adds its `.wrangler/` folder and its generated file to `eslint.config.js` and to the excludes of the second test, and the file to the exceptions of the first test, to `.prettierignore` and to `.gitattributes`.
     - Not checked: HTML, CSS, Markdown, JSON and JSON with comments (`tsconfig*.json`, `wrangler.jsonc`), YAML and every other file type. An entry that adds such files with code in them, such as CSS, either extends the check to them or keeps them free of comments.
     - Left to the reviewer's eye: whether a plain comment kept by its link states a rule of a dependency, platform, vendor or protocol (narration, a JSX comment or commented-out code that carries an allowed link passes lint); the wording of a doc comment and of a suppression's reason; that a block `eslint-disable` is closed by its `eslint-enable`; a string passed to a function, assigned to a name, cast with `as` or tagged (`String.raw`), or used as the test of a statement such as `if ("…") { … }`; JSX used as a statement; an environment docblock in the middle of a plain comment kept by its link, which Vitest reads anywhere in a file as `@vitest-environment` or `@jest-environment` (only the `node` environment is installed today); a project's own `.d.ts` files, which `tsc` does not type-check because `skipLibCheck` is on; and comments in the file types not checked.
     - `npm run typecheck` on its own still honours `@ts-ignore` and `@ts-nocheck`; only the `lint` job refuses them, so the refusal holds while `main` requires `lint`.
   - The rule sorts each comment into exactly one kind, in this order, and applies only that kind's rule. A link never keeps a directive, a licence comment or a doc comment.
     1. Tool directive: a shebang, a `/*! … */` block, a `///` comment, a comment that mentions `@ts-` or `@jsx` anywhere and in any letter case, as TypeScript reads pragma names, or a comment with a line that starts with `eslint`, `global`, `globals`, `exported`, `jshint`, `jslint`, `istanbul`, `c8`, `v8`, `prettier-ignore`, `@vitest-environment`, `@vite-ignore`, `@flow`, `@license`, `@preserve`, `#__`, `@__` or `webpack`. Allowed only in these exact forms, each with a reason and never naming `local/no-comments`: `// eslint-disable-next-line <rules> -- <reason>`, `// eslint-disable-line <rules> -- <reason>`, `/* eslint-disable <rules> -- <reason> */` with its `/* eslint-enable <rules> */`, and `// @ts-expect-error <reason>`. Separate rule names with `, `. Every other directive is refused outright: a blanket `eslint-disable` or `eslint-enable`, any `/* eslint … */` inline config, `eslint-env`, `global`, `exported`, `@ts-ignore` (write `// @ts-expect-error <reason>`), `@ts-nocheck`, `@ts-check`, triple-slash directives (use `types` in `tsconfig.json`), `prettier-ignore`, `@vitest-environment` (use `test.projects` in `vitest.config.ts`), JSX pragmas, coverage hints, bundler annotations, shebangs and `/*!` blocks.
     2. Licence comment: its first line starts with `SPDX-License-Identifier` or `Copyright`. Kept only in the leading comment block of a file, and only if every line is exactly `SPDX-License-Identifier: MIT`, `SPDX-License-Identifier: Apache-2.0`, or `Copyright`, an optional `(c)`, a year or a range of years, and `Kane Nguyen`, the holder in `LICENSE`, with nothing after it.
     3. Doc comment `/** … */`: kept only directly before `export` with a declaration, or before `export default`, and never in a test file (`*.test.*`, `*.spec.*`, `*.test-d.*`, or a file under `__tests__/`).
     4. Plain comment, which is every other comment: kept only if it holds a link as a whole whitespace-separated token `https://<host>/<path>`, where the host is exactly one of `documentationHosts` in `eslint-rules/no-comments.ts`: the documentation of the tools and platform in use and the MCP specification. Add a host there when a new dependency needs one. An RFC counts only as `https://www.rfc-editor.org/rfc/rfc<number>` or `https://datatracker.ietf.org/doc/html/rfc<number>`, with at most a `#section-<number>` fragment such as `#section-4.1`. On GitHub, only an issue or pull request of this repository counts: `https://github.com/KaneNguyen03/countersign-desk/issues/<number>` or `/pull/<number>`, with at most an `#issuecomment-<number>` or `#pullrequestreview-<number>` fragment.
   - A statement used as a comment counts as a comment: an expression statement that holds a string or template literal and nothing else but literals, operators, `void`, `typeof`, `await` and member calls on them, such as `"…";`, `void "…";` or `` `…`.trim(); ``.

3. Title: `type(scope): subject`. Body: at most 40 lines, with these `##` headings in this order, empty ones dropped: `Why`, `What changed`, `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`. Put long logs in one pull request comment named "logs" and link it.
4. Nothing internal in public: no private server address or port, private link, machine name, absolute path of a local machine or credential in code, a commit message, a pull request, a comment or a saved log. Every pushed commit is public for good.
5. Keep the evidence in `docs/qa/`: each entry adds `docs/qa/entry-NN-<name>.md` with the commands it ran and their results, and shows every new gate failing once on a planted fault.
6. CI runs the jobs `lint`, `types` and `test`. All three must pass.
