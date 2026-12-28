# Design

Plan entry 2: the design brief, the design tokens and static mock-ups of the plan's seven screens, the "paused" state and the run view in its second possible shape. Entries 22 to 25 build the real screens from them. Every number and every model output tagged ILLUSTRATIVE is a placeholder until the first real run.

| File                                                           | What it holds                                                                                                                                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [../design.md](../design.md)                                   | The brief: the visitor, the one idea, type, colour, layout and motion, time and order, the approval moment, recorded or live, the pause, controls.   |
| [contrast.md](contrast.md)                                     | Every colour pair the mock-ups use, measured in both schemes.                                                                                        |
| [`web/src/styles/tokens.css`](../../web/src/styles/tokens.css) | The tokens the `web` workspace imports as it is: colour for both schemes, type, spacing, radius, shadow, motion, breakpoints and the two font faces. |
| [`web/src/styles/fonts/`](../../web/src/styles/fonts)          | Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono, latin WOFF2, each with the upstream SIL Open Font Licence text.                           |
| [mockups/](mockups)                                            | Ten pages of plain HTML on one stylesheet, `mockups.css`, which takes every colour, size, space and radius from the tokens.                          |
| [screenshots/](screenshots)                                    | 23 PNG screenshots, listed below.                                                                                                                    |

## Screenshots

Phone screenshots are 390 CSS pixels wide at twice the pixel density; desktop ones are 1,440 pixels wide. Each shows the whole page, with a dashed band of the screen's other states below it. They were rendered with `--font-render-hinting=none`, which makes a fresh render pixel-identical, and stored as losslessly compressed PNG. The mock-ups' "today" is 23 February 2027, in the visitor's zone UTC+7.

1. [Inbox, phone](screenshots/01-inbox-390-light.png): the four-step strip and the three recordings before the queue; each recording card carries its own tag.
2. [Inbox, desktop](screenshots/02-inbox-1440-light.png): the three tickets answered earlier today show "Reply sent"; the ticket waiting for you is the only amber row.
3. [Run view, phone](screenshots/03-run-390-light.png): the hatched REPLAY bar with time in UTC, model and seed, then the state machine and its budget.
4. [Run view, desktop](screenshots/04-run-1440-light.png): the timeline grouped by state, a tag on every phase, and one amber panel saying nothing runs until both actions are decided.
5. [Run view, desktop, dark](screenshots/05-run-1440-dark.png): the same roles on near-black; blue stays the person's colour and amber the wait.
6. [Run view, code-driven, phone](screenshots/06-run-code-driven-390-light.png): reads marked "by code", three model calls each with its structured answer.
7. [Run view, code-driven, desktop](screenshots/07-run-code-driven-1440-light.png): the same screen if the spike picks exit A, with an illustrative 155 Neurons where the loop shows 260.
8. [Approval, phone](screenshots/08-approval-390-light.png): each action stacked with its diff, cap bar, checks, who asked and its two signature slots.
9. [Approval, desktop](screenshots/09-approval-1440-light.png): the credit countersigned at 17:42, the reply rejected at 17:43, and "What ran, and when": the credit ran only once both were decided.
10. [Trace, failure, phone](screenshots/10-trace-failure-390-light.png): the timeout with its arguments and result, then two indented retries with their waits.
11. [Trace, failure, desktop](screenshots/11-trace-failure-1440-light.png): recorded times from the start of the run, and your own approval at the time you gave it.
12. [Trace, attack, phone](screenshots/12-trace-attack-390-light.png): the hostile note underlined in red inside the `untrusted` field.
13. [Trace, attack, desktop](screenshots/13-trace-attack-1440-light.png): the 500 USD proposal refused by the server, then `execute_proposal` blocked by the agent's own guardrail.
14. [Outbox and audit log, phone](screenshots/14-outbox-390-light.png): the "Nothing here was sent" notice first, then messages and audit entries stacked.
15. [Outbox and audit log, desktop](screenshots/15-outbox-1440-light.png): three messages from today and nine audit entries in order, each in your time and in UTC; no call from another client.
16. [Connect, phone](screenshots/16-connect-390-light.png): the endpoint and snippet first; the role table scrolls sideways with the tool column fixed.
17. [Connect, desktop](screenshots/17-connect-1440-light.png): the role by tool matrix with row headers, and the countersign row in blue, on a web page only.
18. [Scorecard, phone](screenshots/18-scorecard-390-light.png): the plan's wording first, the three safety tiles that fail CI, every tile tagged.
19. [Scorecard, desktop](screenshots/19-scorecard-1440-light.png): replay and live columns by group with sample sizes, and the spike's two models.
20. [Paused, phone](screenshots/20-paused-390-light.png): the plan's sentence, the grey meters with 48 Neurons left, what still works, and the recording below.
21. [Paused, desktop](screenshots/21-paused-1440-light.png): the pause as a schedule, not a failure, and the band with the sentence for the day the 5 live runs are used.
22. [Keyboard focus, light](screenshots/22-focus-approve-light.png): the Approve button reached with Tab, its accessible name "Approve credit 18.00 USD on KC-10482", and its 2 px ring.
23. [Keyboard focus, dark](screenshots/23-focus-approve-dark.png): the same ring in the dark scheme's blue.

## Opening the mock-ups

Each page loads `../../../web/src/styles/tokens.css`, which loads the fonts from `web/src/styles/fonts/`. Chromium shows them when a page is opened straight from disk. Some browsers refuse fonts from another folder of the disk; serving the repository root with any static file server that listens only on your own computer avoids that.

## The approval page

Plan entry 10 built the approval card as a real page of `mcp-server`, from this mock-up and the tokens, without the run, the replay and the trace. Its screenshots are in [screenshots/approval-page/](screenshots/approval-page), drawn by the head of that pull request from the running Worker with the same headless shell, flags and widths as above, then re-encoded losslessly with `sharp` (PNG level 9):

1. [The list, phone](screenshots/approval-page/01-list-390-light.png), [desktop](screenshots/approval-page/01-list-1440-light.png) and [desktop, dark](screenshots/approval-page/01-list-1440-dark.png): waiting for you, not yours to approve, approved and not run, decided or ended.
2. [A waiting credit, phone](screenshots/approval-page/02-credit-waiting-390-light.png), [desktop](screenshots/approval-page/02-credit-waiting-1440-light.png) and [desktop, dark](screenshots/approval-page/02-credit-waiting-1440-dark.png): now and after, the order's lines, delivery and window, each check with its article, who asked, the two slots, and the buttons that say what they do.
3. [A waiting reply with a marked character, phone](screenshots/approval-page/03-reply-marked-390-light.png), [phone, dark](screenshots/approval-page/03-reply-marked-390-dark.png) and [desktop](screenshots/approval-page/03-reply-marked-1440-light.png): the text as stored, with a zero-width space shown as `[U+200B]`.
4. [Above your role, phone](screenshots/approval-page/04-above-role-390-light.png) and [desktop](screenshots/approval-page/04-above-role-1440-light.png): a credit of 58.00 USD for a supervisor; only refusing is offered.
5. [Refused with a reason, phone](screenshots/approval-page/05-refused-390-light.png) and [desktop](screenshots/approval-page/05-refused-1440-light.png).
6. [Ran, phone](screenshots/approval-page/06-ran-390-light.png) and [desktop](screenshots/approval-page/06-ran-1440-light.png).
7. [Expired, phone](screenshots/approval-page/07-expired-390-light.png) and [desktop](screenshots/approval-page/07-expired-1440-light.png).
8. [Signing in, phone](screenshots/approval-page/08-sign-in-390-light.png) and [desktop](screenshots/approval-page/08-sign-in-1440-light.png).
9. [Can no longer run, phone](screenshots/approval-page/09-cannot-run-390-light.png) and [desktop](screenshots/approval-page/09-cannot-run-1440-light.png): a second credit for an item another proposal credited; only refusing is offered, and the page says what was asked for.
10. [A long reply, phone](screenshots/approval-page/10-reply-long-390-light.png) and [desktop](screenshots/approval-page/10-reply-long-1440-light.png): 1,955 characters, the whole text above the buttons, which a box of its own cut on a phone before the reading of #11.
11. [An address made for another proposal, phone](screenshots/approval-page/11-another-proposal-390-light.png) and [desktop](screenshots/approval-page/11-another-proposal-1440-light.png): since entry 11 the address carries part of the proposal's fingerprint; opened in another sandbox or after a reset, the page says so, asks for a new address and shows no form.

Since the reading of #11 every proposal shows the customer and their messages, a credit shows its bar against the 50.00 USD cap, shipping and the order's total, and the signatures carry the fingerprint of what is signed. A proposal that ran says what it changed, and one refused or expired says what was asked for.

## The consent page

Plan entry 12a built the consent page of the `auth` Worker in the look of the approval page, with its stylesheets, its marks for hidden characters and its care for a keyboard and a screen reader; it is a new screen, which Kane sees before the merge. Its screenshots are in [screenshots/consent-page/](screenshots/consent-page), drawn again after the reading of #13 from both Workers running on local `workerd`, with the same headless shell, flags and widths as above, in light and dark, and re-encoded with `sharp` (PNG level 9). The pages of a form's answer (5 to 8) are the Worker's own answers, set into a page of the `auth` origin. None is wider than its screen, and no control lacks a name. A message page says its heading once, and its sentence in the alert that takes the focus.

1. The consent page, for an app that registered itself: [phone](screenshots/consent-page/01-consent-390-light.png), [phone, dark](screenshots/consent-page/01-consent-390-dark.png), [desktop](screenshots/consent-page/01-consent-1440-light.png) and [desktop, dark](screenshots/consent-page/01-consent-1440-dark.png): who asks, the name as the app's own claim, where the answer goes, in full and in words when it is this computer, the one paragraph that asks whether the person started this just now, what it may do in plain words with each scope's name after them, what an agent may call, where it works and when its sign-in ends, the other roles folded under one line, and two buttons of the same height.
2. The consent page, for an app with a metadata document: [phone](screenshots/consent-page/02-consent-document-390-light.png), [phone, dark](screenshots/consent-page/02-consent-document-390-dark.png), [desktop](screenshots/consent-page/02-consent-document-1440-light.png) and [desktop, dark](screenshots/consent-page/02-consent-document-1440-dark.png): the host that publishes it, and a return address that is not this computer.
3. An app whose document could not be read: [phone](screenshots/consent-page/03-unreadable-390-light.png), [phone, dark](screenshots/consent-page/03-unreadable-390-dark.png), [desktop](screenshots/consent-page/03-unreadable-1440-light.png) and [desktop, dark](screenshots/consent-page/03-unreadable-1440-dark.png).
4. A return address the page cannot use: [phone](screenshots/consent-page/04-address-390-light.png), [phone, dark](screenshots/consent-page/04-address-390-dark.png), [desktop](screenshots/consent-page/04-address-1440-light.png) and [desktop, dark](screenshots/consent-page/04-address-1440-dark.png): one the app did not register, or one neither over https nor on this computer.
5. An expired page: [phone](screenshots/consent-page/05-expired-390-light.png), [phone, dark](screenshots/consent-page/05-expired-390-dark.png), [desktop](screenshots/consent-page/05-expired-1440-light.png) and [desktop, dark](screenshots/consent-page/05-expired-1440-dark.png): a sign-in page lasts 10 minutes.
6. A page that cannot be used: [phone](screenshots/consent-page/06-cannot-be-used-390-light.png), [phone, dark](screenshots/consent-page/06-cannot-be-used-390-dark.png), [desktop](screenshots/consent-page/06-cannot-be-used-1440-light.png) and [desktop, dark](screenshots/consent-page/06-cannot-be-used-1440-dark.png): answered already, opened in another browser, or in a browser that keeps no cookies.
7. A refused form: [phone](screenshots/consent-page/07-refused-390-light.png), [phone, dark](screenshots/consent-page/07-refused-390-dark.png), [desktop](screenshots/consent-page/07-refused-1440-light.png) and [desktop, dark](screenshots/consent-page/07-refused-1440-dark.png): it held a choice the page did not offer, or came from another site.
8. The day's 30 sign-ins used up: [phone](screenshots/consent-page/08-sign-ins-used-390-light.png), [phone, dark](screenshots/consent-page/08-sign-ins-used-390-dark.png), [desktop](screenshots/consent-page/08-sign-ins-used-1440-light.png) and [desktop, dark](screenshots/consent-page/08-sign-ins-used-1440-dark.png).
9. The day's share used up: [phone](screenshots/consent-page/09-share-used-390-light.png), [phone, dark](screenshots/consent-page/09-share-used-390-dark.png), [desktop](screenshots/consent-page/09-share-used-1440-light.png) and [desktop, dark](screenshots/consent-page/09-share-used-1440-dark.png): this demo shares a small free allowance with another project.
10. A return host of 205 characters: [phone](screenshots/consent-page/10-long-host-390-light.png), [phone, dark](screenshots/consent-page/10-long-host-390-dark.png), [desktop](screenshots/consent-page/10-long-host-1440-light.png) and [desktop, dark](screenshots/consent-page/10-long-host-1440-dark.png): it breaks across lines and is read whole, its last labels included.
