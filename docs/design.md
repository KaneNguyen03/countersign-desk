# Design brief

Plan entry 2: the look that entries 22 to 25 build. The mock-ups, screenshots and contrast table are indexed in [design/README.md](design/README.md); the tokens are [`web/src/styles/tokens.css`](../web/src/styles/tokens.css).

## Who visits and the first ten seconds

People who hire AI engineers, giving it seconds. In ten they must grasp that an agent works a pretend tea shop's tickets, that a person signs off each risky action, that what they watch is a recording unless it says Live, and that it runs on a small free allowance and shows the cost. The inbox opens on three recordings (happy path, failure, attack), so the first click plays one.

## The one idea: the countersignature, and where it stops

The name, taken literally. Every risky action is a line on a form with two slots: **Proposed by** the agent, and **Countersigned by** a person. The second slot is a dashed amber line while it waits, a solid blue line with a name once signed, a red line with the reason once refused. Blue is the person's ink: links, buttons, focus and countersignatures are blue, and the agent never is. The idea stops at a line and a name, shown on the approval card, the outbox message and the audit log. No script font, signature image, stamp, seal or paper texture.

## Directions considered

- **Mission control:** dark, dense telemetry, glowing status. Impressive for three seconds, then reads as a monitoring dashboard and buries the human decision.
- **Chat transcript:** the agent as chat bubbles. Familiar, but turns tool calls and approvals into prose, and looks like every AI demo.
- **Countersigned ledger (chosen):** a calm operations console. The run is a timeline grouped by state; each risky action is a small form that waits for a second signature.

## Type, colour, spacing, motion

**Type.** Atkinson Hyperlegible Next for text and Atkinson Hyperlegible Mono for tool calls, JSON and IDs: Braille Institute faces under the SIL Open Font Licence, latin subset, 34 KB and 18 KB, committed with their licences in `web/src/styles/fonts/` and served from our own origin. Look-alike characters differ (0 and O, 1, l and I; the zero is slashed), which matters where `KC-10482` and `18.00` must not be misread, and the open apertures give the humanist feel the plan asks for. Sizes run from 0.6875 to 2.25 rem; interface text is 0.9375 rem, messages and drafts 1 rem; numbers are tabular.

**Colour.** A warm off-white canvas, near-black in dark mode. Colour means state and nothing else: amber waits for a person, green ran or passed, red was refused, blue is a person. The agent is graphite. Every text pair is at least 4.5:1 and every mark at least 3:1 in both schemes; the lowest text pair is 5.62:1 ([contrast.md](design/contrast.md)). The tokens follow `prefers-color-scheme`; `data-theme` on the root overrides it.

**Spacing and layout.** A 4 px base in rem. Radii from 3 px (tags) to 14 px (approval cards). Phone first; breakpoints at 40, 64 and 90 rem; desktop adds a 15 rem sidebar and a 21 rem aside. Media queries repeat the breakpoints, as CSS cannot read a custom property there.

**Motion.** 80 to 400 ms on three curves. Motion only confirms: a replayed step slides in, a countersignature line draws from left to right, a meter fills. Nothing loops, and every duration is 0 under `prefers-reduced-motion`.

## The approval moment

Each action is a card, decided on its own. It answers, in order: **what would change** (a Now and After table per record); **against which limit** (a bar from 0 to 70 USD with the 50.00 USD supervisor cap marked and the admin-only zone shaded, then one line per policy check with its article); **who asked** (the agent, its role and sandbox, the run step, its stated reason); then the two signature slots and Approve or Reject. Rejecting asks for a reason from a fixed list, so a replay can follow it and no visitor text reaches the model. An action above the supervisor cap shows "Admin only" and can still be rejected. A proposal whose arguments changed loses its countersignature. In the run view, amber marks only the wait: the current state, the badge and the panel that lead here.

## Recorded or live, at a glance

A replay has a hatched left edge, a REPLAY tag with a tape icon, "Recorded" with the date and time in UTC, the model ID and the seed, and the sentence "Nothing here is happening now". It sits on the run, approval and trace screens; hatching means a replay and nothing else. A live run has a solid frame, a filled dot and the plan's label "Live, model `<id>`, may differ from the recording". Shape and words tell them apart, not colour alone, and a replay's cost says replaying spends 0 Neurons.

## Neurons and the pause

Two meters that never mix: the **run budget** (steps, model calls and Neurons against the run's caps) in the run's status card, and the **day's live allowance** (live runs out of 5, Neurons out of 4,000) in the sidebar, or a chip on a phone. Both fill in graphite at any level: a full meter is a schedule, not a fault. The paused screen uses a moon on blue, the plan's sentence word for word with the reset time in the visitor's zone and in UTC, a list of what still works, and the recording of the same ticket right below; the primary button becomes "Play the recording". It uses no red and no amber.

## A readable trace

One row per event: time from the start, an icon for its kind, a plain title, arguments and result side by side in monospace, then latency and Neurons. State changes are thin divider rows; model calls have a black icon and their tokens; a failed call is red; a retry is indented under its call with its wait; a guardrail block in the agent has a red outline and a refusal by the server a red fill; a countersignature is blue, an executed effect green. Tool-result text that gives orders gets a red wavy underline. Filters by kind sit above, totals beside.

## States every screen needs

Loading, empty, error (the recordings still play), paused, scoring day, sandbox expired, above your cap, proposal changed, recording stale, no live score yet, sign-ins used up. Each mock-up shows its own in a dashed band below the screen.

## Numbers that do not exist yet

Every card or table that holds a number a later entry will measure carries a dashed ILLUSTRATIVE tag, besides the ribbon at the top, so a cropped screenshot still says so. The invented numbers still follow the plan's arithmetic (Neuron rates, caps, run counts, sample sizes); the [test log](qa/entry-02-design.md) shows the sums.

## Rejected

Tea illustrations or a mascot (the product is the desk, not the shop); "AI" sparkle icons; red or amber for the pause; a green Approve button (green means it already ran; approving is a person's act, so blue); tables squeezed onto a phone; fonts from a font host; a third typeface; a number without its marker.
