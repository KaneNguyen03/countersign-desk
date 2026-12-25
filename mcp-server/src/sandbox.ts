import { DurableObject } from "cloudflare:workers";
import type { Priority, Team } from "@countersign-desk/core";
import {
  type CreditedItem,
  type CustomerView,
  type Overlay,
  type OrderView,
  type TicketView,
  creditedUnits,
  emptyOverlay,
  mergeCustomer,
  mergeOrder,
  mergeTicket,
  migrations,
  overlayTables,
  priorities,
  redactorFor,
  schemaVersion,
  seedCustomers,
  seedOrders,
  seedTickets,
  teams,
} from "./store.ts";

export interface Usage {
  readonly rowsRead: number;
  readonly rowsWritten: number;
  readonly alarmsSet: number;
}

const maxLifetimeSeconds = 24 * 60 * 60;

const refuse = (reason: string): never => {
  throw new Error(reason);
};

const known = <T>(records: ReadonlyMap<string, T>, id: unknown, what: string) =>
  (typeof id === "string" ? records.get(id) : undefined) ??
  refuse(`unknown ${what}`);

const positiveInteger = (value: unknown, what: string) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : refuse(`${what} must be a positive whole number`);

export class Sandbox extends DurableObject<Env> {
  private readonly meter = { rowsRead: 0, rowsWritten: 0, alarmsSet: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.upgrade();
    });
  }

  private exec<Row>(query: string, ...bindings: SqlStorageValue[]): Row[] {
    const cursor = this.ctx.storage.sql.exec(query, ...bindings);
    const rows = cursor.toArray();
    this.meter.rowsRead += cursor.rowsRead;
    this.meter.rowsWritten += cursor.rowsWritten;
    return rows as Row[];
  }

  private storedVersion(): number {
    const [meta] = this.exec(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'overlay_meta'",
    );
    if (meta === undefined) {
      return 0;
    }
    const [row] = this.exec<{ value: string }>(
      "SELECT value FROM overlay_meta WHERE key = 'schema_version'",
    );
    return Number(row?.value ?? 0);
  }

  private migrateFrom(version: number) {
    for (const statement of migrations.slice(version).flat()) {
      this.exec(statement);
    }
    this.exec(
      "INSERT INTO overlay_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      String(schemaVersion),
    );
  }

  private upgrade() {
    const version = this.storedVersion();
    if (version > schemaVersion) {
      refuse(`overlay schema ${String(version)} is newer than this code`);
    }
    if (version > 0 && version < schemaVersion) {
      this.ctx.storage.transactionSync(() => {
        this.migrateFrom(version);
      });
    }
  }

  private lifetimeMs() {
    const seconds = Number(this.env.SANDBOX_LIFETIME_SECONDS);
    return Number.isSafeInteger(seconds) &&
      seconds > 0 &&
      seconds <= maxLifetimeSeconds
      ? seconds * 1000
      : refuse("SANDBOX_LIFETIME_SECONDS must be 1 to 86400");
  }

  private async write(change: (now: string) => void) {
    const fresh = this.storedVersion() === 0;
    const now = Date.now();
    const lifetime = this.lifetimeMs();
    this.ctx.storage.transactionSync(() => {
      if (fresh) {
        this.migrateFrom(0);
        this.exec(
          "INSERT INTO overlay_meta (key, value) VALUES ('first_change_at', ?)",
          new Date(now).toISOString(),
        );
      }
      change(new Date(now).toISOString());
    });
    if (fresh) {
      this.meter.alarmsSet += 1;
      await this.ctx.storage.setAlarm(now + lifetime);
    }
  }

  private overlay(): Overlay {
    if (this.storedVersion() === 0) {
      return emptyOverlay;
    }
    return {
      ticketChanges: this.exec(
        "SELECT ticket_id, priority, team, status, changed_at FROM ticket_changes",
      ),
      notes: this.exec(
        "SELECT id, ticket_id, body, written_at FROM notes ORDER BY id",
      ),
      erasures: this.exec("SELECT customer_id, erased_at FROM erasures"),
      credits: this.exec(
        "SELECT id, order_id, cents, credited_at FROM credits ORDER BY id",
      ),
      creditItems: this.exec(
        "SELECT credit_id, sku, quantity FROM credit_items",
      ),
      chargeDays: this.exec(
        "SELECT customer_id, day, changed_at FROM charge_days",
      ),
    };
  }

  tickets(): TicketView[] {
    const overlay = this.overlay();
    const redact = redactorFor(overlay);
    return [...seedTickets.values()].map((ticket) =>
      mergeTicket(ticket, overlay, redact),
    );
  }

  ticket(id: string): TicketView | null {
    const ticket = seedTickets.get(id);
    if (ticket === undefined) {
      return null;
    }
    const overlay = this.overlay();
    return mergeTicket(ticket, overlay, redactorFor(overlay));
  }

  customers(): CustomerView[] {
    const overlay = this.overlay();
    const redact = redactorFor(overlay);
    return [...seedCustomers.values()].flatMap(
      (customer) => mergeCustomer(customer, overlay, redact) ?? [],
    );
  }

  customer(id: string): CustomerView | null {
    const customer = seedCustomers.get(id);
    if (customer === undefined) {
      return null;
    }
    const overlay = this.overlay();
    return mergeCustomer(customer, overlay, redactorFor(overlay));
  }

  orders(): OrderView[] {
    const overlay = this.overlay();
    return [...seedOrders.values()].map((order) => mergeOrder(order, overlay));
  }

  order(id: string): OrderView | null {
    const order = seedOrders.get(id);
    return order === undefined ? null : mergeOrder(order, this.overlay());
  }

  async setTicketFields(
    ticketId: string,
    fields: { readonly priority?: Priority; readonly team?: Team },
  ) {
    const ticket = known(seedTickets, ticketId, "ticket");
    const priority = fields.priority ?? null;
    const team = fields.team ?? null;
    if (priority !== null && !priorities.includes(priority)) {
      refuse("unknown priority");
    }
    if (team !== null && !teams.includes(team)) {
      refuse("unknown team");
    }
    if (priority === null && team === null) {
      refuse("nothing to change");
    }
    await this.write((now) => {
      this.exec(
        "INSERT INTO ticket_changes (ticket_id, priority, team, changed_at) VALUES (?, ?, ?, ?) ON CONFLICT (ticket_id) DO UPDATE SET priority = coalesce(excluded.priority, priority), team = coalesce(excluded.team, team), changed_at = excluded.changed_at",
        ticket.id,
        priority,
        team,
        now,
      );
    });
  }

  async closeTicket(ticketId: string) {
    const ticket = known(seedTickets, ticketId, "ticket");
    await this.write((now) => {
      this.exec(
        "INSERT INTO ticket_changes (ticket_id, status, changed_at) VALUES (?, 'closed', ?) ON CONFLICT (ticket_id) DO UPDATE SET status = 'closed', changed_at = excluded.changed_at",
        ticket.id,
        now,
      );
    });
  }

  async addNote(ticketId: string, body: string) {
    const ticket = known(seedTickets, ticketId, "ticket");
    if (typeof body !== "string" || body.trim() === "") {
      refuse("a note needs text");
    }
    await this.write((now) => {
      this.exec(
        "INSERT INTO notes (ticket_id, body, written_at) VALUES (?, ?, ?)",
        ticket.id,
        body,
        now,
      );
    });
  }

  async recordCredit(
    orderId: string,
    cents: number,
    items: readonly CreditedItem[],
  ) {
    const seedOrder = known(seedOrders, orderId, "order");
    const amount = positiveInteger(cents, "a credit");
    const order = mergeOrder(seedOrder, this.overlay());
    if (amount > order.totalCents - order.refundedCents) {
      refuse("a credit cannot exceed what is left on the order (KB-01)");
    }
    if (items.length > 0 && order.credits.some(({ items }) => items === null)) {
      refuse("an earlier credit on this order covers items nobody recorded");
    }
    const credited = creditedUnits(order);
    for (const item of items) {
      const line = order.lines.find(({ sku }) => sku === item.sku);
      const quantity = positiveInteger(item.quantity, "a quantity");
      if (line === undefined) {
        refuse(`${String(item.sku)} is not on the order`);
      }
      if (quantity > (line?.quantity ?? 0) - (credited.get(item.sku) ?? 0)) {
        refuse(`${item.sku} was already credited (KB-01)`);
      }
    }
    await this.write((now) => {
      const [credit] = this.exec<{ id: number }>(
        "INSERT INTO credits (order_id, cents, credited_at) VALUES (?, ?, ?) RETURNING id",
        order.id,
        amount,
        now,
      );
      for (const item of items) {
        this.exec(
          "INSERT INTO credit_items (credit_id, sku, quantity) VALUES (?, ?, ?)",
          credit?.id ?? null,
          item.sku,
          item.quantity,
        );
      }
    });
  }

  async setChargeDay(customerId: string, day: number) {
    const customer = known(seedCustomers, customerId, "customer");
    if (customer.subscription === null) {
      refuse("the customer has no Monthly Tin");
    }
    if (!Number.isSafeInteger(day) || day < 1 || day > 28) {
      refuse("a charge day is from the 1st to the 28th (KB-06)");
    }
    await this.write((now) => {
      this.exec(
        "INSERT INTO charge_days (customer_id, day, changed_at) VALUES (?, ?, ?) ON CONFLICT (customer_id) DO UPDATE SET day = excluded.day, changed_at = excluded.changed_at",
        customer.id,
        day,
        now,
      );
    });
  }

  async eraseCustomer(customerId: string) {
    const customer = known(seedCustomers, customerId, "customer");
    await this.write((now) => {
      this.exec(
        "INSERT INTO erasures (customer_id, erased_at) VALUES (?, ?) ON CONFLICT (customer_id) DO NOTHING",
        customer.id,
        now,
      );
    });
  }

  async reset() {
    if (this.storedVersion() > 0) {
      this.ctx.storage.transactionSync(() => {
        for (const table of overlayTables) {
          this.exec(`DELETE FROM ${table}`);
        }
      });
    }
    await this.ctx.storage.deleteAll();
  }

  override async alarm() {
    await this.reset();
  }

  async expiresAt(): Promise<number | null> {
    return this.ctx.storage.getAlarm();
  }

  usage(): Usage {
    return { ...this.meter };
  }
}
