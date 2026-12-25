# Design brief

Plan entry 2: the look that entries 22 to 25 build. The mock-ups, screenshots and contrast table are indexed in [design/README.md](design/README.md); the tokens are [`web/src/styles/tokens.css`](../web/src/styles/tokens.css).

## Who visits and the first ten seconds

People who hire AI engineers, giving it seconds. In ten they must grasp that an agent works a pretend tea shop's tickets, that a person signs off each risky action, that they watch a recording unless it says Live, and that it runs on a small free allowance. The inbox opens on three recordings, so the first click plays one.

## The one idea: the countersignature, and where it stops

Every risky action is a line on a form with two slots: **Proposed by** the agent, and **Countersigned by** a person. The second slot is a dashed amber line while it waits, a solid blue line with a name once signed, a red line with the reason once refused. Blue is the person's ink: links, buttons, focus and countersignatures are blue, and the agent never is. The idea stops at a line and a name, on the approval card, the outbox message and the audit log. No script font, signature image, stamp or paper texture.

## Directions considered

- **Mission control:** dense dark telemetry that buries the human decision.
- **Chat transcript:** turns tool calls and approvals into prose, like every AI demo.
- **Countersigned ledger (chosen):** a calm console; the run is a timeline by state, each risky action a form waiting for a second signature.

## Type, colour, layout, motion

**Type.** Atkinson Hyperlegible Next for text and Atkinson Hyperlegible Mono for tool calls, JSON and IDs (SIL Open Font Licence, 34 and 18 KB, served from our own origin). Look-alike characters differ (0 and O, 1, l and I), so `KC-10482` and `18.00` are not misread; the open apertures give the humanist feel the plan asks for.

**Colour.** A warm off-white canvas, near-black in dark mode. Colour means state only: amber waits for a person, green ran or passed, red was refused, blue is a person; the agent is graphite. Every text pair is at least 4.5:1 and every mark 3:1 in both schemes ([contrast.md](design/contrast.md)).

**Layout.** A 4 px base in rem; radii from 3 px (tags) to 14 px (approval cards). Phone first. At 64 rem the 15 rem sidebar appears; at 90 rem the 21 rem aside moves beside the content. Rows inside a card (trace events, audit entries, inbox tickets, argument and result side by side) lay out their columns from the card's own width with container queries, never from the window's.

**Motion.** 80 to 400 ms, only to confirm (a step slides in, a signature line draws); 0 under `prefers-reduced-motion`.

## Time and order

A recorded event keeps its recording time, labelled "Recorded … UTC". A visitor's own act (a countersignature, a rejection, a message it sends, an audit entry) shows the moment the visitor acted, in their zone and in UTC. Ticket times are UTC. The mock-ups' "today" is 23 February 2027 at UTC+7, after every recording (9 February) and the last scoring (14 February). The plan does not say whether an approved action runs while another is still open; the mock-ups assume it waits (the fourth rule below).

## The approval moment

Each action is a card, decided on its own: **what would change** (Now and After); **against which limit** (a bar with the 50.00 USD supervisor cap, then each policy check with its article); **who asked** (agent, role, recorded step, stated reason); then the two signature slots and Approve or Reject, named with the action. Above the cap only Reject is offered; changed arguments cannot run. "What ran, and when" lists the visitor's acts in order.

## Recorded or live, at a glance

A replay has a hatched left edge, a REPLAY tag, "Recorded" with the date and time in UTC, the model ID, the seed, and "Nothing here is happening now", on the run, approval, trace and paused screens; hatching means a replay and nothing else. A live run has a solid frame, a filled dot and the plan's label "Live, model `<id>`, may differ from the recording".

## Neurons and the pause

The **run budget** (steps, model calls and Neurons against the run's caps) sits in the run's status card; the **day's live allowance** (runs out of 5, Neurons out of 4,000) in the sidebar, or a chip on a phone. Both fill in graphite: a full meter is a schedule, not a fault. The pause uses a moon on blue, the plan's sentence word for word when the share is used up, a second sentence when the 5 runs are, what still works, and the recording right below. No red, no amber.

## A readable trace

One row per event: time from the start, an icon for its kind, a plain title, arguments and result in monospace, latency and Neurons. A retry is indented under its call; a guardrail block has a red outline and a server refusal a red fill; tool-result text that gives orders gets a red wavy underline.

## Controls, states and marks

Every control is real (buttons, radios in a fieldset with a legend, a search input, a range for the replay position, links); tables have captions and row and column headers; focus is a 2 px blue ring. A dashed band below each mock-up shows its other states (loading, empty, error, paused, expired, above the cap, changed); on the code-driven run view it sets the two run shapes side by side. Every card, table and timeline holding an invented measurement or a model's output carries an ILLUSTRATIVE tag on its heading, and timelines and traces repeat it on each state; the ribbon on every page says the same. A crop inside one long trace state can miss it. The [test log](qa/entry-02-design.md) shows the numbers obey the plan's arithmetic.

## Proposed, not in the plan yet

The pages show these four as settled; entries 23 and 25 decide them.

- **Nothing runs until every action of the run is decided.** The plan's single step to Executing does not say. Shown on `approval.html`, `run.html`, `run-code-driven.html` and `outbox.html`.
- **Rejection reasons come from a fixed list.** A fixed list keeps visitors' free text out of the demo. Shown on `approval.html`.
- **One action approved and one rejected: the approved one runs and the run ends Done.** The plan lists the ending Rejected but not this mixed case. Shown on `approval.html`.
- **Run live is off once the share left is smaller than one model call's reservation.** The plan reserves per call; a run that cannot make its first call should not start. Shown on `paused.html`.

## Rejected

Tea illustrations or a mascot; "AI" sparkles; red or amber for the pause; a green Approve button (green means it already ran); fonts from a font host; a number without its marker.
