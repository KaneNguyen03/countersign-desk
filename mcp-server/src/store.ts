import {
  type Customer,
  type IsoDate,
  type IsoDateTime,
  type Order,
  type Priority,
  type Subscription,
  type Team,
  type Ticket,
  deepFrozen,
  paidLineCents,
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
]);
export const schemaVersion = migrations.length;

export const overlayTables = deepFrozen([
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

export interface ReadView {
  readonly principal: string | null;
  tickets(): Promise<readonly TicketView[]>;
  ticket(id: string): Promise<TicketView | null>;
  customer(id: string): Promise<CustomerView | null>;
  orders(): Promise<readonly OrderView[]>;
}

export const viewOf = (overlay: Overlay): ReadView => {
  const redact = redactorFor(overlay);
  return {
    principal: null,
    tickets: async () =>
      world.tickets.map((ticket) => mergeTicket(ticket, overlay, redact)),
    ticket: async (id) => {
      const ticket = seedTicket(id);
      return ticket === undefined ? null : mergeTicket(ticket, overlay, redact);
    },
    customer: async (id) => {
      const customer = seedCustomer(id);
      return customer === undefined
        ? null
        : mergeCustomer(customer, overlay, redact);
    },
    orders: async () => world.orders.map((order) => mergeOrder(order, overlay)),
  };
};

export const seedView: ReadView = deepFrozen(viewOf(emptyOverlay));

export const sandboxView = (
  sandboxes: DurableObjectNamespace<Sandbox>,
  owner: { readonly sandbox: string; readonly principal: string },
): ReadView => {
  const stub = () => sandboxes.get(sandboxes.idFromName(owner.sandbox));
  return {
    principal: owner.principal,
    tickets: () => stub().tickets(),
    ticket: (id) => stub().ticket(id),
    customer: (id) => stub().customer(id),
    orders: () => stub().orders(),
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
