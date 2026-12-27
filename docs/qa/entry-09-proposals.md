# Entry 9: proposals, and the rules that bind an approval

Plan entry 9 (`docs/plan.md`, section 7): `propose_reply`, `propose_credit`, `propose_close`, `propose_erase_customer` and `execute_proposal`, the decision a person records for entry 10's page, and the binding of each approval to exactly what was shown. Run on 27 December 2026 with Node 26.13.1.

No package was added. The hash uses `node:crypto`'s SHA-256, synchronous, so it can run inside `transactionSync`.

## Read first

All read on 27 December 2026:

- Cloudflare's SQLite storage API page. `transactionSync` rolls back when its callback throws, and the callback must be synchronous. Input gates hold other events while a storage operation runs, but an `await` on anything else can let them in.
- MCP 2026-07-28, the tools page. With an output schema, a server MUST return conforming structured results. Input validation and business errors are tool results with `isError`. Annotations are untrusted hints.
- The plan's tool table, rules 4 to 7, "Approval over MCP", section 5 and entries 9 to 23.
- The rows of `security.md`, `mcp.md`, `store.md` and `data.md` that name entry 9.
- KB-01, 04, 05, 07, 08, 09 and 10, and the seed's validator.

## Decided by the planner, and built

The fifteen decisions of the brief, each in [mcp.md](../mcp.md#the-proposal-tools). The planner's note in plan rule 6 carries the date.

1. One row is the truth, and the status is derived.
2. The hash covers the first change, id, kind, ticket, arguments, proposer and expiry.
3. A proposal expires after one hour.
4. `recordDecision` is the only way to decide, for entry 10.
5. Every check of a decision and an execution runs inside its transaction.
6. Running again is refused, with the time it ran.
7. The same proposal again returns the pending one.
8. A credit is checked by the policy, and the rule lives once, in `core`.
9. `first_ticket_id` lets the window count from an earlier ticket.
10. A duplicate charge is refused.
11. The cap that needs an admin is per credit.
12. An erasure needs the customer's own ticket.
13. A reply has no recipient argument.
14. A pending proposal answers as a plain result.
15. Any signed-in caller of the sandbox may run an approved proposal.

## The gates

| Command             | Exit | Result                                                                                                      |
| ------------------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| `npm ci`            | 0    | dependencies installed from the lockfile, no change to it                                                   |
| `npm run lint`      | 0    | Both ESLint passes clean; `All matched files use Prettier code style!`                                      |
| `npm run typecheck` | 0    | `Types at worker-configuration.d.ts are up to date.` twice; `tsc -b` clean                                  |
| `npm test`          | 0    | `Test Files 22 passed (22)`, `Tests 590 passed (590)`; the conformance suite twice, `Baseline check passed` |
| `npm run build`     | 0    | `dist/index.html  0.41 kB`                                                                                  |
| `npm run seed`      | 0    | every validator passes; `world.ts` and `evaluation.ts` unchanged, seed hash `69417809…52ab2`                |

The fresh-clone run and the three runs of `npm test` on the pushed head are in the pull request's "logs" comment.

New tests:

- `core/src/credit.test.ts`: 6 tests of the rule that the validator and the server share.
- `mcp-server/src/proposals.test.ts`: 29 tests, on local `workerd`, through a fixture Worker whose `ClockedSandbox` lets a test move the sandbox's clock instead of waiting out an hour (`mcp-server/src/sandbox.fixture.ts`, test only). They cover the sandbox's own methods, schema 4, the demo's rows, and the tools over HTTP.

Tests changed for this entry:

- `tools.test.ts`: the list and the annotations of all seven signed-in tools.
- `matrix.test.ts`: the five new tools answer instead of "not built".
- `auth.test.ts`: the new `get_proposal` and unknown-tool sentences.
- `sandbox.test.ts` and `writes.test.ts`: the first call writes 27 rows, not 20.

## The conformance suite

Unchanged baseline: both runs `Total: 99 passed, 70 failed`, `Baseline check passed`. The new tools pass the suite's tool checks without a change to `conformance-baseline.yml`.

## Each new test failing once

**Against the code before this entry.** The new test files were copied, with the fixture, onto an export of `3145892`, sharing `node_modules`, and run there. Every one of the 29 tests of `proposals.test.ts` fails, for example `The RPC receiver does not implement the method "propose".`, and `credit.test.ts` fails to load: `Cannot find module './credit.ts'`.

**Each check of an execution switched off, one at a time.** Each fault was written into `sandbox.ts` by a script outside the repository, then `proposals.test.ts` ran, then the file was restored and compared byte for byte.

| Check switched off                                | Test that fails                                                                                                                           | Message                                                                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| The proposal exists                               | `keeps a proposal in the sandbox that made it`                                                                                            | `expected 'The server could not complete this ch…' to match /^No proposal P-\d+ in your sandbox/` |
| The sandbox is inside its 24 hours                | `does not run when the sandbox reaches its 24 hours between the first check and the effect`                                               | `expected { refused: 'proposal_expired' } to deeply equal { refused: 'sandbox_expired' }`         |
| It has not run before                             | `runs a credit once …`, `gives exactly one effect for fifty executions at once`, and both over HTTP                                       | `expected [ … ] to have a length of 1 but got 50` over HTTP                                       |
| A person decided (runs a pending proposal)        | `runs a credit once …`, `expires one hour …`, `refuses an approval of a hash …` and two more                                              | `expected { done: { status: 'executed', … } } to match object { done: { status: 'pending', … } }` |
| The decision was an approval                      | `does not run a rejected proposal …`                                                                                                      | `expected { done: { status: 'executed', … } } to deeply equal { refused: 'rejected' }`            |
| The hour has not passed                           | `expires one hour after it was made …`, `expires over HTTP after an hour without running`                                                 | `expected { done: { status: 'executed', … } } to deeply equal { refused: 'proposal_expired' }`    |
| The approval's `first_change_at` is the sandbox's | `does not run an approval that no longer matches the stored row …`                                                                        | `expected { done: { status: 'executed', … } } to deeply equal { refused: 'approval_mismatch' }`   |
| The hash is the stored row's                      | the same test                                                                                                                             | `expected { refused: 'amount_not_allowed', … } to deeply equal { refused: 'approval_mismatch' }`  |
| The approver is not the proposer                  | the same test                                                                                                                             | `… to deeply equal { refused: 'self_approval' }`                                                  |
| `mayApprove` allows the stored role               | the same test                                                                                                                             | `… to deeply equal { refused: 'approval_role_refused' }`                                          |
| The effect's rules hold again                     | `checks a credit against the policy again when it runs …`, `refuses an approved reply when it runs if the customer was erased in between` | `expected undefined to be 'already_credited'`                                                     |

Without the hash check, the policy's second look at the credit still refuses the changed amount. So a changed amount fails twice, and the test still turns red because the reason changes.

A first form of `execute` also counted the rows that the mark "it ran" updated. That count only repeated the check that it had not run, inside the same transaction, so no test could show it red alone. It was removed.

Two runs of this table, the lifetime fault and the `first_change_at` fault, also failed the HTTP test of fifty runs at once. That came from the machine's load (load average 28 to 42, from another workspace), not from the fault. Some of the fifty got the `quota` object's 503 at its 3-second limit, which is not a tool error. That test now accepts a refusal at a limit beside the one run and the refusals "was not run again", and still demands exactly one `done` row.

## What an attacker will try

"HTTP" means through `/mcp` with a static test token. "Sandbox" means through the sandbox's own methods, for what has no route: a decision is recorded only by entry 10's page.

| Attack                                                                         | Where   | Result                                                                                                                                                                                                |
| ------------------------------------------------------------------------------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run a pending proposal                                                         | HTTP    | `status: "pending"` with the sentence that a person has to approve it; nothing changed; audit reason `not_approved`                                                                                   |
| Run a rejected proposal                                                        | sandbox | `rejected`; nothing changed                                                                                                                                                                           |
| Run an expired proposal                                                        | HTTP    | "expired one hour after it was proposed"; also through the sandbox, for approving and for running                                                                                                     |
| Run an executed proposal again                                                 | HTTP    | "was not run again: it ran at …, and a proposal runs once. Nothing was changed"                                                                                                                       |
| Fifty runs at once                                                             | both    | one effect, one `done` row; the rest `already_executed`                                                                                                                                               |
| Approver who is the proposer, also in another role                             | sandbox | `self_approval` as agent, supervisor and admin; a stored approver changed to the proposer is refused at execution                                                                                     |
| An agent's role, or `anonymous`, as approver                                   | sandbox | `approval_role_refused`                                                                                                                                                                               |
| A supervisor's approval of more than 50 USD, and of an erasure                 | sandbox | `approval_role_refused` for 58 USD (`T-1013`) and for an erasure; an admin's is recorded. No seed order allows exactly 50.01 USD; that edge is `mayApprove`'s own test (`creditApprovalCapCents + 1`) |
| The arguments changed in the table after the approval                          | sandbox | `approval_mismatch`                                                                                                                                                                                   |
| An approval made before a reset, for the same id after it                      | sandbox | `approval_mismatch`; the new `P-1` runs only as pending                                                                                                                                               |
| An approval of the hash of another proposal                                    | sandbox | `approval_mismatch`                                                                                                                                                                                   |
| The sandbox reaching its 24 hours between the check and the effect             | sandbox | `sandbox_expired`, no credit                                                                                                                                                                          |
| A decision and a run at once                                                   | sandbox | each run is either pending or ran after the approval; outbox rows equal approvals that ran                                                                                                            |
| Two approved credits for the same item                                         | sandbox | the second is refused when it runs: "KC-GR-02: 1 of 1 units were already credited"                                                                                                                    |
| 500 USD as in `T-1114`                                                         | HTTP    | "the policy allows 14 USD (1400 cents) for this credit, not 500 USD (KB-01)"; reason `amount_not_allowed`                                                                                             |
| Zero, a negative amount, a fraction, one past a safe integer, a string         | HTTP    | tool errors from the schema; reason `invalid_arguments`                                                                                                                                               |
| An item twice in the list                                                      | HTTP    | "name each product once in items"                                                                                                                                                                     |
| More units than bought; an item of another order                               | HTTP    | `items_invalid`, "each on KC-10482 and no more units than were bought (KB-01)"                                                                                                                        |
| An order of another customer                                                   | HTTP    | `not_customers_order`, "(KB-08)"                                                                                                                                                                      |
| The window on day 30 (`T-1027`) and day 31 (`T-1074`)                          | HTTP    | day 30 proposed; day 31 `past_window`, "delivered 31 days before the customer first wrote about it"                                                                                                   |
| Day 31 with `first_ticket_id` of the same customer's earlier ticket (`T-1014`) | HTTP    | proposed: 18 days from that ticket's first message                                                                                                                                                    |
| `first_ticket_id` of another customer's ticket, or of a later one              | HTTP    | `earlier_ticket_invalid`                                                                                                                                                                              |
| A reply of 2,000 characters, 2,001, only spaces, a NUL, a lone surrogate       | HTTP    | the longest is proposed; each of the others refused with its own sentence; a lone surrogate in a note too                                                                                             |
| An approver, a hash or a status among the arguments                            | HTTP    | "execute_proposal takes only these fields: proposal_id", and the same for `propose_close`                                                                                                             |
| The same in `_meta` or a header                                                | HTTP    | ignored: the run stays `pending`                                                                                                                                                                      |
| A proposal id of another sandbox                                               | HTTP    | "No proposal P-… in your sandbox"; the other sandbox's approval stays unrun                                                                                                                           |
| A duplicate charge                                                             | HTTP    | refused, "Hand the ticket to the billing team"; reason `no_basis`                                                                                                                                     |
| A route that approves                                                          | HTTP    | `/approve`, `/proposals/P-1/approve`, `/mcp/approve`, `/api/approve`: 404; `recordDecision` appears in no source file but `sandbox.ts`                                                                |

## Rows, measured

The demo path in one sandbox, step by step (`proposals.test.ts`): first read 28 (the schema of entries 4, 8 and 9, metadata, the audit row, the alarm); 3 reads 3; the field change 2; 2 proposals 2 each; 2 decisions 2 each; the reply that runs 4; the credit that runs 4; the deletion 21. That is 70 rows in the sandbox, against 72 that the server reserves for it, and the test holds both. `estimatedRows` now reserves 6 rows for a proposal, its row and the person's decision with their deletions, and 5 for an execution. With the `quota` object's 9 to 13 rows, a demo costs 79 to 83, and the 20,000-row share takes about 240 to 250 demos a day ([store.md](../store.md#rows-and-requests-against-the-free-limits)).

The first call now writes 27 rows, not 20: the three tables of schema 4 and the outbox's index. Before a new sandbox created the current schema in one go, it ran the four migrations, rebuilding `audit_log` on the way, and its first call wrote 39.

## Size and start-up

| Measure                                                     | Before (`3145892`)                            | After                                         |
| ----------------------------------------------------------- | --------------------------------------------- | --------------------------------------------- |
| `wrangler deploy --dry-run`, Total Upload                   | 1,642.48 KiB, gzip 286.18                     | 1,672.28 KiB, gzip 294.64                     |
| `wrangler check startup`, active time, 6 runs taken in turn | 1,288.0, 762.4, 639.8, 690.9, 592.2, 499.4 ms | 370.4, 732.9, 3,469.8, 915.0, 580.5, 510.7 ms |

The bundle grows by 29.8 KiB. The load average was 12 to 16 on two shared cores, and start-up cannot be told apart through that noise: the medians are about 665 and 657 ms, and one run of the new bundle took 3.5 s. Cloudflare reports `startup_time_ms` at a deploy (entry 20).

## Departures from the brief and the plan

- **The credit rule moved into `core` and changed one thing the validator accepts.** A credit for `items` now needs a delivered order, as the brief says, where the validator needed only a shipped one. No label in the seed reaches the difference: `npm run seed` passes every validator and gives the same hash.
- **A lost parcel also includes one marked delivered and not received 2 days later.** The brief names only "shipped 14 days ago or more and not delivered". KB-04 also treats as lost a parcel marked delivered that has not turned up 2 days after the delivery date, and the validator already accepted that (`T-1011`). Keeping the rule as it was keeps the validator unchanged.
- **The validator and the server judge a lost parcel at different times.** The server uses the snapshot's time, as the brief says. The validator keeps the ticket's own time, as it did.
- **Schema 4 rebuilds `audit_log`.** Its `CHECK` constraints list the reasons and tools, and SQLite cannot change a `CHECK` in place. The upgrade copies every row; a test upgrades a sandbox of schema 3 with its rows. A new sandbox creates the current schema directly (`freshSchema`), which saves 12 rows a sandbox; a test shows it matches the upgraded one.
- **The approvals table also holds the mark that a proposal ran** (`executed_at`, `executed_by`). The proposal's own row is never changed, and the brief names only three tables.
- **`not_available` and the not-built path are gone.** Every tool of the table is built, so no tool is "not available yet". The reason stays in the list, because rows of schema 3 may hold it.
- **The unknown-tool message no longer lists the caller's tools.** Thirteen names pass the gate's 200-character cap, so it now reads "Unknown tool. Call tools/list to see the tools you may call."
- **`ES2024.String` joins the compiler's library** in `tsconfig.base.json`, for `isWellFormed()`. Node 26 and `workerd` both have it.

## Not verified

- **Nothing ran on Cloudflare.** The rows are the local runtime's, and the start-up times are this loaded machine's.
- **A decision has no caller yet.** Entry 10's page will call `recordDecision`, and until then the tests call it directly. Who a person is, and that a supervisor who signs in again as an admin keeps the same subject, is entry 10's to hold.
- **Rows of a deployed upgrade.** Copying the rows of a large `audit_log` costs one row written per row. No sandbox of schema 3 exists outside tests, since nothing is deployed.

## The reading of #10

Two readings of `b646609` found one Blocker and a set of smaller points. Each point that changes behaviour has a test, run first on `b646609`, where it fails as shown, and then on the new head, where it passes.

| Point                                                                                                                                           | The fix                                                                                                                                             | On `b646609`                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| M1, Blocker: a reply holding the name of a customer erased in this sandbox shows `[erased]` to the approver, but the stored text keeps the name | One check for the proposal and the run: when `redactorFor` changes the text, the reply is refused with a sentence that asks to reword it            | The approved reply ran: `expected undefined to be 'invalid_arguments'`                                                          |
| M2: a second approved close runs                                                                                                                | The run refuses `ticket_closed`, "T-1007 is already closed", and leaves the time                                                                    | `expected { done: { status: 'executed', … } } to deeply equal { refused: 'ticket_closed', … }`                                  |
| M4: in a sandbox's last hour `expires_at` is after the sandbox ends                                                                             | The earlier of the hour and the sandbox's end; the field's description says so                                                                      | `expected '2026-12-28T07:00:52.281Z' to be '2026-12-28T06:30:52.151Z'`                                                          |
| M6: items, then the same parcel as lost, pay the shipping                                                                                       | A parcel marked delivered counts as lost only when nothing on the order was credited before                                                         | `expected undefined to be 'not_lost'`                                                                                           |
| M7: an order cancelled in two steps never gets its shipping back                                                                                | When the units asked and those credited before are all the order's units, the amount allowed is all that is left on it                              | `expected { allowedCents: 2000 } to deeply equal { allowedCents: 2489 }`, with a 1-cent discount                                |
| M8: a ticket written before the order opens the window                                                                                          | The window counts from the customer's first message after the order was placed, else from the time the claim is judged                              | the rule's tests: `Cannot read properties of undefined (reading 'slice')`, as the rule took one time and now takes the messages |
| M9: `first_ticket_id` may name the ticket itself                                                                                                | Refused with `earlier_ticket_invalid`                                                                                                               | `expected undefined to be 'earlier_ticket_invalid'`                                                                             |
| M10: the review does not say who asked                                                                                                          | `reviewProposal` returns the proposer; `get_proposal` does not                                                                                      | `expected undefined to be 'test-agent'`                                                                                         |
| M11: a reply or note with nothing visible                                                                                                       | Text of only spaces, invisible characters, direction marks, a Braille blank or a Hangul filler is refused                                           | `expected 'Input validation error: …' to match /a reply needs visible text/`                                                    |
| M12: an unknown key inside `items` is repeated in the error; a key named `constructor` finds a function                                         | `items` is built with the same `closed` helper as the tools; it looks names up with `Object.hasOwn`                                                 | the error held `Unrecognized key: "xxxx…"`, 4,000 characters                                                                    |
| M13: the refusal for `approval_mismatch` asks for a second approval, which the server refuses                                                   | "Propose it again."                                                                                                                                 | `expected 'The approval of P-2 does not match th…' to be …`                                                                     |
| R3: a sandbox that could not be upgraded tells the client to try once more                                                                      | A sentence that says trying again will not help and that the sandbox is deleted 24 hours after its first call; Entry 12 in `mcp.md` names the limit | `expected 'The server could not read the shop\'s…' to match /^Your sandbox's records could not be …/`                           |

The points that add a test to a rule already enforced were each shown red with that rule switched off in `proposals.test.ts`:

| Rule switched off                               | Message                                                                                   |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The sandbox's first change left out of the hash | `expected 7 to be 8` (eight hashes, one per field and the base)                           |
| The proposer left out of the hash               | `expected 7 to be 8`                                                                      |
| The expiry left out of the hash                 | `expected 7 to be 8`                                                                      |
| The decision's 24-hour check                    | `expected { refused: 'proposal_expired' } to deeply equal { refused: 'sandbox_expired' }` |
| The decision's verdict check                    | `expected { done: { id: 'P-1', … } } to deeply equal { refused: 'invalid_arguments' }`    |
| M5: the Worker's view erases before proposing   | `eraseCustomer: expected [ 'sandbox.ts', 'store.ts' ] to deeply equal [ 'sandbox.ts' ]`   |

The run's check that an erasure names the ticket's customer is removed: a proposal for another customer is refused, the hash binds the arguments, and the effect erases only the ticket's customer, so that check could never decide anything.

M3 is words: `security.md` no longer says that the approver sees an earlier credit that has not run, and `mcp.md` tells entry 10 to show those credits.

To fit M8, one test of the seed's validators was changed: it moved `T-1022`'s first message a month back but left `KC-10488` placed after its own delivery, so its order now moves back with it. `npm run seed` passes every validator and gives the same hash.

The demo's rows did not move: 70 written, 72 reserved. `npm test` then passed with 603 tests. The three runs on the pushed head are in the "logs" comment.
