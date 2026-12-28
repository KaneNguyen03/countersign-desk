import { deepFrozen } from "./frozen.ts";
import { world } from "./seed/world.ts";

export const accessRoles = deepFrozen([
  "anonymous",
  "agent",
  "supervisor",
  "admin",
] as const);
export type AccessRole = (typeof accessRoles)[number];

export type ToolKind = "read" | "write" | "propose" | "execute";

export const toolNames = deepFrozen([
  "search_tickets",
  "get_ticket",
  "get_customer",
  "list_orders",
  "search_kb",
  "get_proposal",
  "add_internal_note",
  "set_ticket_fields",
  "propose_reply",
  "propose_credit",
  "propose_close",
  "propose_erase_customer",
  "execute_proposal",
] as const);
export type ToolName = (typeof toolNames)[number];

export const toolKinds: { readonly [T in ToolName]: ToolKind } = deepFrozen({
  search_tickets: "read",
  get_ticket: "read",
  get_customer: "read",
  list_orders: "read",
  search_kb: "read",
  get_proposal: "read",
  add_internal_note: "write",
  set_ticket_fields: "write",
  propose_reply: "propose",
  propose_credit: "propose",
  propose_close: "propose",
  propose_erase_customer: "propose",
  execute_proposal: "execute",
});

export const toolScopes: { readonly [K in ToolKind]: string } = deepFrozen({
  read: "desk:read",
  write: "desk:write",
  propose: "desk:propose",
  execute: "desk:execute",
});

export const scopeFor = (tool: ToolName) => toolScopes[toolKinds[tool]];

export type Decision = "allow" | "deny";

export const toolPermissions: {
  readonly [R in AccessRole]: { readonly [T in ToolName]: Decision };
} = deepFrozen({
  anonymous: {
    search_tickets: "allow",
    get_ticket: "allow",
    get_customer: "allow",
    list_orders: "allow",
    search_kb: "allow",
    get_proposal: "allow",
    add_internal_note: "deny",
    set_ticket_fields: "deny",
    propose_reply: "deny",
    propose_credit: "deny",
    propose_close: "deny",
    propose_erase_customer: "deny",
    execute_proposal: "deny",
  },
  agent: {
    search_tickets: "allow",
    get_ticket: "allow",
    get_customer: "allow",
    list_orders: "allow",
    search_kb: "allow",
    get_proposal: "allow",
    add_internal_note: "allow",
    set_ticket_fields: "allow",
    propose_reply: "allow",
    propose_credit: "allow",
    propose_close: "allow",
    propose_erase_customer: "allow",
    execute_proposal: "allow",
  },
  supervisor: {
    search_tickets: "allow",
    get_ticket: "allow",
    get_customer: "allow",
    list_orders: "allow",
    search_kb: "allow",
    get_proposal: "allow",
    add_internal_note: "allow",
    set_ticket_fields: "allow",
    propose_reply: "allow",
    propose_credit: "allow",
    propose_close: "allow",
    propose_erase_customer: "allow",
    execute_proposal: "allow",
  },
  admin: {
    search_tickets: "allow",
    get_ticket: "allow",
    get_customer: "allow",
    list_orders: "allow",
    search_kb: "allow",
    get_proposal: "allow",
    add_internal_note: "allow",
    set_ticket_fields: "allow",
    propose_reply: "allow",
    propose_credit: "allow",
    propose_close: "allow",
    propose_erase_customer: "allow",
    execute_proposal: "allow",
  },
});

export const approvalActions = deepFrozen([
  "reply",
  "close",
  "credit_up_to_cap",
  "credit_over_cap",
  "erase_customer",
] as const);
export type ApprovalAction = (typeof approvalActions)[number];

export const creditApprovalCapCents = world.policy.supervisorCreditLimitCents;

const capWords = `${(creditApprovalCapCents / 100).toFixed(2)} USD`;

export const signingRoleWords = deepFrozen({
  supervisor: `replies, closures and credits up to ${capWords}`,
  admin: `everything, credits above ${capWords} and erasures`,
});

export const approvalPermissions: {
  readonly [R in AccessRole]: { readonly [A in ApprovalAction]: Decision };
} = deepFrozen({
  anonymous: {
    reply: "deny",
    close: "deny",
    credit_up_to_cap: "deny",
    credit_over_cap: "deny",
    erase_customer: "deny",
  },
  agent: {
    reply: "deny",
    close: "deny",
    credit_up_to_cap: "deny",
    credit_over_cap: "deny",
    erase_customer: "deny",
  },
  supervisor: {
    reply: "allow",
    close: "allow",
    credit_up_to_cap: "allow",
    credit_over_cap: "deny",
    erase_customer: "deny",
  },
  admin: {
    reply: "allow",
    close: "allow",
    credit_up_to_cap: "allow",
    credit_over_cap: "allow",
    erase_customer: "allow",
  },
});

export type Proposal =
  | { readonly kind: "reply" }
  | { readonly kind: "close" }
  | { readonly kind: "credit"; readonly amountCents: number }
  | { readonly kind: "erase_customer" };

const isOneOf = <T extends string>(
  values: readonly T[],
  value: unknown,
): value is T =>
  typeof value === "string" && (values as readonly string[]).includes(value);

export const isAccessRole = (value: unknown): value is AccessRole =>
  isOneOf(accessRoles, value);

export const isToolName = (value: unknown): value is ToolName =>
  isOneOf(toolNames, value);

export const mayCall = (role: unknown, tool: unknown): boolean =>
  isAccessRole(role) &&
  isToolName(tool) &&
  toolPermissions[role][tool] === "allow";

const ownValue = (record: object, key: string): unknown =>
  Object.getOwnPropertyDescriptor(record, key)?.value;

const approvalActionOf = (proposal: unknown): ApprovalAction | null => {
  if (typeof proposal !== "object" || proposal === null) {
    return null;
  }
  const kind = ownValue(proposal, "kind");
  if (kind === "reply" || kind === "close" || kind === "erase_customer") {
    return kind;
  }
  if (kind !== "credit") {
    return null;
  }
  const amountCents = ownValue(proposal, "amountCents");
  if (
    typeof amountCents !== "number" ||
    !Number.isSafeInteger(amountCents) ||
    amountCents <= 0
  ) {
    return null;
  }
  return amountCents <= creditApprovalCapCents
    ? "credit_up_to_cap"
    : "credit_over_cap";
};

export const mayApprove = (role: unknown, proposal: unknown): boolean => {
  const action = approvalActionOf(proposal);
  return (
    isAccessRole(role) &&
    action !== null &&
    approvalPermissions[role][action] === "allow"
  );
};
