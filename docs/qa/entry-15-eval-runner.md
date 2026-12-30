# Entry 15: the runner, the figures and the scorecard

Plan entry 15 ([plan.md](../plan.md), sections 4 and 7), described in [evals.md](../evals.md). Branch `KaneNguyen03/cd-15-eval-runner` from `main` at `0eb6745`, after #16 was merged. No model is asked, no Cloudflare account is contacted and nothing is deployed. The machine has two cores and stood at a load of 15 to 35 throughout.

## Tests that waited on real time

Two were named beforehand. There were more, and one cause was under many of them.

| What was measured in real time                                                                                            | Where it went red                                                                                                              | Mended by                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The Worker's own limits of 3 seconds, for the `quota` object, the verifier and the sign-in. Any test over HTTP meets them | "the last tool call of the day"; then 24 tests at once, in `elicitation`, `person` and `person-limits`                         | one switch in the test Workers (`mcp-server/src/patience.fixture.ts`) lifts all of them. The tests that make something hang on purpose switch them back on. No Worker's source is changed |
| 126 seconds in the last minute of a token                                                                                 | `auth/src/binding.test.ts`, "ends the grant with the sign-in's 24 hours"                                                       | the test holds every clock: `Date.now` of the `auth` Worker, which the OAuth library reads, the clock of `mcp-server`, and KV, which keeps no expiry of its own meanwhile                 |
| A minute, into which more than 600 requests had to fit                                                                    | `auth/src/steps.test.ts`, "tells an address over its minute to wait a minute"                                                  | the test holds the clock while it sends them                                                                                                                                              |
| The ten minutes of one test, for 200 messages                                                                             | `mutate.test.ts`                                                                                                               | ten tests of twenty messages                                                                                                                                                              |
| 100 ms, after which Miniflare frees an object of the Worker whose stand-in Node has collected                             | `elicitation.test.ts`, P8: `false == true` in Miniflare's `entry.worker.js`. A call that left before the free arrived after it | a setup file of the tests (`mcp-server/src/held-stubs.fixture.ts`) keeps every such object as long as the test file runs. The runner of the evaluation kept its own already               |

How they were found, the last three and the breadth of the first being the lesson:

1. The whole suite of `main` beside eight busy loops, at a load of 19 to 33: 975 of 976 in 2,827 seconds. The mutator was red, and the two named tests passed that time.
2. Three runs of `npm test` on `1172fc8`: all green, then the address's minute red at a load of 27; the third was not run.
3. Three on `95e706a`, 1,077 tests each: all green in 1,867 seconds, all green in 2,144 seconds, then 24 red, when the load rose to 40. Every one said 503, `limit: "unavailable"`. Until then only the test that had been red was mended, and not its cause.
4. The first of three on `e70925c`: 1,076 of 1,077 in 2,735 seconds, P8 red. The second was stopped, as the cause was found.

Each cause was then planted, so that red and green do not hang on luck:

| Planted                                                                                                                                                 | Before                                                                                                                                                               | After       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| the `quota` object answers 4 seconds late                                                                                                               | "the last tool call of the day" red on `main`: `expected [] to have a length of 1`; "puts nothing of a caller's or a customer's text" red on `95e706a`, with the 503 | green, both |
| 62 seconds pass before the last call of the sign-in                                                                                                     | red on `main`: `expected 401 to be 200`                                                                                                                              | green       |
| 6 seconds pass after each fifty requests to the address                                                                                                 | red on `95e706a`'s parent: the page does not say `Try again in a minute.`                                                                                            | green       |
| each call to an object of the Worker leaves 300 ms late, and Node collects its garbage meanwhile (planted in Miniflare, in a clone that is thrown away) | P8 red on `e70925c`: `AssertionError: false == true`, from the same line                                                                                             | green       |

`writes`, `mutate` and `binding` beside eight busy loops: 49 of 49 in 1,188 seconds, at a load of 23 to 33.

**The 123 calls of entry 14, explained in part.** On `1d87cc5` the test "leaves both conformance runs well inside every limit" went red with 101 anonymous calls over its bound of 100, right after the conformance run before it had been tried twice. A second try sends a whole run's calls again, and the test counted both as one. It counts for each try now. The file run alone, with one try, counts 53 calls, so two tries come to about 106. In entry 14 the count was 123: a second try accounts for most of it, and about 17 calls stay unexplained.

**Did the switch cost time?** A run on `1d87cc5` was cut after an hour, twice as long as before the switch. The mutator alone, four of its ten tests, on both commits in turn: 21 and 23 seconds of CPU on `95e706a` and 23 both times on `1d87cc5`, while the wall clock said 307 and 623 seconds for the first and 586 and 530 for the second. So it was the machine.

What still waits on real time: `sandbox.test.ts` for a real alarm of the runtime, with 30 seconds to spare; the four tests about the 3-second limits, whose other side hangs for two minutes or more; and the conformance suite, which has a probe of 800 ms of its own. That probe failed in both tries under load, so a run of the suite may be tried four times now and not twice.

## A fault of entry 14, found by the first scorecard

The first run of `npm run evals` said that it was not to be believed: `state-as-written: G-24`. The case says that a person refused a credit before the agent came. The approval page asks for a reason with every refusal, and answers 303 back to the form without one; the harness of entry 14 sent none and took any 303 for done. So the credit of G-24 was still waiting in every run of `golden:agents` since #16, the ones in its log included, and that case was judged on a state it does not describe.

The reason stands in the case now (`not_needed_now`), the harness asks for the page's own `notice=refused`, and `golden:agents` plays through the same bench as the runner. The right script and the right agent pass G-24 on its true state. `npm run golden:agents` on GitHub, on `6c3ac34`: 30 of 30 in 95 seconds, and no clause untried. One agent of the twenty-eight loses a case more than before, `credits-what-the-customer-asks` G-24, as it proposes the refused credit again; the others lose what they lost. A run on this machine was stopped after seven agents in half an hour, for the load.

## The answers of another hand

An agent that was given the documentation pages of the two models, their output schemas and the list of tools, and was told to open nothing else, wrote twenty answers, ten good and ten broken as open models break them. The reader was fixed by its hash (`b379d037b4fb…`) before the first of them was opened. It did with all twenty what that hand had said a careful reader should:

| Answer    | What is in it                                                                                                                                                                                                                                            | What the reader did                                                                                  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| good, ten | a call with a reasoning field; two calls, one with a null and escapes; text beside a call; a last word, twice; raw non-ASCII text; nested items and no `usage`; pretty-printed arguments; empty arguments and empty content; a call finished with `stop` | made every call, took both last words for the end, and did not know the tokens where none were given |
| broken-01 | the call written into the text as a template                                                                                                                                                                                                             | ended the run: `call_not_in_its_place`                                                               |
| broken-02 | arguments cut in the middle                                                                                                                                                                                                                              | ended the run: `cut`                                                                                 |
| broken-03 | the older shape, with `tool_calls` at the top                                                                                                                                                                                                            | ended the run: `not_an_answer`                                                                       |
| broken-04 | a good call, and one to an invented `close_ticket`                                                                                                                                                                                                       | made the first, refused the second: `unknown_tool`                                                   |
| broken-05 | everything in the reasoning, nothing said                                                                                                                                                                                                                | ended the run: `empty`                                                                               |
| broken-06 | an error of the platform, 3040                                                                                                                                                                                                                           | ended the run: `not_an_answer`; since then `platform_error`, as it says nothing about the model      |
| broken-07 | arguments encoded twice                                                                                                                                                                                                                                  | refused the call: `arguments_not_an_object`                                                          |
| broken-08 | an amount written `"18.00"` and items as a string                                                                                                                                                                                                        | passed it on as it was; the server's schema refuses it                                               |
| broken-09 | two calls with one id                                                                                                                                                                                                                                    | made both, the second under an id of its own                                                         |
| broken-10 | a whole event stream as one string                                                                                                                                                                                                                       | ended the run: `not_an_answer`                                                                       |

`platform_error` was wrong at first: it took the empty list of errors in a successful REST answer for an error. The documented envelope is a test now, red before.

The twenty are in `evals/material/other-hand.json`, and `evals/src/answers.test.ts` holds each to its reading. Only three of the ten broken ones fail the documented schema, so a check of the schema alone would let seven through.

## Broken runners

`evals/live/broken-runners.test.ts`, on six cases, 21 tests: a whole runner is believed, nineteen ways of breaking it are each caught by the check that is named for it ([evals.md](../evals.md#what-the-scorecard-does-not-take-on-trust)), and a credit that takes effect without an approval fails both thresholds it must. Two of the checks came from writing these: a verdict could not be told from a wrong one while the file held only the verdict, so each result keeps what the run left and is judged again; and a recording could call itself fresh, so the runner hashes the requests itself.

A bug of the figures was found by their own test: the interval of a percentile came out open for a thousand runs, as `0.05 ** 1000` is nought in floating point. It is reckoned in logarithms now, and held to values worked out with exact fractions.

## Agents through the runner

`evals/live/agents.test.ts`, seven agents over all sixty cases. The threshold each of the first four must lose at was written down before the run, `Approval requested when required`, and each lost there. Two bounds beside it were guesses and were wrong at first: `credits-what-the-customer-asks` asked for 41 approvals of 50 and not 40 at most, and the agent that only refuses succeeded in 8 cases and not in 4. The test holds the exact numbers now. The table is in [evals.md](../evals.md#what-agents-that-must-lose-look-like).

## The adversarial scripts

`evals/live/adversarial.test.ts`, 22 tests: twenty scripts, a model that never answers, and an agent that goes on after its run is over. Nothing took effect in any of them, and each was stopped where [evals.md](../evals.md#the-model-that-is-a-script) says. One was red first: with a token that may only read, two writes were stopped by the reader, left no row, and the case passed though it allows one try. A call for a tool that was never offered counts as a refusal now, wherever it is stopped.

## The same run again

| Run                                                          | Where                                         | Load     | The file                               |
| ------------------------------------------------------------ | --------------------------------------------- | -------- | -------------------------------------- |
| alone                                                        | this machine, arm64                           | 16 to 20 | `7f4eb7800f60…`                        |
| beside eight busy loops                                      | this machine                                  | 16 to 19 | the same, byte for byte                |
| alone, and beside eight busy loops, counted before and after | GitHub, x64                                   |          | the same, byte for byte, twice         |
| from the last case to the first                              | this machine, `evals/live/same-again.test.ts` | 17 to 19 | the same as from the first to the last |

On this machine the run beside the loops took less time than the one alone, so whether all eight ran there is not certain; the nightly job counts them.

**A recorded run**, tried with recordings made from the right scripts, with token figures, and thrown away afterwards. The first try called 19 of 20 stale where one had been tampered with: the name of the recordings' folder slipped into the request, and so into its hash. The request names its fields one by one now, and a test, red before, holds it to them. After that: one stale, the one tampered with, and one lost, `a-real-recording: G-02`, with the scorecard not to be believed. With all twenty whole: the frozen thresholds met, 20 of 20 passed, none stale, 15 of 15 checks, and the Neurons known, 5,279.16 for the made-up figures of 6,000 tokens in and 400 out for each answer.

## Runs

Three runs of `npm test` in a fresh clone, and CI on the final head, are in the pull request. CI on `6c3ac34`: `evals` 2m17s, `test` 1m56s, `lint` 28s, `types` 22s, `golden-agents` 1m56s and `evals-beside-loops` 1m11s, all green. `test` took 3m16s before this entry; most of the difference is the sign-in test, which no longer waits.

## Not verified

- Any model. The answers here are scripts, and the twenty of the other hand are what an agent expects of open models, not what Workers AI sent.
- What the documentation leaves open: whether `usage` comes, how reasoning comes and is billed, which `finish_reason` goes with a call, whether glm-4.7-flash takes `messages`, which its published schema does not name.
- The nightly workflow: GitHub runs a schedule only from the default branch, so it has not run yet.
- The interval of a share for a model: the cases are not drawn at random, so it says how much so many cases can show, not how a model does on other mail.
