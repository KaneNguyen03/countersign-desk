import { DurableObject } from "cloudflare:workers";
import {
  type Priority,
  type Team,
  toolNames,
  world,
} from "@countersign-desk/core";
import {
  type AuditEntry,
  type AuditPage,
  type AuditReason,
  type AuditRow,
  type CustomerOrders,
  type CustomerView,
  type Done,
  type Fields,
  type FieldsSet,
  type NoteWritten,
  type Overlay,
  type OrderView,
  type TicketView,
  auditReasons,
  creditedUnits,
  customerOrdersRead,
  customerRead,
  emptyOverlay,
  isRecordId,
  noteProblem,
  wellFormedTraceparent,
  wellFormedTracestate,
  mergeCustomer,
  mergeOrder,
  mergeTicket,
  migrations,
  outcomeOf,
  overlayTables,
  priorities,
  redactorFor,
  schemaVersion,
  seedCustomer,
  seedOrder,
  seedTicket,
  teams,
  ticketRead,
  ticketsRead,
} from "./store.ts";

export interface Usage {
  readonly rowsRead: number;
  readonly rowsWritten: number;
  readonly alarmsSet: number;
}

export { maxNoteLength } from "./store.ts";
export const maxAuditPage = 100;

const maxLifetimeSeconds = 24 * 60 * 60;

const sanitized = (entry: AuditEntry): AuditEntry => {
  const traceparent = wellFormedTraceparent(entry.traceparent)
    ? entry.traceparent
    : null;
  return {
    principal: entry.principal,
    role: entry.role,
    tool: (toolNames as readonly unknown[]).includes(entry.tool)
      ? entry.tool
      : "unknown",
    record: isRecordId(entry.record) ? entry.record : null,
    traceparent,
    tracestate:
      traceparent !== null && wellFormedTracestate(entry.tracestate)
        ? entry.tracestate
        : null,
  };
};

interface Decision<T> {
  readonly reason: AuditReason;
  readonly produce?: (now: string) => T;
}

const fromRead = <T>(read: Done<T>): Decision<T> => {
  if (read.refused !== undefined) {
    return { reason: read.refused };
  }
  const value = read.done as T;
  return { reason: "done", produce: () => value };
};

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
      const problem = noteProblem(body);
      if (problem !== null) {
        refuse(problem);
      }
      const text = body;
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

  private insertAudit(entry: AuditEntry, reason: AuditReason, now: string) {
    this.exec(
      "INSERT INTO audit_log (at, principal, role, tool, record, outcome, reason, traceparent, tracestate) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      now,
      entry.principal,
      entry.role,
      entry.tool,
      entry.record,
      outcomeOf(reason),
      reason,
      entry.traceparent,
      entry.tracestate,
    );
  }

  private async audited<T>(
    given: AuditEntry,
    decide: (overlay: Overlay) => Decision<T>,
  ): Promise<Done<T>> {
    const entry = sanitized(given);
    try {
      const overlay = await this.overlay();
      const decision = decide(overlay);
      const ok = outcomeOf(decision.reason) === "ok";
      let result: T | undefined;
      await this.write((now) => {
        if (ok && decision.produce !== undefined) {
          result = decision.produce(now);
        }
        this.insertAudit(entry, decision.reason, now);
      });
      return ok ? { done: result as T } : { refused: decision.reason };
    } catch (error) {
      if (!(error instanceof Refusal)) {
        try {
          await this.write((now) => {
            this.insertAudit(entry, "failed", now);
          });
        } catch {
          console.error("the sandbox could not record a failed call");
        }
      }
      throw new Error(
        error instanceof Refusal
          ? error.message
          : "the sandbox could not complete this request",
      );
    }
  }

  readTickets(entry: AuditEntry): Promise<Done<TicketView[]>> {
    return this.audited(entry, (overlay) => {
      const tickets = ticketsRead(overlay);
      return { reason: "done", produce: () => tickets };
    });
  }

  readTicket(entry: AuditEntry, id: string): Promise<Done<TicketView>> {
    return this.audited(entry, (overlay) => fromRead(ticketRead(overlay, id)));
  }

  readCustomer(entry: AuditEntry, id: string): Promise<Done<CustomerView>> {
    return this.audited(entry, (overlay) =>
      fromRead(customerRead(overlay, id)),
    );
  }

  readCustomerOrders(
    entry: AuditEntry,
    customerId: string,
  ): Promise<Done<CustomerOrders>> {
    return this.audited(entry, (overlay) =>
      fromRead(customerOrdersRead(overlay, customerId)),
    );
  }

  recordCall(entry: AuditEntry, reason: AuditReason): Promise<Done<null>> {
    return this.audited(entry, () =>
      reason === "not_found"
        ? { reason: "not_found" }
        : { reason: "done", produce: () => null },
    );
  }

  refuseCall(entry: AuditEntry, reason: AuditReason): Promise<Done<null>> {
    return this.audited(entry, () => ({
      reason:
        auditReasons.includes(reason) && outcomeOf(reason) === "refused"
          ? reason
          : "invalid_arguments",
    }));
  }

  writeNote(
    entry: AuditEntry,
    ticketId: string,
    body: string,
  ): Promise<Done<NoteWritten>> {
    return this.audited(entry, (overlay): Decision<NoteWritten> => {
      const ticket = seedTicket(ticketId);
      if (ticket === undefined) {
        return { reason: "not_found" };
      }
      if (noteProblem(body) !== null) {
        return { reason: "invalid_arguments" };
      }
      const shown = (id: number, at: string): NoteWritten["note"] => ({
        id,
        at,
        body: { untrusted: redactorFor(overlay)(body), writtenBy: "caller" },
      });
      const [existing] = this.hasOverlay()
        ? this.exec<{ id: number; written_at: string }>(
            "SELECT id, written_at FROM notes WHERE ticket_id = ? AND author = ? AND body = ? ORDER BY id LIMIT 1",
            ticket.id,
            entry.principal,
            body,
          )
        : [];
      if (existing !== undefined) {
        return {
          reason: "unchanged",
          produce: () => ({
            note: shown(existing.id, existing.written_at),
            created: false,
          }),
        };
      }
      return {
        reason: "done",
        produce: (now) => {
          const [row] = this.exec<{ id: number }>(
            "INSERT INTO notes (ticket_id, body, written_at, author) VALUES (?, ?, ?, ?) RETURNING id",
            ticket.id,
            body,
            now,
            entry.principal,
          );
          return { note: shown(row?.id ?? 0, now), created: true };
        },
      };
    });
  }

  writeTicketFields(
    entry: AuditEntry,
    ticketId: string,
    fields: { readonly priority?: unknown; readonly team?: unknown },
  ): Promise<Done<FieldsSet>> {
    return this.audited(entry, (overlay): Decision<FieldsSet> => {
      const ticket = seedTicket(ticketId);
      if (ticket === undefined) {
        return { reason: "not_found" };
      }
      const given: { readonly priority?: unknown; readonly team?: unknown } =
        typeof fields === "object" && fields !== null ? fields : {};
      const keys = Object.keys(given);
      const allowed = (value: unknown, values: readonly string[]) =>
        value === null || (typeof value === "string" && values.includes(value));
      if (
        keys.length === 0 ||
        keys.some((key) => key !== "priority" && key !== "team") ||
        ("priority" in given && !allowed(given.priority, priorities)) ||
        ("team" in given && !allowed(given.team, teams))
      ) {
        return { reason: "invalid_arguments" };
      }
      const change = overlay.ticketChanges.find(
        (row) => row.ticket_id === ticket.id,
      );
      const stored: Fields = {
        priority: change?.priority ?? null,
        team: change?.team ?? null,
      };
      const next: Fields = {
        priority:
          "priority" in given
            ? (given.priority as Priority | null)
            : stored.priority,
        team: "team" in given ? (given.team as Team | null) : stored.team,
      };
      const read = (values: Fields): Fields => ({
        priority: values.priority ?? ticket.priority,
        team: values.team ?? ticket.team,
      });
      const before = read(stored);
      const after = read(next);
      if (next.priority === stored.priority && next.team === stored.team) {
        return {
          reason: "unchanged",
          produce: () => ({ before, after, changed: false }),
        };
      }
      return {
        reason: "done",
        produce: (now) => {
          this.exec(
            "INSERT INTO ticket_changes (ticket_id, priority, team, changed_at) VALUES (?, ?, ?, ?) ON CONFLICT (ticket_id) DO UPDATE SET priority = excluded.priority, team = excluded.team, changed_at = excluded.changed_at",
            ticket.id,
            next.priority,
            next.team,
            now,
          );
          return { before, after, changed: true };
        },
      };
    });
  }

  auditLog(
    page: { readonly before?: number; readonly limit?: number } = {},
  ): Promise<AuditPage> {
    return this.guarded(async () => {
      await this.prepare();
      if (!this.hasOverlay()) {
        return { entries: [], nextBefore: null };
      }
      const limit =
        Number.isSafeInteger(page.limit) &&
        (page.limit ?? 0) >= 1 &&
        (page.limit ?? 0) <= maxAuditPage
          ? (page.limit ?? maxAuditPage)
          : 50;
      const before =
        Number.isSafeInteger(page.before) && (page.before ?? 0) > 0
          ? (page.before ?? Number.MAX_SAFE_INTEGER)
          : Number.MAX_SAFE_INTEGER;
      const rows = this.exec<AuditRow>(
        "SELECT id, at, principal, role, tool, record, outcome, reason, traceparent, tracestate FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?",
        before,
        limit + 1,
      );
      const entries = rows.slice(0, limit);
      return {
        entries,
        nextBefore:
          rows.length > limit
            ? (entries[entries.length - 1]?.id ?? null)
            : null,
      };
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
