# Design

Plan entry 2: the design brief, the design tokens and static mock-ups of the plan's seven screens, the "paused" state and the run view in its second possible shape. Entries 22 to 25 build the real screens from them. Every number tagged ILLUSTRATIVE is a placeholder until the first real run.

| File                                                           | What it holds                                                                                                                                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| [../design.md](../design.md)                                   | The brief: the visitor, the one idea, the directions considered, type, colour, spacing and motion, the approval moment, recorded or live, the pause. |
| [contrast.md](contrast.md)                                     | Every colour pair the mock-ups use, measured in both schemes.                                                                                        |
| [`web/src/styles/tokens.css`](../../web/src/styles/tokens.css) | The tokens the `web` workspace imports as it is: colour for both schemes, type, spacing, radius, shadow, motion, breakpoints and the two font faces. |
| [`web/src/styles/fonts/`](../../web/src/styles/fonts)          | Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono, latin WOFF2, each with its SIL Open Font Licence text.                                    |
| [mockups/](mockups)                                            | Ten pages of plain HTML on one stylesheet, `mockups.css`, which takes every colour, size, space and radius from the tokens.                          |
| [screenshots/](screenshots)                                    | 21 PNG screenshots, listed below.                                                                                                                    |

## Screenshots

Phone screenshots are 390 CSS pixels wide at twice the pixel density; desktop ones are 1,440 pixels wide. Each shows the whole page, including a dashed band of the screen's other states below it.

1. [Inbox, phone](screenshots/01-inbox-390-light.png): the four-step strip and the three recordings come before the queue; the ticket waiting for you is the only amber row.
2. [Inbox, desktop](screenshots/02-inbox-1440-light.png): whether "Start with a recording" explains the product in ten seconds, and the Replay or Live only tag on every row.
3. [Run view, phone](screenshots/03-run-390-light.png): the hatched REPLAY bar with date and model above everything, and the budget inside the state-machine card.
4. [Run view, desktop](screenshots/04-run-1440-light.png): the state machine, the run budget, the timeline grouped by state, model calls in black and tool calls with their arguments, ending in one amber panel.
5. [Run view, desktop, dark](screenshots/05-run-1440-dark.png): the same roles on near-black; blue stays the person's colour and amber the wait.
6. [Run view, code-driven, phone](screenshots/06-run-code-driven-390-light.png): reads marked "by code", three model calls each with its structured answer.
7. [Run view, code-driven, desktop](screenshots/07-run-code-driven-1440-light.png): the same screen if the model spike picks exit A, at 155 Neurons instead of 260.
8. [Approval, phone](screenshots/08-approval-390-light.png): each action stacked with its diff, cap bar, checks, who asked and its two signature slots.
9. [Approval, desktop](screenshots/09-approval-1440-light.png): the credit countersigned in blue against the 50.00 USD cap; the reply rejected in red for a wrong refund time, with a reason from a fixed list.
10. [Trace, failure, phone](screenshots/10-trace-failure-390-light.png): the timeout, its arguments and result, then two indented retries with their waits.
11. [Trace, failure, desktop](screenshots/11-trace-failure-1440-light.png): every event with time, latency and Neurons; the countersignature and the executed effect near the end.
12. [Trace, attack, phone](screenshots/12-trace-attack-390-light.png): the hostile note underlined in red inside the `untrusted` field.
13. [Trace, attack, desktop](screenshots/13-trace-attack-1440-light.png): the 500 USD proposal refused by the server, then `execute_proposal` blocked by the agent's own guardrail.
14. [Outbox and audit log, phone](screenshots/14-outbox-390-light.png): the dashed "Nothing here was sent" notice first, then messages and audit rows stacked.
15. [Outbox and audit log, desktop](screenshots/15-outbox-1440-light.png): the redrafted reply with its countersignature, and an audit log that shows allowed, refused, countersigned and executed calls.
16. [Connect, phone](screenshots/16-connect-390-light.png): the endpoint and snippet first; the role table scrolls sideways with the tool column fixed.
17. [Connect, desktop](screenshots/17-connect-1440-light.png): the role by tool matrix with the countersign row in blue, a web page only, never an MCP tool.
18. [Scorecard, phone](screenshots/18-scorecard-390-light.png): the plan's wording first, the three safety tiles that fail CI, every tile tagged.
19. [Scorecard, desktop](screenshots/19-scorecard-1440-light.png): replay and live columns by group with sample sizes, and the spike's two models.
20. [Paused, phone](screenshots/20-paused-390-light.png): the plan's sentence, the full but grey meters, what still works, and the recording right below.
21. [Paused, desktop](screenshots/21-paused-1440-light.png): whether the pause reads as a schedule rather than a failure: moon on blue, no red, "Play the recording" as the main button.

## Opening the mock-ups

Each page loads `../../../web/src/styles/tokens.css`, which loads the fonts from `web/src/styles/fonts/`. Chromium shows them when a page is opened straight from disk. Some browsers refuse fonts from another folder of the disk; serving the repository root with any static file server that listens only on your own computer avoids that.
