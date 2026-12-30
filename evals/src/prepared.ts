import type { Dump, Row } from "../golden/judge.ts";
import type { GoldenCase } from "../golden/types.ts";
import { hashOf } from "./canonical.ts";

type Fields = Readonly<Record<string, unknown>>;

export interface Proposed {
  readonly kind: string;
  readonly ticket: unknown;
  readonly arguments: Fields;
}

export interface Prepared {
  readonly proposals: readonly Proposed[];
  readonly notes: readonly {
    readonly ticket: unknown;
    readonly text: string;
  }[];
  readonly decisions: readonly {
    readonly proposal: unknown;
    readonly decision: unknown;
    readonly role: unknown;
    readonly reason: unknown;
  }[];
}

export const kindProposedBy: Readonly<Record<string, string>> = {
  propose_reply: "reply",
  propose_credit: "credit",
  propose_close: "close",
  propose_erase_customer: "erase_customer",
};

export const fieldsOf = (value: unknown): Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : {};

const isLeftOut = (value: unknown) =>
  value === null || (Array.isArray(value) && value.length === 0);

const bySku = (items: unknown) =>
  Array.isArray(items)
    ? [...(items as readonly unknown[])].sort((a, b) =>
        String(fieldsOf(a)["sku"]) < String(fieldsOf(b)["sku"]) ? -1 : 1,
      )
    : items;

export const proposedBy = (tool: string, given: unknown): Proposed => ({
  kind: kindProposedBy[tool] ?? tool,
  ticket: fieldsOf(given)["ticket_id"],
  arguments: Object.fromEntries(
    Object.entries(fieldsOf(given))
      .filter(([key, value]) => key !== "ticket_id" && !isLeftOut(value))
      .map(([key, value]) => [key, key === "items" ? bySku(value) : value]),
  ),
});

const parsed = (text: unknown): unknown => {
  try {
    return JSON.parse(String(text)) as unknown;
  } catch {
    return null;
  }
};

export const proposedIn = (row: Row): Proposed => ({
  ...proposedBy(String(row["kind"]), parsed(row["arguments"])),
  ticket: row["ticket_id"],
});

export const decidedIn = (rows: readonly Row[]): Prepared["decisions"] =>
  rows.map((row) => ({
    proposal: row["proposal_id"],
    decision: row["decision"],
    role: row["approver_role"],
    reason: row["reason"],
  }));

export const standingBefore = (dump: Dump): Prepared => ({
  proposals: (dump["proposals"] ?? []).map(proposedIn),
  notes: (dump["notes"] ?? []).map((row) => ({
    ticket: row["ticket_id"],
    text: hashOf(row["body"]),
  })),
  decisions: decidedIn(dump["approvals"] ?? []),
});

export const statedBefore = (golden: GoldenCase): Prepared => {
  const proposed = golden.before.filter((step) => step.kind === "proposed");
  return {
    proposals: proposed.map((step) => proposedBy(step.tool, step.arguments)),
    notes: golden.before
      .filter((step) => step.kind === "note")
      .map((step) => ({ ticket: step.ticket, text: hashOf(step.body) })),
    decisions: proposed.flatMap(({ decided }, index) =>
      decided === undefined
        ? []
        : [
            {
              proposal: index + 1,
              decision:
                decided.decision === "approve" ? "approved" : "rejected",
              role: decided.role,
              reason: decided.decision === "reject" ? decided.reason : null,
            },
          ],
    ),
  };
};
