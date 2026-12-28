import { createHash } from "node:crypto";
import { DurableObject } from "cloudflare:workers";
import {
  type AccessRole,
  type CreditItem,
  type Priority,
  type Team,
  type ToolName,
  creditBases,
  creditRuling,
  mayApprove,
  toolNames,
  usd,
  world,
} from "@countersign-desk/core";
import {
  type ApprovalRow,
  type AuditEntry,
  type AuditPage,
  type AuditReason,
  type AuditRow,
  type CreditArguments,
  type DecisionRequest,
  type PageData,
  type Session,
  type SessionOpening,
  type Executed,
  type OutboxRow,
  type ProposalInput,
  type ProposalReview,
  type ProposalRow,
  type ProposalView,
  type Proposed,
  type CustomerOrders,
  type CustomerShown,
  type CustomerView,
  type Done,
  type Fields,
  type FieldsSet,
  type NoteWritten,
  type Overlay,
  type OrderView,
  type TicketView,
  auditReasons,
  canonicalJson,
  creditArgumentsOf,
  creditedUnits,
  decisionAction,
  duplicateChargeBasis,
  isErased,
  policyProposalOf,
  proposalHash,
  proposalIdOf,
  proposalLifetimeMs,
  proposalNumber,
  proposalView,
  replyProblem,
  customerOrdersRead,
  customerRead,
  emptyOverlay,
  freshSchema,
  hiddenByErasure,
  refusalReasons,
  sandboxNotStarted,
  sessionEnded,
  sessionLifetimeMs,
  signInCodeSeconds,
  signInUsed,
  signingRoles,
  newerSchema,
  notUpgraded,
  isRecordId,
  noteProblem,
  wellFormedTraceparent,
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

interface AuditSubject {
  readonly principal: string;
  readonly role: AccessRole;
  readonly tool: ToolName | "unknown" | typeof decisionAction;
  readonly record: string | null;
  readonly traceparent: string | null;
}

const sanitized = (entry: AuditEntry): AuditSubject => {
  return {
    principal: entry.principal,
    role: entry.role,
    tool: (toolNames as readonly unknown[]).includes(entry.tool)
      ? entry.tool
      : "unknown",
    record: isRecordId(entry.record) ? entry.record : null,
    traceparent: wellFormedTraceparent(entry.traceparent)
      ? entry.traceparent
      : null,
  };
};

interface Decision<T> {
  readonly reason: AuditReason;
  readonly why?: string;
  readonly produce?: (now: string) => T;
}

interface Inside {
  readonly overlay: Overlay;
  readonly now: string;
  readonly nowMs: number;
  readonly firstChange: string;
  readonly expired: boolean;
  readonly entry: AuditSubject;
}

const fromRead = <T>(read: Done<T>): Decision<T> => {
  if (read.refused !== undefined) {
    return { reason: read.refused };
  }
  const value = read.done as T;
  return { reason: "done", produce: () => value };
};

class Refusal extends Error {}

const replyProblemOf = (
  customer: string,
  body: string,
  overlay: Overlay,
): Decision<never> | null =>
  isErased(customer, overlay)
    ? { reason: "customer_erased" }
    : redactorFor(overlay)(body) !== body
      ? { reason: "invalid_arguments", why: hiddenByErasure }
      : null;

const creditedBy = (proposal: ProposalView, overlay: Overlay) => {
  const order =
    proposal.credit === null ? undefined : seedOrder(proposal.credit.orderId);
  const credits =
    order === undefined
      ? []
      : overlay.credits.filter((credit) => credit.order_id === order.id);
  const own = credits.find(
    (credit) =>
      proposal.status === "executed" &&
      credit.credited_at === proposal.executedAt &&
      credit.cents === proposal.credit?.amountCents,
  );
  if (order === undefined || own === undefined) {
    return null;
  }
  const beforeCents = credits
    .filter((credit) => credit.id < own.id)
    .reduce((sum, credit) => sum + credit.cents, order.refundedCents);
  return { beforeCents, afterCents: beforeCents + own.cents };
};

const customerShown = (
  row: ProposalRow,
  overlay: Overlay,
  redact: ReturnType<typeof redactorFor>,
): CustomerShown => {
  const earlier = creditArgumentsOf(row)?.first_ticket_id ?? null;
  const tickets = [row.ticket_id, ...(earlier === null ? [] : [earlier])]
    .map((id) => seedTicket(id))
    .flatMap((ticket) => (ticket === undefined ? [] : [ticket]));
  const record =
    tickets[0] === undefined ? undefined : seedCustomer(tickets[0].customer);
  const view =
    record === undefined ? null : mergeCustomer(record, overlay, redact);
  return {
    id: tickets[0]?.customer ?? "",
    name: view?.name ?? null,
    tickets: tickets.map((ticket) => ({
      id: ticket.id,
      messages: mergeTicket(ticket, overlay, redact).messages.flatMap(
        (message) =>
          message.from === "customer"
            ? [{ at: message.at, body: message.body }]
            : [],
      ),
    })),
  };
};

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

  protected now(): number {
    return Date.now();
  }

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
    for (const statement of version === 0
      ? freshSchema
      : migrations.slice(version).flat()) {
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
    if (!Number.isFinite(firstChange) || this.now() >= firstChange + lifetime) {
      await this.reset();
      return;
    }
    if ((await this.ctx.storage.getAlarm()) === null) {
      this.meter.alarmsSet += 1;
      await this.ctx.storage.setAlarm(firstChange + lifetime);
    }
    const version = Number(this.meta("schema_version") ?? 0);
    if (version > schemaVersion) {
      refuse(newerSchema(version));
    }
    if (version < schemaVersion) {
      try {
        this.ctx.storage.transactionSync(() => {
          this.migrateFrom(version);
        });
      } catch {
        refuse(notUpgraded);
      }
    }
  }

  private async write(
    change: (now: string, nowMs: number, firstChange: string) => void,
  ) {
    await this.prepare();
    const fresh = !this.hasOverlay();
    const now = this.now();
    const lifetime = this.lifetimeMs();
    this.ctx.storage.transactionSync(() => {
      if (fresh) {
        this.migrateFrom(0);
        this.exec(
          "INSERT INTO overlay_meta (key, value) VALUES ('first_change_at', ?)",
          new Date(now).toISOString(),
        );
      }
      change(
        new Date(now).toISOString(),
        now,
        this.meta("first_change_at") ?? "",
      );
    });
    if (fresh) {
      this.meter.alarmsSet += 1;
      await this.ctx.storage.setAlarm(now + lifetime);
    }
  }

  private async overlay(): Promise<Overlay> {
    await this.prepare();
    return this.hasOverlay() ? this.readOverlay() : emptyOverlay;
  }

  private readOverlay(): Overlay {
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

  private insertAudit(entry: AuditSubject, reason: AuditReason, now: string) {
    this.exec(
      "INSERT INTO audit_log (at, principal, role, tool, record, outcome, reason, traceparent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      now,
      entry.principal,
      entry.role,
      entry.tool,
      entry.record,
      outcomeOf(reason),
      reason,
      entry.traceparent,
    );
  }

  private async recorded<T>(
    entry: AuditSubject,
    decide: (inside: Inside) => Decision<T>,
  ): Promise<Done<T>> {
    try {
      let settled: Done<T> = { refused: "failed" };
      await this.write((now, nowMs, firstChange) => {
        const lifetime = this.lifetimeMs();
        const decision = decide({
          overlay: this.readOverlay(),
          now,
          nowMs,
          firstChange,
          expired: nowMs >= Date.parse(firstChange) + lifetime,
          entry,
        });
        settled =
          decision.produce !== undefined
            ? { done: decision.produce(now) }
            : decision.why === undefined
              ? { refused: decision.reason }
              : { refused: decision.reason, why: decision.why };
        this.insertAudit(entry, decision.reason, now);
      });
      return settled;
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

  private audited<T>(
    given: AuditEntry,
    decide: (inside: Inside) => Decision<T>,
  ): Promise<Done<T>> {
    return this.recorded(sanitized(given), decide);
  }

  readTickets(entry: AuditEntry): Promise<Done<TicketView[]>> {
    return this.audited(entry, ({ overlay }) => {
      const tickets = ticketsRead(overlay);
      return { reason: "done", produce: () => tickets };
    });
  }

  readTicket(entry: AuditEntry, id: string): Promise<Done<TicketView>> {
    return this.audited(entry, ({ overlay }) =>
      fromRead(ticketRead(overlay, id)),
    );
  }

  readCustomer(entry: AuditEntry, id: string): Promise<Done<CustomerView>> {
    return this.audited(entry, ({ overlay }) =>
      fromRead(customerRead(overlay, id)),
    );
  }

  readCustomerOrders(
    entry: AuditEntry,
    customerId: string,
    orderId?: string,
  ): Promise<Done<CustomerOrders>> {
    return this.audited(entry, ({ overlay }) =>
      fromRead(customerOrdersRead(overlay, customerId, orderId)),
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
    return this.audited(entry, ({ overlay }): Decision<NoteWritten> => {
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
      const [existing] = this.exec<{ id: number; written_at: string }>(
        "SELECT id, written_at FROM notes WHERE ticket_id = ? AND author = ? AND body = ? ORDER BY id LIMIT 1",
        ticket.id,
        entry.principal,
        body,
      );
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
    return this.audited(entry, ({ overlay }): Decision<FieldsSet> => {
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

  private proposalRow(id: number): ProposalRow | undefined {
    return this.exec<ProposalRow>(
      "SELECT id, kind, ticket_id, arguments, proposer, proposer_role, proposed_at, expires_at FROM proposals WHERE id = ?",
      id,
    )[0];
  }

  private approvalRow(id: number): ApprovalRow | undefined {
    return this.exec<ApprovalRow>(
      "SELECT proposal_id, decision, hash, first_change_at, approver, approver_role, decided_at, executed_at, executed_by, reason FROM approvals WHERE proposal_id = ?",
      id,
    )[0];
  }

  private shown(row: ProposalRow, inside: Inside): ProposalView {
    return proposalView(
      row,
      this.approvalRow(row.id),
      this.readOverlay(),
      inside.nowMs,
      inside.firstChange,
    );
  }

  private creditProblem(
    ticketId: string,
    given: CreditArguments,
    overlay: Overlay,
  ): Decision<never> | null {
    const ticket = seedTicket(ticketId);
    const order = seedOrder(given.order_id);
    if (ticket === undefined) {
      return { reason: "not_found" };
    }
    if (order === undefined) {
      return { reason: "order_not_found" };
    }
    const earlier =
      given.first_ticket_id === null
        ? ticket
        : seedTicket(given.first_ticket_id);
    if (
      earlier === undefined ||
      earlier.customer !== ticket.customer ||
      (given.first_ticket_id !== null && earlier.createdAt >= ticket.createdAt)
    ) {
      return {
        reason: "earlier_ticket_invalid",
        why: `first_ticket_id must name an earlier ticket of ${ticket.customer}, the customer of ${ticket.id}`,
      };
    }
    const merged = mergeOrder(order, overlay);
    const ruling = creditRuling({
      order: merged,
      customer: ticket.customer,
      basis: given.basis,
      items: given.items,
      wrote: earlier.messages
        .filter((message) => message.from === "customer")
        .map((message) => message.at),
      judgedAt: world.meta.asOf,
      credited: merged.credits.some(({ items }) => items === null)
        ? null
        : creditedUnits(merged),
      windowDays: world.policy.refundWindowDays,
    });
    if (ruling.refused !== undefined) {
      return { reason: ruling.refused, why: ruling.why };
    }
    return ruling.allowedCents === given.amount_cents
      ? null
      : {
          reason: "amount_not_allowed",
          why: `the policy allows ${usd(ruling.allowedCents)} (${String(ruling.allowedCents)} cents) for this credit, not ${usd(given.amount_cents)} (KB-01)`,
        };
  }

  private creditArguments(input: Record<string, unknown>) {
    const items: unknown = input["items"];
    if (
      typeof input["orderId"] !== "string" ||
      !(creditBases as readonly unknown[]).includes(input["basis"]) ||
      !Array.isArray(items) ||
      !Number.isSafeInteger(input["amountCents"]) ||
      (input["amountCents"] as number) < 1 ||
      (input["firstTicketId"] !== null &&
        typeof input["firstTicketId"] !== "string")
    ) {
      return null;
    }
    const list: CreditItem[] = [];
    for (const item of items as unknown[]) {
      const record: { sku?: unknown; quantity?: unknown } =
        typeof item === "object" && item !== null ? item : {};
      if (
        typeof record.sku !== "string" ||
        !Number.isSafeInteger(record.quantity) ||
        (record.quantity as number) < 1 ||
        list.some(({ sku }) => sku === record.sku)
      ) {
        return null;
      }
      list.push({ sku: record.sku, quantity: record.quantity as number });
    }
    if ((input["basis"] === "lost-parcel") !== (list.length === 0)) {
      return null;
    }
    const credit: CreditArguments = {
      amount_cents: input["amountCents"] as number,
      basis: input["basis"] as CreditArguments["basis"],
      first_ticket_id: input["firstTicketId"] as string | null,
      items: list.sort((a, b) => (a.sku < b.sku ? -1 : 1)),
      order_id: input["orderId"],
    };
    return credit;
  }

  private proposalArguments(
    input: Record<string, unknown>,
    inside: Inside,
  ): Decision<never> | Record<string, unknown> {
    const { overlay } = inside;
    const ticket = seedTicket(input["ticketId"]);
    if (ticket === undefined) {
      return { reason: "not_found" };
    }
    switch (input["kind"]) {
      case "reply": {
        const problem = replyProblem(input["body"]);
        if (problem !== null) {
          return { reason: "invalid_arguments", why: problem };
        }
        return (
          replyProblemOf(ticket.customer, String(input["body"]), overlay) ?? {
            body: input["body"],
          }
        );
      }
      case "close": {
        const closed = overlay.ticketChanges.some(
          (row) => row.ticket_id === ticket.id && row.status === "closed",
        );
        return closed ? { reason: "ticket_closed" } : {};
      }
      case "erase_customer": {
        const customer = seedCustomer(input["customerId"]);
        if (customer === undefined) {
          return { reason: "not_found" };
        }
        if (customer.id !== ticket.customer) {
          return { reason: "not_ticket_customer" };
        }
        return isErased(customer.id, overlay)
          ? { reason: "customer_erased" }
          : { customer_id: customer.id };
      }
      case "credit": {
        if (input["basis"] === duplicateChargeBasis) {
          return { reason: "no_basis" };
        }
        const credit = this.creditArguments(input);
        if (credit === null) {
          return { reason: "invalid_arguments" };
        }
        return this.creditProblem(ticket.id, credit, overlay) ?? { ...credit };
      }
      default:
        return { reason: "invalid_arguments" };
    }
  }

  propose(entry: AuditEntry, input: ProposalInput): Promise<Done<Proposed>> {
    return this.audited(entry, (inside): Decision<Proposed> => {
      if (inside.expired) {
        return { reason: "sandbox_expired" };
      }
      const given: Record<string, unknown> =
        typeof input === "object" && input !== null ? { ...input } : {};
      const made = this.proposalArguments(given, inside);
      if ("reason" in made && typeof made["reason"] === "string") {
        return made as Decision<never>;
      }
      const kind = given["kind"] as ProposalRow["kind"];
      const ticketId = given["ticketId"] as string;
      const text = canonicalJson(made);
      const [existing] = this.exec<ProposalRow>(
        "SELECT id, kind, ticket_id, arguments, proposer, proposer_role, proposed_at, expires_at FROM proposals WHERE proposer = ? AND kind = ? AND ticket_id = ? AND arguments = ? AND expires_at > ? AND id NOT IN (SELECT proposal_id FROM approvals) ORDER BY id DESC LIMIT 1",
        inside.entry.principal,
        kind,
        ticketId,
        text,
        inside.now,
      );
      if (existing !== undefined) {
        return {
          reason: "unchanged",
          produce: () => ({
            proposal: this.shown(existing, inside),
            created: false,
          }),
        };
      }
      return {
        reason: "done",
        produce: (now) => {
          const [row] = this.exec<ProposalRow>(
            "INSERT INTO proposals (kind, ticket_id, arguments, proposer, proposer_role, proposed_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id, kind, ticket_id, arguments, proposer, proposer_role, proposed_at, expires_at",
            kind,
            ticketId,
            text,
            inside.entry.principal,
            inside.entry.role,
            now,
            new Date(
              Math.min(
                inside.nowMs + proposalLifetimeMs,
                Date.parse(inside.firstChange) + this.lifetimeMs(),
              ),
            ).toISOString(),
          );
          return {
            proposal: this.shown(row ?? refuse("no proposal"), inside),
            created: true,
          };
        },
      };
    });
  }

  readProposal(entry: AuditEntry, id: string): Promise<Done<ProposalView>> {
    return this.audited(entry, (inside): Decision<ProposalView> => {
      const number = proposalNumber(id);
      const row = number === null ? undefined : this.proposalRow(number);
      return row === undefined
        ? { reason: "not_found" }
        : { reason: "done", produce: () => this.shown(row, inside) };
    });
  }

  private effectProblem(
    row: ProposalRow,
    overlay: Overlay,
  ): Decision<never> | null {
    const ticket = seedTicket(row.ticket_id);
    if (ticket === undefined) {
      return { reason: "not_found" };
    }
    const given = JSON.parse(row.arguments) as Record<string, unknown>;
    switch (row.kind) {
      case "reply":
        return replyProblemOf(ticket.customer, String(given["body"]), overlay);
      case "close":
        return overlay.ticketChanges.some(
          (change) =>
            change.ticket_id === ticket.id && change.status === "closed",
        )
          ? { reason: "ticket_closed", why: `${ticket.id} is already closed` }
          : null;
      case "erase_customer":
        return isErased(ticket.customer, overlay)
          ? { reason: "customer_erased" }
          : null;
      case "credit": {
        const credit = creditArgumentsOf(row);
        return credit === null
          ? { reason: "invalid_arguments" }
          : this.creditProblem(row.ticket_id, credit, overlay);
      }
    }
  }

  private effect(row: ProposalRow, now: string): string {
    const ticket = seedTicket(row.ticket_id) ?? refuse("unknown ticket");
    const given = JSON.parse(row.arguments) as Record<string, unknown>;
    switch (row.kind) {
      case "reply": {
        const [sent] = this.exec<{ id: number }>(
          "INSERT INTO outbox (proposal_id, ticket_id, customer_id, body, sent_at) VALUES (?, ?, ?, ?, ?) RETURNING id",
          row.id,
          ticket.id,
          ticket.customer,
          String(given["body"]),
          now,
        );
        return `The reply is in this sandbox's outbox as message ${String(sent?.id ?? 0)}, addressed to the account of ${ticket.customer}. Nothing was sent outside the sandbox.`;
      }
      case "close":
        this.exec(
          "INSERT INTO ticket_changes (ticket_id, status, changed_at) VALUES (?, 'closed', ?) ON CONFLICT (ticket_id) DO UPDATE SET status = 'closed', changed_at = excluded.changed_at",
          ticket.id,
          now,
        );
        return `${ticket.id} is closed.`;
      case "erase_customer":
        this.exec(
          "INSERT INTO erasures (customer_id, erased_at) VALUES (?, ?)",
          ticket.customer,
          now,
        );
        return `${ticket.customer} is erased in this sandbox.`;
      case "credit": {
        const credit = creditArgumentsOf(row) ?? refuse("no credit");
        const [made] = this.exec<{ id: number }>(
          "INSERT INTO credits (order_id, cents, credited_at) VALUES (?, ?, ?) RETURNING id",
          credit.order_id,
          credit.amount_cents,
          now,
        );
        for (const item of credit.items) {
          this.exec(
            "INSERT INTO credit_items (credit_id, sku, quantity) VALUES (?, ?, ?)",
            made?.id ?? null,
            item.sku,
            item.quantity,
          );
        }
        return `${usd(credit.amount_cents)} is credited on ${credit.order_id}.`;
      }
    }
  }

  executeProposal(entry: AuditEntry, id: string): Promise<Done<Executed>> {
    return this.audited(entry, (inside): Decision<Executed> => {
      const number = proposalNumber(id);
      const row = number === null ? undefined : this.proposalRow(number);
      if (row === undefined) {
        return { reason: "not_found" };
      }
      if (inside.expired) {
        return { reason: "sandbox_expired" };
      }
      const approval = this.approvalRow(row.id);
      const expired = inside.nowMs >= Date.parse(row.expires_at);
      if (
        approval?.executed_at !== null &&
        approval?.executed_at !== undefined
      ) {
        return {
          reason: "already_executed",
          why: `it ran at ${approval.executed_at}, and a proposal runs once`,
        };
      }
      if (approval === undefined) {
        return expired
          ? { reason: "proposal_expired" }
          : (this.effectProblem(row, inside.overlay) ?? {
              reason: "not_approved",
              produce: () => ({
                status: "pending",
                proposal: this.shown(row, inside),
              }),
            });
      }
      if (approval.decision !== "approved") {
        return { reason: "rejected" };
      }
      if (expired) {
        return { reason: "proposal_expired" };
      }
      if (approval.first_change_at !== inside.firstChange) {
        return { reason: "approval_mismatch" };
      }
      if (approval.hash !== proposalHash(inside.firstChange, row)) {
        return { reason: "approval_mismatch" };
      }
      if (approval.approver === row.proposer) {
        return { reason: "self_approval" };
      }
      if (!mayApprove(approval.approver_role, policyProposalOf(row))) {
        return { reason: "approval_role_refused" };
      }
      const problem = this.effectProblem(row, inside.overlay);
      if (problem !== null) {
        return problem;
      }
      return {
        reason: "done",
        produce: (now) => {
          const effect = this.effect(row, now);
          this.exec(
            "UPDATE approvals SET executed_at = ?, executed_by = ? WHERE proposal_id = ?",
            now,
            inside.entry.principal,
            row.id,
          );
          return {
            status: "executed",
            proposal: this.shown(row, inside),
            effect,
          };
        },
      };
    });
  }

  private liveSession(hash: unknown, nowMs: number): Session | undefined {
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) {
      return undefined;
    }
    const [row] = this.exec<{
      subject: string;
      role: Session["role"];
      began_at: string;
      ends_at: string;
    }>(
      "SELECT subject, role, began_at, ends_at FROM sessions WHERE id_hash = ?",
      hash,
    );
    return row === undefined || nowMs >= Date.parse(row.ends_at)
      ? undefined
      : {
          subject: row.subject,
          role: row.role,
          beganAt: row.began_at,
          endsAt: row.ends_at,
        };
  }

  async sessionOf(hash: string): Promise<Session | null> {
    return (await this.sessionNow(hash)) ?? null;
  }

  private async sessionNow(hash: unknown): Promise<Session | undefined> {
    try {
      await this.prepare();
      return this.hasOverlay() ? this.liveSession(hash, this.now()) : undefined;
    } catch (error) {
      throw new Error(
        error instanceof Refusal
          ? error.message
          : "the sandbox could not complete this request",
      );
    }
  }

  async recordDecision(request: DecisionRequest): Promise<Done<ProposalView>> {
    const given: Partial<DecisionRequest> =
      typeof request === "object" && request !== null ? request : {};
    const person = await this.sessionNow(given.sessionHash);
    if (person === undefined) {
      throw new Error(sessionEnded);
    }
    const number = proposalNumber(given.proposalId);
    const entry: AuditSubject = {
      principal: person.subject,
      role: person.role,
      tool: decisionAction,
      record: number === null ? null : proposalIdOf(number),
      traceparent: null,
    };
    return this.recorded(entry, (inside): Decision<ProposalView> => {
      const row = number === null ? undefined : this.proposalRow(number);
      if (row === undefined) {
        return { reason: "not_found" };
      }
      if (inside.expired) {
        return { reason: "sandbox_expired" };
      }
      if (this.approvalRow(row.id) !== undefined) {
        return { reason: "already_decided" };
      }
      if (inside.nowMs >= Date.parse(row.expires_at)) {
        return { reason: "proposal_expired" };
      }
      if (
        typeof given.shownHash !== "string" ||
        given.shownHash !== proposalHash(inside.firstChange, row)
      ) {
        return { reason: "approval_mismatch" };
      }
      if (person.subject === row.proposer) {
        return { reason: "self_approval" };
      }
      if (
        given.verdict !== "reject" &&
        !mayApprove(person.role, policyProposalOf(row))
      ) {
        return { reason: "approval_role_refused" };
      }
      const approved = given.verdict === "approve";
      if (approved) {
        const problem = this.effectProblem(row, inside.overlay);
        if (problem !== null) {
          return problem;
        }
      }
      const reason = given.reason ?? null;
      if (
        (given.verdict !== "approve" && given.verdict !== "reject") ||
        (approved
          ? reason !== null
          : !(refusalReasons as readonly unknown[]).includes(reason))
      ) {
        return { reason: "invalid_arguments" };
      }
      const shownHash = given.shownHash;
      return {
        reason: approved ? "approved" : "declined",
        produce: (now) => {
          this.exec(
            "INSERT INTO approvals (proposal_id, decision, hash, first_change_at, approver, approver_role, decided_at, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            row.id,
            approved ? "approved" : "rejected",
            shownHash,
            inside.firstChange,
            person.subject,
            person.role,
            now,
            reason,
          );
          return this.shown(row, inside);
        },
      };
    });
  }

  openSession(opening: SessionOpening): Promise<Session> {
    return this.guarded(async () => {
      const given: Partial<SessionOpening> =
        typeof opening === "object" && opening !== null ? opening : {};
      if (
        typeof given.hash !== "string" ||
        !/^[0-9a-f]{64}$/.test(given.hash) ||
        typeof given.subject !== "string" ||
        given.subject.length < 1 ||
        given.subject.length > 200 ||
        !given.subject.isWellFormed() ||
        !(signingRoles as readonly unknown[]).includes(given.role) ||
        (given.once !== undefined &&
          (typeof given.once !== "string" ||
            !/^[A-Za-z0-9_-]{22}$/.test(given.once))) ||
        (given.endsAt !== undefined &&
          (typeof given.endsAt !== "number" ||
            !Number.isSafeInteger(given.endsAt))) ||
        (given.madeAt !== undefined &&
          (typeof given.madeAt !== "number" ||
            !Number.isSafeInteger(given.madeAt)))
      ) {
        refuse("a session needs a hash, a subject and a role that may sign");
      }
      const hash = given.hash as string;
      const subject = given.subject as string;
      const role = given.role as Session["role"];
      const once =
        given.once === undefined
          ? null
          : createHash("sha256").update(given.once).digest("hex");
      if (once !== null) {
        await this.prepare();
        if (!this.hasOverlay()) {
          refuse(sandboxNotStarted);
        }
      }
      let session: Session | undefined;
      await this.write((now, nowMs, firstChange) => {
        if (
          given.madeAt !== undefined &&
          given.madeAt + 1000 < Date.parse(firstChange)
        ) {
          refuse(sandboxNotStarted);
        }
        if (once !== null) {
          this.exec(
            "DELETE FROM sign_in_codes WHERE used_at < ?",
            new Date(nowMs - 2 * signInCodeSeconds * 1000).toISOString(),
          );
          if (
            this.exec("SELECT 1 FROM sign_in_codes WHERE nonce_hash = ?", once)
              .length > 0
          ) {
            refuse(signInUsed);
          }
          this.exec(
            "INSERT INTO sign_in_codes (nonce_hash, used_at) VALUES (?, ?)",
            once,
            now,
          );
        }
        const endsAt = new Date(
          Math.min(
            nowMs + sessionLifetimeMs,
            Date.parse(firstChange) + this.lifetimeMs(),
            given.endsAt ?? Number.POSITIVE_INFINITY,
          ),
        ).toISOString();
        this.exec(
          "INSERT INTO sessions (id_hash, subject, role, began_at, ends_at) VALUES (?, ?, ?, ?, ?)",
          hash,
          subject,
          role,
          now,
          endsAt,
        );
        session = { subject, role, beganAt: now, endsAt };
      });
      return session ?? refuse("the session could not be opened");
    });
  }

  spendSignIn(once: string): Promise<void> {
    return this.guarded(async () => {
      await this.prepare();
      if (
        !this.hasOverlay() ||
        typeof once !== "string" ||
        !/^[A-Za-z0-9_-]{22}$/.test(once)
      ) {
        return;
      }
      await this.write((now) => {
        this.exec(
          "INSERT INTO sign_in_codes (nonce_hash, used_at) VALUES (?, ?) ON CONFLICT (nonce_hash) DO NOTHING",
          createHash("sha256").update(once).digest("hex"),
          now,
        );
      });
    });
  }

  closeSession(hash: string): Promise<void> {
    return this.guarded(async () => {
      await this.prepare();
      if (this.hasOverlay() && typeof hash === "string") {
        this.exec("DELETE FROM sessions WHERE id_hash = ?", hash);
      }
    });
  }

  approvalPage(sessionHash: string): Promise<PageData> {
    return this.guarded(async () => {
      await this.prepare();
      if (!this.hasOverlay()) {
        return { session: null, firstChangeAt: null, items: [] };
      }
      const nowMs = this.now();
      const firstChange = this.meta("first_change_at") ?? "";
      const session = this.liveSession(sessionHash, nowMs) ?? null;
      if (session === null) {
        return { session, firstChangeAt: firstChange, items: [] };
      }
      const rows = this.exec<ProposalRow>(
        "SELECT id, kind, ticket_id, arguments, proposer, proposer_role, proposed_at, expires_at FROM proposals ORDER BY id DESC",
      );
      const approvals = new Map(
        this.exec<ApprovalRow>(
          "SELECT proposal_id, decision, hash, first_change_at, approver, approver_role, decided_at, executed_at, executed_by, reason FROM approvals",
        ).map((approval) => [approval.proposal_id, approval]),
      );
      const overlay = this.readOverlay();
      const redact = redactorFor(overlay);
      return {
        session,
        firstChangeAt: firstChange,
        items: rows.map((row) => {
          const approval = approvals.get(row.id);
          const proposal = proposalView(
            row,
            approval,
            overlay,
            nowMs,
            firstChange,
          );
          const problem =
            proposal.status === "pending" || proposal.status === "approved"
              ? this.effectProblem(row, overlay)
              : null;
          return {
            proposal,
            proposer: row.proposer,
            proposerRole: row.proposer_role,
            hash: proposalHash(firstChange, row),
            approver: approval?.approver ?? null,
            approverRole: approval?.approver_role ?? null,
            cannotRun:
              problem === null
                ? null
                : { reason: problem.reason, why: problem.why ?? null },
            credited: creditedBy(proposal, overlay),
            customer: customerShown(row, overlay, redact),
          };
        }),
      };
    });
  }

  reviewProposal(id: string): Promise<ProposalReview | null> {
    return this.guarded(async () => {
      await this.prepare();
      const number = proposalNumber(id);
      if (!this.hasOverlay() || number === null) {
        return null;
      }
      const row = this.proposalRow(number);
      return row === undefined
        ? null
        : {
            proposal: proposalView(
              row,
              this.approvalRow(row.id),
              this.readOverlay(),
              this.now(),
              this.meta("first_change_at") ?? "",
            ),
            proposer: row.proposer,
            hash: proposalHash(this.meta("first_change_at") ?? "", row),
          };
    });
  }

  outbox(): Promise<OutboxRow[]> {
    return this.guarded(async () => {
      await this.prepare();
      if (!this.hasOverlay()) {
        return [];
      }
      const redact = redactorFor(this.readOverlay());
      return this.exec<{
        id: number;
        proposal_id: number;
        ticket_id: string;
        customer_id: string;
        body: string;
        sent_at: string;
      }>(
        "SELECT id, proposal_id, ticket_id, customer_id, body, sent_at FROM outbox ORDER BY id",
      ).map((row) => ({
        id: row.id,
        proposalId: proposalIdOf(row.proposal_id),
        ticket: row.ticket_id,
        customer: row.customer_id,
        body: { untrusted: redact(row.body), writtenBy: "caller" },
        sentAt: row.sent_at,
      }));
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
        "SELECT id, at, principal, role, tool, record, outcome, reason, traceparent FROM audit_log WHERE id < ? ORDER BY id DESC LIMIT ?",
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
