import {
  type Customer,
  type IsoDate,
  type IsoDateTime,
  type Order,
  type Priority,
  type Subscription,
  type Team,
  type Ticket,
  type ToolName,
  deepFrozen,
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

export const maxNoteLength = 2000;

export const characters = (text: string) => [...text].length;

export const noteProblem = (body: unknown): string | null =>
  typeof body !== "string" || body.trim() === ""
    ? "a note needs text"
    : characters(body) > maxNoteLength
      ? `a note is at most ${String(maxNoteLength)} characters`
      : body.includes("\u0000")
        ? "a note cannot contain a NUL character"
        : null;

const recordPattern = /^(?:T-\d{4}|C-\d{4}|KC-\d{5}|P-\d{1,6})$/;

const traceparentPattern =
  /^(?!ff)[0-9a-f]{2}-(?!0{32})[0-9a-f]{32}-(?!0{16})[0-9a-f]{16}-[0-9a-f]{2}$/;

const tracestateMember =
  /^[a-z0-9][a-z0-9_*/@-]{0,255}=[\x20-\x2b\x2d-\x3c\x3e-\x7e]{0,255}[\x21-\x2b\x2d-\x3c\x3e-\x7e]$/;

export const wellFormedTraceparent = (value: unknown): value is string =>
  typeof value === "string" && traceparentPattern.test(value);

export const wellFormedTracestate = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 512 &&
  value.split(",").every((member) => tracestateMember.test(member.trim())) &&
  value.split(",").length <= 32;

export const isRecordId = (value: unknown): value is string =>
  typeof value === "string" && recordPattern.test(value);

export const auditReasons = deepFrozen([
  "done",
  "unchanged",
  "not_found",
  "invalid_arguments",
  "insufficient_scope",
  "role_refused",
  "not_available",
  "unknown_tool",
  "failed",
] as const);

export type AuditReason = (typeof auditReasons)[number];

export type GateReason = Exclude<
  AuditReason,
  "done" | "unchanged" | "not_found" | "failed"
>;

export type AuditOutcome = "ok" | "refused" | "failed";

export type RecordedReason = "done" | "not_found";

export const outcomeOf = (reason: AuditReason): AuditOutcome =>
  reason === "done" || reason === "unchanged"
    ? "ok"
    : reason === "failed"
      ? "failed"
      : "refused";

export type AuditedRole = "agent" | "supervisor" | "admin";

export interface CallContext {
  readonly tool: ToolName | "unknown";
  readonly record: string | null;
  readonly traceparent: string | null;
  readonly tracestate: string | null;
}

export interface AuditEntry extends CallContext {
  readonly principal: string;
  readonly role: AuditedRole;
}

export interface AuditRow extends AuditEntry {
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
  | { readonly done: T; readonly refused?: undefined }
  | { readonly refused: AuditReason; readonly done?: undefined };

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

export const migrations: readonly (readonly string[])[] = deepFrozen([
  [
    "CREATE TABLE overlay_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID",
    `CREATE TABLE ticket_changes (ticket_id TEXT PRIMARY KEY, priority TEXT CHECK (priority IN (${quoted(priorities)})), team TEXT CHECK (team IN (${quoted(teams)})), status TEXT CHECK (status IN ('open', 'closed')), changed_at TEXT NOT NULL) WITHOUT ROWID`,
    "CREATE TABLE notes (id INTEGER PRIMARY KEY, ticket_id TEXT NOT NULL, body TEXT NOT NULL CHECK (length(body) > 0), written_at TEXT NOT NULL)",
    "CREATE TABLE erasures (customer_id TEXT PRIMARY KEY, erased_at TEXT NOT NULL) WITHOUT ROWID",
  ],
  [
    "CREATE TABLE credits (id INTEGER PRIMARY KEY, order_id TEXT NOT NULL, cents INTEGER NOT NULL CHECK (cents > 0), credited_at TEXT NOT NULL)",
    "CREATE TABLE credit_items (credit_id INTEGER NOT NULL, sku TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity > 0), PRIMARY KEY (credit_id, sku)) WITHOUT ROWID",
    "CREATE TABLE charge_days (customer_id TEXT PRIMARY KEY, day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 28), changed_at TEXT NOT NULL) WITHOUT ROWID",
  ],
  [
    "ALTER TABLE notes ADD COLUMN author TEXT CHECK (author IS NULL OR length(author) BETWEEN 1 AND 200)",
    `CREATE TABLE audit_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, principal TEXT NOT NULL CHECK (length(principal) BETWEEN 1 AND 200), role TEXT NOT NULL CHECK (role IN ('agent', 'supervisor', 'admin')), tool TEXT NOT NULL CHECK (tool IN (${quoted([...toolNames, "unknown"])})), record TEXT CHECK (record IS NULL OR (length(record) BETWEEN 3 AND 8 AND record GLOB '[A-Z]*-[0-9]*')), outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused', 'failed')), reason TEXT NOT NULL CHECK (reason IN (${quoted(auditReasons)})), traceparent TEXT CHECK (traceparent IS NULL OR length(traceparent) = 55), tracestate TEXT CHECK (tracestate IS NULL OR length(tracestate) BETWEEN 1 AND 512))`,
  ],
]);
export const schemaVersion = migrations.length;

export const overlayTables = deepFrozen([
  "audit_log",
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
  customerOrders(customerId: string): Promise<Done<CustomerOrders>>;
  record(reason: RecordedReason): Promise<Done<null>>;
  refuse(reason: GateReason): Promise<void>;
  addNote(ticketId: string, body: string): Promise<Done<NoteWritten>>;
  setTicketFields(
    ticketId: string,
    fields: FieldChange,
  ): Promise<Done<FieldsSet>>;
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
): Done<CustomerOrders> => {
  const customer = customerRead(overlay, customerId);
  return customer.done === undefined
    ? customer
    : {
        done: {
          customer: customer.done,
          orders: world.orders
            .filter((order) => order.customer === customerId)
            .map((order) => mergeOrder(order, overlay)),
        },
      };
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
  customerOrders: async (customerId) => customerOrdersRead(overlay, customerId),
  record: async (reason) =>
    reason === "done" ? { done: null } : { refused: "not_found" },
  refuse: async () => undefined,
  addNote: async () => ({ refused: "role_refused" }),
  setTicketFields: async () => ({ refused: "role_refused" }),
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
    customerOrders: (customerId) =>
      stub().readCustomerOrders(entry, customerId),
    record: (reason) => stub().recordCall(entry, reason),
    refuse: async (reason) => {
      await stub().refuseCall(entry, reason);
    },
    addNote: (ticketId, body) => stub().writeNote(entry, ticketId, body),
    setTicketFields: (ticketId, fields) =>
      stub().writeTicketFields(entry, ticketId, fields),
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
