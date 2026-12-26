# The store

Plan entry 4 ([plan.md](plan.md), section 7): the seed, bundled and read-only, and the overlay Durable Object that holds each visitor's changes. Everything a visitor or the agent changes from entry 8 on goes through it.

## Two layers

- **The seed** is the world of [data.md](data.md), bundled in the `mcp-server` Worker. `@countersign-desk/core` freezes it all the way down when it is first imported, so any code that tries to change a record gets a `TypeError`. The store's index of the seed is private: it exports lookups (`seedTicket`, `seedCustomer`, `seedOrder`), and every list it exports is frozen, so no exported value lets one sandbox change what another reads. All sandboxes in an isolate share this module.
- **The overlay** is a SQLite-backed Durable Object, the class `Sandbox` in `mcp-server/src/sandbox.ts`, bound as `SANDBOX`. Each sandbox is its own object, so two sandboxes share nothing. Entry 7 picks the object from the verified token's sandbox ID; nothing in this entry decides who may open which sandbox.

A read merges the overlay's rows over the seed (`mcp-server/src/store.ts`). A sandbox nobody changed has no table at all, and its reads are the seed.

## Schema

The schema is created on the first change, inside the same transaction as that change. Since entry 8 every signed-in call that leaves a row (see **No row** in [The audit log](mcp.md#the-audit-log)) writes its audit row, so the schema comes with a sandbox's first call of any kind, a read included; only entry 4's plain reads, which the Worker no longer calls, write nothing. `overlay_meta` keeps `schema_version` and `first_change_at`.

| Migration | Tables                                                | Why here                                                                                                             |
| --------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 1         | `overlay_meta`, `ticket_changes`, `notes`, `erasures` | Ticket fields, internal notes and erasure change what a seed record reads as.                                        |
| 2         | `credits`, `credit_items`, `charge_days`              | The two facts [data.md](data.md) left to this entry: which items a credit covered, and the Monthly Tin's charge day. |
| 3         | `audit_log`, and `notes.author`                       | Entry 8: every signed-in call's row, and who wrote each note, so the same author's same note is added once.          |

Every read and write checks the version first. An older `schema_version` gets the missing migrations in one transaction, and every row is kept. If an upgrade fails, the transaction rolls back, the rows stay as they were, and reads and writes are refused with "could not be upgraded; reset it". A version newer than the code knows, as a rollback after a later migration would leave, is refused the same way. `reset()` and the alarm never check the version, so either one still deletes such a sandbox. A later entry adds a table by appending a migration; tests build a sandbox as schema 1 left it, one whose upgrade fails and one with a newer version.

Tables keyed by text are `WITHOUT ROWID`, so a write is one row, not a row and an index entry.

## How each kind of record merges

The plan names seven kinds of record that later entries change. A table belongs to this entry when its rows change how a seed record reads, because that is the merge this entry must prove. A record with no seed counterpart has nothing to merge with, so its table belongs to the entry that first writes it.

| Record                 | Table                     | Owner   | Merge                                                                                                                                                                                                            |
| ---------------------- | ------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ticket fields          | `ticket_changes`          | entry 4 | `priority`, `team` and `status` from the overlay where set, else the seed's. Closing a ticket sets `status` to `closed`.                                                                                         |
| Internal notes         | `notes`                   | entry 4 | Added to the seed ticket in the order written. The seed has none.                                                                                                                                                |
| Credits                | `credits`, `credit_items` | entry 4 | An order's `refundedCents` is the seed's plus the sandbox's credits; `credits` lists the seed's earlier credit and each new one, with the items it covered.                                                      |
| Monthly Tin charge day | `charge_days`             | entry 4 | The moved day if there is one, else the day KB-06 derives from the start date (the 29th to the 31st become the 28th).                                                                                            |
| An erased customer     | `erasures`                | entry 4 | See [An erased customer](#an-erased-customer).                                                                                                                                                                   |
| Proposals              | none yet                  | entry 9 | No seed rows: a sandbox's proposals are its rows, in order. Their text goes through the same redaction and the same `Untrusted` type.                                                                            |
| The outbox             | none yet                  | entry 9 | Same as proposals.                                                                                                                                                                                               |
| The audit log          | `audit_log`               | entry 8 | No seed rows: a sandbox's rows, in order, read only through `auditLog`. No free text, so erasure has nothing to redact; it goes with the sandbox on a reset and after 24 hours ([mcp.md](mcp.md#the-audit-log)). |

Writes check what the data itself must keep true: the ticket, order or customer exists; a priority or team is one the seed uses; a note has text other than spaces, at most 2,000 characters counted as Unicode code points, and no NUL character; a credit is a positive number of cents and no more than the order has left; its items are summed by product, and each is on the order, no more units than were bought, and not already credited; a charge day is the 1st to the 28th and the customer has a Monthly Tin. Each refusal says which of these failed. Any other error, such as one from SQLite or a `TypeError`, reaches the caller only as "the sandbox could not complete this request". Who may write, and whether a credit's amount matches its items (KB-01), are for entries 7 and 9.

## Reset and the 24-hour deletion

`reset()` deletes every overlay row, then calls `deleteAll()`, which drops the tables, the metadata and the alarm (from compatibility date 2026-02-24, `deleteAll()` also deletes the alarm; this Worker's date is 2026-12-17). The seed shows again.

The first change also sets the object's alarm to `first_change_at` plus `SANDBOX_LIFETIME_SECONDS`, which `wrangler.jsonc` sets to 86,400, 24 hours as plan section 5 says. Later changes do not move it. When it fires, the alarm runs `reset()`. The code refuses a lifetime over 24 hours. Cloudflare stops retrying an alarm that keeps failing, so the alarm is not the only guard: every access to a sandbox with rows sets a missing alarm again from `first_change_at`, and deletes the sandbox at once if its lifetime has passed. Tests run the Worker with a 15-second lifetime and watch the alarm delete a sandbox of the current schema, one with a newer schema and one whose upgrade failed; others show a lost alarm set again and an overdue sandbox deleted on access. Wrangler does not carry `vars` into a named environment, so an environment without `SANDBOX_LIFETIME_SECONDS`, such as a staging one (entry 20), refuses every write until it sets one.

## An erased customer

Erasure in a sandbox follows KB-09: the customer's record disappears from every read (`customer()` returns `null` and `customers()` leaves them out), and their full name, first name, surname and email address are replaced with `[erased]` wherever they appear, case-insensitive and not inside a longer word, in every ticket subject, every customer and staff message, every internal note and every other customer's account note. Digits do not shield a name: "ivy.qureshi94" becomes "[erased].[erased]94". Their tickets stay, with their customer ID, because the shop keeps its support history and the ID names no one.

In this world no first name or surname repeats, and a test erases each of the 80 customers in turn: no name or email of theirs is left in any read, and no other text changes. Only one ticket names another customer, `T-1058`, which names Ivy Qureshi (`C-0035`); erasing her removes her name from it.

What erasure cannot reach:

- **Other forms of a name**: nicknames, initials, misspellings and other spellings the record does not hold.
- **What the customer's own messages say** besides their name: the orders, events and facts they describe stay.
- **Orders**, which keep the customer ID and amounts; the shop keeps them for its accounts.
- **The seed, the recordings and the evaluation labels.** Erasure is a change in one sandbox. The bundled seed, the recorded runs (entry 21), the evaluation labels and this repository's history keep the name; other sandboxes still show it.
- **Text already sent to Workers AI** in a live run before the erasure.
- **Tables of later entries** until they apply `redactorFor`: proposals and the outbox (entry 9). The audit log holds no free text, so it has nothing to redact.
- **A reset or the 24-hour deletion** removes the erasure with everything else, so in that sandbox the customer comes back from the seed. KB-09 says erasure cannot be undone; in this demo it lasts as long as the sandbox.
- **Who `[erased]` was.** The seed is public, so `[erased]` in a ticket such as `T-1058` shows that someone named there was erased, and the seed says who.

## Text a customer wrote

Every read returns text a customer wrote, or a tool caller wrote through the overlay, as an `Untrusted` value, `{ untrusted: string, writtenBy: "customer" | "caller" }`, never as a plain string: a ticket's subject, a customer's message, a customer's account note and an internal note. Text the shop wrote, its staff replies and its articles, stays a string. A field typed `string` does not accept an `Untrusted`, so entry 6 must put such text in its `untrusted` output field on purpose (server rule 9); a test with `@ts-expect-error` fails type-checking if a subject, message or note becomes a plain string. Names and email addresses stay strings: the seed generates and validates them, and a later entry that lets a customer write their name must change that. TypeScript still lets an `Untrusted` value into a template literal or a string concatenation; entry 6's output schemas are the next check, at run time.

## Rows and requests against the free limits

Cloudflare's Durable Objects pricing page, read on 25 December 2026, gives Workers Free accounts, per day: 100,000 Durable Object requests, 5 million rows read, 100,000 rows written, 13,000 GB-s of duration, and 5 GB stored in total. Every RPC method call on a stub is one request, and so is each alarm invocation. Each `setAlarm()` is billed as one row written, and deletes count as rows written. When the account reaches its daily rows-written limit, SQLite-backed Durable Objects cannot start until 00:00 UTC. Workers requests are a separate limit of 100,000 a day (plan section 3).

**Measured** with `cursor.rowsWritten`, the figure Cloudflare bills, summed over every query the object runs (`usage()` in a sandbox, `rowsWrittenByQuota` in the `quota` object), on the local runtime Wrangler 4.177.0 brings. Entry 8's figures come from `mcp-server/src/writes.test.ts`, which pins them:

| Operation                                                                                                           | Rows written                                                         |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Open a sandbox and read everything through entry 4's plain methods                                                  | 0 (and 13 rows read: `sqlite_master`, looked at before each read)    |
| The first change (schema 3, metadata and the change), and since entry 8 the first call of any kind, a read included | 20, plus the alarm, billed as 1                                      |
| A later call that only reads, or that is refused: its audit row                                                     | 1                                                                    |
| A new note, or a change of ticket fields, with its audit row                                                        | 2                                                                    |
| The same note again, or fields set to what they are: the audit row only                                             | 1                                                                    |
| A later close, charge day or erasure through entry 4's methods                                                      | 1 each                                                               |
| A credit with one item                                                                                              | 2                                                                    |
| Reset of a sandbox holding 10 rows                                                                                  | 10 by the deletes; `deleteAll()` reports no count of its own         |
| The `quota` object: a demo visitor's 12 requests (9 tool calls), early in the object's time in memory               | 11: the day's site row, the visitor's counter and the sandbox's line |
| The same 12 requests on a busy day, the site counters' blocks already full                                          | 7                                                                    |
| The `quota` object: one counter's write, new or not                                                                 | 1                                                                    |
| The `quota` object: a lone request, or a lone tool call, after it came back into memory                             | 1, or 2 (3 with a new sandbox), from the ledger's tests              |

**For a visitor who reads only** (10 reads): an anonymous visitor reaches no sandbox; each request is one request to the `quota` object, which writes 5 to 10 rows for the visit, the day's site row and the address's counter, fewer on a busy day, counted in `anonymous_rows`. A visitor with a sandbox starts it with the first read: 21 rows, 1 per later read, and 12 deletes after 24 hours, 42 in all, plus 7 to 11 rows in the `quota` object and 2 deletes the next day. Each read is one request to the sandbox and one to the `quota` object, so the 100,000 requests a day are 5,000 such visits.

**For a visitor who completes the demo path** (plan section 1: set the demo ticket's fields, propose a reply and a credit, approve both, the reply lands in the outbox and the credit runs). Entry 8's parts are measured; entry 9's are still estimates:

| Part                                                                                                                                                                 | Rows written | Source                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | -------------------------------------------------------------- |
| First call, a read: schema, metadata, its audit row, alarm                                                                                                           | 21           | measured                                                       |
| 3 more reads, an audit row each                                                                                                                                      | 3            | measured                                                       |
| The field change and its audit row                                                                                                                                   | 2            | measured                                                       |
| The credit and the item it covers                                                                                                                                    | 2            | measured                                                       |
| 2 proposals and 2 executions, a change and an audit row each                                                                                                         | about 8      | estimate from the measured 2; entry 9 measures                 |
| 2 approvals recorded and 1 outbox row                                                                                                                                | about 3      | estimate; entries 9 and 10 measure                             |
| Schema of entry 9's tables                                                                                                                                           | about 6      | estimate: about 2 per table                                    |
| Deletion after 24 hours of about 21 rows present (2 metadata, 1 change, 2 credit, 9 audit, about 7 of entry 9)                                                       | about 21     | one row per row deleted, measured; the count of rows estimated |
| The `quota` object: 7 rows on a busy day or 11 early in a lifetime, and the next day the deletion of the 2 that remain, the visitor's counter and the sandbox's line | 9 to 13      | measured                                                       |
| **Total**                                                                                                                                                            | **75 to 79** |                                                                |

What the server admits is set by its own `rows` count, not by the rows written: it reserves 32 rows for a sandbox's first call of the day, 2 for each later signed-in call and 2 more for a change, and adds every row the `quota` object writes for a signed-in request; its rows for a request without a valid token count in a share of their own, `anonymous_rows`, 12,000 a day. For visits of 12 requests, 9 of them tool calls and one a change, at random times of one day (the ledger's test): while the object stays in memory all 285 visits are admitted, and when it leaves memory after 10 idle seconds 244 are, then the `rows` count reaches 20,000 and closes tool calls until 00:00 UTC. Entry 9 adds four changes to a demo and must set `estimatedRows` to a demo's real cost, about 70 rows, or the server admits up to 300 demos, the cap of sandboxes, and passes the share. The whole account's 100,000 rows would be about 1,200 demos. The demo also costs about 20 Durable Object requests in the sandbox (its 9 tool calls, the approval page's reads, the alarm) and 12 in the `quota` object, one for each request to `/mcp`, so about 3,100 demos a day before the 100,000 requests run out.

**The dearest day** is one of signed-in calls only, from 300 sandboxes, every call after a sandbox's first a change: the `rows` count binds first, before the 3,000 tool calls. With calls 20 seconds apart and 3,000 calls tried, from the ledger with the measured sandbox rows:

|                                                    | The object stays in memory | It leaves memory between calls |
| -------------------------------------------------- | -------------------------- | ------------------------------ |
| Calls admitted before `rows` refuses               | 2,362                      | 1,883                          |
| Rows the `quota` object writes                     | 2,152                      | 5,184                          |
| Rows the sandboxes write, their deletions included | about 15,450               | about 13,530                   |
| The `quota` object's rows deleted the next day     | about 600                  | about 600                      |

Either way the rows written on the day itself, about 12,580 and 14,650, stay under the 20,000-row share, which is what the share protects; the counters are updated in place, so about 600 of the object's rows remain for the next day to delete. Requests without a valid token write no sandbox rows, and the `quota` object's rows for them count in `anonymous_rows`, apart from this share: about one row per request while the object keeps leaving memory, so a request every 11 seconds all day, one per lifetime, costs about 7,860 of the 12,000 and is refused nothing, and three every 11 seconds fill them after about 9 hours, after which requests without a token are refused until 00:00 UTC and signed-in calls go on ([mcp.md](mcp.md#daily-caps-and-limits)). Plan section 3 gives the two shares together 32,000 of the account's 100,000 rows. Requests: at most 30,000 to the `quota` object, at most 20,000 of them without a valid token, and after a cap about one per isolate and refusal period; to the sandboxes, at most 3,000 calls and 300 alarms.

**Rows read.** A start of the `quota` object reads nothing, and its first request reads 9 rows: the day's salt and site row, the counts by outcome, and the asking principal's counter and sandbox line, each read by its key; a later request reads 1 to 3, as a principal's counter or a sandbox's line is read once in a lifetime and each write reads the row it replaces. These are pinned on a day of 2,000 principals and 300 sandboxes, where the first request after a start used to read 2,606 rows (`writes.test.ts`). So even if every request started the object, the 30,000 requests of the share would read about 270,000 rows, 5% of the account's 5 million a day; before, about 1,900 starts read them all.

Not measured: duration, which the local runtime does not report; whether the platform writes rows of its own when an object starts (the local runtime writes a `__miniflare_do_name` table that production does not have); and how many rows `deleteAll()` itself is billed.

## What entries 6 to 9 will trip over

- **Entry 6** (done; [mcp.md](mcp.md)). The tools read a `DeskView` (`ReadView` until entry 8): `seedView`, the seed merged with no overlay, for anonymous clients, and from entry 7 a sandbox, whose methods have the same names. Searches run over the merged, redacted view. `Untrusted` fields stay in `structuredContent` under an output schema the SDK checks at run time, and are withheld from `content[].text`. Anonymous reads touch no sandbox; since entry 8 each request reaches the `quota` object.
- **Entry 7** (done; [mcp.md](mcp.md#tenancy)). `sandboxView` calls `idFromName` with the sandbox of the verified token and nothing else, and carries the caller's subject as the view's `principal` for entry 8's writes. The store itself still checks nothing about who opens a sandbox: that check is the token's.
- **Entry 8** (done; [mcp.md](mcp.md#the-audit-log)). Schema 3 is the first real upgrade, tested on a sandbox written by schema 2 with its rows. The quota is a Durable Object of its own, not `usage()`. Audit rows go with a reset, and the `quota` object's rows are measured and counted in the row share.
- **Entry 9.** Row ids start again at 1 after a reset, so bind each approval to the sandbox's `first_change_at` as well as to the proposal id and hash; since entry 8 the first call of any kind, a read included, sets it. Check a credit's amount against its items: the store checks only the units and what the order has left. Run `redactorFor` over proposals and the outbox.

## How the tests run

`mcp-server/src/sandbox.test.ts` starts the Worker with `createTestHarness` from the installed `wrangler` package, which runs it on the local `workerd` runtime with real SQLite-backed Durable Objects, and calls the sandbox over RPC from Vitest. `vitest.config.ts` sets `CLOUDFLARE_CF_FETCH_ENABLED=false`, so the local runtime does not download `cf.json` and uses its built-in placeholder location. The same tests run in CI's `test` job. `mcp-server/src/store.test.ts` checks the merge, the erasure of every customer and the types in plain Node. `mcp-server/src/tamper.fixture.ts` is a Worker used only by a test: a subclass of `Sandbox` that tries to change every value `store.ts` exports from one sandbox, while the test reads from another.
