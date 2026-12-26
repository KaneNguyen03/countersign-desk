# Entry 7: who is calling, and what they may do

Plan entry 7 (`docs/plan.md`, section 7): resource-server checks with static test tokens, the audience, `tools/list` filtering, the per-call policy, the role by tool matrix and tenancy. Run on 26 December 2026 with Node 26.13.1, npm 11.20.0 and Wrangler 4.177.0 (workerd 1.20261217.1) on Linux, every Wrangler command with `WRANGLER_SEND_METRICS=false` and `CLOUDFLARE_CF_FETCH_ENABLED=false`. [docs/mcp.md](../mcp.md#who-is-calling) describes the result. The CI run and the full test output are in the pull request's "logs" comment.

No package was added. The token checks use WebCrypto's SHA-256 and the SDK's `getOAuthProtectedResourceMetadataUrl`, `hostHeaderValidationResponse` and `originValidationResponse`.

## Read first

The MCP 2026-07-28 authorization pages (overview, authorization server discovery, security considerations) from the specification's repository; RFC 6750 section 3, RFC 9728 sections 3 and 5.1 and RFC 8707 from the RFC Editor; Cloudflare's `createMcpHandler` page and the `workers-oauth-provider` 1.5.0 README and `docs/resource-servers.md`; the SDK 2.6.0 type definitions of its bearer-auth helpers. All read on 26 December 2026.

## The commit from the closing review of #7

`56a966c`: the `-32602` sentence names `params._meta` and its two keys, `data.envelope` is kept, and the clause after every sentence reads "The details are withheld because they are long." Its test, `an empty "_meta" gets -32602 that names params._meta and its two keys, and keeps data.envelope`, run first on the code of `d87d762`: `AssertionError: expected 'The params do not match the method's…' to match …`, 1 failed. With the fix, 25 of 25 in `tools.test.ts`.

## The gates, green

| Command             | Exit | Result                                                                                                      |
| ------------------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| `npm ci`            | 0    | `added 357 packages`, `found 0 vulnerabilities`                                                             |
| `npm run lint`      | 0    | Both ESLint passes clean; `All matched files use Prettier code style!`                                      |
| `npm run typecheck` | 0    | `Types at worker-configuration.d.ts are up to date.` twice; `tsc -b` clean                                  |
| `npm test`          | 0    | `Test Files 18 passed (18)`, `Tests 467 passed (467)`; the conformance suite twice, `Baseline check passed` |
| `npm run build`     | 0    | `dist/index.html  0.41 kB`                                                                                  |

New tests: `mcp-server/src/caller.test.ts` (28, the header, the token checks, what a verifier returns, the static tokens, the permission), `auth.test.ts` (20, over the real handler in plain Node: refusals, metadata, `tools/list`, tenancy, what a request cannot set, the clock), `matrix.test.ts` (6, over HTTP on local `workerd`), and in `worker.test.ts` the signed-in conformance run, real Durable Object tenancy and the production configuration. The helpers the old and new tests share moved to `mcp-server/src/exchange.fixture.ts`. Changed tests: the views that `tools.test.ts` injected now reach the tools through a fake sandbox namespace and a test token, since an anonymous caller always reads the seed; the anonymous no-Durable-Object test now counts every use of the namespace; the placeholder test in `sandbox.test.ts` expects 403 on every path, because the Host is now checked before the path.

## The conformance suite, as both callers

`conformance server --requirements 2026-07-28 --expected-failures mcp-server/conformance-baseline.yml`, once against the local Worker, once through a proxy in the test that adds `Authorization: Bearer cd-test-agent-7c1f` to every request. Both: `Total: 99 passed, 70 failed`, `Baseline check passed: all failures are expected.` The baseline did not change.

## Each new test failing once

One fault at a time on the committed files, `vitest run` on the test files named, then `git checkout` of `mcp-server` and `core`. The script lived outside the repository; `git status` was clean after each run.

| Planted fault                                             | Failing tests                                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Another scheme taken as anonymous                         | 3: `another scheme`, `a tab after the scheme`, `never reaches a Durable Object for a refused request`                                             |
| Two `Authorization` headers not told apart                | 2: the comma case in `caller.test.ts`, the 400 test in `auth.test.ts`                                                                             |
| The scheme matched in one letter case only                | 1: `is accepted with the scheme in any letter case and more than one space…`                                                                      |
| The audience not checked                                  | 3: `a token for another audience`, `gives the same answer…`, the refused-request test                                                             |
| The expiry not checked                                    | 6, the clock tests among them                                                                                                                     |
| An expired token given its own message                    | 2: `gives the same answer for an unknown, an expired and another audience's token…`, the expiry test                                              |
| A verifier allowed to return the anonymous role           | 1: `is refused when it holds the anonymous role`                                                                                                  |
| Any string taken as a sandbox                             | 1: `is refused when it holds a sandbox that is not a plain name`                                                                                  |
| A token in the address ignored                            | 1: `refuses a token in the query, alone or with a header`                                                                                         |
| A token taken as anonymous when no verifier is configured | 1: `refuses every token when no verifier or no resource is configured`                                                                            |
| The role not asked                                        | 6, the matrix's `anonymous` among them                                                                                                            |
| The scope not asked                                       | 5, the matrix's `agent, read scope only` and `tools/list` among them                                                                              |
| An anonymous caller given 403 instead of 401              | 6                                                                                                                                                 |
| The gate does not ask the table before the arguments      | 7                                                                                                                                                 |
| A refused token served as anonymous                       | 5                                                                                                                                                 |
| A header that names the sandbox                           | 1: `reads the sandbox the verified token names, whatever an argument, _meta, a header or the address names`                                       |
| A signed-in caller reading the seed                       | 4, the real Durable Object test in `worker.test.ts` among them                                                                                    |
| An anonymous caller reaching a Durable Object             | 3                                                                                                                                                 |
| `ctx.props` trusted as the caller                         | 1: `ctx.props and ctx.auth set by nobody change nothing…`                                                                                         |
| `authorization_servers` listed when empty                 | 1                                                                                                                                                 |
| Challenges that do not name the metadata                  | 3                                                                                                                                                 |
| `tools/list` showing every tool to everyone               | 1: `shows exactly the tools the caller may call, and is private to the caller`                                                                    |
| The committed configuration enabling the test tokens      | 1: `the committed configuration enables no test token…`. The production test still passed: the audience refuses them.                             |
| Any value of `TEST_TOKENS` enabling them                  | 1: `the test tokens work only where TEST_TOKENS is exactly enabled`                                                                               |
| Tools of entries 8 and 9 not refused by name              | 3: the matrix's agent, supervisor and admin                                                                                                       |
| Tool names matched in any letter case                     | 5: every column of the matrix                                                                                                                     |
| A token accepted at its expiry                            | 1: `is refused from the expiry on…`                                                                                                               |
| The expiry checked again after the call                   | 1: `lets the call finish as the caller it started as, and refuses the next one`                                                                   |
| `tools/list` public to shared caches                      | 1                                                                                                                                                 |
| A signed-in caller refused `server/discover`              | 1: the signed-in conformance run, `Unexpected failures (not in baseline)`                                                                         |
| Every signed-in caller sharing one sandbox                | 3                                                                                                                                                 |
| The caller kept in module state across one `await`        | first 0: no test failed. The tests were then given one whose first request sends its body slowly while a second caller comes in; with it, 1 fails |
| The first signed-in caller's view cached for everyone     | 4                                                                                                                                                 |
| The committed configuration accepting the harness host    | 1: `refuses every host, on every path, while its configuration names none`                                                                        |

No fault was planted for the 4,096-character cap on a token, because a longer token is refused with the same answer without it; the cap only spares the digest of a long header. The constant-time comparison has no planted fault either: an early exit gives the same answers, and no test measures time.

## What an attacker will try, over HTTP

Against `wrangler dev` on the local machine with `--var SITE_HOSTNAMES:localhost,127.0.0.1 --var MCP_RESOURCE:http://localhost:8787/mcp --var TEST_TOKENS:enabled`, with `curl`, stopped by its process id afterwards.

| Attempt                                                                        | Answer                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two `Authorization` headers                                                    | 400, `error="invalid_request"`, "Send one Authorization header with one bearer token."                                                                                                                                          |
| A token in the query                                                           | 400, `error="invalid_request"`, "Send the access token only in the Authorization header, never in the address."                                                                                                                 |
| A token in the body (`params.access_token`) and in `_meta`, asking for a write | 401 with `scope="desk:write"` and no error code: the caller stayed anonymous                                                                                                                                                    |
| `bearer`, `BEARER` and `Bearer` followed by five spaces                        | 200, signed in: RFC 7235 makes the scheme case-insensitive and RFC 6750 allows one or more spaces                                                                                                                               |
| A token of 20,000 characters                                                   | 401 `invalid_token`; no run of the token in the body or the headers                                                                                                                                                             |
| A token with a control character (0x01)                                        | 401 `invalid_token`                                                                                                                                                                                                             |
| A token for another audience; an expired one                                   | 401 `invalid_token`, the same description for both                                                                                                                                                                              |
| `Basic` credentials                                                            | 401, challenge with no error code                                                                                                                                                                                               |
| A clock across the expiry during a call                                        | Not reachable over HTTP; `auth.test.ts` moves the clock past the expiry inside the tool: the call finishes, the next request gets 401                                                                                           |
| A role and a sandbox in the arguments                                          | 200 with a tool error, "get_ticket takes only these fields: ticket_id"                                                                                                                                                          |
| A role and a sandbox in `_meta`, in headers and in the query                   | 200, the caller's own sandbox                                                                                                                                                                                                   |
| `Get_Ticket`                                                                   | 200, `-32602`, "Unknown tool. Your tools are: …"                                                                                                                                                                                |
| `ctx.props` set by nobody                                                      | Not reachable over HTTP; `auth.test.ts` sets `props` and `auth` on the context handed to the Worker: the caller stays anonymous                                                                                                 |
| Two callers at once                                                            | The agent got T-1007 from its sandbox while the no-scope caller's `tools/list` was empty; the tests add three at once and the slow-body case                                                                                    |
| A refused call that still reached a Durable Object                             | The only object file under `.wrangler/state` was the agent's, made by its accepted reads; the refusals for the expired, other-audience, read-only, no-scope and admin tokens made none, and naming `test-other-agent` made none |
| An answer kept by a cache for another caller                                   | `tools/list` answers `cacheScope: "private"`, `ttlMs: 0`; the POST answers carry no `Cache-Control` and so no freshness a shared cache may use                                                                                  |

The metadata answered `{"resource":"http://localhost:8787/mcp","scopes_supported":["desk:read"],"bearer_methods_supported":["header"],"resource_name":"Countersign Desk"}`, and the CORS headers now allow `POST, OPTIONS` and expose `WWW-Authenticate`.

## Size and start-up

| Measure                                                              | Before (`56a966c`)                          | After                                         |
| -------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------- |
| `wrangler deploy --dry-run`, Total Upload                            | 1,571.92 KiB, gzip 271.14                   | 1,584.93 KiB, gzip 275.09                     |
| `wrangler check startup`, 6 runs taken in turn with the other bundle | 645.6, 584.3, 419.7, 549.5, 372.9, 391.1 ms | 590.2, 1,057.8, 400.8, 647.6, 149.9, 373.2 ms |

Cloudflare's limits page, read again on 26 December 2026: 64 MiB uncompressed, no compressed limit, 1 second to start. The machine had a load average of 11 to 13 on two cores while the runs were taken, so the two medians, both near 490 ms, cannot be told apart; one run over 1 second shows the margin on this machine, not on Cloudflare's. Five runs of the before bundle an hour earlier, at a lower load, gave 166 to 389 ms.

## The review round of #8

Two reviews read #8: one ran the Worker, one read the code with checkers. The coordinator then moved five of their notes out of this round. The commit `fix(mcp-server): close the gaps the review of #8 found in the caller checks` holds the code and tests, and the commit after it holds the documents. Run on 26 December 2026 with the same versions as above; `main` had not moved, so nothing was merged.

### Point by point

| Point                                                             | Change                                                                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| spec-1                                                            | The token may hold `:`, as `workers-oauth-provider`'s `userId:grantId:secret` does                                                                                              |
| spec-2                                                            | An anonymous caller's challenge names `desk:read` with the tool's scope                                                                                                         |
| spec-5                                                            | `invalid_token` names the constant scope `desk:read`                                                                                                                            |
| claims-1                                                          | The request handed to `agents` carries no `Authorization` header                                                                                                                |
| paths-1, W-S1                                                     | The test tokens work only when `TEST_TOKENS` is exactly `enabled` and every configured host name is local (`testTokensAllowed`); the five configurations run on local `workerd` |
| claims-9                                                          | `get_proposal` speaks to both kinds of caller                                                                                                                                   |
| claims-2                                                          | The two test sandboxes differ by a note, a credit and an erasure; every read tool is called as both callers; the matrix tells a tool error from an answer                       |
| claims-3, claims-7                                                | One assertion for each check that could be deleted without a red test; then each defence deleted once more, below                                                               |
| W-S2                                                              | Every test token's sandbox differs from its subject; a test asserts the Durable Object name reached and the principal carried                                                   |
| W-N1                                                              | Tests of their own for the check inside the server, the gate's body cap and the gate's Origin check                                                                             |
| W-N4                                                              | Refusals say "It is not available yet." and name no plan entry                                                                                                                  |
| spec-3, spec-8, claims-4, claims-5, claims-6, claims-8, claims-10 | Documents only: `docs/mcp.md`, `docs/security.md`, `docs/plan.md`                                                                                                               |

### Built, then taken out

Five changes were built and each shown failing once, then taken out with their tests before anything was pushed, on the coordinator's word. Each is written down as a limit with the entry that owns it, in [mcp.md](../mcp.md#what-entry-12-must-supply) and plan section 7. No test that stays depends on them.

| Note             | What was built                                                                         | Owner, and where it is written                                                      |
| ---------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| W-N3             | An expiry more than a day ahead refused; test tokens expiring an hour after each check | Entry 12, "What entry 12 must supply": the units of `expiresAt`                     |
| spec-6           | A verifier that throws answered with 503 and no challenge                              | Entry 12, the same list                                                             |
| spec-7           | `OPTIONS` on the metadata address answered with 204                                    | Entry 12, the same list                                                             |
| W-N2             | A cut request body answered with 400 instead of an uncaught error                      | Entry 20, "What later entries will trip over"                                       |
| claims-4, spec-4 | A role refusal without `insufficient_scope` and without a scope                        | The sentence in "Roles and scopes" corrected; the line for entry 12 covers the case |

The test tokens keep their fixed expiries. `Number.isFinite` on the expiry, dropped while the day bound made it redundant, is back. The preflight test went too: it covered the metadata address and `/mcp`, and `/mcp`'s preflight is answered by `agents`, unchanged by this entry.

### Each new test failing once

One fault at a time, `vitest run` on the test files named, then `git checkout` of `mcp-server`.

| Planted fault                                                           | Failing tests                                                                                                                                                        |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The colon refused again                                                 | 1: `may hold the colon that workers-oauth-provider puts in its tokens`                                                                                               |
| The anonymous challenge names only the tool's scope                     | 3: the 401 challenge test, `is asked of the table…`, `gives an anonymous caller a challenge whose scopes keep everything it could do before`                         |
| `invalid_token` names no scope                                          | 1: `names the read scope in the challenge for a token that is not valid here`                                                                                        |
| The forwarded request keeps `Authorization`                             | 1: `carries no Authorization header, for a body and without one`                                                                                                     |
| The test tokens ignore the host names                                   | 2: `the test tokens work only while every configured host name is a local one`, and on `workerd` the configuration with the local resource and `TEST_TOKENS` enabled |
| `get_proposal`'s old sentence                                           | 1: `shows each caller its own sandbox through every read tool`                                                                                                       |
| Orders read from the seed; customers read from one fixed sandbox        | 1 each: `shows each caller its own sandbox through every read tool`                                                                                                  |
| `get_proposal` answering a proposal instead of refusing                 | `matrix.test.ts`: 5 of 6, every column; also 3 in `auth.test.ts` and `tools.test.ts`                                                                                 |
| The Durable Object picked by the subject                                | 6, among them `reaches the Durable Object the token's sandbox names, and carries the token's subject as the principal` and the `workerd` tenancy test                |
| The principal taken from the sandbox                                    | 1: the same test                                                                                                                                                     |
| The check inside the server lets every read tool through                | 1: `refuses a read tool to a caller whose scopes do not cover it, and lists nothing for it`                                                                          |
| The gate's body cap removed                                             | 1: `refuses a body over 16 KiB with 413 before it reads the tool's name…`                                                                                            |
| The gate's Origin check removed                                         | 1: `refuses another site's Origin before any challenge or metadata`                                                                                                  |
| Refusals name a plan entry again                                        | 5: two in `auth.test.ts`, three columns of the matrix                                                                                                                |
| The subject cap; scopes not checked to be strings; the token characters | 1 each: `a subject of 201 characters`, `a scope that is not a string`, `refuses a malformed token before the verifier is asked`                                      |
| `Number.isFinite` on the expiry removed                                 | 1: `is refused when it holds an expiry of Infinity`                                                                                                                  |
| `typeof subject`; `typeof sandbox` removed                              | 1 each: `a subject that is not a string`, `a sandbox that is not a string`                                                                                           |

### Each defence deleted once more

39 deletions, one at a time, of a check in `caller.ts` or `mcp.ts`. Each ran the `caller`, `auth`, `tools` and `evaluation-boundary` tests first, and all 220 tests of `mcp-server/src` when none of those failed. Nine ran before the five removals, on lines the removals did not change; the other 30 ran on the final code. 32 are noticed. Seven are not:

| Deleted                                 | Why no test fails                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------- |
| `typeof subject === "string"`           | A list passed the length checks. Now caught: the row `a subject that is not a string` |
| `typeof sandbox === "string"`           | A list passed the name pattern. Now caught: the row `a sandbox that is not a string`  |
| `verify === null`                       | Same answer: with no verifier every token is refused as not valid                     |
| `resource === null`                     | Same answer: the audience check refuses every token                                   |
| `typeof expiresAt === "number"`         | Same answer: `Number.isFinite` refuses every value that is not a number               |
| The gate's `pathname !== "/mcp"`        | Defence in depth: `agents` serves only `/mcp` and answers 404 for any other path      |
| `maxRequestBodySize` handed to `agents` | Defence in depth: the gate reads the body first and refuses over 16 KiB               |

So five checks can still be deleted without a red test, none with a change a caller can see.

### The gates of the round

| Command             | Exit | Result                                                                                                      |
| ------------------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| `npm ci`            | 0    | `added 357 packages`                                                                                        |
| `npm run lint`      | 0    | `All matched files use Prettier code style!`                                                                |
| `npm run typecheck` | 0    | `Types at worker-configuration.d.ts are up to date.` twice; `tsc -b` clean                                  |
| `npm test`          | 0    | `Test Files 18 passed (18)`, `Tests 488 passed (488)`; the conformance suite twice, `Baseline check passed` |
| `npm run build`     | 0    | `dist/index.html  0.41 kB`                                                                                  |

`npm test` then ran three times in a row on the pushed head; the results are in the pull request's "logs" comment.

### A second try for the conformance runs

The first of those three runs failed the signed-in conformance test on `server-stateless:sep-2575-server-sends-subscription-ack` and `-server-tags-subscription-id`. Both read one `subscriptions/listen` probe that the suite aborts after 800 ms; the next two runs passed. The two conformance tests in `mcp-server/src/worker.test.ts` now carry `{ retry: 1, timeout: 300_000 }`, and no other test is retried. A second try runs the test function again, so it spawns a new suite process and, for the signed-in run, a new proxy. The baseline did not change.

Unchanged code, `vitest run mcp-server/src/worker.test.ts -t "requirements"`: both pass on the first try, `Baseline check passed` twice.

Planted fault: the Host and Origin checks removed from the gate and from the options handed to `agents`. The same command printed `Running requirements 2026-07-28` four times and `Unexpected failures (not in baseline): ✗ dns-rebinding-protection` after each, and Vitest reported both tests failed with `(retry x1)`, "initial run, 1st retry": `Tests 2 failed | 7 skipped (9)`.

The gates and three more runs of `npm test` on the pushed head are in the "logs" comment.

## Not verified

- Start-up, CPU and the edge's handling of `Authorization` on Cloudflare: nothing was deployed.
- A real authorization server: entry 12. The mapping from `workers-oauth-provider`'s `validateToken` is checked against its documentation only.
- Timing: no test measures that the digest comparison takes the same time for every token.
- Third-party clients' handling of the 401 and 403 challenges.
- The limits handed to entries 12 and 20 (the expiry's units, a verifier that throws, the metadata address's preflight, one host for sign-in, a cut request body): written down, not tested here.
