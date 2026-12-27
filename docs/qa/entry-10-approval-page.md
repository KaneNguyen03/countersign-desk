# Entry 10: the approval page

Plan entry 10 (`docs/plan.md`, section 7): the page on which a person reads what an agent proposed and signs or refuses it. It is served by `mcp-server` at `/approve`, `/approve/P-n`, `/sign-in` and `/sign-out`, with its session in the sandbox. Run on 27 December 2026 with Node 26.13.1.

No package was added. The session id, its hash and the form token use `crypto.getRandomValues`, `node:crypto`'s SHA-256 and HMAC-SHA-256, and `timingSafeEqual`.

## Read first

All read on 27 December 2026:

- Plan rules 6 and 7, "Approval over MCP", sections 5 and 6, and entries 10, 11, 12, 20 and 23.
- In `security.md`: self-approval, the page framed or forged, a real approval link that leaks, the approver's session, and the rows for markup and look-alike links. In `mcp.md`: entry 10.
- In `design.md`: "The approval moment", with `approval.html`, its screenshots and `tokens.css`, the look Kane approved.
- The MCP security best practices: no token passthrough, consent before a client acts, and session ids that are random, bound to the user and never used for authentication.
- OWASP's Cross-Site Request Forgery Prevention Cheat Sheet: a token bound to the session (HMAC of the session id), checking `Origin`, Fetch Metadata (`Sec-Fetch-Site`), `SameSite` as defence in depth, and login CSRF.
- OWASP's Session Management Cheat Sheet: a new id at sign-in, at least 64 bits of entropy, `Secure`, `HttpOnly` and `SameSite`, an absolute timeout, and ending the session on the server at sign-out.
- MDN on `SameSite` (`Lax` sends the cookie on a top-level `GET` from another site, never on its `POST`), the `__Host-` prefix (`Secure`, `Path=/`, no `Domain`), `frame-ancestors` and `X-Frame-Options`, `Referrer-Policy` and `Origin`. With `no-referrer`, a form's `POST` sends `Origin: null`, so the page uses `same-origin`.

## Decided by the brief, and built

Each decision is in [mcp.md](../mcp.md#the-approval-page).

1. The page lives in `mcp-server`. Its HTML is made on the server, with no script at all; the stylesheets and fonts come from this origin.
2. The session is a row in the sandbox: the SHA-256 of a 256-bit random id, the subject, the role, when it began and when it ends. The cookie is `__Host-`, `HttpOnly`, `Secure` and `SameSite=Lax`. A session ends 30 minutes after sign-in; sign-in always makes a new id; sign-out deletes the row; a reset ends it.
3. Who a person is comes from one `SignIn` interface, which entry 12 fills. Today it holds four test people, and it is open exactly when the test tokens are. One person may sign in as supervisor or admin and keeps one subject. Where sign-in is closed, the page says so and offers nothing.
4. The decision form carries the hash shown, the verdict and a token derived from the session id and bound to the proposal and the hash. The origin is checked, `recordDecision` is called once, and the answer is a redirect.
5. A refusal reason comes from a fixed list: wrong facts, off policy, tone, not needed now. It is stored, and `get_proposal` returns it as `refusal_reason`.
6. A bearer token is refused outright: no challenge, and none of `/mcp`'s CORS headers.
7. The `quota` object counts every request before the sandbox is touched: under the address without a session, and under the subject with one. Sign-ins have a per-address limit (20 a day) and a daily cap (`dailyCaps.sign_ins`, 300).
8. Times are UTC.

## The gates

| Command             | Exit | Result                                                                                                               |
| ------------------- | ---- | -------------------------------------------------------------------------------------------------------------------- |
| `npm run lint`      | 0    | Both ESLint passes clean; `All matched files use Prettier code style!`                                               |
| `npm run typecheck` | 0    | `Types at worker-configuration.d.ts are up to date.` twice; `tsc -b` clean                                           |
| `npm test`          | 0    | `Test Files 23 passed (23)`, `Tests 625 passed (625)` in 356 s; the conformance suite twice, `Baseline check passed` |
| `npm run build`     | 0    | `dist/index.html  0.41 kB`                                                                                           |

The pull request's "logs" comment holds the fresh-clone run (`npm ci`, lint, typecheck, test, build) and the three runs of `npm test` on the pushed head.

New tests: `mcp-server/src/approval.test.ts`, 22 tests on local `workerd`, through entry 9's fixture Worker with the page's assets and the `quota` object.

Tests changed for this entry:

- `proposals.test.ts`: a decision now needs a session of the page. It covers the ended, signed-out and made-up sessions, the roles that may not sign, and a reason that is required on a refusal and refused on an approval. The scan lets `approve.ts` call `recordDecision` and `openSession`. The demo's rows include a sign-in.
- `quota.test.ts`: 230 of the 285 visits are admitted, not 244, because a first call now reserves 35 rows.
- `writes.test.ts` and `sandbox.test.ts`: the first call writes 30 rows, not 27.

## The conformance suite

Unchanged baseline: both runs `Total: 99 passed, 70 failed`, `Baseline check passed`. The page's paths sit outside `/mcp`, and `conformance-baseline.yml` did not change.

## Each new test failing once

**Against the code before this entry.** `approval.test.ts` was copied onto an export of `3d25626`, sharing `node_modules`. It fails to load: `Cannot find module './approve.ts'`. With two stand-in files that export only the cookie's name and an empty sign-in, all 22 tests fail.

**Each defence switched off, one at a time.** A script outside the repository wrote each fault into `approve.ts`, `page.ts`, `store.ts` or `sandbox.ts`. Then the tests ran, and the file was restored and compared byte for byte. The first sixteen ran before the changed-proposal test was added (21 tests); that test's defence is entry 9's hash check.

| Defence switched off                                 | Test that fails                                                        | Message                                                                     |
| ---------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `frame-ancestors` and `X-Frame-Options`              | the header test over every path and state                              | `303: expected { …(6) } to deeply equal { …(6) }`                           |
| `Referrer-Policy: same-origin` (made `unsafe-url`)   | the header test                                                        | the same                                                                    |
| The refusal of an `Authorization` header             | `refuses a bearer token, …`                                            | `expected 303 to be 403`                                                    |
| The `Origin` check                                   | the forged-form test                                                   | `another site: expected [ 400, 403 ] to include 303`                        |
| The `Sec-Fetch-Site` check                           | the forged-form test                                                   | `cross-site: expected [ 400, 403 ] to include 303`                          |
| The decision token                                   | the forged-form test and `offers neither button on … own proposal …`   | `another session's token: expected [ 400, 403 ] to include 303`             |
| Sign-out deleting the row                            | `signs a person in with a new session, … signs them out for good`      | `expected 200 to be 303`                                                    |
| A new id at every sign-in (the old id kept)          | the same test                                                          | `expected 200 to be 303`                                                    |
| 30 minutes (made 24 hours)                           | `ends a session 30 minutes after sign-in, …`                           | `expected null to be '/sign-in?return=%2Fapprove%2FP-1&noti…'`              |
| A session past its end is no session                 | the same test, the bearer test, and `proposals.test.ts`'s session test | `promise resolved "{ done: { id: 'P-1', …(12) } }" instead of rejecting`    |
| The return path only to `/approve` or `/approve/P-n` | `returns after sign-in only to a proposal page of this site`           | `expected 'https://evil.example/approve' to be '/approve'`                  |
| Escaping the reply                                   | `shows a reply exactly as stored: …`                                   | `expected '<div class="draft-text" dir="ltr"><b>…' to contain '&lt;b&gt;…'` |
| Marking invisible characters                         | the same test                                                          | `… to contain '<span class="char-mark">[U+202E]</spa…'`                     |
| No buttons on one's own proposal                     | `offers neither button on … own proposal …`                            | `… to contain 'Your own proposal'`                                          |
| The `quota` object asked first                       | the sign-in flood and the failing-quota test                           | `expected 303 to be 429`, `expected 303 to be 503`                          |
| The cookie's subject is the session's                | `keeps a session to its sandbox: …`                                    | `…: expected 200 to be 303`                                                 |
| The cookie's flags                                   | `signs a person in …`                                                  | `… to match /…/; Secure; HttpOnly; SameSite=Lax; Max-Age=1800$`             |

The first version of `recordDecision` also read the session a second time, inside the decision's transaction. Switching that read off turned no test red: the first read runs in the same request, and only storage calls come between them, so the sandbox's input gate lets no other request in. It was removed, as entry 9 removed a check that only repeated another.

## What an attacker will try

All on the running Worker on local `workerd`, through `approval.test.ts`, unless the row says otherwise.

| Attack                                                                                                                           | Result                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frame the page                                                                                                                   | `frame-ancestors 'none'` and `X-Frame-Options: DENY` on 16 kinds of answer: pages, errors, redirects, refusals and assets                                                                                                             |
| A form from another site, with the cookie                                                                                        | 403, no redirect, nothing recorded; the proposal still waits                                                                                                                                                                          |
| The same without the cookie                                                                                                      | 403: the origin is checked before the session                                                                                                                                                                                         |
| No `Origin`; `Sec-Fetch-Site: cross-site` with the right `Origin`                                                                | 403 each                                                                                                                                                                                                                              |
| Another session's token, another proposal's token, another hash                                                                  | 403 each: the token is bound to the session, the proposal and the hash                                                                                                                                                                |
| The proposal changed in the table after it was shown                                                                             | "P-n is not what you were shown"; nothing recorded                                                                                                                                                                                    |
| A test token as bearer                                                                                                           | 403, plain text "takes no Authorization header", no `WWW-Authenticate`, no CORS header                                                                                                                                                |
| A test token as the cookie, and as a form field                                                                                  | no session (303 to sign-in), and 400 for an unknown field                                                                                                                                                                             |
| Session fixation                                                                                                                 | sign-in sets a new cookie; the planted one leads to sign-in                                                                                                                                                                           |
| A cookie stolen after sign-out, after 30 minutes, after a reset                                                                  | 303 to sign-in, with "ended", "ended" and "reset"; after 30 minutes the person comes back to the same proposal                                                                                                                        |
| A cookie for another sandbox or another subject, a made-up id                                                                    | no session                                                                                                                                                                                                                            |
| Two cookies; a cookie of 8 KB                                                                                                    | no session                                                                                                                                                                                                                            |
| Return to `https://evil.example/approve`, `//evil.example/approve`, `javascript:alert(1)`, `/approve/../mcp`, `/approve/P-1?x=1` | `/approve` each                                                                                                                                                                                                                       |
| Two people deciding at once                                                                                                      | one decision; the other reads "Somebody else decided P-n while you were reading it"                                                                                                                                                   |
| A double click, a reload, the back button                                                                                        | the same form sent again: "already decided", one row. A reload after the redirect is a `GET` and signs nothing. In the browser, going back after a refusal fetched the page again (`no-store`): "Refused", and no button but Sign out |
| A decision 10 seconds before the hour ends, and one 5 seconds after                                                              | the first approved; the second "expired", and the page says Expired                                                                                                                                                                   |
| The proposer (`test-agent`) signing in to approve                                                                                | "Your own proposal", no button; a forced form gets 403, and without the token check the sandbox refuses `self_approval`                                                                                                               |
| A role in the form                                                                                                               | 400                                                                                                                                                                                                                                   |
| An unknown reason, or none                                                                                                       | back to the form with "Choose a reason before you refuse"; nothing recorded                                                                                                                                                           |
| Approving above one's role                                                                                                       | only refusing is offered; a forced approval reads "Your role may not approve P-n"                                                                                                                                                     |
| The wrong method; `HEAD`; `OPTIONS`                                                                                              | 405 with `Allow`; 200 with headers and no body; 405 with `Allow: GET, HEAD, POST`                                                                                                                                                     |
| A body of 1 MB; a proposal id of 10 KB                                                                                           | 413; 404, without echoing the id                                                                                                                                                                                                      |
| A reply holding HTML, a link, and this page's own address                                                                        | shown as text: `&lt;b&gt;`, no `<a>`, the address as plain text                                                                                                                                                                       |
| An RLO that turns 02 into 20                                                                                                     | `[U+202E]` before `02`; the control itself is never sent                                                                                                                                                                              |
| 1,000 combining marks                                                                                                            | four kept, then "[996 more combining marks]"                                                                                                                                                                                          |
| A reply naming a customer erased after it was proposed                                                                           | "Cannot run as written", the text with `[erased]`, no approve button; a forced approval is refused                                                                                                                                    |
| A flood of sign-ins from one address                                                                                             | 20 a day, then 429 "signed in 20 times today from this address" with `Retry-After`                                                                                                                                                    |
| The `quota` object failing                                                                                                       | 503 "Try again shortly", `Retry-After: 30`; no sandbox touched                                                                                                                                                                        |
| Script anywhere                                                                                                                  | no `<script>`, no `on…=` attribute and no `style=` on any page                                                                                                                                                                        |

## Rows, measured

| Step                                                                   | Rows written |
| ---------------------------------------------------------------------- | ------------ |
| A sign-in: the session's row                                           | 1            |
| A sign-out, or the sandbox's deletion: the row deleted                 | 1            |
| A decision: the approval row and its audit row                         | 2            |
| The first call of a sandbox, schema 5 included, and the alarm          | 31 (was 28)  |
| The deletion after 24 hours of the demo's rows, the session's included | 22 (was 21)  |

A sign-in reserves 2 rows (`estimatedRows.session`). The first call reserves 35, not 32, because schema 5 made it write 3 more. The demo writes 75 rows in its sandbox against 77 reserved, and a test holds both. With the `quota` object's own 7 to 11 rows, a demo counts 84 to 88, so the 20,000-row share takes about 225 to 235 demos a day. The ledger test admits 230 of its 285 visits, where it admitted 244. The dearest day is now 2,183 calls one way and 1,733 the other ([store.md](../store.md#rows-and-requests-against-the-free-limits)).

## Screenshots

Nineteen screenshots in [docs/design/screenshots/approval-page/](../design/screenshots/approval-page), listed in [docs/design/README.md](../design/README.md#the-approval-page). A script outside the repository drew them from the running Worker on local `workerd`, with the fixture and its seed. It used entry 2's headless shell (`chrome-headless-shell` 1255) with the same flags and widths: 390 at scale 2 with mobile emulation, 1440 at scale 1, full height, `prefers-reduced-motion: reduce`. Then `sharp` from the lock re-encoded them losslessly (PNG level 9, no adaptive filter). Each page loaded both fonts (the sign-in page needs only one), and no element was wider than the screen. They were drawn after the last change to `page.ts` and `approval.css`.

## Accessibility

The tool was Chrome's own accessibility tree, read over the DevTools protocol (`Accessibility.getFullAXTree`) from the same headless shell. No axe is installed, and none was added. A keyboard-only run drove the same shell with key events alone.

- Every page has one `h1`, then `h2` sections and `h3` within them. Landmarks: `banner`, `main`, `contentinfo`, and `navigation` on a proposal's page. A skip link comes first.
- The reason and sign-in radios sit in named groups: "Why refuse? The agent reads this reason.", "Who is signing in?" and "Sign in as". No button, link or radio is without a name.
- After a decision, the notice takes focus, with the role `status`, or `alert` for a refusal by the server.
- Keyboard alone, at 390 pixels: Tab, Space, the arrow keys and Enter took a person from a proposal's link to sign-in, back to the same proposal, through approving a credit, and then through refusing a closure with a reason chosen by the arrow keys. Each stop showed a solid 2 px outline. After each decision the notice had focus. The order was: skip link, Sign out, Proposals, Approve, the reasons, Refuse.

What a person must still check: a read-through with a real screen reader (VoiceOver and NVDA), because the section headings are written in capitals by CSS and the tree gives them in capitals; 200 % zoom and text spacing; forced colours (Windows high contrast); and real phones.

## Size and start-up

| Measure                                                     | Before (`3d25626`)                              | After                                              |
| ----------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| `wrangler deploy --dry-run`, Total Upload                   | 1,687.07 KiB, gzip 295.88                       | 1,721.23 KiB, gzip 308.26                          |
| Static assets beside the Worker                             | none                                            | 6 files, 75 KB: 2 stylesheets, 2 fonts, 2 licences |
| `wrangler check startup`, active time, 6 runs taken in turn | 853.3, 2,432.6, 536.1, 942.0, 1,077.1, 523.3 ms | 251.0, 277.0, 752.5, 569.4, 1,094.1, 530.6 ms      |

The bundle grows by 34.2 KiB. The load average was 13 to 16 on two shared cores, and start-up cannot be told apart through that noise: the medians are about 898 and 550 ms. Cloudflare reports `startup_time_ms` at a deploy (entry 20).

## Departures from the brief and the plan

- **The page's stylesheet is `web/src/styles/approval.css`, beside `tokens.css`.** `wrangler.jsonc` serves that folder as the Worker's static assets, with `run_worker_first`, so every request still meets the Worker first. The Worker passes only the two stylesheets and two fonts, under `/approve/assets/`. The folder's two licence files are uploaded but never served.
- **`recordDecision` takes the session's hash, not an approver.** The approver is the session row, so no caller can name one.
- **A cookie's request is counted under the subject the cookie names**, before the sandbox says whether that session exists. A made-up cookie is refused, but it is counted under a subject an attacker chose. `security.md` records this as accepted. The site's request share still holds a flood.
- **The sign-in form has no token.** Login CSRF is stopped by the `Origin` and `Sec-Fetch-Site` checks alone, which every `POST` passes through.
- **A sign-in into a sandbox that has never been used creates its schema**, as any first call does: 32 rows, where the `quota` object reserves 2 for a sign-in. In the demo the agent's first call comes first and is reserved 35. Entry 12 lets real people sign in, so it should reserve a first call's rows for a sign-in into a new sandbox.
- **The page writes no audit row for a sign-in or a sign-out.** A decision writes one, with the person as principal.
- **Each view reads every proposal of the sandbox in one call.** A sandbox holds at most what one day of one agent proposes.
- **Section headings are in capitals by CSS**, as in the mock-up.
- **Times are UTC only**, as the brief says.
- **The first call reserves 35 rows, not 32**, which moves the ledger test from 244 to 230 visits and the dearest-day figures in `store.md`.

## Not verified

- **Nothing ran on Cloudflare.** The rows are the local runtime's, the start-up times are this loaded machine's, and the assets binding ran in `workerd`, not on the edge.
- **No real sign-in.** Entry 12 fills `SignIn`; today only the test people sign in.
- **A real screen reader, zoom, forced colours and phones** (see Accessibility).
