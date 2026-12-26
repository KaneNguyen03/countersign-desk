# Entry 8: the write tools, the audit log and the `quota` object

Plan entry 8 (`docs/plan.md`, section 7): `add_internal_note` and `set_ticket_fields`, the audit log in every sandbox, the global `quota` object with daily caps keyed by the UTC day, and limits per principal. Run on 26 December 2026 with Node 26.13.1, npm 11.20.0 and Wrangler 4.177.0 (workerd 1.20261217.1) on Linux, every Wrangler command with `WRANGLER_SEND_METRICS=false` and `CLOUDFLARE_CF_FETCH_ENABLED=false`. [docs/mcp.md](../mcp.md#the-write-tools) describes the result. The CI run and the full test output are in the pull request's "logs" comment.

No package was added. The hashes use `node:crypto`'s SHA-256, which the `nodejs_compat` flag already on provides; the counters use the Durable Object's SQLite storage.

## Read first

All read on 26 December 2026: MCP 2026-07-28, the tools page (its security considerations: "Servers MUST … Rate limit tool invocations", annotations untrusted, input validation errors as tool errors) and the base protocol page (the reserved `_meta` keys `traceparent` and `tracestate` with the W3C formats, and the error code ranges: new codes outside -32768 to -32000); the SDK 2.6.0 `ToolAnnotationsSchema`. Cloudflare: the Durable Object lifecycle (in-memory state is lost on hibernation and after 70 to 140 seconds idle; the constructor runs again), the SQLite storage API (`transactionSync` rolls back on a throw; `rowsWritten` is the billed figure; each index row counts), Durable Objects pricing for Workers Free (100,000 requests, 100,000 rows written; every RPC call a request; deletes and `setAlarm` count as rows), the `exports` page and the legacy `migrations` page (a new class takes a new tag with `new_sqlite_classes`), and the HTTP headers page (`CF-Connecting-IP`; `X-Forwarded-For` keeps what the client sent). RFC 6585 section 4 (429, `Retry-After`). RFC 9110 section 15.6.4 (503) was not re-read: the page did not load past section 15.5.

## Decided by the planner, and built

1. A signed-in caller's call, allowed or refused, is a row in its own sandbox's log; a call without a valid token leaves no row, only a count by outcome in the `quota` object. Written at plan rule 7 with the date. The test that a refused request reaches no Durable Object changed on purpose: a refused signed-in call reaches its own sandbox once, for its row (`auth.test.ts`), and an anonymous visitor now costs one request to the `quota` object (`docs/store.md`).
2. The log goes with the sandbox. Every signed-in call writes a row, so the first call of any kind sets `first_change_at` and the alarm (`writes.test.ts`, "sets first_change_at …").
3. `status` is refused by name.
4. `idempotentHint: true` holds: the same author's same note on the same ticket comes back with `created: false`.
5. At most 2,000 of the 3,000 tool calls without a token, written in plan section 5 with the date.

## The gates

| Command             | Exit | Result                                                                                                      |
| ------------------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| `npm ci`            | 0    | `added 357 packages`, `found 0 vulnerabilities`                                                             |
| `npm run lint`      | 0    | Both ESLint passes clean; `All matched files use Prettier code style!`                                      |
| `npm run typecheck` | 0    | `Types at worker-configuration.d.ts are up to date.` twice; `tsc -b` clean                                  |
| `npm test`          | 0    | `Test Files 20 passed (20)`, `Tests 533 passed (533)`; the conformance suite twice, `Baseline check passed` |
| `npm run build`     | 0    | `dist/index.html  0.41 kB`                                                                                  |

The same five passed in a fresh clone of the branch. `npm test` then ran three times in a row on the pushed head; the results are in the "logs" comment.

New tests: `quota.test.ts` (14, the ledger in plain Node over a store that counts its writes), `writes.test.ts` (26, on local `workerd`: the audit log through the sandbox's methods, the `quota` object through its own, the write tools and the limits over HTTP), and in `auth.test.ts` the quota gate (3), in `tools.test.ts` the write tools' schemas (1), in `worker.test.ts` the conformance headroom (1). Changed: `matrix.test.ts` expects answers from the write tools; `sandbox.test.ts` pins the first change at 20 rows (schema 3) instead of 17.

## The conformance suite, as both callers

Unchanged baseline; both runs `Total: 99 passed, 70 failed`, `Baseline check passed`. Through the limits, measured by the `quota` object's report after both runs: 218 requests, a busiest window of 109 requests (of 600), 52 tool calls in the anonymous run (of its 300). A test asserts a third or less.

## Each new test failing once

One fault at a time, `vitest run` on the test files named (with `-t` for `writes.test.ts`), then `git checkout` of `mcp-server`. The scripts lived outside the repository; `git status` was clean after each run.

| Planted fault                                                         | Failing tests                                                                                                                                                   |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The tool-call cap not checked                                         | 5, among them `refuse a tool call past the day's cap …` and the fifty at once over RPC and over HTTP                                                            |
| The share without a token not checked                                 | 2: `leave callers without a token at most their share …`, `stop callers without a token at their share …`                                                       |
| The sandbox cap not checked                                           | 2: `open at most 300 sandboxes a day …`, `counts 100 made-up sandboxes …`                                                                                       |
| The row share not checked; no rows reserved for a call                | 1 each: `refuse a call whose rows would pass the row share`                                                                                                     |
| The short window not checked                                          | 2: `allow 600 requests in 60 seconds …`, `forgets the short window …`                                                                                           |
| A principal's day not checked                                         | 5, among them `count a subject's calls across every token and sandbox` and the 429 over HTTP                                                                    |
| Counters kept in memory only                                          | 2 in the ledger; on `workerd`, `keeps its counts when it leaves memory` after `evictDurableObject`                                                              |
| A new salt at every start                                             | 1: `never counts fewer calls than it admitted …`                                                                                                                |
| Old days kept                                                         | 1: `count a call on the day it was admitted, and start the next day empty with a new salt`                                                                      |
| Refusals at a cap written                                             | 1: `refuse a tool call past the day's cap …, and a flood past the cap writes no row of tool calls`                                                              |
| The address kept as it came                                           | 1: `is kept only as a hash with the day's salt`                                                                                                                 |
| The change and its row in two transactions                            | 1: `writes a change and its row in one transaction, so neither exists without the other`                                                                        |
| No row for a call that succeeds                                       | 1: `writes one row for each call, a read included, and holds no free text`                                                                                      |
| A trace context kept as it came                                       | 1: `keeps the trace context only when it is well formed`                                                                                                        |
| The same note added twice                                             | 1: `adds the same note by the same author once`                                                                                                                 |
| A field set to what it is still written                               | 1: `answers a field change with the values before and after …`                                                                                                  |
| The next page starts at the wrong row                                 | 1: `pages the log newest first`                                                                                                                                 |
| Schema 3 without the note's author                                    | 1: `upgrades a sandbox written by schema 2 with every row intact, and records the call`                                                                         |
| An unknown tool's name kept as sent                                   | None alone: the sandbox maps a name outside the table to `unknown` too. With both layers removed, 1: `answer an unknown tool with a name of 10 KB as unknown …` |
| No row for a call the gate refuses                                    | 1: `reaches no sandbox for a request without a valid token, and only the caller's own sandbox, once …`                                                          |
| The address taken from `X-Forwarded-For`                              | 1: `sends the object one ticket per request …`                                                                                                                  |
| The refusal cache off                                                 | 1: `answers a limit … and asks the object no more until it passes`                                                                                              |
| A failing `quota` object lets the call through; no timeout on it      | 1 each: `refuses when the quota object throws, never answers, or answers nonsense`                                                                              |
| A principal's limit answered with 503; no `Retry-After`               | 1 each: `answers a limit with its status, Retry-After, code and text …`                                                                                         |
| `status` not refused by name; no row for arguments the schema refuses | 1 each: `refuse status by name, and record the refusal`                                                                                                         |
| A note's size counted in UTF-16 units; a refused note repeated        | 1 each: `take a note of 2,000 characters, four-byte ones too, and refuse every other size …`                                                                    |
| The write tools not marked idempotent; not available                  | 1 each: `are followed, for a signed-in agent, by the plan's two write tools …` (and the matrix for the second)                                                  |
| A field changed that was not asked for                                | 1: `change only the fields a call names …`                                                                                                                      |
| A window too small for the conformance suite (150)                    | 1: `leaves both conformance runs well inside every limit`                                                                                                       |
| The author taken from the sandbox                                     | 1: `take the author from the token, never from the arguments, _meta or a header`                                                                                |

## What an attacker will try

Over HTTP on local `workerd` unless the row says otherwise; each is a test in `writes.test.ts`, `auth.test.ts` or `quota.test.ts`.

| Attack                                                           | Result                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A principal or author in the arguments                           | Tool error, "add_internal_note takes only these fields: ticket_id, body"; nothing written                                                                                                                                                                     |
| A principal or author in `_meta` or in a header                  | The note is written, its author the token's subject, `test-agent`                                                                                                                                                                                             |
| `status` among the fields                                        | Tool error with the refusal by name; an audit row `invalid_arguments`                                                                                                                                                                                         |
| A note of 2,000 characters; of 2,000 four-byte characters        | Both written; the second is 8,000 bytes of UTF-8                                                                                                                                                                                                              |
| One more character; only spaces; a NUL                           | Tool errors, none repeating the note                                                                                                                                                                                                                          |
| A trace context that is a long text, or holds a line break       | The call answers; the row's `traceparent` is `null`; a well-formed one is kept                                                                                                                                                                                |
| An unknown tool with a name of 10 KB                             | `-32602`, "Unknown tool. Your tools are: …"; a row with `tool` `unknown`, `unknown_tool`, and no part of the name                                                                                                                                             |
| A refused call that leaves no row                                | The read-only token's `add_internal_note` gets 403 and leaves exactly one row, `insufficient_scope`                                                                                                                                                           |
| A change whose audit row fails                                   | Through the sandbox's method, an entry the table refuses: "the sandbox could not complete this request", and neither the note nor a row                                                                                                                       |
| Fifty calls at once at a cap with one place left                 | Exactly one 200 over HTTP, 49 × 503 `tool_calls` with `Retry-After`; exactly one of fifty admissions over RPC                                                                                                                                                 |
| A sandbox reset to win back a cap                                | Still 429 `principal_day` after `reset()`                                                                                                                                                                                                                     |
| A second token for the same subject                              | 429 `principal_day` for `cd-test-agent-again-4d2b`; another subject's token still 200                                                                                                                                                                         |
| 100 made-up sandboxes                                            | Through the object's methods (a token names only its own sandbox): 100 counted, then 300 open, the 301st refused `sandboxes`, an open one still admitted                                                                                                      |
| An anonymous flood, then a signed-in call                        | 21 × 503 `anonymous_tool_calls`; the 20 after the first reached the object at most once and wrote no row; the admin token then 200                                                                                                                            |
| A call at 23:59:59 UTC that ends after midnight                  | Counted on the day it was admitted; the next millisecond starts the new day empty, with a new salt and the old rows deleted (the ledger in plain Node)                                                                                                        |
| The `quota` object throwing, never answering, answering nonsense | 503, `Retry-After: 30`, `-31503`, `unavailable`: plain Node, through the real handler's `Request` and `Response`, not over a socket, with a 20 ms timeout                                                                                                     |
| A forged address header                                          | `X-Forwarded-For`, `X-Real-IP` and `True-Client-IP` change nothing; a `CF-Connecting-IP` the client sent is taken by the local runtime, and the limited address got 429. On Cloudflare the edge sets it, not verified here; the site caps bound it either way |

## Rows, measured

Pinned in `writes.test.ts`: a sandbox's first call of any kind 20 rows plus the alarm; a later read or refusal 1; a new note or field change 2; the same note again or fields unchanged 1; a reset of 10 rows 10. The `quota` object: a demo visitor's 12 requests on a day already begun 2 rows; one counter's write 1 row; both conformance runs on a new object 29 rows. The totals for a demo and for a day at the caps are in [store.md](../store.md#rows-and-requests-against-the-free-limits).

## Size and start-up

| Measure                                         | Before (`aca23ba`)        | After                     |
| ----------------------------------------------- | ------------------------- | ------------------------- |
| `wrangler deploy --dry-run`, Total Upload       | 1,598.68 KiB, gzip 275.90 | 1,624.69 KiB, gzip 284.39 |
| `wrangler check startup`, 10 runs taken in turn | 147.0 to 290.5 ms         | 172.2 to 373.9 ms         |

The load average was 8 to 12 on two cores. The difference cannot be told from noise; the second reviewer's alternating runs went the other way. The one new cost in the CPU profiles is `node:crypto`, 5 to 10 ms of each start.

## Departures from the brief and the plan

- A call refused at a limit leaves no audit row, signed in or not: a row for each would let a flood past a limit write rows without end, against item 5. Such calls are counted by outcome in the `quota` object, in memory.
- A request the Worker refuses from its memory of an earlier refusal is not counted by the object, so the request count misses part of a flood past a limit.
- A body over 16 KiB leaves no audit row: it is refused before it is read, and counted as `too_large`.
- `tools/list` and `server/discover` are counted as requests but not logged: rule 7 logs calls, and they are not tool calls.
- A sandbox counts against the 300 on each UTC day it makes a call, so one open across midnight counts on both days.
- One public test token was added, `cd-test-agent-again-4d2b`, a second token for `test-agent`, so the second-token attack runs over HTTP.
- The limit codes are `-31429` and `-31503`: MCP defines none and asks new codes to sit outside JSON-RPC's reserved range.
- A note's 2,000 characters are counted as Unicode code points, as JSON Schema's `maxLength` counts them; entry 4's `addNote` counts the same way now.
- Entry 4's plain read and write methods stay unaudited for the store's tests and later entries; the Worker reaches a sandbox only through the audited ones.

## Not verified

- Anything on Cloudflare: the edge's handling of a client-sent `CF-Connecting-IP`, billed rows and requests, the object's eviction in production, duration.
- RFC 9110's wording for 503, not re-read today.
- Third-party clients' handling of 429 and 503 with `Retry-After`.
- The rows estimates entry 9 owns: proposals, approvals and the outbox.

## The review round of #9

Three readers, each with a checker, read `ed2aeec`. Each finding below was reproduced first: the new tests were written and run against the code of `ed2aeec`, and each failed as shown, before the fix.

| Point                                              | On `ed2aeec`                                                                                                                                            | Fix                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| quota-1, claims-1: a restart charged a whole block | A new ledger before each of 100 requests: some refused. 285 visits with a 10-second idle eviction: 2,823 requests refused, `rows`                       | A ceiling grows by at most half of what this lifetime counted, up to the block; the site counters share one row, written at most once per request, and every row the object writes counts in `rows`. Now 100 of 100 counted as 100; 285 of 285 visits in memory, 244 with the eviction |
| quota-7: memory moved before the save              | A failed save: the counter's row missing (`received "undefined"`)                                                                                       | Save first, then move the ceiling or add the sandbox; the next call saves again                                                                                                                                                                                                        |
| quota-2, claims-2: one shared request count        | 30,000 requests without a token admitted, the signed-in call then refused `requests`; over HTTP `spend` had no such cap                                 | `anonymous_requests`, 20,000, checked before `requests` is reserved: 20,000 of 30,000 admitted, the signed-in call admitted; over HTTP `tools/list` and a bad token get 503 `anonymous_requests`, a signed-in `tools/list` 200                                                         |
| quota-3: IPv6 by the whole address                 | Six principals where two were expected; a new subject refused by a full window table; the Worker asked the object again for a second address of one /64 | The /64 of an IPv6 address, the IPv4 of a mapped one, in the object and in the Worker's memory of refusals; a full table refuses only new addresses                                                                                                                                    |
| audit-1, claims-3: `list_orders` logged as `ok`    | `['list_orders','KC-10482','ok','done']` for another customer's order                                                                                   | Decided in the audited read: `refused`, `order_not_found`, for another customer's order and for one that does not exist; the tool keeps its sentences                                                                                                                                  |
| audit-2, audit-3: `tracestate` stored              | The row held "note=Ivy Qureshi …"                                                                                                                       | Not stored; migration 3 has no such column                                                                                                                                                                                                                                             |
| claims-8: `destructiveHint` on `set_ticket_fields` | `false`                                                                                                                                                 | `true`, as the planner decided                                                                                                                                                                                                                                                         |

Points 12 to 16 came from the reviewer who ran the Worker:

| Point                           | On the head before                                                                                                     | Fix                                                                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1: the test of 300 sandboxes   | 45, 63 (timed out) and 44 seconds against 60                                                                           | It opens them in three concurrent rounds, reads the count from the object, and has a limit of 120 seconds                                                    |
| S2: a remembered `rows` refusal | An anonymous read after the row share: 503, the object never asked                                                     | The remembered refusal holds only for a call that reserves sandbox rows: the read reaches the object and gets 200; a signed-in read is still refused locally |
| N3: a failed write              | "The server could not read the shop's records for this call…"                                                          | `writeFailureMessage`, for both write tools                                                                                                                  |
| N6: the alarm test              | Failed once in each of two reviews: a 2-second lifetime passed before the test asserted that a newer schema is refused | A lifetime of 15 seconds and a wait of 45; with the alarm switched off it fails after its wait (`['fleeting', false]`), in a commit of its own               |

N1 and S3 are quota-7 and audit-2 above. N2 and N4 are lines for entries 9 and 20 in [mcp.md](../mcp.md#what-later-entries-will-trip-over); N5 corrected the start-up figure.

The documents (points 6 to 11 of the round) were corrected where the review names them, with the arithmetic redone once after the counters changed. A test on the local runtime shows that a signed-in call the SDK refuses as malformed, a wrong `Mcp-Name` (400) or a wrong content type (415), leaves no row.

The planted faults of the first round still hold for the code they cover. The new tests were each shown failing on `ed2aeec`, which serves as their planted fault, since `ed2aeec` holds every defect they were written for.

The gates on the new head, the three runs of `npm test` and the CI run are in the "logs" comment.

## Rows read at each start of the `quota` object

A start loaded every principal counter and sandbox line of the day. On a day of 2,000 principals and 300 sandboxes, the first request after a start read 2,606 rows (`cursor.rowsRead`), so about 1,900 starts, one request every 11 seconds for six hours, would read the account's 5 million rows a day. Now a start reads the day's salt and site row and the counts by outcome; a principal's counter is read when that principal asks, a sandbox is looked up by its key, and the count of sandboxes stands in the site row.

The test `reads a small, fixed number of rows on a day of 2,000 principals and 300 sandboxes, and so does its first request` runs a fixture Worker whose `Quota` can start again over the same storage (`mcp-server/src/quota.fixture.ts`, test only). Run against the ledger of `80b11d1`, with only the counting of rows read added: `expected { start: +0, firstRequest: 2606, …(1) } to deeply equal { start: +0, firstRequest: 9, …(1) }`. Now: a start 0 rows, its first request 9, a later request 1.

Rows written change in one place: a new sandbox's count lives in the site row, so a demo on a busy day writes 7 rows in the object instead of 6. The 285 visits of the ledger's test give the same 244 and 285.
