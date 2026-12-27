import { DurableObject } from "cloudflare:workers";
import {
  type Admission,
  Ledger,
  type LedgerReport,
  type LedgerStore,
  type Ticket,
  type Who,
} from "./quota.ts";

export const quotaTables = [
  "quota_days",
  "quota_counters",
  "quota_sandboxes",
] as const;

const schema = [
  "CREATE TABLE IF NOT EXISTS quota_days (day TEXT PRIMARY KEY, salt BLOB NOT NULL, site TEXT NOT NULL DEFAULT '{}') WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS quota_counters (day TEXT NOT NULL, name TEXT NOT NULL, value INTEGER NOT NULL CHECK (value >= 0), PRIMARY KEY (day, name)) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS quota_sandboxes (day TEXT NOT NULL, sandbox TEXT NOT NULL, PRIMARY KEY (day, sandbox)) WITHOUT ROWID",
];

export const sqlLedgerStore = (sql: SqlStorage): LedgerStore => {
  let written = 0;
  let read = 0;
  const run = <Row>(query: string, ...bindings: SqlStorageValue[]): Row[] => {
    const cursor = sql.exec(query, ...bindings);
    const rows = cursor.toArray();
    written += cursor.rowsWritten;
    read += cursor.rowsRead;
    return rows as Row[];
  };
  for (const statement of schema) {
    run(statement);
  }
  return {
    load: (day) => {
      const [stored] = run<{ salt: ArrayBuffer; site: string }>(
        "SELECT salt, site FROM quota_days WHERE day = ?",
        day,
      );
      return {
        salt: stored === undefined ? null : new Uint8Array(stored.salt),
        site:
          stored === undefined
            ? {}
            : (JSON.parse(stored.site) as Record<string, number>),
        counters: new Map(
          run<{ name: string; value: number }>(
            "SELECT name, value FROM quota_counters WHERE day = ? AND name >= 'outcome:' AND name < 'outcome;'",
            day,
          ).map(({ name, value }) => [name, value]),
        ),
      };
    },
    loadCounter: (day, name) =>
      run<{ value: number }>(
        "SELECT value FROM quota_counters WHERE day = ? AND name = ?",
        day,
        name,
      )[0]?.value ?? null,
    hasSandbox: (day, sandbox) =>
      run(
        "SELECT 1 FROM quota_sandboxes WHERE day = ? AND sandbox = ?",
        day,
        sandbox,
      ).length > 0,
    saveSalt: (day, salt) => {
      run(
        "INSERT INTO quota_days (day, salt) VALUES (?, ?) ON CONFLICT (day) DO NOTHING",
        day,
        salt.slice().buffer,
      );
    },
    saveSite: (day, site) => {
      run(
        "UPDATE quota_days SET site = ? WHERE day = ?",
        JSON.stringify(site),
        day,
      );
    },
    saveCounter: (day, name, value) => {
      run(
        "INSERT INTO quota_counters (day, name, value) VALUES (?, ?, ?) ON CONFLICT (day, name) DO UPDATE SET value = excluded.value",
        day,
        name,
        value,
      );
    },
    saveSandbox: (day, sandbox) => {
      run(
        "INSERT INTO quota_sandboxes (day, sandbox) VALUES (?, ?) ON CONFLICT (day, sandbox) DO NOTHING",
        day,
        sandbox,
      );
    },
    dropBefore: (day) => {
      for (const table of quotaTables) {
        run(`DELETE FROM ${table} WHERE day < ?`, day);
      }
    },
    rowsWritten: () => written,
    rowsRead: () => read,
  };
};

const holdMs = 30_000;
const mostHeld = 1000;

export class Quota extends DurableObject<Env> {
  protected ledger: Ledger;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ledger = new Ledger(sqlLedgerStore(ctx.storage.sql));
  }

  private readonly held = new Map<string, number>();

  hold(key: string, at: number): boolean {
    for (const [name, until] of this.held) {
      if (until <= at) {
        this.held.delete(name);
      }
    }
    if (this.held.has(key)) {
      return false;
    }
    if (this.held.size >= mostHeld) {
      throw new Error("the table of holds is full");
    }
    this.held.set(key, at + holdMs);
    return true;
  }

  release(key: string): void {
    this.held.delete(key);
  }

  admit(ticket: Ticket): Admission {
    return this.ledger.admit(ticket);
  }

  spend(at: number, target: string | Who, units: number): void {
    this.ledger.spend(at, target, units);
  }

  report(at: number): LedgerReport {
    return this.ledger.report(at);
  }
}
