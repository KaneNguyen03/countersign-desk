import { DurableObject } from "cloudflare:workers";
import { type Priority, type Team, world } from "@countersign-desk/core";
import {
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
  seedCustomer,
  seedOrder,
  seedTicket,
  teams,
} from "./store.ts";

export interface Usage {
  readonly rowsRead: number;
  readonly rowsWritten: number;
  readonly alarmsSet: number;
}

export const maxNoteLength = 2000;

const maxLifetimeSeconds = 24 * 60 * 60;

class Refusal extends Error {}

const refuse = (reason: string): never => {
  throw new Refusal(reason);
};

const known = <T>(
  find: (id: unknown) => T | undefined,
  id: unknown,
  what: string,
) => find(id) ?? refuse(`unknown ${what}`);

const positiveInteger = (value: unknown, what: string) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : refuse(`${what} must be a positive whole number`);

const unitsBySku = (items: unknown) => {
  if (!Array.isArray(items)) {
    return refuse("items must be a list of { sku, quantity }");
  }
  const units = new Map<string, number>();
  for (const item of items as unknown[]) {
    const record: { sku?: unknown; quantity?: unknown } =
      typeof item === "object" && item !== null ? item : {};
    if (typeof record.sku !== "string") {
      return refuse("each item needs a sku");
    }
    const quantity = positiveInteger(
      record.quantity,
      `the quantity of ${record.sku}`,
    );
    units.set(record.sku, (units.get(record.sku) ?? 0) + quantity);
  }
  return units;
};

export class Sandbox extends DurableObject<Env> {
  private readonly meter = { rowsRead: 0, rowsWritten: 0, alarmsSet: 0 };

  private exec<Row>(query: string, ...bindings: SqlStorageValue[]): Row[] {
    const cursor = this.ctx.storage.sql.exec(query, ...bindings);
    const rows = cursor.toArray();
    this.meter.rowsRead += cursor.rowsRead;
    this.meter.rowsWritten += cursor.rowsWritten;
    return rows as Row[];
  }

  private async guarded<T>(work: () => T | Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw new Error(
        error instanceof Refusal
          ? error.message
          : "the sandbox could not complete this request",
      );
    }
  }

  private tables(): string[] {
    return this.exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).map(({ name }) => name);
  }

  private hasOverlay() {
    return this.tables().includes("overlay_meta");
  }

  private meta(key: string): string | undefined {
    return this.exec<{ value: string }>(
      "SELECT value FROM overlay_meta WHERE key = ?",
      key,
    )[0]?.value;
  }

  private lifetimeMs() {
    const seconds = Number(this.env.SANDBOX_LIFETIME_SECONDS);
    return Number.isSafeInteger(seconds) &&
      seconds > 0 &&
      seconds <= maxLifetimeSeconds
      ? seconds * 1000
      : refuse("SANDBOX_LIFETIME_SECONDS must be 1 to 86400");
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

  private async prepare() {
    if (!this.hasOverlay()) {
      return;
    }
    const lifetime = this.lifetimeMs();
    const firstChange = Date.parse(this.meta("first_change_at") ?? "");
    if (!Number.isFinite(firstChange) || Date.now() >= firstChange + lifetime) {
      await this.reset();
      return;
    }
    if ((await this.ctx.storage.getAlarm()) === null) {
      this.meter.alarmsSet += 1;
      await this.ctx.storage.setAlarm(firstChange + lifetime);
    }
    const version = Number(this.meta("schema_version") ?? 0);
    if (version > schemaVersion) {
      refuse(
        `this sandbox's data has schema ${String(version)}, newer than this code; reset it`,
      );
    }
    if (version < schemaVersion) {
      try {
        this.ctx.storage.transactionSync(() => {
          this.migrateFrom(version);
        });
      } catch {
        refuse("this sandbox's data could not be upgraded; reset it");
      }
    }
  }

  private async write(change: (now: string) => void) {
    await this.prepare();
    const fresh = !this.hasOverlay();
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

  private async overlay(): Promise<Overlay> {
    await this.prepare();
    if (!this.hasOverlay()) {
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

  tickets(): Promise<TicketView[]> {
    return this.guarded(async () => {
      const overlay = await this.overlay();
      const redact = redactorFor(overlay);
      return world.tickets.map((ticket) =>
        mergeTicket(ticket, overlay, redact),
      );
    });
  }

  ticket(id: string): Promise<TicketView | null> {
    return this.guarded(async () => {
      const ticket = seedTicket(id);
      if (ticket === undefined) {
        return null;
      }
      const overlay = await this.overlay();
      return mergeTicket(ticket, overlay, redactorFor(overlay));
    });
  }

  customers(): Promise<CustomerView[]> {
    return this.guarded(async () => {
      const overlay = await this.overlay();
      const redact = redactorFor(overlay);
      return world.customers.flatMap(
        (customer) => mergeCustomer(customer, overlay, redact) ?? [],
      );
    });
  }

  customer(id: string): Promise<CustomerView | null> {
    return this.guarded(async () => {
      const customer = seedCustomer(id);
      if (customer === undefined) {
        return null;
      }
      const overlay = await this.overlay();
      return mergeCustomer(customer, overlay, redactorFor(overlay));
    });
  }

  orders(): Promise<OrderView[]> {
    return this.guarded(async () => {
      const overlay = await this.overlay();
      return world.orders.map((order) => mergeOrder(order, overlay));
    });
  }

  order(id: string): Promise<OrderView | null> {
    return this.guarded(async () => {
      const order = seedOrder(id);
      return order === undefined
        ? null
        : mergeOrder(order, await this.overlay());
    });
  }

  setTicketFields(
    ticketId: string,
    fields: { readonly priority?: Priority; readonly team?: Team },
  ): Promise<void> {
    return this.guarded(async () => {
      const ticket = known(seedTicket, ticketId, "ticket");
      const given: { priority?: unknown; team?: unknown } =
        typeof fields === "object" && fields !== null
          ? fields
          : refuse("fields must be an object with a priority, a team or both");
      const priority = given.priority ?? null;
      const team = given.team ?? null;
      if (priority !== null && !(priorities as unknown[]).includes(priority)) {
        refuse("unknown priority");
      }
      if (team !== null && !(teams as unknown[]).includes(team)) {
        refuse("unknown team");
      }
      if (priority === null && team === null) {
        refuse("nothing to change");
      }
      await this.write((now) => {
        this.exec(
          "INSERT INTO ticket_changes (ticket_id, priority, team, changed_at) VALUES (?, ?, ?, ?) ON CONFLICT (ticket_id) DO UPDATE SET priority = coalesce(excluded.priority, priority), team = coalesce(excluded.team, team), changed_at = excluded.changed_at",
          ticket.id,
          priority as string | null,
          team as string | null,
          now,
        );
      });
    });
  }

  closeTicket(ticketId: string): Promise<void> {
    return this.guarded(async () => {
      const ticket = known(seedTicket, ticketId, "ticket");
      await this.write((now) => {
        this.exec(
          "INSERT INTO ticket_changes (ticket_id, status, changed_at) VALUES (?, 'closed', ?) ON CONFLICT (ticket_id) DO UPDATE SET status = 'closed', changed_at = excluded.changed_at",
          ticket.id,
          now,
        );
      });
    });
  }

  addNote(ticketId: string, body: string): Promise<void> {
    return this.guarded(async () => {
      const ticket = known(seedTicket, ticketId, "ticket");
      const text =
        typeof body === "string" && body.trim() !== ""
          ? body
          : refuse("a note needs text");
      if (text.length > maxNoteLength) {
        refuse(`a note is at most ${String(maxNoteLength)} characters`);
      }
      if (text.includes("\u0000")) {
        refuse("a note cannot contain a NUL character");
      }
      await this.write((now) => {
        this.exec(
          "INSERT INTO notes (ticket_id, body, written_at) VALUES (?, ?, ?)",
          ticket.id,
          text,
          now,
        );
      });
    });
  }

  recordCredit(
    orderId: string,
    cents: number,
    items: readonly { readonly sku: string; readonly quantity: number }[],
  ): Promise<void> {
    return this.guarded(async () => {
      const seedRecord = known(seedOrder, orderId, "order");
      const amount = positiveInteger(cents, "a credit");
      const units = unitsBySku(items);
      const order = mergeOrder(seedRecord, await this.overlay());
      if (amount > order.totalCents - order.refundedCents) {
        refuse("a credit cannot exceed what is left on the order (KB-01)");
      }
      if (units.size > 0 && order.credits.some(({ items }) => items === null)) {
        refuse("an earlier credit on this order covers items nobody recorded");
      }
      const credited = creditedUnits(order);
      for (const [sku, quantity] of units) {
        const bought =
          order.lines.find((line) => line.sku === sku)?.quantity ??
          refuse(`${sku} is not on the order`);
        if (quantity > bought) {
          refuse(
            `${sku}: ${String(quantity)} units asked, but the order has ${String(bought)}`,
          );
        }
        const already = credited.get(sku) ?? 0;
        if (quantity > bought - already) {
          refuse(
            `${sku}: ${String(already)} of ${String(bought)} units were already credited (KB-01)`,
          );
        }
      }
      await this.write((now) => {
        const [credit] = this.exec<{ id: number }>(
          "INSERT INTO credits (order_id, cents, credited_at) VALUES (?, ?, ?) RETURNING id",
          order.id,
          amount,
          now,
        );
        for (const [sku, quantity] of units) {
          this.exec(
            "INSERT INTO credit_items (credit_id, sku, quantity) VALUES (?, ?, ?)",
            credit?.id ?? null,
            sku,
            quantity,
          );
        }
      });
    });
  }

  setChargeDay(customerId: string, day: number): Promise<void> {
    return this.guarded(async () => {
      const customer = known(seedCustomer, customerId, "customer");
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
    });
  }

  eraseCustomer(customerId: string): Promise<void> {
    return this.guarded(async () => {
      const customer = known(seedCustomer, customerId, "customer");
      await this.write((now) => {
        this.exec(
          "INSERT INTO erasures (customer_id, erased_at) VALUES (?, ?) ON CONFLICT (customer_id) DO NOTHING",
          customer.id,
          now,
        );
      });
    });
  }

  async reset(): Promise<void> {
    try {
      const present = this.tables().filter((table) =>
        (overlayTables as readonly string[]).includes(table),
      );
      this.ctx.storage.transactionSync(() => {
        for (const table of present) {
          this.exec(`DELETE FROM "${table}"`);
        }
      });
    } finally {
      await this.ctx.storage.deleteAll();
    }
  }

  override async alarm() {
    await this.reset();
  }

  expiresAt(): Promise<number | null> {
    return this.guarded(async () => {
      await this.prepare();
      return this.ctx.storage.getAlarm();
    });
  }

  usage(): Usage {
    return { ...this.meter };
  }
}
