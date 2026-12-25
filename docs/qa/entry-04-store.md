# Entry 4: the store

Plan entry 4 (`docs/plan.md`, section 7): the bundled read-only seed and the overlay Durable Object for visitor changes. Run on 25 December 2026 with Node 26.13.1, npm 11.20.0 and Wrangler 4.177.0 (workerd 1.20261217.1) on Linux. [docs/store.md](../store.md) describes the store. The CI run is linked in the pull request's "logs" comment.

No package was added. The Durable Object tests use `createTestHarness`, which the installed `wrangler` package exports; it runs the Worker on the local `workerd` runtime with real SQLite-backed Durable Objects. `vitest.config.ts` sets `CLOUDFLARE_CF_FETCH_ENABLED=false`, so the local runtime does not download `cf.json` from Cloudflare and no `cf.json` with this machine's location is written.

## The gates, green

| Command             | Exit | Result                                                                     |
| ------------------- | ---- | -------------------------------------------------------------------------- |
| `npm ci`            | 0    | `found 0 vulnerabilities`                                                  |
| `npm run lint`      | 0    | Both ESLint passes clean; `All matched files use Prettier code style!`     |
| `npm run typecheck` | 0    | `Types at worker-configuration.d.ts are up to date.` twice; `tsc -b` clean |
| `npm test`          | 0    | `Test Files 10 passed (10)`, `Tests 246 passed (246)`                      |
| `npm run build`     | 0    | `dist/index.html  0.41 kB`                                                 |

`mcp-server/src/sandbox.test.ts` holds 14 tests against the real local Durable Object; `mcp-server/src/store.test.ts` holds 87 in plain Node, 80 of them one erasure per customer. The placeholder test of `mcp-server/src/index.test.ts` moved into `sandbox.test.ts`, because `index.ts` now exports the Durable Object class, which imports `cloudflare:workers` and does not load in plain Node; it now sends a real request to the Worker.

## Rows written, measured

`usage()` sums `rowsRead` and `rowsWritten` of every SQL cursor the object runs; Cloudflare's SQLite storage API page says the final value of these fields is what SQL billing uses. The test pins the numbers, so a change to the schema or the queries that writes more fails it.

| Step, in order on one sandbox         | Rows written                         |
| ------------------------------------- | ------------------------------------ |
| Open it and read everything (7 reads) | 0, with 7 rows read                  |
| First change: ticket fields           | 17, and 1 alarm set                  |
| Second change: ticket fields again    | 1                                    |
| An internal note                      | 1                                    |
| A credit with one item                | 2                                    |
| Close a ticket                        | 1                                    |
| Move a charge day                     | 1                                    |
| Erase a customer                      | 1                                    |
| Reset                                 | 8 by the deletes, then `deleteAll()` |
| Alarms set after the first change     | 0                                    |

Not measured: rows the platform may write itself when an object starts, and what `deleteAll()` is billed. Locally, the first start of an object by name writes a `__miniflare_do_name` table, which belongs to the local runtime; the tests leave it out when they list an object's tables.

## Each new test failing once

One fault at a time in a working copy of the committed files, `vitest run` on the test files named, then `git checkout` of each file. Every run exited 1. The faults were applied and reverted by a throwaway script outside the repository; `git status` was clean after each batch.

| Planted fault                                                | Failing tests                                                                                                                                                                            |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reads create the schema                                      | 3: `writes no row, creates no table and sets no alarm`, `a failed write on a new sandbox…`, the rows-written measurement                                                                 |
| A module-level cache hands the last overlay to every sandbox | 5: `never see each other's changes`, reset, the alarm deletion, the seed, erasure                                                                                                        |
| Reset deletes the rows but skips `deleteAll()`               | 2: `leaves no table, row or alarm, and the seed shows again`, `deletes the overlay when the alarm fires`                                                                                 |
| Every change moves the alarm                                 | 2: `is set 24 hours after the first change and not moved by later ones`, the rows-written measurement                                                                                    |
| The alarm handler does nothing                               | 1: `deletes the overlay when the alarm fires`                                                                                                                                            |
| The seed is not frozen                                       | 1: `the bundled seed is frozen all the way down`                                                                                                                                         |
| The seed is not frozen and `setTicketFields` writes into it  | 4: `cannot be changed through a sandbox`, `never see each other's changes`, reset, the alarm deletion                                                                                    |
| A write runs outside a transaction                           | 2: both `a failed write` tests                                                                                                                                                           |
| A sandbox of schema 1 is not upgraded                        | 1: `keeps a sandbox written by schema 1`                                                                                                                                                 |
| Erasure replaces only the full name                          | 78: `disappears from every read of the sandbox` and 77 of the 80 per-customer erasures (the other three customers' first names, surnames and emails appear only next to their full name) |
| The charge day at signup is not capped at the 28th           | 1: `derives each subscription's charge day as KB-06 says`                                                                                                                                |
| `setChargeDay` accepts any day                               | 1: `keeps the subscription's charge day`                                                                                                                                                 |
| The seed's earlier credits name no items                     | 2: `keeps which items each credit covered`, `names the items every earlier credit in the seed covered`                                                                                   |
| `recordCredit` does not check what was already credited      | 1: `keeps which items each credit covered`                                                                                                                                               |
| An index on `notes(ticket_id)`                               | 1: the rows-written measurement                                                                                                                                                          |
| A customer's subject is typed as a plain string              | `tsc -b` exits 2 with `TS2578: Unused '@ts-expect-error' directive` in `store.test.ts`; Vitest fails `comes back wrapped as untrusted wherever a customer or a caller wrote it`          |
| The overlay lives 48 hours in `wrangler.jsonc`               | 11: the code refuses a lifetime over 24 hours, so every write fails, and `is 24 hours in the Worker's configuration` fails                                                               |
| The placeholder answers 200                                  | 1: `answers every request with 404 until the Worker is built`                                                                                                                            |

## Not verified

- Whether production writes rows of its own when an object starts, and how `deleteAll()` is billed.
- The demo-path rows of tables that later entries own (proposals, outbox, audit log); [store.md](../store.md) gives them as estimates.
- Duration (GB-s): the local runtime does not report it.
- That the alarm fires at 24 hours in production: the test runs it at 2 seconds and checks that the configured value is 86,400.
