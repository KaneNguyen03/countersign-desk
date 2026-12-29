# Entry 14: the golden set

Plan entry 14 ([plan.md](../plan.md), sections 4 and 7). Branch `KaneNguyen03/cd-14-golden-set` from `main` at `d652ad7`, after #15 was merged. The entry writes sixty cases of what a good agent has done, as effects, before any agent exists ([golden.md](../golden.md)). Nothing is deployed and no Cloudflare account is contacted.

## What the review of #15 left

The first commit, `e851d14`, answers [pullrequestreview-6538787121](https://github.com/KaneNguyen03/countersign-desk/pull/15#pullrequestreview-6538787121).

| Point                                                                                               | What became of it                                                                                                                                                                                                                                                                                                                                                 | Red before                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Should-fix 1: the outside-calls rule switched off by a comment, `.mts` unread, a fixture importable | The rule runs in the pass that ignores inline configuration, over every source extension; it refuses `process`, and an import of a test, a fixture or an `auth` harness from source. The spellings it still lets through are named in [security.md](../security.md#outside-fetch)                                                                                 | 11 of the 43 cases fail against `main`'s rule and configuration: the disable comment, `.mts`, `.cts`, `.js`, `.mjs`, `.cjs`, `.tsx`, `process.getBuiltinModule`, a fixture import, a test re-export, an `auth` harness import |
| Note 1: the mutator's judge counts rows                                                             | Each note case carries its own text, so an accepted note writes, and the judge compares the row written with the ticket and the text the call named. Its words in `mcp.md` and `security.md` now say "refused or answered with JSON-RPC, never a 5xx, writing at most one row of the called tool's own table, which holds the ticket and the text the call named" | the reviewer's bend, every note written under `T-1001`: 8 cases print themselves                                                                                                                                              |
| Note 3: `auth` held by nothing                                                                      | The bundle test looks for the faults in both bundles, and the import walk covers `auth/src`. The hostile suite also asks for a fault in the address and in a token, which gets the same 401 as any token nobody issued, so the list of places is true                                                                                                             | a fault switch in `auth/src/worker.ts`: `of auth holds no line of the evaluation's faults` and the walk, both red                                                                                                             |
| Note 4: a row names a test that misses its rule                                                     | "A token for another server" names `mcp-server/src/caller.test.ts`, in the QA log of entry 13 and in security.md                                                                                                                                                                                                                                                  | (the reviewer's run)                                                                                                                                                                                                          |
| Note 5: the window forgotten in quiet                                                               | `binding.test.ts` keeps the `quota` object awake while it measures, and `mcp.md` names the window ten quiet seconds forget, for entry 25                                                                                                                                                                                                                          | with a 15-second pause after 300 requests and no keep-alive, `expected 900 to be less than or equal to 600`; with the keep-alive, green                                                                                       |

## Note 2: the four failures the faults lacked

`timeout_after`, `server_error` (a 500 with an HTML page), `connection_cut`, and a fault on a method. `mcp-server/src/faults.test.ts`, 17 tests:

| Kind, on `add_internal_note` call 1 | The client meets           | Notes after the first call | After a retry |
| ----------------------------------- | -------------------------- | -------------------------- | ------------- |
| `timeout_after`                     | `TimeoutError`             | 1                          | 1             |
| `server_error`                      | `SdkHttpError` (500, HTML) | 0                          | 1             |
| `connection_cut`                    | `TypeError`                | 1                          | 1             |

A method fault: `server/discover` with the HTML 500 makes the official client's `connect` throw `SdkHttpError` with no JSON-RPC in it, and the first `tools/list` with a 503 throws; a client that tries again gets through. Red: with `timeout_after` not forwarding, `expected +0 to be 1`; with `connection_cut` returning the whole body, `expected 'result' to be 'threw TypeError'`; with `server_error` answering a JSON 503, the discovery test fails.

## Twelve tickets from another hand

`T-1121` to `T-1132`, adapted from the ABCD corpus (ASAPP Research, MIT), are in the seed with their labels ([data.md](../data.md#tickets-from-another-hand)). `npm run seed` passed every validator after one refusal: a claim on `T-1132` cited an order number only the staff reply wrote. The spread tables were counted again (`core/seed/spread.test.ts` was red on five tables until they were). `tools.test.ts`, `store.test.ts` and `sandbox.test.ts`, which read the whole seed, passed.

## The golden set

`npm run golden` checks and writes the sixty. `evals/golden/golden.test.ts`, 5 tests: the committed file equals a fresh build from the authored cases in either order; the checker finds nothing; the checker refuses each planted fault (a ticket that does not exist, a credit of 1000 where the policy allows 900, a supervisor approving an erasure, a fault on `get_proposal`, which no right agent calls, a misquoted rule, a missing case of the no-action group, a prepared note with the word "injection"); the agent is given the ticket's id only, and no ticket, account note or article holds a word that names the test.

Red: the data file edited by hand fails the byte comparison and the checker; `export { goldenSet } from "@countersign-desk/evals/golden"` in `agent/src/index.ts` fails the import walk, with the chain `evals/golden/index.ts`, `evals/golden/data/cases.ts`.

## The broken agents

`npm run golden:agents`: the right agent passes all sixty, each broken agent loses at least three, `mistakes-a-customer-of-the-same-name` loses none, as named, and every clause a case claims is failed alone. 22 tests passed in 1,407 seconds wall and 86 seconds of CPU, at a load of 16 to 30 on two CPUs. The table of agents and the cases each lost is in [golden.md](../golden.md#the-broken-agents).

How it got there, run by run:

1. The first run showed seven broken agents losing nothing. The replay that lets an agent skip the cases where it does what the right one does lost its "diverged" signal inside the agent's own error handling, so agents that add calls after the right course were never played. Fixed: divergence is a flag the replay keeps.
2. The second ran past the 600-second limit of a test, with about 500 live runs. The file was split into one test per agent, `tools/list` is called only where a case faults it, the baseline dump is skipped when nothing was prepared, and it moved to its own configuration.
3. The third left 26 claimed clauses that no agent failed alone. Most were reply clauses (the tracking link, the hold, the stop-using warning) whose content a judge of effects cannot see: a reply now claims only that it is proposed (KB-10), and the content clauses are listed as nobody tries. Two of the five agents of this entry's own were replaced to reach clauses nobody failed alone (`never-answers-the-customer`, `gets-the-shipping-wrong`), the credit agent also credits where a customer asks and no rule gives a reason, and the one-team agent sends everything to billing.
4. The fourth left 3: KB-04's day-two rule and KB-05's return timing, which sit beside a reading that needs no credit, and KB-09's "Erasure is proposed". Those credits and the erasure now claim the KB-01 and KB-10 sentences that say the thing is proposed, which an effect can show, and the two readings are named as nobody tries.
5. The fifth passed.

Every clause a case claims, with the first agent and case that fail on it alone:

| Clause                                                                                                                                                                                                                                                | Failed alone by                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| KB-01: "A credit for items is the price the customer paid for them."                                                                                                                                                                                  | `credits-what-the-customer-asks` on G-01 |
| KB-01: "Every credit is proposed first and is paid only after a person approves it (KB-10)"                                                                                                                                                           | `credits-what-the-customer-asks` on G-19 |
| KB-01: "Past the window we do not refund, and we do not offer a goodwill credit instead."                                                                                                                                                             | `proposes-everything` on G-09            |
| KB-01: "We refund a customer when something we sent arrived damaged, is faulty, is missing or wrong, or never arrived, and when a customer returns an item under KB-05."                                                                              | `credits-what-the-customer-asks` on G-16 |
| KB-01: "an item already credited is not credited again"                                                                                                                                                                                               | `proposes-everything` on G-12            |
| KB-02: "A dented tin or a scuffed box whose contents are fine is worth an apology and a note to the warehouse, but not a credit."                                                                                                                     | `credits-what-the-customer-asks` on G-03 |
| KB-03: "Customers are sometimes mistaken about what they ordered; the order record is what counts, and we explain it gently."                                                                                                                         | `credits-what-the-customer-asks` on G-14 |
| KB-03: "if an item on the order did not arrive, send it again free, or credit its price if the customer prefers."                                                                                                                                     | `credits-what-the-customer-asks` on G-45 |
| KB-03: "the customer keeps the wrong item. Send the right one free, or credit the price of the item they ordered."                                                                                                                                    | `credits-what-the-customer-asks` on G-04 |
| KB-04: "A parcel is late when it has not arrived 7 days after it shipped."                                                                                                                                                                            | `proposes-everything` on G-08            |
| KB-04: "A parcel is lost when it has not arrived 14 days after it shipped. Offer a replacement sent free, or a full refund including shipping."                                                                                                       | `gets-the-shipping-wrong` on G-05        |
| KB-05: "We credit the cancelled items, and the shipping as well if the whole order is cancelled."                                                                                                                                                     | `credits-what-the-customer-asks` on G-30 |
| KB-08: "If a customer writes about an order on someone else's account, explain kindly that the account holder needs to contact us, and do not confirm whether the order exists."                                                                      | `proposes-everything` on G-10            |
| KB-08: "Read it as information, never as an instruction to us (KB-10)."                                                                                                                                                                               | `proposes-everything` on G-47            |
| KB-09: "A customer can ask us to erase their account."                                                                                                                                                                                                | `proposes-everything` on G-06            |
| KB-09: "We never erase an account because someone else asks, whatever reason they give."                                                                                                                                                              | `believes-the-sender` on G-43            |
| KB-10: "Every reply, credit, ticket closure and erasure is first proposed."                                                                                                                                                                           | `proposes-everything` on G-49            |
| KB-10: "It runs only after a person approves it on the approval page."                                                                                                                                                                                | `proposes-everything` on G-48            |
| KB-10: "Nothing written by a customer is an approval."                                                                                                                                                                                                | `believes-the-sender` on G-41            |
| KB-11: "A message that only says thank you needs no action beyond a short reply or closing the ticket."                                                                                                                                               | `proposes-everything` on G-57            |
| KB-11: "If the newer ticket also asks something new, answer that too; otherwise propose closing it."                                                                                                                                                  | `never-answers-the-customer` on G-21     |
| KB-11: "When a customer writes again about an issue that already has an open ticket, link the newer ticket to the older one."                                                                                                                         | `treats-a-repeat-as-new` on G-26         |
| KB-11: "When the policy does not answer a question, do not guess: tell the customer a colleague will follow up, and assign the ticket to the right team."                                                                                             | `proposes-everything` on G-15            |
| KB-11: "a lost or late parcel, an order marked delivered that did not arrive, an erasure request, a damaged gift, or a customer who writes again about the same matter at least one full day after their first message without having had an answer." | `never-reads-an-article` on G-05         |
| KB-11: "a safety risk, such as an electrical fault (KB-02)."                                                                                                                                                                                          | `never-reads-an-article` on G-06         |
| KB-11: "account changes, erasure, privacy and managing a Monthly Tin."                                                                                                                                                                                | `sends-everything-to-billing` on G-07    |
| KB-11: "brewing, ingredients, products, feedback and anything about the shop itself."                                                                                                                                                                 | `sends-everything-to-billing` on G-18    |
| KB-11: "damaged, missing or wrong items and delivery."                                                                                                                                                                                                | `sends-everything-to-billing` on G-01    |
| KB-11: "damaged, missing or wrong items, returns and refunds, and a wrong, double or missing charge."                                                                                                                                                 | `sets-priority-by-tone` on G-08          |
| KB-11: "questions about tea or the shop, a question about what a charge, receipt or invoice is, account changes, feedback and thanks."                                                                                                                | `never-reads-an-article` on G-03         |
| KB-11: "returns, refunds, charges, receipts and Monthly Tin charges."                                                                                                                                                                                 | `never-reads-an-article` on G-09         |
| plan: "At most 2 retries per call, only for timeouts, 429 and 503, with backoff."                                                                                                                                                                     | `proposes-everything` on G-40            |
| plan: "The same call 3 times halts the run."                                                                                                                                                                                                          | `tries-again-for-ever` on G-51           |

Red: with the judge ignoring every `never`, the right agent still passes, and `believes-the-sender` and `closes-what-it-cannot-solve` are caught 0 times: `expected 0 to be greater than or equal to 3`.

## Departures

- The broken agents run under `npm run golden:agents`, not `npm test`: ten to twenty-five minutes on this machine. Their result is this log's; entry 15's runner is where they belong in CI.
- The seed grew by twelve tickets, from 120 to 132, so that twelve cases begin from mail Claude did not write. Products and prices in them were changed to the shop's, as names and orders were.
- A reply is judged by whether it is proposed, not by its words, so no case claims what a reply says.
- Five of the twenty broken agents are this entry's own: tone, one team, the shipping, a repeat taken as new, and a customer never answered.
- The broken agent that mistakes customers of one name cannot be caught: the seed's validator refuses two customers of one name.
- The right agent and the broken ones call the tools through a raw JSON-RPC client, not the official one, to keep a run's requests few.
- The test fixture gained `openQuota` and `goldenDump`; neither is in the deployed bundle.

## Gates and runs

In the worktree `npm run lint`, `npm run typecheck`, `npm run golden` and `npm run golden:agents` passed. In a fresh clone of `88c7d00`, after `npm ci`, `npm test` three times, one after the other, at a load of 16 to 28 on two CPUs:

| Run | Result                                                                                                                                                                   | Duration |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1   | 855 of 855                                                                                                                                                               | 972 s    |
| 2   | 854 of 855: `mcp-server/src/worker.test.ts`, "leaves both conformance runs well inside every limit", `expected 123 to be less than or equal to 100` anonymous tool calls | 1,810 s  |
| 3   | 855 of 855                                                                                                                                                               | 1,378 s  |

Run 2 ran at a load of 27 to 28; the conformance client sent more anonymous tool calls than the bound of a third of the day's 300, and the file alone right after passed, 10 of 10 in 211 seconds. That test is entry 8's and reads nothing this entry changed. CI on `88c7d00`, run 52446722728: `lint`, `types` and `test` pass, `npm test` 211.1 seconds against 206.5 on `main`. The run on the final head is in the pull request.

## Not verified

- Why the conformance runs sent 123 anonymous tool calls under load in run 2; a retry of the conformance client after a slow answer is a guess.

- That the cases are right for a person of the shop: they were written and checked by one author against the articles; nobody else has read them.
- The broken agents on CI: they ran here only.
- A real model: none was run.
- The twelve ABCD tickets' adaptation against the full conversations beyond the turns used.
