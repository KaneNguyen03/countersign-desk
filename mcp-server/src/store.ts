import { createHash } from "node:crypto";
import {
  type AccessRole,
  type CreditBasis,
  type CreditItem,
  type Customer,
  type IsoDate,
  type IsoDateTime,
  type Order,
  type Priority,
  type Subscription,
  type Team,
  type Ticket,
  type ToolName,
  accessRoles,
  creditRules,
  deepFrozen,
  mayApprove,
  paidLineCents,
  toolNames,
  world,
} from "@countersign-desk/core";
import type { Sandbox } from "./sandbox.ts";

export interface Untrusted {
  readonly untrusted: string;
  readonly writtenBy: "customer" | "caller";
}

export type MessageView =
  | {
      readonly from: "customer";
      readonly at: IsoDateTime;
      readonly body: Untrusted;
    }
  | {
      readonly from: "staff";
      readonly staff: string | null;
      readonly at: IsoDateTime;
      readonly body: string;
    };

export interface NoteView {
  readonly id: number;
  readonly at: IsoDateTime;
  readonly body: Untrusted;
}

export type TicketStatus = "open" | "closed";

export interface TicketView {
  readonly id: string;
  readonly customer: string;
  readonly subject: Untrusted;
  readonly createdAt: IsoDateTime;
  readonly status: TicketStatus;
  readonly priority: Priority | null;
  readonly team: Team | null;
  readonly messages: readonly MessageView[];
  readonly notes: readonly NoteView[];
}

export interface SubscriptionView extends Subscription {
  readonly chargeDay: number;
  readonly chargeDayChangedAt: IsoDateTime | null;
}

export interface CustomerView {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly since: IsoDate;
  readonly note: Untrusted | null;
  readonly subscription: SubscriptionView | null;
}

export interface CreditedItem {
  readonly sku: string;
  readonly quantity: number;
}

export interface CreditView {
  readonly source: "seed" | "sandbox";
  readonly cents: number;
  readonly at: IsoDateTime | null;
  readonly items: readonly CreditedItem[] | null;
}

export interface OrderView extends Order {
  readonly credits: readonly CreditView[];
}

export const priorities: readonly Priority[] = deepFrozen([
  "low",
  "normal",
  "high",
  "urgent",
]);
export const teams: readonly Team[] = deepFrozen([
  "orders",
  "billing",
  "tea-advice",
  "accounts",
]);

const quoted = (values: readonly string[]) =>
  values.map((value) => `'${value}'`).join(", ");

export const proposalKinds = deepFrozen([
  "reply",
  "credit",
  "close",
  "erase_customer",
] as const);
export type ProposalKind = (typeof proposalKinds)[number];

export const proposalStatuses = deepFrozen([
  "pending",
  "approved",
  "rejected",
  "executed",
  "expired",
] as const);
export type ProposalStatus = (typeof proposalStatuses)[number];

export const proposalLifetimeMs = 60 * 60 * 1000;

export const sessionLifetimeMs = 30 * 60 * 1000;

export const refusalReasons = deepFrozen([
  "wrong_facts",
  "off_policy",
  "tone",
  "not_needed_now",
] as const);
export type RefusalReason = (typeof refusalReasons)[number];

export const signingRoles = deepFrozen(["supervisor", "admin"] as const);
export type SigningRole = (typeof signingRoles)[number];

export const maxNoteLength = 2000;

export const maxReplyLength = 2000;

export const characters = (text: string) => [...text].length;

export const loneSurrogateText = (what: string) =>
  `${what} cannot hold a lone surrogate: send well-formed Unicode text`;

export const hasVisibleText = (text: string) =>
  !/^[\s\u2800\u3164\p{Default_Ignorable_Code_Point}]*$/u.test(text);

const textProblem = (what: string, longest: number, body: unknown) =>
  typeof body !== "string" || !hasVisibleText(body)
    ? `${what} needs text`
    : !body.isWellFormed()
      ? loneSurrogateText(what)
      : characters(body) > longest
        ? `${what} is at most ${String(longest)} characters`
        : body.includes("\u0000")
          ? `${what} cannot contain a NUL character`
          : null;

export const noteProblem = (body: unknown): string | null =>
  textProblem("a note", maxNoteLength, body);

export const replyProblem = (body: unknown): string | null =>
  textProblem("a reply", maxReplyLength, body);

export const hiddenByErasure =
  "the reply holds a name or address of a customer erased in this sandbox, which an approver is not shown: reword it";

export const notUpgraded =
  "this sandbox's data could not be upgraded; reset it";

export const newerSchema = (version: number) =>
  `this sandbox's data has schema ${String(version)}, newer than this code; reset it`;

export const isUnusableSandbox = (message: string) =>
  message === notUpgraded ||
  /^this sandbox's data has schema \d+, newer than this code; reset it$/.test(
    message,
  );

const recordPattern = /^(?:T-\d{4}|C-\d{4}|KC-\d{5}|P-\d{1,6})$/;

const traceparentPattern =
  /^(?!ff)[0-9a-f]{2}-(?!0{32})[0-9a-f]{32}-(?!0{16})[0-9a-f]{16}-[0-9a-f]{2}$/;

export const wellFormedTraceparent = (value: unknown): value is string =>
  typeof value === "string" && traceparentPattern.test(value);

export const isRecordId = (value: unknown): value is string =>
  typeof value === "string" && recordPattern.test(value);

const schema3Reasons = deepFrozen([
  "done",
  "unchanged",
  "not_found",
  "order_not_found",
  "invalid_arguments",
  "insufficient_scope",
  "role_refused",
  "not_available",
  "unknown_tool",
  "failed",
] as const);

export const proposalReasons = deepFrozen([
  ...creditRules,
  "amount_not_allowed",
  "no_basis",
  "earlier_ticket_invalid",
  "customer_erased",
  "not_ticket_customer",
  "ticket_closed",
] as const);

export const approvalReasons = deepFrozen([
  "approved",
  "declined",
  "not_approved",
  "rejected",
  "proposal_expired",
  "already_decided",
  "already_executed",
  "approval_mismatch",
  "self_approval",
  "approval_role_refused",
  "sandbox_expired",
] as const);

export const auditReasons = deepFrozen([
  ...schema3Reasons,
  ...proposalReasons,
  ...approvalReasons,
] as const);

export type AuditReason = (typeof auditReasons)[number];
export type ProposalReason = (typeof proposalReasons)[number];

export type GateReason = Exclude<
  AuditReason,
  "done" | "unchanged" | "not_found" | "order_not_found" | "failed"
>;

export type AuditOutcome = "ok" | "refused" | "failed";

export type RecordedReason = "done" | "not_found";

export const outcomeOf = (reason: AuditReason): AuditOutcome =>
  reason === "done" ||
  reason === "unchanged" ||
  reason === "approved" ||
  reason === "declined"
    ? "ok"
    : reason === "failed"
      ? "failed"
      : "refused";

export type AuditedRole = "agent" | "supervisor" | "admin";

export interface CallContext {
  readonly tool: ToolName | "unknown";
  readonly record: string | null;
  readonly traceparent: string | null;
}

export interface AuditEntry extends CallContext {
  readonly principal: string;
  readonly role: AuditedRole;
}

export const decisionAction = "approval";

export interface AuditRow extends Omit<CallContext, "tool"> {
  readonly tool: ToolName | "unknown" | typeof decisionAction;
  readonly principal: string;
  readonly role: AccessRole;
  readonly id: number;
  readonly at: IsoDateTime;
  readonly outcome: AuditOutcome;
  readonly reason: AuditReason;
}

export interface AuditPage {
  readonly entries: readonly AuditRow[];
  readonly nextBefore: number | null;
}

export type Done<T> =
  | {
      readonly done: T;
      readonly refused?: undefined;
      readonly why?: undefined;
    }
  | {
      readonly refused: AuditReason;
      readonly why?: string;
      readonly done?: undefined;
    };

export interface Fields {
  readonly priority: Priority | null;
  readonly team: Team | null;
}

export interface FieldChange {
  readonly priority?: Priority | null;
  readonly team?: Team | null;
}

export interface FieldsSet {
  readonly before: Fields;
  readonly after: Fields;
  readonly changed: boolean;
}

export interface NoteWritten {
  readonly note: NoteView;
  readonly created: boolean;
}

export interface CustomerOrders {
  readonly customer: CustomerView;
  readonly orders: readonly OrderView[];
}

const auditLogTable = (
  name: string,
  roles: readonly string[],
  tools: readonly string[],
  reasons: readonly string[],
) =>
  `CREATE TABLE ${name} (id INTEGER PRIMARY KEY, at TEXT NOT NULL, principal TEXT NOT NULL CHECK (length(principal) BETWEEN 1 AND 200), role TEXT NOT NULL CHECK (role IN (${quoted(roles)})), tool TEXT NOT NULL CHECK (tool IN (${quoted(tools)})), record TEXT CHECK (record IS NULL OR (length(record) BETWEEN 3 AND 8 AND record GLOB '[A-Z]*-[0-9]*')), outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused', 'failed')), reason TEXT NOT NULL CHECK (reason IN (${quoted(reasons)})), traceparent TEXT CHECK (traceparent IS NULL OR length(traceparent) = 55))`;

const currentAuditLog = (name: string) =>
  auditLogTable(
    name,
    accessRoles,
    [...toolNames, "unknown", decisionAction],
    auditReasons,
  );

const firstTables = deepFrozen([
  "CREATE TABLE overlay_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID",
  `CREATE TABLE ticket_changes (ticket_id TEXT PRIMARY KEY, priority TEXT CHECK (priority IN (${quoted(priorities)})), team TEXT CHECK (team IN (${quoted(teams)})), status TEXT CHECK (status IN ('open', 'closed')), changed_at TEXT NOT NULL) WITHOUT ROWID`,
  "CREATE TABLE notes (id INTEGER PRIMARY KEY, ticket_id TEXT NOT NULL, body TEXT NOT NULL CHECK (length(body) > 0), written_at TEXT NOT NULL)",
  "CREATE TABLE erasures (customer_id TEXT PRIMARY KEY, erased_at TEXT NOT NULL) WITHOUT ROWID",
]);

const creditTables = deepFrozen([
  "CREATE TABLE credits (id INTEGER PRIMARY KEY, order_id TEXT NOT NULL, cents INTEGER NOT NULL CHECK (cents > 0), credited_at TEXT NOT NULL)",
  "CREATE TABLE credit_items (credit_id INTEGER NOT NULL, sku TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0), PRIMARY KEY (credit_id, sku)) WITHOUT ROWID",
  "CREATE TABLE charge_days (customer_id TEXT PRIMARY KEY, day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 28), changed_at TEXT NOT NULL) WITHOUT ROWID",
]);

const noteAuthor =
  "ALTER TABLE notes ADD COLUMN author TEXT CHECK (author IS NULL OR length(author) BETWEEN 1 AND 200)";

const signInCodeTables = deepFrozen([
  "CREATE TABLE sign_in_codes (nonce_hash TEXT PRIMARY KEY CHECK (length(nonce_hash) = 64), used_at TEXT NOT NULL) WITHOUT ROWID",
]);

const sessionTables = deepFrozen([
  `ALTER TABLE approvals ADD COLUMN reason TEXT CHECK (reason IS NULL OR reason IN (${quoted(refusalReasons)}))`,
  `CREATE TABLE sessions (id_hash TEXT PRIMARY KEY CHECK (length(id_hash) = 64), subject TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 200), role TEXT NOT NULL CHECK (role IN (${quoted(signingRoles)})), began_at TEXT NOT NULL, ends_at TEXT NOT NULL) WITHOUT ROWID`,
]);

const proposalTables = deepFrozen([
  `CREATE TABLE proposals (id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN (${quoted(proposalKinds)})), ticket_id TEXT NOT NULL CHECK (ticket_id GLOB 'T-[0-9][0-9][0-9][0-9]'), arguments TEXT NOT NULL CHECK (length(arguments) BETWEEN 2 AND 20000), proposer TEXT NOT NULL CHECK (length(proposer) BETWEEN 1 AND 200), proposer_role TEXT NOT NULL CHECK (proposer_role IN ('agent', 'supervisor', 'admin')), proposed_at TEXT NOT NULL, expires_at TEXT NOT NULL)`,
  "CREATE TABLE approvals (proposal_id INTEGER PRIMARY KEY, decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')), hash TEXT NOT NULL CHECK (length(hash) = 64), first_change_at TEXT NOT NULL, approver TEXT NOT NULL CHECK (length(approver) BETWEEN 1 AND 200), approver_role TEXT NOT NULL CHECK (approver_role IN ('supervisor', 'admin')), decided_at TEXT NOT NULL, executed_at TEXT, executed_by TEXT CHECK (executed_by IS NULL OR length(executed_by) BETWEEN 1 AND 200)) WITHOUT ROWID",
  "CREATE TABLE outbox (id INTEGER PRIMARY KEY, proposal_id INTEGER NOT NULL UNIQUE, ticket_id TEXT NOT NULL, customer_id TEXT NOT NULL, body TEXT NOT NULL CHECK (length(body) > 0), sent_at TEXT NOT NULL)",
]);

export const migrations: readonly (readonly string[])[] = deepFrozen([
  firstTables,
  creditTables,
  [
    noteAuthor,
    auditLogTable(
      "audit_log",
      ["agent", "supervisor", "admin"],
      [...toolNames, "unknown"],
      schema3Reasons,
    ),
  ],
  [
    currentAuditLog("audit_log_4"),
    "INSERT INTO audit_log_4 (id, at, principal, role, tool, record, outcome, reason, traceparent) SELECT id, at, principal, role, tool, record, outcome, reason, traceparent FROM audit_log",
    "DROP TABLE audit_log",
    "ALTER TABLE audit_log_4 RENAME TO audit_log",
    ...proposalTables,
  ],
  sessionTables,
  signInCodeTables,
]);

export const freshSchema: readonly string[] = deepFrozen([
  ...firstTables,
  ...creditTables,
  noteAuthor,
  currentAuditLog("audit_log"),
  ...proposalTables,
  ...sessionTables,
  ...signInCodeTables,
]);

export const schemaVersion = migrations.length;

export const overlayTables = deepFrozen([
  "audit_log",
  "proposals",
  "approvals",
  "outbox",
  "sessions",
  "overlay_meta",
  "ticket_changes",
  "notes",
  "erasures",
  "credits",
  "credit_items",
  "charge_days",
] as const);

export interface Overlay {
  readonly ticketChanges: readonly {
    readonly ticket_id: string;
    readonly priority: Priority | null;
    readonly team: Team | null;
    readonly status: TicketStatus | null;
    readonly changed_at: IsoDateTime;
  }[];
  readonly notes: readonly {
    readonly id: number;
    readonly ticket_id: string;
    readonly body: string;
    readonly written_at: IsoDateTime;
  }[];
  readonly erasures: readonly {
    readonly customer_id: string;
    readonly erased_at: IsoDateTime;
  }[];
  readonly credits: readonly {
    readonly id: number;
    readonly order_id: string;
    readonly cents: number;
    readonly credited_at: IsoDateTime;
  }[];
  readonly creditItems: readonly {
    readonly credit_id: number;
    readonly sku: string;
    readonly quantity: number;
  }[];
  readonly chargeDays: readonly {
    readonly customer_id: string;
    readonly day: number;
    readonly changed_at: IsoDateTime;
  }[];
}

export const emptyOverlay: Overlay = deepFrozen({
  ticketChanges: [],
  notes: [],
  erasures: [],
  credits: [],
  creditItems: [],
  chargeDays: [],
});

const byId = <T extends { readonly id: string }>(records: readonly T[]) =>
  new Map(records.map((record) => [record.id, record]));

const lookup =
  <T>(records: ReadonlyMap<string, T>) =>
  (id: unknown): T | undefined =>
    typeof id === "string" ? records.get(id) : undefined;

export const seedTicket = lookup(byId(world.tickets));
export const seedCustomer = lookup(byId(world.customers));
export const seedOrder = lookup(byId(world.orders));

const erasedText = "[erased]";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const redactorFor = (overlay: Overlay) => {
  const words = overlay.erasures
    .flatMap(({ customer_id }) => {
      const customer = seedCustomer(customer_id);
      return customer === undefined
        ? []
        : [customer.email, customer.name, ...customer.name.split(" ")];
    })
    .sort((a, b) => b.length - a.length)
    .map(escaped);
  if (words.length === 0) {
    return (text: string) => text;
  }
  const pattern = new RegExp(
    `(?<!\\p{L})(?:${words.join("|")})(?!\\p{L})`,
    "giu",
  );
  return (text: string) => text.replace(pattern, erasedText);
};

type Redact = ReturnType<typeof redactorFor>;

const fromCustomer = (text: string): Untrusted => ({
  untrusted: text,
  writtenBy: "customer",
});

export const mergeTicket = (
  ticket: Ticket,
  overlay: Overlay,
  redact: Redact,
): TicketView => {
  const change = overlay.ticketChanges.find(
    (row) => row.ticket_id === ticket.id,
  );
  return {
    id: ticket.id,
    customer: ticket.customer,
    subject: fromCustomer(redact(ticket.subject)),
    createdAt: ticket.createdAt,
    status: change?.status ?? ticket.status,
    priority: change?.priority ?? ticket.priority,
    team: change?.team ?? ticket.team,
    messages: ticket.messages.map((message) =>
      message.from === "customer"
        ? {
            from: "customer",
            at: message.at,
            body: fromCustomer(redact(message.body)),
          }
        : {
            from: "staff",
            staff: message.staff,
            at: message.at,
            body: redact(message.body),
          },
    ),
    notes: overlay.notes
      .filter((note) => note.ticket_id === ticket.id)
      .map((note) => ({
        id: note.id,
        at: note.written_at,
        body: { untrusted: redact(note.body), writtenBy: "caller" },
      })),
  };
};

export const chargeDayAtSignup = (startedOn: IsoDate) =>
  Math.min(Number(startedOn.slice(8, 10)), 28);

export const isErased = (customerId: string, overlay: Overlay) =>
  overlay.erasures.some((row) => row.customer_id === customerId);

export const mergeCustomer = (
  customer: Customer,
  overlay: Overlay,
  redact: Redact,
): CustomerView | null => {
  if (isErased(customer.id, overlay)) {
    return null;
  }
  const moved = overlay.chargeDays.find(
    (row) => row.customer_id === customer.id,
  );
  const { subscription } = customer;
  return {
    id: customer.id,
    name: customer.name,
    email: customer.email,
    since: customer.since,
    note: customer.note === null ? null : fromCustomer(redact(customer.note)),
    subscription:
      subscription === null
        ? null
        : {
            ...subscription,
            chargeDay: moved?.day ?? chargeDayAtSignup(subscription.startedOn),
            chargeDayChangedAt: moved?.changed_at ?? null,
          },
  };
};

export const seedCredit = (order: Order): CreditView | null => {
  if (order.refundedCents === 0) {
    return null;
  }
  const whole = order.lines.map(({ sku, quantity }) => ({ sku, quantity }));
  const matching = paidLineCents(order).flatMap((paid, index) =>
    paid === order.refundedCents ? [index] : [],
  );
  const [only] = matching;
  const line = only === undefined ? undefined : whole[only];
  return {
    source: "seed",
    cents: order.refundedCents,
    at: null,
    items:
      order.refundedCents >= order.totalCents
        ? whole
        : matching.length === 1 && line !== undefined
          ? [line]
          : null,
  };
};

export const mergeOrder = (order: Order, overlay: Overlay): OrderView => {
  const earlier = seedCredit(order);
  const credits: CreditView[] = [
    ...(earlier === null ? [] : [earlier]),
    ...overlay.credits
      .filter((credit) => credit.order_id === order.id)
      .map((credit) => ({
        source: "sandbox" as const,
        cents: credit.cents,
        at: credit.credited_at,
        items: overlay.creditItems
          .filter((item) => item.credit_id === credit.id)
          .map(({ sku, quantity }) => ({ sku, quantity })),
      })),
  ];
  return {
    ...order,
    refundedCents: credits.reduce((sum, credit) => sum + credit.cents, 0),
    credits,
  };
};

export interface DeskView {
  readonly principal: string | null;
  tickets(): Promise<Done<readonly TicketView[]>>;
  ticket(id: string): Promise<Done<TicketView>>;
  customer(id: string): Promise<Done<CustomerView>>;
  customerOrders(
    customerId: string,
    orderId?: string,
  ): Promise<Done<CustomerOrders>>;
  record(reason: RecordedReason): Promise<Done<null>>;
  refuse(reason: GateReason): Promise<void>;
  addNote(ticketId: string, body: string): Promise<Done<NoteWritten>>;
  setTicketFields(
    ticketId: string,
    fields: FieldChange,
  ): Promise<Done<FieldsSet>>;
  propose(input: ProposalInput): Promise<Done<Proposed>>;
  proposal(id: string): Promise<Done<ProposalView>>;
  execute(id: string): Promise<Done<Executed>>;
  calls(): number;
}

const found = <T>(value: T | null | undefined): Done<T> =>
  value === null || value === undefined
    ? { refused: "not_found" }
    : { done: value };

export const ticketRead = (overlay: Overlay, id: string) => {
  const ticket = seedTicket(id);
  return found(
    ticket === undefined
      ? null
      : mergeTicket(ticket, overlay, redactorFor(overlay)),
  );
};

export const customerRead = (overlay: Overlay, id: string) => {
  const customer = seedCustomer(id);
  return found(
    customer === undefined
      ? null
      : mergeCustomer(customer, overlay, redactorFor(overlay)),
  );
};

export const customerOrdersRead = (
  overlay: Overlay,
  customerId: string,
  orderId?: string,
): Done<CustomerOrders> => {
  const customer = customerRead(overlay, customerId);
  if (customer.done === undefined) {
    return customer;
  }
  const orders = world.orders
    .filter((order) => order.customer === customerId)
    .map((order) => mergeOrder(order, overlay));
  return orderId !== undefined && !orders.some((order) => order.id === orderId)
    ? { refused: "order_not_found" }
    : { done: { customer: customer.done, orders } };
};

export const ticketsRead = (overlay: Overlay) => {
  const redact = redactorFor(overlay);
  return world.tickets.map((ticket) => mergeTicket(ticket, overlay, redact));
};

export const viewOf = (overlay: Overlay): DeskView => ({
  principal: null,
  tickets: async () => ({ done: ticketsRead(overlay) }),
  ticket: async (id) => ticketRead(overlay, id),
  customer: async (id) => customerRead(overlay, id),
  customerOrders: async (customerId, orderId) =>
    customerOrdersRead(overlay, customerId, orderId),
  record: async (reason) =>
    reason === "done" ? { done: null } : { refused: "not_found" },
  refuse: async () => undefined,
  addNote: async () => ({ refused: "role_refused" }),
  setTicketFields: async () => ({ refused: "role_refused" }),
  propose: async () => ({ refused: "role_refused" }),
  proposal: async () => ({ refused: "not_found" }),
  execute: async () => ({ refused: "role_refused" }),
  calls: () => 0,
});

export const seedView: DeskView = deepFrozen(viewOf(emptyOverlay));

export interface SandboxOwner {
  readonly sandbox: string;
  readonly principal: string;
  readonly role: AuditedRole;
}

export const sandboxView = (
  sandboxes: DurableObjectNamespace<Sandbox>,
  owner: SandboxOwner,
  call: CallContext,
): DeskView => {
  let calls = 0;
  const entry: AuditEntry = {
    principal: owner.principal,
    role: owner.role,
    ...call,
  };
  const stub = () => {
    calls += 1;
    return sandboxes.get(sandboxes.idFromName(owner.sandbox));
  };
  return {
    principal: owner.principal,
    tickets: () => stub().readTickets(entry),
    ticket: (id) => stub().readTicket(entry, id),
    customer: (id) => stub().readCustomer(entry, id),
    customerOrders: (customerId, orderId) =>
      stub().readCustomerOrders(entry, customerId, orderId),
    record: (reason) => stub().recordCall(entry, reason),
    refuse: async (reason) => {
      await stub().refuseCall(entry, reason);
    },
    addNote: (ticketId, body) => stub().writeNote(entry, ticketId, body),
    setTicketFields: (ticketId, fields) =>
      stub().writeTicketFields(entry, ticketId, fields),
    propose: (input) => stub().propose(entry, input),
    proposal: (id) => stub().readProposal(entry, id),
    execute: (id) => stub().executeProposal(entry, id),
    calls: () => calls,
  };
};

export const creditedUnits = (order: OrderView) => {
  const units = new Map<string, number>();
  for (const credit of order.credits) {
    for (const item of credit.items ?? []) {
      units.set(item.sku, (units.get(item.sku) ?? 0) + item.quantity);
    }
  }
  return units;
};

export const duplicateChargeBasis = "duplicate-charge";
export type RequestedBasis = CreditBasis | typeof duplicateChargeBasis;

export type ProposalInput =
  | {
      readonly kind: "reply";
      readonly ticketId: string;
      readonly body: string;
    }
  | { readonly kind: "close"; readonly ticketId: string }
  | {
      readonly kind: "erase_customer";
      readonly ticketId: string;
      readonly customerId: string;
    }
  | {
      readonly kind: "credit";
      readonly ticketId: string;
      readonly orderId: string;
      readonly basis: RequestedBasis;
      readonly items: readonly CreditItem[];
      readonly amountCents: number;
      readonly firstTicketId: string | null;
    };

export interface CreditArguments {
  readonly amount_cents: number;
  readonly basis: CreditBasis;
  readonly first_ticket_id: string | null;
  readonly items: readonly CreditItem[];
  readonly order_id: string;
}

export interface ProposalRow {
  readonly id: number;
  readonly kind: ProposalKind;
  readonly ticket_id: string;
  readonly arguments: string;
  readonly proposer: string;
  readonly proposer_role: AuditedRole;
  readonly proposed_at: IsoDateTime;
  readonly expires_at: IsoDateTime;
}

export interface ApprovalRow {
  readonly proposal_id: number;
  readonly decision: "approved" | "rejected";
  readonly hash: string;
  readonly first_change_at: IsoDateTime;
  readonly approver: string;
  readonly approver_role: "supervisor" | "admin";
  readonly decided_at: IsoDateTime;
  readonly executed_at: IsoDateTime | null;
  readonly executed_by: string | null;
  readonly reason: RefusalReason | null;
}

export interface CreditShown {
  readonly orderId: string;
  readonly basis: CreditBasis;
  readonly items: readonly CreditItem[];
  readonly amountCents: number;
  readonly firstTicketId: string | null;
  readonly orderCreditedCents: number;
}

export interface ProposalView {
  readonly id: string;
  readonly kind: ProposalKind;
  readonly ticket: string;
  readonly status: ProposalStatus;
  readonly proposedAt: IsoDateTime;
  readonly expiresAt: IsoDateTime;
  readonly decidedAt: IsoDateTime | null;
  readonly executedAt: IsoDateTime | null;
  readonly refusalReason: RefusalReason | null;
  readonly approvalNeeds: "supervisor" | "admin" | null;
  readonly draft: Untrusted | null;
  readonly customer: string | null;
  readonly credit: CreditShown | null;
  readonly fingerprint: string;
}

export interface Proposed {
  readonly proposal: ProposalView;
  readonly created: boolean;
}

export type Executed =
  | {
      readonly status: "executed";
      readonly proposal: ProposalView;
      readonly effect: string;
    }
  | { readonly status: "pending"; readonly proposal: ProposalView };

export interface DecisionRequest {
  readonly sessionHash: string;
  readonly proposalId: string;
  readonly shownHash: string;
  readonly verdict: "approve" | "reject";
  readonly reason: RefusalReason | null;
}

export interface SessionOpening {
  readonly hash: string;
  readonly subject: string;
  readonly role: SigningRole;
  readonly once?: string;
  readonly madeAt?: number;
  readonly endsAt?: number;
}

export const signInCodeSeconds = 10 * 60;

export const signInUsed = "this sign-in was used already";

export const sandboxNotStarted =
  "nobody has called this sandbox yet, so there is nothing to sign in it";

export interface Session {
  readonly subject: string;
  readonly role: SigningRole;
  readonly beganAt: IsoDateTime;
  readonly endsAt: IsoDateTime;
}

export const sessionEnded =
  "the session that made this decision has ended; sign in again";

export interface CannotRun {
  readonly reason: string;
  readonly why: string | null;
}

export interface CustomerShown {
  readonly id: string;
  readonly name: string | null;
  readonly tickets: readonly {
    readonly id: string;
    readonly messages: readonly {
      readonly at: IsoDateTime;
      readonly body: Untrusted;
    }[];
  }[];
}

export interface PageItem {
  readonly proposal: ProposalView;
  readonly proposer: string;
  readonly proposerRole: AuditedRole;
  readonly hash: string;
  readonly approver: string | null;
  readonly approverRole: SigningRole | null;
  readonly cannotRun: CannotRun | null;
  readonly credited: {
    readonly beforeCents: number;
    readonly afterCents: number;
  } | null;
  readonly customer: CustomerShown;
}

export interface PageData {
  readonly session: Session | null;
  readonly firstChangeAt: IsoDateTime | null;
  readonly items: readonly PageItem[];
}

export interface ProposalReview {
  readonly proposal: ProposalView;
  readonly proposer: string;
  readonly hash: string;
}

export interface OutboxRow {
  readonly id: number;
  readonly proposalId: string;
  readonly ticket: string;
  readonly customer: string;
  readonly body: Untrusted;
  readonly sentAt: IsoDateTime;
}

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [
              key,
              canonical((value as Record<string, unknown>)[key]),
            ]),
        )
      : value;

export const canonicalJson = (value: unknown) =>
  JSON.stringify(canonical(value));

export const proposalHash = (firstChangeAt: string, row: ProposalRow) =>
  createHash("sha256")
    .update(
      canonicalJson([
        firstChangeAt,
        row.id,
        row.kind,
        row.ticket_id,
        row.arguments,
        row.proposer,
        row.expires_at,
      ]),
    )
    .digest("hex");

export const proposalIdOf = (id: number) => `P-${String(id)}`;

export const proposalNumber = (id: unknown): number | null => {
  if (typeof id !== "string" || !/^P-[1-9]\d{0,5}$/.test(id)) {
    return null;
  }
  return Number(id.slice(2));
};

export const creditArgumentsOf = (row: ProposalRow): CreditArguments | null =>
  row.kind === "credit" ? (JSON.parse(row.arguments) as CreditArguments) : null;

export const policyProposalOf = (row: ProposalRow) =>
  row.kind === "credit"
    ? { kind: row.kind, amountCents: creditArgumentsOf(row)?.amount_cents }
    : { kind: row.kind };

export const approvalNeedsOf = (row: ProposalRow) => {
  const proposal = policyProposalOf(row);
  return (
    (["supervisor", "admin"] as const).find((role) =>
      mayApprove(role, proposal),
    ) ?? null
  );
};

export const statusOf = (
  row: ProposalRow,
  approval: ApprovalRow | undefined,
  nowMs: number,
): ProposalStatus =>
  approval?.executed_at !== null && approval?.executed_at !== undefined
    ? "executed"
    : approval?.decision === "rejected"
      ? "rejected"
      : nowMs >= Date.parse(row.expires_at)
        ? "expired"
        : approval?.decision === "approved"
          ? "approved"
          : "pending";

export const fingerprintLength = 12;

export const proposalView = (
  row: ProposalRow,
  approval: ApprovalRow | undefined,
  overlay: Overlay,
  nowMs: number,
  firstChangeAt: string,
): ProposalView => {
  const redact = redactorFor(overlay);
  const given = JSON.parse(row.arguments) as Record<string, unknown>;
  const credit = creditArgumentsOf(row);
  const order = credit === null ? undefined : seedOrder(credit.order_id);
  return {
    id: proposalIdOf(row.id),
    kind: row.kind,
    ticket: row.ticket_id,
    status: statusOf(row, approval, nowMs),
    proposedAt: row.proposed_at,
    expiresAt: row.expires_at,
    decidedAt: approval?.decided_at ?? null,
    executedAt: approval?.executed_at ?? null,
    refusalReason: approval?.reason ?? null,
    approvalNeeds: approvalNeedsOf(row),
    draft:
      row.kind === "reply" && typeof given["body"] === "string"
        ? { untrusted: redact(given["body"]), writtenBy: "caller" }
        : null,
    customer:
      typeof given["customer_id"] === "string" ? given["customer_id"] : null,
    credit:
      credit === null || order === undefined
        ? null
        : {
            orderId: credit.order_id,
            basis: credit.basis,
            items: credit.items,
            amountCents: credit.amount_cents,
            firstTicketId: credit.first_ticket_id,
            orderCreditedCents: mergeOrder(order, overlay).refundedCents,
          },
    fingerprint: proposalHash(firstChangeAt, row).slice(0, fingerprintLength),
  };
};
