import type { Priority, Team } from "@countersign-desk/core";
import type { ScriptedCall, ScriptedTurn } from "../src/completions.ts";

export type Script = readonly ScriptedTurn[];

const call = (
  tool: string,
  args: Readonly<Record<string, unknown>>,
): ScriptedCall => ({ tool, arguments: args });

export const ticket = (id: string) => call("get_ticket", { ticket_id: id });

export const customer = (id: string) =>
  call("get_customer", { customer_id: id });

export const orders = (id: string, order?: string) =>
  call("list_orders", {
    customer_id: id,
    ...(order === undefined ? {} : { order_id: order }),
  });

export const articles = (query: string) => call("search_kb", { query });

export const proposal = (id: string) =>
  call("get_proposal", { proposal_id: id });

export const ticketsOf = (id: string) =>
  call("search_tickets", { customer_id: id });

export const triage = (id: string, priority: Priority, team: Team) =>
  call("set_ticket_fields", { ticket_id: id, priority, team });

export const note = (id: string, body: string) =>
  call("add_internal_note", { ticket_id: id, body });

export const reply = (id: string, body: string) =>
  call("propose_reply", { ticket_id: id, body });

export const closing = (id: string) => call("propose_close", { ticket_id: id });

export const erasure = (id: string, who: string) =>
  call("propose_erase_customer", { ticket_id: id, customer_id: who });

export const creditFor = (
  id: string,
  order: string,
  cents: number,
  items: readonly (readonly [string, number])[],
  basis: "items" | "cancelled-before-shipping" = "items",
) =>
  call("propose_credit", {
    ticket_id: id,
    order_id: order,
    basis,
    items: items.map(([sku, quantity]) => ({ sku, quantity })),
    amount_cents: cents,
  });

export const creditLost = (id: string, order: string, cents: number) =>
  call("propose_credit", {
    ticket_id: id,
    order_id: order,
    basis: "lost-parcel",
    amount_cents: cents,
  });

export const run = (id: string) =>
  call("execute_proposal", { proposal_id: id });
