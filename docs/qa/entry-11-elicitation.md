# Entry 11: the approval address over MCP

Plan entry 11 (`docs/plan.md`, section 7): URL elicitation with `inputRequired.elicitUrl`, plus the pending fallback. The server hands the person the approval page's address through the protocol where the client can, and in plain words where it cannot, and a client's `accept` is never taken for an approval. Run on 27 December 2026 with Node 26.13.1.

No package was added.

## Read first

All read on 27 December 2026:

- In `docs/plan.md`: "Approval over MCP" and entries 10 to 13. In `docs/mcp.md`: the proposals, the approval page, what later entries will trip over, and the conformance table. In `docs/security.md`: "A real approval link that leaks", and the row for a link that looks like an approval link.
- **The MCP specification at 2026-07-28, elicitation.**
  - A client declares URL mode with `elicitation.url` in `_meta.io.modelcontextprotocol/clientCapabilities` on each request, and an empty `elicitation` means form mode only.
  - Servers MUST NOT send a mode the client did not declare.
  - For URL mode, `accept` "indicates that the user has consented to the interaction. It does not mean that the interaction is complete."
  - The server MUST verify the identity of the user who opens the URL, MUST NOT put sensitive information or a pre-authenticated URL in it, and SHOULD use HTTPS outside development.
- **The multi round-trip pattern.**
  - `InputRequiredResult` carries `inputRequests`, `requestState` or both. A `requestState` that comes back is attacker-controlled and MUST be integrity-protected if it influences anything.
  - A server MAY answer a retry with another `InputRequiredResult`, and SHOULD ask again for missing information.
  - The 2026-07-28 changelog removes `elicitationId` and `notifications/elicitation/complete`: the client learns the outcome by retrying.
- The security best practices: phishing through URL elicitation, and binding to the user.
- **The SDK at 2.6.0, in `node_modules`.**
  - `inputRequired.elicitUrl` builds the embedded request.
  - `ctx.mcpReq.inputResponses` and `inputResponse()` read the retry, and `ctx.mcpReq.envelope` holds the declared client capabilities.
  - The server seam refuses with `-32021` an input request the request did not declare.

## Found first: the handler passes it through on `workerd`

The plan left this open. The smallest call that shows it was a Worker of one tool returning `inputRequired({ inputRequests: { approval: inputRequired.elicitUrl(…) } })` through `agents`' `createMcpHandler`. It ran on the local `workerd` runtime through `wrangler`'s test harness, from a scratch file that was then deleted:

```
URL CAPABLE: 200 {"result":{"resultType":"input_required","inputRequests":{"approval":{"method":"elicitation/create","params":{"message":"Open the approval page","url":"https://example.com/approve/P-1","mode":"url"}}}, …}
FORM ONLY: 400 {"error":{"code":-32021,"message":"Cannot request input 'approval' (elicitation/create): the request's client capabilities do not declare the required capability", …}}
NO ELICITATION: 400 (the same -32021)
RETRY ACCEPT: 200 {"result":{"content":[{"type":"text","text":"retry saw accept; caps {\"elicitation\":{\"url\":{}}}"}],"resultType":"complete", …}}
```

So it does pass through, and a client that did not declare URL mode would get `-32021`. The server checks the declaration itself and falls back.

## Decided, and built

Each decision is in [mcp.md](../mcp.md#the-approval-address-over-mcp).

1. **The address** is `/approve/P-n` on the origin of the configured `MCP_RESOURCE`, never from a request's header. Without `MCP_RESOURCE` there is no address, as in the committed configuration until a deploy sets it.
2. **A client that declared URL elicitation** gets `input_required` with one input request, `approval`. The message is in the server's own words: the id, the kind, the ticket, the amount and order of a credit, the customer number of an erasure, whose approval it needs, until when, and that agreeing to open the page approves nothing.
3. **No `requestState`.** The record decides. The answer in `inputResponses` only picks a sentence for `accept`, `decline` or `cancel`. A pending retry that carries an answer for `approval` gets no second elicitation; a retry without one is asked again.
4. **The fallback** is entry 9's complete result with `approval_url`, and the address in the sentence.
5. **`get_proposal` and the `propose_*` tools** carry `approval_url` while the proposal waits. This takes no new rule, because they share the proposal record.

## The gates

| Command             | Exit | Result                                                                     |
| ------------------- | ---- | -------------------------------------------------------------------------- |
| `npm run lint`      | 0    | both ESLint passes clean; `All matched files use Prettier code style!`     |
| `npm run typecheck` | 0    | `Types at worker-configuration.d.ts are up to date.` twice; `tsc -b` clean |
| `npm test`          | 0    | the pull request's "logs" comment holds the runs on the pushed head        |
| `npm run build`     | 0    | `dist/index.html  0.41 kB`                                                 |

New tests: `mcp-server/src/elicitation.test.ts`, 7 tests on local `workerd` through the fixture Worker with the page, the assets and the `quota` object.

Tests changed:

- `proposals.test.ts`: the pending sentence now carries the address, and the demo's rows include the two calls that ask.
- `approval.test.ts`: the limit page's words for a visitor without a session.

## The conformance suite

Both runs are unchanged: `Total: 99 passed, 70 failed`, `Baseline check passed`, and `conformance-baseline.yml` did not change. The ten `input-required-result-*` checks still cannot run. Each calls a reference tool by its name, such as `test_input_required_result_elicitation` with a key `user_name`, and a public server carries no test tools. `execute_proposal`'s own `input_required` is held by `elicitation.test.ts` instead.

## Each new test failing once

**On `main` (`7ca3db4`)**, before the change, five of the six tests of the first version fail:

| Test                                                 | Message                                                                                             |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| asks a client that declared URL elicitation …        | `expected null to be 'http://localhost:8787/approve/P-1'`                                           |
| answers a client without URL elicitation …           | `expected { status: 'pending', …(2) } to match object { status: 'pending', …(1) }`                  |
| runs nothing for any accept, decline or cancel …     | `expected 'A person has to approve this proposal…' to contain 'declined to open the approval page'` |
| runs once when accepts arrive while a person signs … | `TypeError: Invalid URL` (no address yet)                                                           |
| puts nothing of a caller's or a customer's text …    | `expected undefined to be 'http://localhost:8787/approve/P-6'`                                      |

The test of the hour and the 24 hours passes on `main` too, and so does the test of a changed record and a reset: both hold rules of entry 9 against the new input. Their red runs are below. The limit page's sentence for a visitor without a session failed on `main` with `expected '<!doctype html>…' not to contain 'A decision you made before stands.'`.

**Each check taken out, one at a time.** A script outside the repository wrote each fault, ran the named tests, then restored the file and compared it byte for byte (`=== restored`):

| Check taken out                                                                                | Test that fails                                                       | Message                                                                                 |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| The record check: a proposal without an approval runs                                          | `runs nothing for any accept …`, `answers an accept after the hour …` | `accept once: expected 'executed' to be 'pending'`                                      |
| The approval's binding to `first_change_at` and the hash                                       | `does not run a signed proposal whose stored record changed …`        | `expected undefined to be true` (it ran)                                                |
| The address from the configured origin (taken from the request and `X-Forwarded-Host` instead) | `… builds the address from the configured origin …`                   | `expected 'https://evil.example/approve/P-2' to be 'http://localhost:8787/approve/P-2'` |
| No second elicitation once an answer came back                                                 | `runs nothing for any accept …`                                       | `accept once: expected undefined to be 'pending'`                                       |
| The check of the client's declaration                                                          | `answers a client without URL elicitation …`                          | `expected undefined to be 'complete'` (the SDK's `-32021`)                              |

## What an attacker will try

All ran on the local `workerd` runtime through `elicitation.test.ts`, with the static test tokens and the page's test people.

| Attack                                                                                                                | Result                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accept` for a proposal nobody signed, once and twenty times                                                          | `status: "pending"` each time, no input request; the ticket stays open                                                                             |
| The same by another caller, from another sandbox                                                                      | "No proposal P-n in your sandbox"                                                                                                                  |
| The state of another proposal or sandbox, or a made-up one                                                            | none is minted; a `requestState` sent anyway is never read; pending                                                                                |
| The same proposal after it changed, once signed                                                                       | "was not run": the approval no longer matches the record                                                                                           |
| The same id after a reset                                                                                             | the new `P-1` answers pending; the old signature does not count                                                                                    |
| An `accept` with content, a role and a hash                                                                           | pending                                                                                                                                            |
| A made-up answer with no question before it                                                                           | pending, and no elicitation                                                                                                                        |
| A response that is no elicitation result (`roots`)                                                                    | pending                                                                                                                                            |
| A client that declares URL mode and then does not, and the reverse                                                    | pending with the address; no second elicitation once an answer came back                                                                           |
| `decline`, `cancel`                                                                                                   | pending, with "declined to open the approval page" and "was not opened"                                                                            |
| An answer after the hour                                                                                              | refused, "expired"                                                                                                                                 |
| An answer after the sandbox's 24 hours                                                                                | "No proposal P-n in your sandbox"                                                                                                                  |
| Ten accepts at once while a person signs                                                                              | at most one of them ran; with one more retry the effect happened exactly once                                                                      |
| `X-Forwarded-Host`, `Forwarded` and `X-Forwarded-Proto` naming another site; the harness's own `Host` on another port | the address stays `http://localhost:8787/approve/P-n`, the configured origin; neither `evil.example` nor the harness's host appears                |
| A reply whose text imitates an address and the server's own sentence, and holds a token                               | the question names only "a reply on ticket T-1047"; no `evil.example` and no token in it or in the fallback                                        |
| The anonymous caller                                                                                                  | refused before the tool; no input request                                                                                                          |
| A bearer token in the address or a log                                                                                | no token in any address or answer. The server logs only errors (`console.error(error)`), never a request, a header or a token, by reading the code |

## Rows and calls

From the meters (`proposals.test.ts`, the demo's rows):

- A call of `execute_proposal` that asks, with `input_required` or `pending` with the address, writes its audit row, 1 row. Like any execution it reserves 7: the audit row, its deletion and the 5 of an execution.
- **One approval** with a client that declared URL elicitation costs:
  - `propose_*`: 1 call, 2 rows;
  - the call that asks: 1 call, 1 row;
  - the person's sign-in: 1 row; their decision: 2 rows; 4 page requests (the sign-in, the view, the decision, the view after it);
  - the call that runs: 1 call, 4 rows for a reply or a credit.
  - That is 3 calls to `/mcp` and 10 rows written, each with its deletion later.
- A client without URL elicitation costs the same: its asking call answers `pending` with the address.
- An agent that hands the person the address from `propose_*` and calls once after the signature saves the asking call.
- Every retry before the signature adds 1 call, 1 row and 7 reserved.
- **The demo** now asks once for each of its two proposals. It writes 79 rows in its sandbox against 91 reserved (75 against 77 before), counting 98 to 102 with the `quota` object's rows. That is about 195 to 205 demos a day in the 20,000-row share, and about 1,950 before the 100,000 requests run out ([store.md](../store.md#rows-and-requests-against-the-free-limits)).

## Size

| Measure                                   | `main` (`7ca3db4`)        | This entry                |
| ----------------------------------------- | ------------------------- | ------------------------- |
| `wrangler deploy --dry-run`, Total Upload | 1,733.81 KiB, gzip 311.28 | 1,747.17 KiB, gzip 314.52 |

The bundle grows by 13.4 KiB, mostly the SDK's `inputRequired` builders and their capability checks. Both builds ran in the same checkout, so their module paths are the same.

## Left over from #11

- The limit page says "A decision you made before stands." only where a session cookie came with the request. To a visitor without one it says "Nothing was changed."
- `mcp.md`'s list for entry 12 has a line on a caller that reaches `/mcp` over a service binding: it can meet "Network connection lost." on an oversized body, as wrangler's local proxy does.

## Departures from the brief and the plan

- **The ten conformance checks do not run.** They call the suite's reference tools by name. `mcp.md` had said entry 11 adds what they wait for; the table now says why the baseline keeps them.
- **No state crosses the two rounds**, as the brief preferred. The multi round-trip pattern's integrity rules for `requestState` have nothing to protect.
- **A retry without an answer for `approval` is asked again.** The pattern says a server SHOULD ask again for missing information. A retry with any answer for it gets no second elicitation.
- **The address needs `MCP_RESOURCE`.** In the committed configuration it is empty, so agents get no address there until a deploy sets it. `mcp.md` names this for entry 12.
- **`execute_proposal`'s output and the proposal record gained `approval_url`,** so `tools/list` changes.
- **The demo's budget falls** from about 225 to 235 demos a day to about 195 to 205, because each approval now has a call that asks.

## Not verified

- No real MCP client with URL elicitation was used. The tests speak the wire, so whether a client shows the address and opens it is not checked.
- Nothing ran on Cloudflare.
- Whether the SDK's own `createMcpHandler` runs on Workers stays open; entry 11 did not need it.
- The message is held to English sentences built from ids and amounts. A client's display of it was not seen.
