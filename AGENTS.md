# AGENTS.md

Countersign Desk is a helpdesk ticket-triage agent for a fictional online tea shop.
It works through a custom MCP server with role-based permissions and stops for a person's approval before any risky action.
It runs on Cloudflare's free tier with Workers AI only, plays recorded runs by default, and publishes traces and an evaluation scorecard.
It is built one plan entry at a time: [docs/plan.md](docs/plan.md), section 7, lists the entries.
All documents are indexed in [docs/README.md](docs/README.md).

## Layout

The repository is a set of npm workspaces, one per part of the architecture in plan section 2. Each is a placeholder until its plan entry builds it.

- `web/`: the front end, built with Vite. Today it is one static page.
- `mcp-server/`: the MCP server Worker. Today it answers every request with 404.
- `auth/`: the demo authorization server Worker. Today it answers every request with 404.
- `agent/`: the agent's core loop and its drivers.
- `core/`: code shared by the other workspaces.
- `evals/`: the golden set and the eval runner.
- `eslint-rules/`: the local ESLint rule `no-comments` and its tests.
- `docs/`: every document. `docs/qa/` holds the test logs.
- The root holds the workspace list, the scripts and the pinned development dependencies (`package.json`, `package-lock.json`), the shared strict compiler options (`tsconfig.base.json`), the project references (`tsconfig.json`, `tsconfig.tools.json`), the two ESLint configurations, `vitest.config.ts` and CI (`.github/workflows/ci.yml`).

Each workspace has a `package.json` named `@countersign-desk/<workspace>` and a `tsconfig.json` that extends `tsconfig.base.json` and is listed in the root `tsconfig.json`. A library workspace exports `src/index.ts`. A Worker workspace also has `wrangler.jsonc`, its generated `worker-configuration.d.ts`, and the scripts `worker-types` and `worker-types:check`.

## Commands

Use Node 26 and npm, from the repository root.

- Install: `npm ci`.
- Lint: `npm run lint`. It runs ESLint, then ESLint again with only `local/no-comments` and with inline configuration ignored, then `prettier --check`. Fix formatting with `npm run format`.
- Type-check: `npm run typecheck`. It runs `wrangler types --check` in each Worker workspace, then `tsc -b`.
- Test: `npm test`. Vitest runs every `*.test.*` file. The `web` test builds the placeholder page.
- Build the web placeholder: `npm run build`.

CI runs `npm ci` and then one of these in each of its jobs: `lint` runs `npm run lint`, `types` runs `npm run typecheck`, and `test` runs `npm test`.

Run every Wrangler command with `WRANGLER_SEND_METRICS=false`, as the workspace scripts and CI do. After a change to a `wrangler.jsonc`, run `npm run worker-types` and commit the regenerated `worker-configuration.d.ts`. Never edit that file by hand: `wrangler types --check` compares only the hash in its header, not its body.

Wrangler writes a `.wrangler/` folder in each Worker workspace. It holds a cached `cf.json` with the network location of the machine that ran Wrangler. It is git-ignored; never commit it.

Pin every dependency to an exact version and commit `package-lock.json` with it. `npm ci` fails on a stale lock.

## Rules for every pull request

1. One plan entry per pull request. Build exactly that entry.
2. No code comments. Make the code say it through names, types and structure. `npm run lint` fails on any comment outside the keep list below.
   - Checked files:
     - `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.mts`, `.cts` and `.tsx`, `.d.ts` included, in every folder: the ESLint rule `local/no-comments` (`eslint-rules/no-comments.ts`). It runs in its own pass (`eslint.no-comments.config.js`) that ignores inline configuration, so no comment can switch it off, and every `eslint` directive is judged as a comment. The main ESLint pass reports an unused disable directive or an unused inline config as an error.
     - Excluded: `node_modules/`, every `dist/` and `.wrangler/` folder, and every `worker-configuration.d.ts`, which `wrangler types` generates and overwrites.
     - Not checked: HTML, CSS, Markdown, JSON and JSON with comments (`tsconfig*.json`, `wrangler.jsonc`), YAML, and every other file type. The reviewer refuses a comment there. An entry that adds such files with code in them, such as CSS, either extends the check to them or keeps them free of comments.
   - The keep list:
     - A licence comment, only in the leading comment block of a file, whose every line is `SPDX-License-Identifier: <expression>` or `Copyright` with an optional `(c)`, a year and a holder.
     - A comment with a link. A link counts only as a whole whitespace-separated token `https://<host>/<path>`, where the host is exactly one of `documentationHosts` in `eslint-rules/no-comments.ts`: the documentation of the tools and platform in use, the MCP specification, the RFC Editor and the IETF Datatracker. Add a host there when a new dependency needs one. On GitHub, only an issue or pull request of this repository counts: `https://github.com/KaneNguyen03/countersign-desk/issues/<number>` or `/pull/<number>`. The check sees only that the link is there; the reviewer judges whether the comment states a rule of a dependency, platform, vendor or protocol that the code cannot express.
     - A lint suppression in its exact syntax, with a reason, never naming `local/no-comments`: `// eslint-disable-next-line <rules> -- <reason>`, `// eslint-disable-line <rules> -- <reason>`, or `/* eslint-disable <rules> -- <reason> */` with its `/* eslint-enable <rules> */`. Separate rule names with `, `.
     - `// @ts-expect-error <reason>`.
     - `/// <reference types="…" />`, `path` or `lib`, in the leading comment block.
     - A doc comment `/** … */` directly before `export` with a declaration, or before `export default`, never in a test file (`*.test.*` or `*.spec.*`).

   Everything else is refused, including a blanket `eslint-disable`, any `/* eslint … */` inline config, `@ts-ignore`, `@ts-nocheck`, `prettier-ignore`, `/* global … */`, `/*! … */`, a shebang, a JSX `{/* … */}` and a `// @vitest-environment` docblock (use `test.projects` in `vitest.config.ts` instead). A string or template literal used as a statement counts as a comment.

3. Title: `type(scope): subject`. Body: at most 40 lines, with these `##` headings in this order, empty ones dropped: `Why`, `What changed`, `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`. Put long logs in one pull request comment named "logs" and link it.
4. Nothing internal in public: no private server address or port, private link, machine name, absolute path of a local machine or credential in code, a commit message, a pull request, a comment or a saved log. Every pushed commit is public for good.
5. Keep the evidence in `docs/qa/`: each entry adds `docs/qa/entry-NN-<name>.md` with the commands it ran and their results, and shows every new gate failing once on a planted fault.
6. CI runs the jobs `lint`, `types` and `test`. All three must pass.
