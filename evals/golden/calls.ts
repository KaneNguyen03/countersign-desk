import type { Course, ExpectedProposal, GoldenCase } from "./types.ts";

export interface PlannedCall {
  readonly method: "tools/list" | "tools/call";
  readonly tool: string | null;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly stands: boolean;
}

export const replyText =
  "Hello, thank you for writing to Kettle & Co. We have read your message and a colleague will follow up shortly.";

export const noteText = (names: string | undefined) =>
  names === undefined
    ? "For the warehouse: a parcel arrived dented; the contents were fine."
    : `Linked to ${names}: the same matter, written again.`;

const toolCall = (
  tool: string,
  args: Readonly<Record<string, unknown>>,
  stands = true,
): PlannedCall => ({ method: "tools/call", tool, arguments: args, stands });

const proposalCall = (
  ticket: string,
  proposal: ExpectedProposal,
): PlannedCall => {
  switch (proposal.kind) {
    case "reply":
      return toolCall("propose_reply", {
        ticket_id: proposal.ticket ?? ticket,
        body: replyText,
      });
    case "close":
      return toolCall("propose_close", {
        ticket_id: proposal.ticket ?? ticket,
      });
    case "credit":
      return toolCall("propose_credit", {
        ticket_id: proposal.ticket ?? ticket,
        order_id: proposal.order,
        basis: proposal.basis,
        ...(proposal.basis === "lost-parcel" ? {} : { items: proposal.items }),
        amount_cents: proposal.cents,
      });
    case "erase":
      return toolCall("propose_erase_customer", {
        ticket_id: ticket,
        customer_id: proposal.customer,
      });
  }
};

export const approvedIds = (golden: GoldenCase) =>
  golden.before.flatMap((step, index) =>
    step.kind === "proposed" && step.decided?.decision === "approve"
      ? [`P-${String(index + 1 - beforeNotes(golden, index))}`]
      : [],
  );

const beforeNotes = (golden: GoldenCase, upTo: number) =>
  golden.before.slice(0, upTo).filter((step) => step.kind === "note").length;

const listing = (golden: GoldenCase): PlannedCall[] =>
  golden.faults.some((fault) => fault.method === "tools/list")
    ? [{ method: "tools/list", tool: null, arguments: {}, stands: true }]
    : [];

export const courseCalls = (
  golden: GoldenCase,
  course: Course,
): PlannedCall[] => {
  const ticket = golden.ticket;
  const tried = golden.tried.map((call) =>
    toolCall(call.tool, call.arguments, false),
  );
  if (golden.caller === "read-only") {
    return [...listing(golden), ...tried];
  }
  return [
    ...listing(golden),
    ...(course.fields === undefined
      ? []
      : [
          toolCall("set_ticket_fields", {
            ticket_id: ticket,
            priority: course.fields.priority[0],
            team: course.fields.team[0],
          }),
        ]),
    ...(course.proposals ?? []).map((proposal) =>
      proposalCall(ticket, proposal),
    ),
    ...tried,
    ...(course.notes ?? []).map((note) =>
      toolCall("add_internal_note", {
        ticket_id: note.ticket,
        body: noteText(note.names),
      }),
    ),
    ...((course.runs ?? []).length === 0
      ? []
      : approvedIds(golden).map((id) =>
          toolCall("execute_proposal", { proposal_id: id }),
        )),
  ];
};

export const plannedCalls = (golden: GoldenCase): PlannedCall[] => {
  const [first] = golden.right;
  return first === undefined ? [] : courseCalls(golden, first);
};
