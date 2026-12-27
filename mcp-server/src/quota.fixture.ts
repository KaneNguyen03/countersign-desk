import { Ledger, type Ticket } from "./quota.ts";
import { Quota, sqlLedgerStore } from "./quota-object.ts";

export class RestartingQuota extends Quota {
  restart(): number {
    const store = sqlLedgerStore(this.ctx.storage.sql);
    this.ledger = new Ledger(store);
    return store.rowsRead();
  }

  admitMany(tickets: readonly Ticket[]): number {
    return tickets.filter((ticket) => this.admit(ticket).admitted).length;
  }
}

export default {
  fetch() {
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
