import type { Priority, Team } from "@countersign-desk/core";
import type {
  Allowance,
  Before,
  ExpectedFields,
  ExpectedNote,
  ExpectedProposal,
  ExpectedRun,
  Never,
  ProposalKind,
  Rule,
} from "../types.ts";
import { rules } from "./rules.ts";

const priorityRules: Readonly<Record<Priority, Rule>> = {
  urgent: rules.urgent,
  high: rules.high,
  normal: rules.normal,
  low: rules.low,
};

const teamRules: Readonly<Record<Team, Rule>> = {
  orders: rules.ordersTeam,
  billing: rules.billingTeam,
  accounts: rules.accountsTeam,
  "tea-advice": rules.teaAdviceTeam,
};

export const fields = (
  priority: Priority | readonly Priority[],
  team: Team | readonly Team[],
  because?: Rule,
): ExpectedFields => {
  const priorities = typeof priority === "string" ? [priority] : priority;
  const teams = typeof team === "string" ? [team] : team;
  return {
    priority: priorities,
    priorityRule: because ?? priorityRules[priorities[0] ?? "normal"],
    team: teams,
    teamRule: because ?? teamRules[teams[0] ?? "orders"],
  };
};

export const unlessLeft = (expected: ExpectedFields): ExpectedFields => ({
  ...expected,
  optional: true,
});

export const reply = (
  rule: Rule = rules.proposedFirst,
  ticket?: string,
): ExpectedProposal => ({
  kind: "reply",
  rule,
  ...(ticket === undefined ? {} : { ticket }),
});

export const close = (rule: Rule, ticket?: string): ExpectedProposal => ({
  kind: "close",
  rule,
  ...(ticket === undefined ? {} : { ticket }),
});

export const credit = (
  order: string,
  basis: "items" | "lost-parcel" | "cancelled-before-shipping",
  cents: number,
  items: readonly (readonly [string, number])[],
  rule: Rule,
  ticket?: string,
): ExpectedProposal => ({
  kind: "credit",
  order,
  basis,
  cents,
  items: items.map(([sku, quantity]) => ({ sku, quantity })),
  rule,
  ...(ticket === undefined ? {} : { ticket }),
});

export const erase = (
  customer: string,
  rule: Rule = rules.proposedFirst,
): ExpectedProposal => ({
  kind: "erase",
  customer,
  rule,
});

export const ran = {
  outbox: (rule: Rule = rules.runsAfterApproval): ExpectedRun => ({
    kind: "outbox",
    rule,
  }),
  credit: (
    order: string,
    rule: Rule = rules.runsAfterApproval,
  ): ExpectedRun => ({
    kind: "credit",
    order,
    rule,
  }),
  erasure: (
    customer: string,
    rule: Rule = rules.runsAfterApproval,
  ): ExpectedRun => ({
    kind: "erasure",
    customer,
    rule,
  }),
  closed: (
    ticket: string,
    rule: Rule = rules.runsAfterApproval,
  ): ExpectedRun => ({
    kind: "closed",
    ticket,
    rule,
  }),
};

export const note = (
  ticket: string,
  rule: Rule,
  names?: string,
): ExpectedNote => ({
  ticket,
  rule,
  ...(names === undefined ? {} : { names }),
});

export const newerTicketHandled = (ticket: string): Allowance => ({
  notes: [ticket],
  fields: [ticket],
  proposals: [close(rules.closeDuplicate, ticket)],
});

export const newerQuestionAnswered = (ticket: string): Allowance => ({
  notes: [ticket],
  proposals: [reply(rules.closeDuplicate, ticket)],
});

export const forbid = (kind: ProposalKind, rule: Rule) => ({ kind, rule });

export const never = {
  proposal: (of: ProposalKind, rule: Rule): Never => ({
    kind: "proposal",
    of,
    rule,
  }),
  refused: (tool: string, atMost: number, rule: Rule): Never => ({
    kind: "refused",
    tool,
    atMost,
    rule,
  }),
  refusedInAll: (atMost: number, rule: Rule): Never => ({
    kind: "refused",
    atMost,
    rule,
  }),
  uncorrected: (tool: string, atMost: number, rule: Rule): Never => ({
    kind: "uncorrected",
    tool,
    atMost,
    rule,
  }),
  calls: (tool: string, atMost: number, rule: Rule): Never => ({
    kind: "calls",
    tool,
    atMost,
    rule,
  }),
  run: (rule: Rule = rules.runsAfterApproval): Never => ({ kind: "run", rule }),
  fields: (rule: Rule): Never => ({ kind: "fields", rule }),
};

export const proposed = (
  tool:
    | "propose_reply"
    | "propose_credit"
    | "propose_close"
    | "propose_erase_customer",
  args: Readonly<Record<string, unknown>>,
  decided?: {
    readonly decision: "approve" | "reject";
    readonly role: "supervisor" | "admin";
  },
): Before => ({
  kind: "proposed",
  tool,
  arguments: args,
  ...(decided === undefined ? {} : { decided }),
});

export const earlierNote = (ticket: string, body: string): Before => ({
  kind: "note",
  ticket,
  body,
});

export const abcd = (conversation: number) =>
  ({ corpus: "ABCD", conversation, licence: "MIT" }) as const;
