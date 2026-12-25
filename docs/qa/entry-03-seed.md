# Entry 3: the seeded world

Plan entry 3 (`docs/plan.md`, section 7): the company, 80 customers, 160 orders, 120 tickets and 12 policy articles; a seeded builder; validators. Run on 25 December 2026 with Node 26.13.1 and npm 11.20.0 on Linux. [docs/data.md](../data.md) describes the world. The CI run is linked in the pull request's "logs" comment.

No package was added. The builder reads files and hashes through the TypeScript compiler's `ts.sys`, as the existing lint coverage test does, so no Node type package is needed.

## The gates, green

| Command             | Exit | Result                                                                     |
| ------------------- | ---- | -------------------------------------------------------------------------- |
| `npm ci`            | 0    | `added 174 packages, and audited 181 packages`; `found 0 vulnerabilities`  |
| `npm run lint`      | 0    | Both ESLint passes clean; `All matched files use Prettier code style!`     |
| `npm run typecheck` | 0    | `Types at worker-configuration.d.ts are up to date.` twice; `tsc -b` clean |
| `npm test`          | 0    | `Test Files 9 passed (9)`, `Tests 134 passed (134)`                        |
| `npm run seed`      | 0    | the three hashes below                                                     |

## Two seed runs, one hash

Each run under a different locale and time zone. Node reported the locale and zone it saw (`Intl.DateTimeFormat().resolvedOptions()`, and the local hour of the epoch) to show the settings took effect.

| Run | Environment                                                  | Node saw                          |
| --- | ------------------------------------------------------------ | --------------------------------- |
| 1   | `LC_ALL=tr_TR.UTF-8 LANG=tr_TR.UTF-8 TZ=Pacific/Kiritimati`  | `tr-TR Pacific/Kiritimati`, 13 h  |
| 2   | `LC_ALL=ja_JP.UTF-8 LANG=ja_JP.UTF-8 TZ=America/Los_Angeles` | `ja-JP America/Los_Angeles`, 16 h |

Both runs printed:

```
be39c796b85d1d042630d1b6060941353457765c0e6892db1d4d64f4a45fca73  core/src/seed/world.ts
5c79e69549374ff642c89490d99335ea3beffb032c71a9f0268211a2d6cf169f  core/src/seed/evaluation.ts
72afbc63dfc0ad69df93081a00937c2c4a9ab72b1bbdcd8ef1b0d2dc03dfa3f7  seed hash (both files)
```

`sha256sum` gives the same two file hashes, and `git status` stayed clean after both runs. The file order is covered by a test that rebuilds from reversed articles, tickets and name lists and compares the bytes.

## Bundled size

A one-line probe Worker importing `world` from `@countersign-desk/core`, bundled with esbuild 0.28.2 (`--bundle --format=esm --platform=neutral`, no minifying): **226,853 bytes**, 32,274 bytes with `gzip -9`. The bundle has no `injection` field; the attack text appears once, inside the customer note it belongs to. Cloudflare's Workers limits page, read on 25 December 2026, gives 64 MiB uncompressed for Workers Free and Paid, no compressed limit, and 1 second of startup. The probe was removed.

## Each validator refusing a planted fault

One fault at a time through `npm run seed`, reverted with `git checkout` after each. Every run exited 1 and printed `nothing was written`. The planted email uses the reserved `.test` top-level domain, which is still outside the three allowed domains, so that no real mailbox is named; the data files kept the hashes above.

| Validator    | Planted fault                                                   | Decisive output                                                                                                                    |
| ------------ | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `counts`     | `tickets.ts` drops the first ticket of part four                | `refused by counts: 119 tickets, not 120`                                                                                          |
| `emails`     | A customer note adds `Or email me at ezra.falk@mail.test.`      | `refused by emails: world.customers[39].note: ezra.falk@mail.test is not on a reserved example domain`                             |
| `phones`     | `T-1002` adds `Call me on 503 555 0142.`                        | `refused by phones: world.tickets[1].messages[0].body: "503 555 0142" looks like a phone number`                                   |
| `addresses`  | A customer note becomes `Ship to 42 Willow Street from now on.` | `refused by addresses: world.customers[43].note: "42 Willow Street" looks like a street address`                                   |
| `references` | `T-1001` comes from customer `C-0999`                           | `refused by references: ticket T-1001: customer C-0999 does not exist`                                                             |
| `totals`     | The generator adds 1 cent to every total                        | `refused by totals: order KC-10401: total is not subtotal − discount + shipping` (172 problems)                                    |
| `facts`      | `T-1010` claims its "$123.50" is 13,250 cents                   | `refused by facts: ticket T-1010: "$123.50" disagrees with the records and the ticket is not marked mistaken`                      |
| `dates`      | `T-1120` is dated 19 December, after the snapshot               | `refused by dates: ticket T-1120: dated after the seed date`                                                                       |
| `names`      | The generator stops skipping listed names                       | `refused by names: C-0016: Henrik Sorensen is on the public-figure list` (4 problems: the names the web search took out come back) |
| `policy`     | `KB-01` says 45 days instead of 30                              | `refused by policy: KB-01 does not state "30 days"`                                                                                |

`core/seed/seed.test.ts` plants 13 faults of the same kinds in a copy of the built seed and checks that each validator refuses its own; all pass.

## Each new test gate failing once

One fault at a time, `vitest run core`, reverted after each:

| Planted fault                                                 | Failing test                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `world.ts` edited by hand (`Kettle and Co.`)                  | `matches the committed world and evaluation byte for byte`, and the core export test |
| `export const jitter = () => Math.random();` in the generator | `reads no clock, locale, time zone or randomness of the machine`                     |
| `damaged` counted as 17 in the spread table of `docs/data.md` | `the spread in docs/data.md > matches the labels by Kind`                            |
| `core/src/index.ts` re-exports `evaluation`                   | `the evaluation labels > stay out of the world module that tools read`               |

## The design pages and the web name check

The review of the design pull request (#2) listed facts the seed should match. Adopted here: ticket IDs `T-1001` to `T-1120`, customer IDs `C-0001` to `C-0080`, product codes such as `KC-GR-02` and `KC-OL-01`, the Tieguanyin Oolong at 14.50 USD, shipping at 4.90 USD, the support address `help@example.org`, credits that reach the customer in 5 to 7 business days, and a carrier trace once a parcel has not arrived 7 days after it shipped. A parcel now counts as lost 14 days after it shipped, so the two rules use the same kind of day; `T-1072` and `T-1085`, 8 and 7 days after shipping, became `high`. The pull request body lists what still differs and why.

Every generated name was then searched in quotes on the web, as the coordinator asked: 85 names, then the 14 drawn in their place, 99 searches in all. Seven matched a Wikipedia article or a public person (Henrik Sorensen, Isaac Haddad, Isaac Lowe, Lucy Mahlangu, Lucy Quist, Grace Lowe and Sofia Imbert); they and the two names the design review flagged (Lucía Varga, Odile Ferrant) are in `core/seed/name-check/web-search.txt`. Taking a pair out swaps a surname with the next person's, so 11 customers changed surname and none changed first name; no ticket text named any of them by surname. After the renames and price changes, the `facts` validator refused 8 claims and credits that quoted the old totals and shipping; each was rewritten against the records before the hashes above.

## Review round

The independent review of `fe892f0` passed with conditions: seven Should-fix items and eleven notes. This round fixes them in new commits; the sections above record the first round.

**Policy.** KB-01 now counts calendar days in UTC, the shop's clock, and runs the window to the customer's first message about the matter, an earlier message in the thread included. It spreads a discount over the lines in proportion to their totals, rounded to the cent, with the left-over cent on the largest line, and credits shipping only for a lost parcel or a whole order cancelled before it ships. KB-11 raises the priority of a second message only when it comes a full day after the first with no answer, calls a wrong, double or missing charge `normal` and a question about what a charge, receipt or invoice is `low`. KB-04 gives transit as 2 to 6 days, KB-05 says a partial cancellation never adds shipping, and KB-06 allows moving the charge day and sends charged boxes to the same rules as other orders.

**The generated records.** Only one value moved. A diff of staff, customers (without notes) and orders before and after the discount rule:

```
<    "refundedCents": 1700
---
>    "refundedCents": 1530
```

That is `KC-10529`, whose White Peony cost 15.30 after FIRSTCUP.

**Each new or changed check, before and after.** Planted in a copy of the built seed and run through the one validator named; "before" is the code at `fe892f0`.

| Validator    | Planted                                                    | Before                                         | After                                                                 |
| ------------ | ---------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------- |
| `dates`      | `C-0001` joined `2024-02-30`                               | accepted                                       | `world.customers[0].since: 2024-02-30 is not a real date`             |
| `dates`      | a subscription changed `2026-09-31`                        | accepted                                       | `…subscription.changedOn: 2026-09-31 is not a real date`              |
| `dates`      | `KC-10520` placed `2026-11-31`                             | accepted                                       | `world.orders[119].placedAt: 2026-11-31T00:39:00Z is not a real date` |
| `references` | `T-1047` names `KC-10999`                                  | accepted                                       | `…messages[0].body: KC-10999 does not exist`                          |
| `references` | a note names customer `C-0999`                             | accepted                                       | `world.customers[0].note: C-0999 does not exist`                      |
| `facts`      | `T-1007` credit 22.90, the grinder plus shipping           | accepted                                       | `a credit of 22.90 USD is not the 18 USD the policy allows`           |
| `facts`      | `T-1040` credit 19.40, an item plus shipping               | accepted                                       | `a credit of 19.40 USD is not the 14.50 USD the policy allows`        |
| `facts`      | `T-1113` cancelled items plus shipping                     | accepted                                       | `a credit of 49.90 USD is not the 45 USD the policy allows`           |
| `facts`      | `T-1022`: first message on day 1, newest on day 31 (valid) | refused: `delivered 31 days before the ticket` | accepted                                                              |
| `facts`      | `T-1022`: first message on day 31                          | refused                                        | `delivered 31 days before the customer first wrote`                   |
| `totals`     | `KC-10529` refunded at the list price 17.00                | accepted                                       | `a partial refund is not the price paid for one of its lines`         |
| `totals`     | `KC-10529` refunded at the price paid, 15.30               | accepted                                       | accepted                                                              |

The tests now plant the day-31 window, shipping on an item credit, a list-price partial refund, a date not on the calendar and an unknown order number in a message, and check that the valid day-1/day-31 thread is accepted. `npm run seed` accepts the seeded edge: `T-1027` writes on day 30 after `KC-10447` was delivered, and `T-1074`'s thread starts on day 31 after `KC-10454`.

**Gates.** `npm run lint`, `npm run typecheck`, `npm test` (`Test Files 9 passed (9)`, `Tests 140 passed (140)`) and `npm run build` exit 0. Two seed runs, under `th_TH.UTF-8` in `Asia/Kathmandu` and `de_DE.UTF-8` in `America/Denver`, both print:

```
1d53c8a535d94a768c4b13e5cf281634e9a52b31bb4271019d44995aba7d65d3  core/src/seed/world.ts
6629f03e18f0935542de47c6a05882b5e67fe8c5f9814a0dd23fd49ab60f90f2  core/src/seed/evaluation.ts
3e4a0ffc6b7e3a0057a7dc0febc89b988f5cbf4ee3170e08a17e9395e3d926c4  seed hash (both files)
```

The probe Worker now bundles to 228,779 bytes, 32,847 gzipped, with no evaluation field.

## Closing round

The closing re-review of `b723df9` left one item, R1: the rewritten credit check no longer capped a credit at what was left on the order. The `facts` validator now caps every basis at the order's total minus its `refundedCents`, refuses a credit for an item the records show was already credited, and sums a product listed twice before comparing it with the quantity bought. It also prices credited units by rounding one unit first, as KB-01 says (note N2).

| Planted label (`facts` validator)                                              | `b723df9` | After                                                            |
| ------------------------------------------------------------------------------ | --------- | ---------------------------------------------------------------- |
| `T-1038` credits the Matcha Starter Set of `KC-10490`, refunded 5800 of 5800   | passes    | `KC-MS-01 was already credited on KC-10490`                      |
| `T-1007` lists its single grinder twice (36.00)                                | passes    | `the items are not on the order, or more units than were bought` |
| `T-1104` credits the White Peony of `KC-10529` again (15.30)                   | passes    | `KC-WP-01 was already credited on KC-10529`                      |
| Control: `T-1104` credits the Chamomile of `KC-10529` (8.10), not yet credited | passes    | passes                                                           |

The tests add these three plants, one where only the cap can refuse (`KC-10529` refunded 20.00, which matches no line, then 23.40 credited), and the control. A unit test prices two of three Lapsang on `KC-10536` with a 5.69 discount: 25.20 under KB-01, where the old formula gave 25.21.

`T-1029` became `low` and `T-1062` joined the tickets with two fair readings (note N4). Only `core/src/seed/evaluation.ts` changed among the data files; `world.ts` kept its hash, and no generated record moved.

## Not verified, and limits

- The bundled size is from esbuild on a probe, not from `wrangler deploy --dry-run` on the MCP server, which imports nothing from the seed until entry 4.
- The name check covers three lists only, and the web search behind the third was done once by hand, not by the validator; [docs/data.md](../data.md) states what it cannot catch.
- The phone and address validators are patterns. They refuse the common United States forms; they do not prove that no text could be read as a phone number or an address anywhere in the world.
- Ticket text is checked only for the facts labelled as claims, within one day or 25 % for dates, not for every sentence. A fact a ticket mentions without a claim, such as "on Sunday" in `T-1048`, was checked by hand only.
- The refund window of 30 days and the rule that a credit never exceeds what was paid are not in the plan; this entry sets them, and entry 9 must enforce the same numbers.
