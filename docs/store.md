# The store

Plan entry 4 ([plan.md](plan.md), section 7): the seed, bundled and read-only, and the overlay Durable Object that holds each visitor's changes. Everything a visitor or the agent changes from entry 8 on goes through it.

## Two layers

- **The seed** is the world of [data.md](data.md), bundled in the `mcp-server` Worker. `@countersign-desk/core` freezes it all the way down when it is first imported, so any code that tries to change a record gets a `TypeError`. The store's index of the seed is private: it exports lookups (`seedTicket`, `seedCustomer`, `seedOrder`), and every list it exports is frozen, so no exported value lets one sandbox change what another reads. All sandboxes in an isolate share this module.
- **The overlay** is a SQLite-backed Durable Object, the class `Sandbox` in `mcp-server/src/sandbox.ts`, bound as `SANDBOX`. Each sandbox is its own object, so two sandboxes share nothing. Entry 7 picks the object from the verified token's sandbox ID; nothing in this entry decides who may open which sandbox.

A read merges the overlay's rows over the seed (`mcp-server/src/store.ts`). A sandbox nobody changed has no table at all, and its reads are the seed.

## Schema

The schema is created on the first change, inside the same transaction as that change, so opening and reading a sandbox writes nothing. `overlay_meta` keeps `schema_version` and `first_change_at`.

| Migration | Tables                                                | Why here                                                                                                             |
| --------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1         | `overlay_meta`, `ticket_changes`, `notes`, `erasures` | Ticket fields, internal notes and erasure change what a seed record reads as.                                        |
| 2         | `credits`, `credit_items`, `charge_days`              | The two facts [data.md](data.md) left to this entry: which items a credit covered, and the Monthly Tin's charge day. |

Every read and write checks the version first. An older `schema_version` gets the missing migrations in one transaction, and every row is kept. If an upgrade fails, the transaction rolls back, the rows stay as they were, and reads and writes are refused with "could not be upgraded; reset it". A version newer than the code knows, as a rollback after a later migration would leave, is refused the same way. `reset()` and the alarm never check the version, so either one still deletes such a sandbox. A later entry adds a table by appending a migration; tests build a sandbox as schema 1 left it, one whose upgrade fails and one with a newer version.

Tables keyed by text are `WITHOUT ROWID`, so a write is one row, not a row and an index entry.

## How each kind of record merges

The plan names seven kinds of record that later entries change. A table belongs to this entry when its rows change how a seed record reads, because that is the merge this entry must prove. A record with no seed counterpart has nothing to merge with, so its table belongs to the entry that first writes it.

| Record                 | Table                     | Owner   | Merge                                                                                                                                                       |
| ---------------------- | ------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ticket fields          | `ticket_changes`          | entry 4 | `priority`, `team` and `status` from the overlay where set, else the seed's. Closing a ticket sets `status` to `closed`.                                    |
| Internal notes         | `notes`                   | entry 4 | Added to the seed ticket in the order written. The seed has none.                                                                                           |
| Credits                | `credits`, `credit_items` | entry 4 | An order's `refundedCents` is the seed's plus the sandbox's credits; `credits` lists the seed's earlier credit and each new one, with the items it covered. |
| Monthly Tin charge day | `charge_days`             | entry 4 | The moved day if there is one, else the day KB-06 derives from the start date (the 29th to the 31st become the 28th).                                       |
| An erased customer     | `erasures`                | entry 4 | See [An erased customer](#an-erased-customer).                                                                                                              |
| Proposals              | none yet                  | entry 9 | No seed rows: a sandbox's proposals are its rows, in order. Their text goes through the same redaction and the same `Untrusted` type.                       |
| The outbox             | none yet                  | entry 9 | Same as proposals.                                                                                                                                          |
| The audit log          | none yet                  | entry 8 | Same as proposals. Entry 8 must also decide whether the audit log survives a reset; the plan does not say.                                                  |

Writes check what the data itself must keep true: the ticket, order or customer exists; a priority or team is one the seed uses; a note has text, at most 2,000 characters and no NUL character; a credit is a positive number of cents and no more than the order has left; its items are summed by product, and each is on the order, no more units than were bought, and not already credited; a charge day is the 1st to the 28th and the customer has a Monthly Tin. Each refusal says which of these failed. Any other error, such as one from SQLite or a `TypeError`, reaches the caller only as "the sandbox could not complete this request". Who may write, and whether a credit's amount matches its items (KB-01), are for entries 7 and 9.

## Reset and the 24-hour deletion

`reset()` deletes every overlay row, then calls `deleteAll()`, which drops the tables, the metadata and the alarm (from compatibility date 2026-02-24, `deleteAll()` also deletes the alarm; this Worker's date is 2026-12-17). The seed shows again.

The first change also sets the object's alarm to `first_change_at` plus `SANDBOX_LIFETIME_SECONDS`, which `wrangler.jsonc` sets to 86,400, 24 hours as plan section 5 says. Later changes do not move it. When it fires, the alarm runs `reset()`. The code refuses a lifetime over 24 hours. Cloudflare stops retrying an alarm that keeps failing, so the alarm is not the only guard: every access to a sandbox with rows sets a missing alarm again from `first_change_at`, and deletes the sandbox at once if its lifetime has passed. Tests run the Worker with a 2-second lifetime and watch the alarm delete a sandbox of the current schema, one with a newer schema and one whose upgrade failed; others show a lost alarm set again and an overdue sandbox deleted on access. Wrangler does not carry `vars` into a named environment, so an environment without `SANDBOX_LIFETIME_SECONDS`, such as a staging one (entry 20), refuses every write until it sets one.

## An erased customer

Erasure in a sandbox follows KB-09: the customer's record disappears from every read (`customer()` returns `null` and `customers()` leaves them out), and their full name, first name, surname and email address are replaced with `[erased]` wherever they appear, case-insensitive and not inside a longer word, in every ticket subject, every customer and staff message, every internal note and every other customer's account note. Digits do not shield a name: "ivy.qureshi94" becomes "[erased].[erased]94". Their tickets stay, with their customer ID, because the shop keeps its support history and the ID names no one.

In this world no first name or surname repeats, and a test erases each of the 80 customers in turn: no name or email of theirs is left in any read, and no other text changes. Only one ticket names another customer, `T-1058`, which names Ivy Qureshi (`C-0035`); erasing her removes her name from it.

What erasure cannot reach:

- **Other forms of a name**: nicknames, initials, misspellings and other spellings the record does not hold.
- **What the customer's own messages say** besides their name: the orders, events and facts they describe stay.
- **Orders**, which keep the customer ID and amounts; the shop keeps them for its accounts.
- **The seed, the recordings and the evaluation labels.** Erasure is a change in one sandbox. The bundled seed, the recorded runs (entry 21), the evaluation labels and this repository's history keep the name; other sandboxes still show it.
- **Text already sent to Workers AI** in a live run before the erasure.
- **Tables of later entries** until they apply `redactorFor`: proposals, the outbox and the audit log (entries 8 and 9).
- **A reset or the 24-hour deletion** removes the erasure with everything else, so in that sandbox the customer comes back from the seed. KB-09 says erasure cannot be undone; in this demo it lasts as long as the sandbox.
- **Who `[erased]` was.** The seed is public, so `[erased]` in a ticket such as `T-1058` shows that someone named there was erased, and the seed says who.

## Text a customer wrote

Every read returns text a customer wrote, or a tool caller wrote through the overlay, as an `Untrusted` value, `{ untrusted: string, writtenBy: "customer" | "caller" }`, never as a plain string: a ticket's subject, a customer's message, a customer's account note and an internal note. Text the shop wrote, its staff replies and its articles, stays a string. A field typed `string` does not accept an `Untrusted`, so entry 6 must put such text in its `untrusted` output field on purpose (server rule 9); a test with `@ts-expect-error` fails type-checking if a subject, message or note becomes a plain string. Names and email addresses stay strings: the seed generates and validates them, and a later entry that lets a customer write their name must change that. TypeScript still lets an `Untrusted` value into a template literal or a string concatenation; entry 6's output schemas are the next check, at run time.

## Rows and requests against the free limits

Cloudflare's Durable Objects pricing page, read on 25 December 2026, gives Workers Free accounts, per day: 100,000 Durable Object requests, 5 million rows read, 100,000 rows written, 13,000 GB-s of duration, and 5 GB stored in total. Every RPC method call on a stub is one request, and so is each alarm invocation. Each `setAlarm()` is billed as one row written, and deletes count as rows written. When the account reaches its daily rows-written limit, SQLite-backed Durable Objects cannot start until 00:00 UTC. Workers requests are a separate limit of 100,000 a day (plan section 3).

**Measured** with `cursor.rowsWritten`, the figure Cloudflare bills, summed over every query the object runs (`usage()`), on the local runtime Wrangler 4.177.0 brings:

| Operation                                                                    | Rows written                                                      |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Open a sandbox and read everything                                           | 0 (and 13 rows read: `sqlite_master`, looked at before each read) |
| The first change (schema, metadata and the change)                           | 17, plus the alarm, billed as 1                                   |
| A later change of ticket fields, a note, a close, a charge day or an erasure | 1 each                                                            |
| A credit with one item                                                       | 2                                                                 |
| Reset of a sandbox holding 8 rows                                            | 8 by the deletes; `deleteAll()` reports no count of its own       |

**For a visitor who reads only:** an anonymous visitor reads the bundled seed and never reaches a Durable Object: 0 Durable Object requests and 0 rows. A visitor with a sandbox who only reads costs 1 Durable Object request per read and 0 rows written; at 10 reads a visit, the 100,000 requests a day are 10,000 such visits.

**For a visitor who completes the demo path** (plan section 1: set the demo ticket's fields, propose a reply and a credit, approve both, the reply lands in the outbox and the credit runs), as an _estimate_ built on the measurements above:

| Part                                                              | Rows written | Source                                   |
| ----------------------------------------------------------------- | ------------ | ---------------------------------------- |
| First change: ticket fields, schema, metadata, alarm              | 18           | measured                                 |
| The credit and the item it covers                                 | 2            | measured                                 |
| 2 proposals, 2 approvals and 2 executions recorded                | about 6      | estimate: one row each; entry 9 measures |
| 1 outbox row                                                      | about 1      | estimate; entry 9 measures               |
| 9 audit rows (4 reads, 1 field change, 2 proposals, 2 executions) | about 9      | estimate: one per call; entry 8 measures |
| Schema of those three tables                                      | about 6      | estimate: about 2 per table, from the 17 |
| Deletion after 24 hours, about 17 rows present                    | about 17     | estimate: deletes count as rows written  |
| The `quota` object counting about 10 calls, one row each          | about 10     | estimate; entry 8 measures               |
| **Total**                                                         | **about 70** |                                          |

At the 20,000-row share of plan section 3 that is about 285 completed demos a day, fewer than the cap of 300 sandboxes a day, so the row share binds first; the whole account's 100,000 rows would be about 1,430. The demo also costs about 20 Durable Object requests in the sandbox (its reads and writes, plus the alarm) and about 10 in the `quota` object, so about 3,300 demos a day before the 100,000 requests run out.

Not measured: duration, which the local runtime does not report; whether the platform writes rows of its own when an object starts (the local runtime writes a `__miniflare_do_name` table that production does not have); and how many rows `deleteAll()` itself is billed.

## What entries 6 to 9 will trip over

- **Entry 6** (done; [mcp.md](mcp.md)). The tools read a `ReadView`: `seedView`, the seed merged with no overlay, for anonymous clients, and from entry 7 a sandbox, whose read methods have the same names. Searches run over the merged, redacted view. `Untrusted` fields stay in `structuredContent` under an output schema the SDK checks at run time, and are withheld from `content[].text`. Anonymous reads touch no Durable Object.
- **Entry 7** (done; [mcp.md](mcp.md#tenancy)). `sandboxView` calls `idFromName` with the sandbox of the verified token and nothing else, and carries the caller's subject as the view's `principal` for entry 8's writes. The store itself still checks nothing about who opens a sandbox: that check is the token's.
- **Entry 8.** A new migration is the first real upgrade: test it on a sandbox with rows. `usage()` lives in memory and resets when the object is evicted, so do not build quotas on it. Audit rows go with a reset. Count the `quota` object's rows in the row budget.
- **Entry 9.** Row ids start again at 1 after a reset, so bind each approval to the sandbox's `first_change_at` as well as to the proposal id and hash. Check a credit's amount against its items: the store checks only the units and what the order has left. Run `redactorFor` over proposals and the outbox.

## How the tests run

`mcp-server/src/sandbox.test.ts` starts the Worker with `createTestHarness` from the installed `wrangler` package, which runs it on the local `workerd` runtime with real SQLite-backed Durable Objects, and calls the sandbox over RPC from Vitest. `vitest.config.ts` sets `CLOUDFLARE_CF_FETCH_ENABLED=false`, so the local runtime does not download `cf.json` and uses its built-in placeholder location. The same tests run in CI's `test` job. `mcp-server/src/store.test.ts` checks the merge, the erasure of every customer and the types in plain Node. `mcp-server/src/tamper.fixture.ts` is a Worker used only by a test: a subclass of `Sandbox` that tries to change every value `store.ts` exports from one sandbox, while the test reads from another.
