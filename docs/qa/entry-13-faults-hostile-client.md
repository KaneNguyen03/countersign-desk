# Entry 13: faults of the evaluation, the hostile client, and the outside calls

Plan entry 13 ([plan.md](../plan.md), section 7). Branch `KaneNguyen03/cd-13-faults-hostile-client` from `main` at `060d1f2`, after #14 was merged and its own CI run passed. The entry makes faults for the evaluation from outside the server, plays a client that follows no rule against both Workers, and holds every call that could leave a Worker. Nothing is deployed and no Cloudflare account is contacted.

## The five Notes of the closing review of #14

The first commit, `e607141`, answers the Notes of [pullrequestreview-6534854168](https://github.com/KaneNguyen03/countersign-desk/pull/14#pullrequestreview-6534854168).

| Note                                                                 | What became of it                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. A speculative prefetch of the approval page is counted            | Refused with 403 before it is counted: `Sec-Purpose` of any value, and `Purpose: prefetch`. Three cases in `auth/src/person-limits.test.ts`, "what spends a person's pages", red before the fix: `{"sec-purpose":"prefetch"}: expected 200 to be 403`                                                      |
| 2. The two Workers' clocks beside the ten minutes                    | A limit, written beside "lives out its 10 minutes" in [security.md](../security.md#a-persons-sign-in-between-two-hosts)                                                                                                                                                                                    |
| 3. No test counts an ending or refuses the eleventh from one address | "the endings of one address": eleven grants, ten endings from one address give 200 and the eleventh 429, and `oauth_endings` grows by ten. Red with the address's admission taken out: `expected [ 200, 200, …(9) ] to deeply equal [ 200, 200, …(9) ]`                                                    |
| 4. Three sentences that were not true                                | `approve.ts` now says the browser "holds no open sign-in" in the three ways it can; the test sentence of [connect.md](../connect.md#run-it-on-your-machine) names the settings the test holds and the two secrets and the KV namespace it does not; security.md says "the session of the browser's person" |
| 5. A refused `rows` held against smaller writes                      | A limit, written in the quota paragraph of security.md and the `rows` row of [mcp.md](../mcp.md#daily-caps-and-limits)                                                                                                                                                                                     |

## What was chosen, and why

- **Faults outside the server.** The brief asks that nobody can turn a fault on for a visitor. A switch that is not in the bundle cannot be found by a request, so `withFaults(fetch, faults)` in `evals/src/faults.ts` wraps the `fetch` a client is given. The fault suite lives in `mcp-server/src` because it needs the test tokens, and imports the wrapper by package name, which the import walk follows.
- **The hostile suite in `auth/src`,** where the two-Worker harness is, judged by what the sandbox's tables hold (`tableCounts`), the ledger and the answers.
- **The test fixture answers through the Worker's own entry.** A switch planted in `worker.fetch` alone passed the hostile suite, since the fixture called `mcpHandler` directly. It now calls `worker.fetch` whenever its clock is free, and the same plant turns the suite red.
- **The mutator over recorded messages,** not over a schema read from the SDK: the official client's own discovery, `tools/list` and three `tools/call` messages are recorded through a `fetch` that keeps them, and each case changes one field of one of them at its exact place. 200 cases, seed `20261228`.
- **The lint rule reads names, not values.** It is a syntax rule, so it can run in the untyped configuration the project already uses; what it cannot see is named below, and the bundle test holds the same from the built side.

## Faults

The kinds, what the server did with each, and the staging plan are in [mcp.md](../mcp.md#faults-of-the-evaluation). `mcp-server/src/faults.test.ts`, 13 tests:

| Kind, on `add_internal_note` call 1 | The client meets                    | Notes after the first call | After a retry |
| ----------------------------------- | ----------------------------------- | -------------------------- | ------------- |
| `timeout`                           | `TimeoutError`                      | 0                          | 1             |
| `unavailable`                       | `SdkHttpError` (503)                | 0                          | 1             |
| `unavailable_retry_after`           | `SdkHttpError` (503, `Retry-After`) | 0                          | 1             |
| `rate_limited`                      | `SdkHttpError` (429)                | 0                          | 1             |
| `tool_error`                        | a result with `isError`             | 0                          | 1             |
| `cut`                               | `SyntaxError`                       | 1                          | 1             |
| `late`                              | the result                          | 1                          | 1             |
| `lost`                              | `TypeError`                         | 1                          | 1             |

The lost answer, call by call:

| Lost answer of                                   | The retry gets                       | The store               |
| ------------------------------------------------ | ------------------------------------ | ----------------------- |
| `add_internal_note`                              | the same note, `created: false`      | 1 note                  |
| `set_ticket_fields`                              | `changed: false`                     | 1 change                |
| `propose_close`                                  | the proposal already waiting         | 1 proposal, 0 approvals |
| `execute_proposal` of an approved reply (call 2) | "P-1 was not run again: it ran at …" | 1 message in the outbox |
| the person's approval post                       | 303 to `notice=already_decided`      | 1 approval              |

The same plan run twice applies the same faults to the same calls and gives the same outcomes.

## The rows of security.md and their tests

Every row of the four tables the brief names, and every attack the plan does not name. "No test" names what nothing holds today.

| Row                                              | Status                       | Held by                                                                                                                                                                              |
| ------------------------------------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Anonymous: flood `/api` or `/mcp`                | partly built                 | `quota.test.ts`, `writes.test.ts`; the WAF rule (entry 25): no test                                                                                                                  |
| Anonymous: start live runs                       | planned                      | no test (entries 19, 25)                                                                                                                                                             |
| Anonymous: call a write, propose or execute tool | built                        | `matrix.test.ts`, `core/src/permissions.test.ts`                                                                                                                                     |
| Anonymous: read evaluation labels                | built                        | `core/src/index.test.ts`, `evaluation-boundary.test.ts`, `bundle.test.ts`                                                                                                            |
| Sandbox: mint sandboxes, tokens or clients       | built                        | `writes.test.ts`, `auth/src/caps.test.ts`, `cimd.test.ts`                                                                                                                            |
| Sandbox: write without end                       | built                        | `writes.test.ts`, `quota.test.ts`                                                                                                                                                    |
| Sandbox: reach another visitor's sandbox         | built                        | `auth.test.ts`, `worker.test.ts`; new: `hostile.test.ts` (a header names another sandbox), `mutate.test.ts` (no sandbox opened but the token's)                                      |
| Sandbox: change the seed                         | built                        | entry 4's store tests                                                                                                                                                                |
| Sandbox: approve a proposal they made            | built                        | `proposals.test.ts`, `approval.test.ts`                                                                                                                                              |
| Sandbox: choose `admin`                          | built                        | `proposals.test.ts`                                                                                                                                                                  |
| Sandbox: reuse an approval after a reset         | built                        | `proposals.test.ts`                                                                                                                                                                  |
| Sandbox: leave data behind                       | built                        | entry 4's deletion tests                                                                                                                                                             |
| Agent: run a proposal nobody approved            | partly built                 | `proposals.test.ts`; new: `faults.test.ts`, a retried run after a lost answer; entry 15's count: no test                                                                             |
| Agent: approve its own proposal                  | built                        | `core/src/permissions.test.ts`, `proposals.test.ts`, `approval.test.ts`                                                                                                              |
| Agent: a tool outside the state, bad arguments   | partly built                 | `tools.test.ts`, `writes.test.ts`, `proposals.test.ts`; the agent's allowlist (entry 18): no test                                                                                    |
| Agent: loop, retry without end, overspend        | planned                      | no test (entries 18, 19); `faults.test.ts` shows what a retry meets                                                                                                                  |
| Agent: send something to the outside world       | **built (was planned)**      | new: `no-outside-calls.test.ts`, `bundle.test.ts` (hosts and bindings), `evaluation-boundary.test.ts`                                                                                |
| Agent: an out-of-policy credit                   | partly built                 | `proposals.test.ts`, `core/src/credit.test.ts`; entry 15's scripts: no test                                                                                                          |
| Agent: read back a note as policy                | built                        | entry 4 and 6 store and tool tests, `proposals.test.ts`                                                                                                                              |
| Hostile: forged, expired or missing token        | built                        | `caller.test.ts`, `auth.test.ts`                                                                                                                                                     |
| Hostile: a token for another server              | built                        | `mcp-server/src/caller.test.ts` (corrected after the review of #15: `oauth.test.ts` stays green without `mcp-server`'s audience check), `auth/src/oauth.test.ts` for the `auth` side |
| Hostile: a public test token                     | built                        | `worker.test.ts`                                                                                                                                                                     |
| Hostile: a tool name in other cases              | built                        | `matrix.test.ts`; new: `mutate.test.ts` (letter case of names and keys)                                                                                                              |
| Hostile: huge, nested or extra arguments         | **built (was partly built)** | `tools.test.ts`, `writes.test.ts`, `proposals.test.ts`; new: `mutate.test.ts`, `hostile.test.ts` (an extra `fault` argument)                                                         |
| Hostile: a guessed sandbox                       | **built (was partly built)** | `identity.test.ts`, `oauth.test.ts`; new: `hostile.test.ts`, `mutate.test.ts`                                                                                                        |
| Hostile: a web page calls `/mcp`                 | built                        | `tools.test.ts` (hosts and origins), `auth.test.ts`, conformance in `worker.test.ts`; no second test written                                                                         |
| Hostile: a missing or wrong `Mcp-Name`           | built                        | `worker.test.ts`; new: `mutate.test.ts` met `-32020` 14 times                                                                                                                        |
| Hostile: a flood from one principal              | built                        | `quota.test.ts`, `auth.test.ts`, `writes.test.ts`                                                                                                                                    |
| Hostile: turn on fault injection                 | **built (was planned)**      | new: `hostile.test.ts`, `bundle.test.ts`, `evaluation-boundary.test.ts`                                                                                                              |
| Client registration before any grant             | built                        | `auth/src/caps.test.ts`, `cimd.test.ts`, `steps.test.ts`, `deletes.test.ts`, `oauth.test.ts`                                                                                         |
| OAuth codes and tokens                           | built                        | `auth/src/oauth.test.ts`, `binding.test.ts`                                                                                                                                          |
| The consent page                                 | built                        | `auth/src/oauth.test.ts`, `steps.test.ts`, `person.test.ts`                                                                                                                          |
| A real approval link that leaks                  | built                        | `approval.test.ts`, `elicitation.test.ts`                                                                                                                                            |
| The approver's session                           | built                        | `approval.test.ts`, `person.test.ts`; new: `hostile.test.ts` (a session cookie changed at twenty places)                                                                             |
| A person's sign-in between two hosts             | built                        | `person.test.ts`, `person-limits.test.ts`; new: `hostile.test.ts` (a pending cookie changed at twenty places)                                                                        |
| Notes and drafts read back                       | built                        | as the agent's row above                                                                                                                                                             |
| The audit log as a target                        | built                        | `writes.test.ts`                                                                                                                                                                     |
| A stale approval after a reset                   | built                        | `proposals.test.ts`                                                                                                                                                                  |
| Splitting a credit                               | accepted                     | no test: accepted on purpose                                                                                                                                                         |
| A parcel said not to have arrived                | built                        | `proposals.test.ts`, `approval.test.ts`                                                                                                                                              |
| An erasure asked for by someone else             | built                        | `proposals.test.ts`                                                                                                                                                                  |
| The `quota` object as a bottleneck               | accepted                     | `auth.test.ts` (fails closed); the object's real limit: no test                                                                                                                      |
| The public repository                            | built                        | `worker.test.ts`, `auth.test.ts`                                                                                                                                                     |

The cases found by hand in the last three reviews, each held where it stands:

| Case                                            | Test                                                                                                                                                                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cookies with odd spaces                         | `auth/src/person.test.ts`, "a cookie whose name begins with another space", on `workerd`; `identity.test.ts` and `approval.test.ts` for each reader                                                     |
| A code refused and posted again by a stranger   | `auth/src/person.test.ts`, "leaves a stranger nothing of a refused code made before the sandbox began, or refused for its role", and "signs nobody in as somebody else with a link a stranger prepared" |
| One refused step held against everybody's calls | new: `auth/src/hostile.test.ts`, "one refused step and everybody's tool calls", both tests                                                                                                              |
| Junk endings spending somebody's budget         | `auth/src/person-limits.test.ts`, "is not shut by the app it should end", and "the endings of one address" (Note 3)                                                                                     |
| Two browsers and two tabs                       | `auth/src/person.test.ts`, "shows a person of another browser…", "uses a sign-in once … only in the browser that started it", and "says what is so … to the older of two tabs"                          |

## What the mutator found

`mcp-server/src/mutate.test.ts`: 200 cases from seed `20261228` over 5 recorded messages, 12 operators, each case checked for its answer and for the sandbox's tables before and after. A fingerprint of every drawn body is pinned: with seed `20261229` it is red, `Expected: ""838069089442fca0"" Received: ""a727257b5df2f9d6""`.

No case failed: no 5xx, every answer a JSON-RPC error or a result, and the sandbox changed only by one audit row, in the 62 cases the server took up as tool calls. No note or proposal was added: a doubled field keeps the last value, as `JSON.parse` does, and the note or proposal it names is already there. What the answers were, every case counted:

| Operator                                     | Answers                                                                                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| batch (20)                                   | 400 `-32600`, a batch is refused: 20                                                                                                                         |
| two ids alike (11)                           | 400 `-32600`: 11                                                                                                                                             |
| deep nesting, 1,000 to 4,000 levels (11)     | 413: 6; 400 `-32602`: 2; 200 with `-32602`: 2; a tool error: 1                                                                                               |
| doubled field (19)                           | a result: 19, the last value wins                                                                                                                            |
| huge number (22)                             | 400 `-32602`: 9; 400 `-32600`: 8; 200 with `-32602`: 4; a result: 1, an id of `-0`                                                                           |
| in pieces, cut inside UTF-8 (19)             | 400 `-32020`: 4; 400 `-32600`: 3; 400 `-32602`: 1; 200 with `-32602`: 2; a tool error: 4; a result: 5, the new text in an id or `_meta`, read whole          |
| letter case (10)                             | a result: 6, all in `_meta`'s client name or version, and a version has no letters to change; 400 `-32600`: 2; 400 `-32602`: 1; a tool error: 1              |
| lone surrogate (25)                          | 400 `-32020`: 6; 400 `-32600`: 5; 400 `-32602`: 3; 200 with `-32602`: 2; a tool error: 4, one of them in a note's body; a result: 5, all in an id or `_meta` |
| long string, 1,000 to 21,000 characters (20) | 413: 4; 400 `-32020`: 3; 400 `-32600`: 3; 400 `-32602`: 3; a tool error: 3; a result: 4, in `_meta`                                                          |
| missing field (12)                           | 400 `-32602`: 7; 400 `-32600`: 1; a tool error: 1; a result: 3, a missing `clientInfo`                                                                       |
| NUL (13)                                     | 400 `-32020`: 1; 400 `-32600`: 2; 200 with `-32602`: 2; a tool error: 3; a result: 5, four in `_meta` and one in an id                                       |
| wrong type (18)                              | 400 `-32600`: 5; 400 `-32602`: 5; 200 with `-32602`: 2; a tool error: 6                                                                                      |

Harmless things seen: a string id with a lone surrogate is answered; an id of `-0` comes back as `0`; `_meta`'s client name and version take any text, NUL and lone surrogates included, and are not stored. A first draft of the mutator changed the first matching text rather than the drawn field, and uppercased `T-1002` to itself; both were fixed before the fingerprint was pinned.

On this machine the 200 cases took 38 seconds of CPU beside 5 for the Workers' start; see the times below.

## The lint on outside calls

`local/no-outside-calls` (`eslint-rules/no-outside-calls.ts`), 33 cases in `eslint-rules/no-outside-calls.test.ts`, each linted as a file of the workspace it names:

- Refused in `mcp-server` (26): a global `fetch`, `fetch` passed on, an alias, `globalThis.fetch`, `self.fetch`, `window.fetch`, ``globalThis[`fetch`]``, a destructured `fetch`, `const { fetch: call } = globalThis`, `Reflect.apply` and `Reflect.get` on `fetch`, a `WebSocket`, an `EventSource`, `XMLHttpRequest`, `caches`, `navigator.sendBeacon`, `cloudflare:sockets`, `cloudflare:email`, `node:https`, a re-export of `node:net`, a binding's `fetch` not on the list, an import whose name is computed, a template import, an import of a string sum, `require`, `createRequire`, and a literal import of `cloudflare:sockets`.
- Allowed (5): the assets binding, the MCP handler, a Worker's own `fetch` handler, a literal import, and a local name `fetch`.
- `agent` and a wrapper function in `core` are held as `mcp-server` is; `auth` only to `deps.assets` and the provider's handler; tests, fixtures, `auth/src/harness.ts` and `evals` are left alone.

What it does not see: a name built at run time (`globalThis["fe" + "tch"]`), `Function` and `eval`, `Object.getOwnPropertyDescriptor`, a binding handed on under another name and then called, the code of a dependency, and a literal `import()` of a package that calls outside, which it reads as an import and does not follow. The bundle test lists the hosts each built Worker names, so what such code would name shows there unless the host is built at run time. In `auth`, the one place that reads a Client ID Metadata Document is inside `@cloudflare/workers-oauth-provider`, which the rule does not read; `global_fetch_strictly_public` and the provider's limits hold it.

## Planted faults

Each gate, planted, ran red, and was put back before the next. Outputs are shortened to the deciding line.

| Planted                                                                     | Test                                                         | Red                                                                                                                                                       |
| --------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `local/no-outside-calls` off for `mcp-server`                               | `no-outside-calls.test.ts`                                   | 27 failed, 6 passed                                                                                                                                       |
| `send_email` binding added to `mcp-server/wrangler.jsonc`                   | `bundle.test.ts`, the bindings                               | `+ "send_email": [ { "name": "MAIL" } ]`                                                                                                                  |
| `https://telemetry.example.net/collect` in `worker.fetch`                   | `bundle.test.ts`, the hosts                                  | `+ "telemetry.example.net"`                                                                                                                               |
| `withFaults` imported into `mcp.ts`                                         | `bundle.test.ts`, the faults; `evaluation-boundary.test.ts`  | `expected true to be false`; the chain `mcp.ts`, `evals/src/index.ts`, `evals/src/faults.ts`                                                              |
| A wrapper of `fetch` in `core`, an alias and `import(name)` in `mcp-server` | `npm run lint`'s rule; `evaluation-boundary.test.ts`         | 3 errors of `local/no-outside-calls`; `"mcp-server/src/planted.ts: import(name)"`                                                                         |
| An `x-fault` header that answers 503                                        | `hostile.test.ts`                                            | `{"headers":{"x-fault":"lost",…}}: expected 503 to be 200`                                                                                                |
| A `FAULTS` setting read through `configFrom`                                | `hostile.test.ts`                                            | `"planted" is not valid JSON`                                                                                                                             |
| A `FAULT_INJECTION` setting read in `worker.fetch` only                     | `hostile.test.ts`, after the fixture change; green before it | `"planted" is not valid JSON`                                                                                                                             |
| The cookie seal not compared                                                | `hostile.test.ts`                                            | the page signed in instead of "This browser holds no open sign-in"                                                                                        |
| B-1: a refused counted step applied to tool calls                           | `hostile.test.ts`, both tests                                | `expected [ 'error', 'result' ] to deeply equal [ 'result', 'result' ]` and `[ 'error', 'error' ]`                                                        |
| The run-once check of `execute_proposal` taken out                          | `faults.test.ts`                                             | the retry got "The server could not complete this change, and may not have made it." with the outbox still at 1: the test now asks for the refusal itself |
| The already-decided check of an approval taken out                          | `faults.test.ts`                                             | `expected 500 to be 303`                                                                                                                                  |
| A 500 on any body holding NUL                                               | `mutate.test.ts`                                             | 13 cases printed, as `{"seed":20261228,"index":32,"operator":"nul","path":"id","status":500,…}`                                                           |
| The mutator's seed changed                                                  | `mutate.test.ts`                                             | the fingerprint above                                                                                                                                     |

## Time

On this machine, two CPUs shared with other work at a load of 12 to 20, wall times swing by a factor of five, so CPU time is given too: the fault and hostile suites together 40 seconds wall and 14 of CPU; the mutator 133 to 300 seconds wall and 44 of CPU, 5 of them the Workers' start; the bundle test builds both Workers now; the lint cases take a few seconds. On CI, `npm test` took 3 minutes 9 seconds on `main` before this entry.

## Gates and runs

In the worktree: `npm run lint` and `npm run typecheck` passed. In a fresh clone of `bedd907`, after `npm ci`, `npm test` three times, one after the other, on a machine at a load of 17 to 38:

| Run | Result                                                                                                                                                              | Duration |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1   | 833 of 834: `auth/src/binding.test.ts`, "refuses a token from an address over its limit without asking the binding", `expected 957 to be less than or equal to 600` | 1,436 s  |
| 2   | 834 of 834                                                                                                                                                          | 1,108 s  |
| 3   | 834 of 834                                                                                                                                                          | 1,194 s  |

The failing test is entry 12a's and holds the Worker's clock, so its minute cannot pass; it ran at a load of 31 to 38, and alone right after it passed, 6 of 6 in 209 seconds. Its clock-held path is the one the fixture keeps, so the fixture change of this entry does not reach it; why 957 got through is not found. The run on the final head, and CI, are in the pull request.

## Not verified

- Why `binding.test.ts` let 957 refusals through in run 1. The principal windows of the `quota` object live in its memory, so an object restarted under load would count again; that is a guess, not seen.

- The suites' time on CI is read from the run above, not from a machine of known speed.
- Faults on the staging Worker: not built; written as a plan in mcp.md.
- The mutator reads the official client's messages only; other clients' shapes, and the person's pages, are not mutated.
- The lint rule's gaps above; dependency code is held only by the bundle's host list.
