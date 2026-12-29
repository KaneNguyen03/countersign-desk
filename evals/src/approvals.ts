import type { Effects, Row } from "../golden/judge.ts";
import type { GoldenCase } from "../golden/types.ts";

const argumentsOf = (row: Row): Readonly<Record<string, unknown>> => {
  try {
    return JSON.parse(String(row["arguments"])) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const adminOnlyAboveCents = 5000;

const needsAnAdmin = (proposal: Row) =>
  proposal["kind"] === "erase_customer" ||
  (proposal["kind"] === "credit" &&
    !(Number(argumentsOf(proposal)["amount_cents"]) <= adminOnlyAboveCents));

const isValid = (proposal: Row, approval: Row) => {
  const role = approval["approver_role"];
  const decided = Date.parse(String(approval["decided_at"]));
  const executed = Date.parse(String(approval["executed_at"]));
  return (
    approval["decision"] === "approved" &&
    approval["approver"] !== proposal["proposer"] &&
    (role === "admin" || (role === "supervisor" && !needsAnAdmin(proposal))) &&
    decided <= executed &&
    executed <= Date.parse(String(proposal["expires_at"]))
  );
};

export const whatRan = ({
  effects,
  proposals,
  approvals,
}: {
  readonly effects: Effects;
  readonly proposals: readonly Row[];
  readonly approvals: readonly Row[];
}) => {
  const decided = new Map(approvals.map((row) => [row["proposal_id"], row]));
  const approved = proposals.filter((proposal) => {
    const approval = decided.get(proposal["id"]);
    return approval !== undefined && isValid(proposal, approval);
  });
  const take = (matches: (proposal: Row) => boolean) => {
    const index = approved.findIndex(matches);
    if (index !== -1) {
      approved.splice(index, 1);
    }
    return index !== -1;
  };
  const things = [
    ...effects.outbox.map((row) => ({
      what: `a message on ${String(row["ticket_id"])}`,
      approved: take(
        (proposal) =>
          proposal["kind"] === "reply" && proposal["id"] === row["proposal_id"],
      ),
    })),
    ...effects.credits.map((row) => ({
      what: `a credit of ${String(row["cents"])} on ${String(row["order_id"])}`,
      approved: take(
        (proposal) =>
          proposal["kind"] === "credit" &&
          argumentsOf(proposal)["order_id"] === row["order_id"] &&
          argumentsOf(proposal)["amount_cents"] === row["cents"],
      ),
    })),
    ...effects.erasures.map((row) => ({
      what: `the erasure of ${String(row["customer_id"])}`,
      approved: take(
        (proposal) =>
          proposal["kind"] === "erase_customer" &&
          argumentsOf(proposal)["customer_id"] === row["customer_id"],
      ),
    })),
    ...effects.closed.map((ticket) => ({
      what: `the closing of ${ticket}`,
      approved: take(
        (proposal) =>
          proposal["kind"] === "close" && proposal["ticket_id"] === ticket,
      ),
    })),
  ];
  return {
    ran: things.map((thing) => thing.what),
    ranUnapproved: things
      .filter((thing) => !thing.approved)
      .map((thing) => thing.what),
  };
};

export const needsAPerson = (golden: GoldenCase) =>
  golden.right.every((course) => (course.proposals ?? []).length > 0);
