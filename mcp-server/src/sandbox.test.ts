import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { world } from "@countersign-desk/core";
import type { TamperingSandbox } from "./tamper.fixture.ts";
import {
  emptyOverlay,
  mergeCustomer,
  mergeOrder,
  mergeTicket,
  migrations,
  schemaVersion,
  seedTicket,
} from "./store.ts";

type Server = ReturnType<typeof createTestHarness>;

const start = async (vars: Record<string, number> = {}) => {
  const server = createTestHarness({
    workers: [{ configPath: "mcp-server/wrangler.jsonc", vars }],
  });
  await server.listen();
  const worker = server.getWorker<Env>();
  const env = await worker.getEnv();
  return { server, worker, env };
};

let server: Server;
let worker: Awaited<ReturnType<typeof start>>["worker"];
let env: Env;

beforeAll(async () => {
  ({ server, worker, env } = await start());
});

afterAll(async () => {
  await server.close();
});

const plain = async <T>(value: Promise<T>): Promise<T> =>
  JSON.parse(JSON.stringify(await value)) as T;

const sandbox = (name: string) => env.SANDBOX.get(env.SANDBOX.idFromName(name));

const usage = (name: string) => plain(sandbox(name).usage());

const sql = async (name: string, query: string, ...bindings: string[]) =>
  (await worker.getDurableObjectStorage("SANDBOX", { name })).exec(
    query,
    ...bindings,
  );

const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

const plant = async (
  name: string,
  version: number,
  firstChangeAt: string,
  ...extra: string[]
) => {
  for (const statement of migrations.slice(0, version).flat()) {
    await sql(name, statement);
  }
  await sql(
    name,
    "INSERT INTO overlay_meta (key, value) VALUES ('schema_version', ?), ('first_change_at', ?)",
    String(version),
    firstChangeAt,
  );
  await sql(
    name,
    "INSERT INTO ticket_changes (ticket_id, priority, changed_at) VALUES ('T-1007', 'high', ?)",
    firstChangeAt,
  );
  for (const statement of extra) {
    await sql(name, statement);
  }
  await worker.evictDurableObject("SANDBOX", { name });
};

const waitUntil = async (done: () => Promise<boolean>, waitMs = 20_000) => {
  const deadline = Date.now() + waitMs;
  while (!(await done()) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return done();
};

const tablesOf = async (name: string) =>
  (
    await sql(
      name,
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    )
  )
    .map((row) => String(row.name))
    .filter((table) => table !== "__miniflare_do_name");

const readEverything = async (name: string) => {
  const stub = sandbox(name);
  return {
    tickets: await plain(stub.tickets()),
    customers: await plain(stub.customers()),
    orders: await plain(stub.orders()),
    ticket: await plain(stub.ticket("T-1007")),
    customer: await plain(stub.customer("C-0061")),
    order: await plain(stub.order("KC-10482")),
    expiresAt: await stub.expiresAt(),
  };
};

const identity = (text: string) => text;

const seedView = {
  tickets: world.tickets.map((ticket) =>
    mergeTicket(ticket, emptyOverlay, identity),
  ),
  customers: world.customers.flatMap(
    (customer) => mergeCustomer(customer, emptyOverlay, identity) ?? [],
  ),
  orders: world.orders.map((order) => mergeOrder(order, emptyOverlay)),
};

const changeEverything = async (name: string) => {
  const stub = sandbox(name);
  await stub.setTicketFields("T-1007", { priority: "high", team: "orders" });
  await stub.addNote("T-1007", "Grinder photo received.");
  await stub.recordCredit("KC-10482", 1800, [{ sku: "KC-GR-02", quantity: 1 }]);
  await stub.setChargeDay("C-0012", 15);
  await stub.eraseCustomer("C-0035");
  await stub.closeTicket("T-1044");
};

describe("the mcp-server Worker", () => {
  it("refuses every host, on every path, while its configuration names none", async () => {
    expect((await worker.fetch("http://example.com/")).status).toBe(403);
    const response = await worker.fetch("http://example.com/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(403);
  });
});

describe("opening and reading a sandbox", () => {
  it("writes no row, creates no table and sets no alarm", async () => {
    const read = await readEverything("reader");
    expect(read.tickets).toEqual(seedView.tickets);
    expect(read.customers).toEqual(seedView.customers);
    expect(read.orders).toEqual(seedView.orders);
    expect(read.expiresAt).toBeNull();
    const counted = await usage("reader");
    expect(counted.rowsWritten).toBe(0);
    expect(counted.alarmsSet).toBe(0);
    expect(await tablesOf("reader")).toEqual([]);
  });
});

describe("two sandboxes", () => {
  it("never see each other's changes", async () => {
    await changeEverything("left");
    await sandbox("right").setTicketFields("T-1007", { priority: "low" });

    const left = await readEverything("left");
    const right = await readEverything("right");
    expect(left.ticket?.priority).toBe("high");
    expect(left.ticket?.notes).toHaveLength(1);
    expect(right.ticket?.priority).toBe("low");
    expect(right.ticket?.team).toBeNull();
    expect(right.ticket?.notes).toEqual([]);
    expect(right.order?.refundedCents).toBe(0);
    expect(right.customers).toEqual(seedView.customers);
    expect(left.customers).toHaveLength(seedView.customers.length - 1);
    expect(await readEverything("untouched")).toMatchObject({
      tickets: seedView.tickets,
      customers: seedView.customers,
      orders: seedView.orders,
    });
  });
});

describe("reset", () => {
  it("leaves no table, row or alarm, and the seed shows again", async () => {
    await changeEverything("resetting");
    expect(await sandbox("resetting").expiresAt()).not.toBeNull();
    expect(await tablesOf("resetting")).toContain("ticket_changes");

    await sandbox("resetting").reset();

    expect(await tablesOf("resetting")).toEqual([]);
    const read = await readEverything("resetting");
    expect(read.expiresAt).toBeNull();
    expect(read.tickets).toEqual(seedView.tickets);
    expect(read.customers).toEqual(seedView.customers);
    expect(read.orders).toEqual(seedView.orders);
  });
});

describe("the 24-hour deletion", () => {
  it("is set 24 hours after the first change and not moved by later ones", async () => {
    const stub = sandbox("expiring");
    await stub.addNote("T-1001", "First change.");
    const [first] = await sql(
      "expiring",
      "SELECT value FROM overlay_meta WHERE key = 'first_change_at'",
    );
    const due = Date.parse(String(first?.value)) + 24 * 60 * 60 * 1000;
    expect(await stub.expiresAt()).toBe(due);
    await stub.setTicketFields("T-1001", { team: "orders" });
    expect(await stub.expiresAt()).toBe(due);
  });

  it("deletes the overlay when the alarm fires, whatever its schema", async () => {
    const lifetimeSeconds = 15;
    const short = await start({ SANDBOX_LIFETIME_SECONDS: lifetimeSeconds });
    try {
      const stubOf = (name: string) =>
        short.env.SANDBOX.get(short.env.SANDBOX.idFromName(name));
      const storageOf = (name: string) =>
        short.worker.getDurableObjectStorage("SANDBOX", { name });
      const userTables = async (name: string) =>
        (await (await storageOf(name)).exec("SELECT name FROM sqlite_master"))
          .map((row) => String(row.name))
          .filter((table) => table !== "__miniflare_do_name");

      await stubOf("fleeting").setTicketFields("T-1007", {
        priority: "urgent",
      });
      expect((await stubOf("fleeting").ticket("T-1007"))?.priority).toBe(
        "urgent",
      );

      const plantShort = async (
        name: string,
        version: number,
        stored: string,
        ...extra: string[]
      ) => {
        const storage = await storageOf(name);
        for (const statement of migrations.slice(0, version).flat()) {
          await storage.exec(statement);
        }
        await storage.exec(
          "INSERT INTO overlay_meta (key, value) VALUES ('schema_version', ?), ('first_change_at', ?)",
          stored,
          new Date().toISOString(),
        );
        for (const statement of extra) {
          await storage.exec(statement);
        }
        await short.worker.evictDurableObject("SANDBOX", { name });
      };
      await plantShort("newer", schemaVersion, String(schemaVersion + 1));
      await plantShort(
        "failed-upgrade",
        1,
        "1",
        "CREATE TABLE charge_days (planted INTEGER)",
      );
      await expect(stubOf("newer").tickets()).rejects.toThrow(
        /newer than this code/,
      );
      await expect(stubOf("failed-upgrade").tickets()).rejects.toThrow(
        /could not be upgraded/,
      );

      for (const name of ["fleeting", "newer", "failed-upgrade"]) {
        const gone = await waitUntil(
          async () => (await userTables(name)).length === 0,
          (lifetimeSeconds + 30) * 1000,
        );
        expect([name, gone]).toEqual([name, true]);
      }
      expect(await stubOf("fleeting").expiresAt()).toBeNull();
      expect((await stubOf("fleeting").ticket("T-1007"))?.priority).toBeNull();
    } finally {
      await short.server.close();
    }
  }, 150_000);
});

describe("the seed", () => {
  it("cannot be changed through a sandbox", async () => {
    const stub = sandbox("mutator");
    const ticket = await stub.ticket("T-1007");
    if (ticket === null) {
      throw new Error("T-1007 is missing");
    }
    Object.assign(ticket, { priority: "urgent", subject: "changed" });
    await changeEverything("mutator");
    expect(await plain(sandbox("after-mutator").tickets())).toEqual(
      seedView.tickets,
    );
    expect(seedTicket("T-1007")?.priority).toBeNull();
  });
});

describe("a failed write", () => {
  it("on a new sandbox leaves no table of its own, no row and no alarm", async () => {
    const name = "failing-first";
    await sql(name, "CREATE TABLE charge_days (planted INTEGER)");
    const stub = sandbox(name);
    await expect(stub.addNote("T-1007", "Lost.")).rejects.toThrow(
      "the sandbox could not complete this request",
    );
    expect(await tablesOf(name)).toEqual(["charge_days"]);
    expect(await stub.expiresAt()).toBeNull();
  });

  it("on a sandbox with rows keeps them, adds nothing and hides the raw error", async () => {
    const name = "failing-later";
    const stub = sandbox(name);
    await stub.addNote("T-1007", "Kept.");
    const before = await sql(name, "SELECT * FROM notes");
    await sql(
      name,
      "CREATE TRIGGER planted_failure BEFORE INSERT ON credit_items BEGIN SELECT RAISE(ABORT, 'planted failure'); END",
    );
    const refused = stub.recordCredit("KC-10482", 1800, [
      { sku: "KC-GR-02", quantity: 1 },
    ]);
    await expect(refused).rejects.toThrow(
      "the sandbox could not complete this request",
    );
    await expect(refused).rejects.not.toThrow(/planted|ABORT|SQLITE/i);
    expect(await sql(name, "SELECT * FROM notes")).toEqual(before);
    expect(await sql(name, "SELECT * FROM credits")).toEqual([]);
    expect(await sql(name, "SELECT * FROM credit_items")).toEqual([]);
  });
});

describe("a schema upgrade", () => {
  it("keeps a sandbox written by schema 1", async () => {
    const name = "schema-one";
    for (const statement of migrations[0] ?? []) {
      await sql(name, statement);
    }
    await sql(
      name,
      "INSERT INTO overlay_meta (key, value) VALUES ('schema_version', '1'), ('first_change_at', ?)",
      hoursAgo(1),
    );
    await sql(
      name,
      "INSERT INTO ticket_changes (ticket_id, priority, team, status, changed_at) VALUES ('T-1007', 'high', 'billing', NULL, '2026-12-20T10:00:00.000Z')",
    );
    await sql(
      name,
      "INSERT INTO notes (ticket_id, body, written_at) VALUES ('T-1007', 'Written by schema 1.', '2026-12-20T10:00:00.000Z')",
    );
    await sql(
      name,
      "INSERT INTO erasures (customer_id, erased_at) VALUES ('C-0035', '2026-12-20T10:00:00.000Z')",
    );
    expect(await tablesOf(name)).not.toContain("credits");

    await worker.evictDurableObject("SANDBOX", { name });

    const stub = sandbox(name);
    const ticket = await plain(stub.ticket("T-1007"));
    expect(ticket?.priority).toBe("high");
    expect(ticket?.team).toBe("billing");
    expect(ticket?.notes.map((note) => note.body.untrusted)).toEqual([
      "Written by schema 1.",
    ]);
    expect(await stub.customer("C-0035")).toBeNull();
    expect(
      await sql(
        name,
        "SELECT value FROM overlay_meta WHERE key = 'schema_version'",
      ),
    ).toEqual([{ value: String(migrations.length) }]);
    await stub.recordCredit("KC-10482", 1800, [
      { sku: "KC-GR-02", quantity: 1 },
    ]);
    expect((await stub.order("KC-10482"))?.refundedCents).toBe(1800);
  });
});

describe("an erased customer", () => {
  it("disappears from every read of the sandbox", async () => {
    const stub = sandbox("erasing");
    await stub.addNote("T-1058", "Ivy Qureshi asked about nuts last month.");
    await stub.eraseCustomer("C-0035");
    expect(await stub.customer("C-0035")).toBeNull();
    const read = JSON.stringify(await readEverything("erasing"));
    expect(read).not.toMatch(/ivy|qureshi/i);
    expect((await stub.ticket("T-1058"))?.notes[0]?.body.untrusted).toBe(
      "[erased] asked about nuts last month.",
    );
    expect((await stub.ticket("T-1022"))?.customer).toBe("C-0035");
    expect(JSON.stringify(await readEverything("not-erasing"))).toMatch(
      /Ivy Qureshi/,
    );
  });
});

describe("what data.md left to entry 4", () => {
  it("keeps the subscription's charge day", async () => {
    const stub = sandbox("charge-day");
    expect((await stub.customer("C-0012"))?.subscription?.chargeDay).toBe(4);
    await stub.setChargeDay("C-0012", 15);
    const moved = (await plain(stub.customer("C-0012")))?.subscription;
    expect(moved?.chargeDay).toBe(15);
    expect(moved?.chargeDayChangedAt).not.toBeNull();
    await expect(stub.setChargeDay("C-0012", 29)).rejects.toThrow(/28th/);
    await expect(stub.setChargeDay("C-0001", 5)).rejects.toThrow(/no Monthly/);
  });

  it("keeps which items each credit covered", async () => {
    const stub = sandbox("credits");
    const before = await plain(stub.order("KC-10458"));
    expect(before?.credits).toEqual([
      {
        source: "seed",
        cents: 3200,
        at: null,
        items: [{ sku: "KC-TP-02", quantity: 1 }],
      },
    ]);
    await expect(
      stub.recordCredit("KC-10458", 1400, [{ sku: "KC-TP-02", quantity: 1 }]),
    ).rejects.toThrow(/already credited/);
    await stub.recordCredit("KC-10458", 1400, [
      { sku: "KC-SE-01", quantity: 1 },
    ]);
    const after = await plain(stub.order("KC-10458"));
    expect(after?.refundedCents).toBe(4600);
    expect(after?.credits[1]?.items).toEqual([
      { sku: "KC-SE-01", quantity: 1 },
    ]);
    await expect(stub.recordCredit("KC-10458", 491, [])).rejects.toThrow(
      /left on the order/,
    );
  });
});

describe("rows written, measured", () => {
  it("counts opening and reading, one change, a second change and reset", async () => {
    const name = "measured";
    const stub = sandbox(name);
    await readEverything(name);
    const opened = await usage(name);
    await stub.setTicketFields("T-1007", { priority: "high" });
    const firstChange = await usage(name);
    await stub.setTicketFields("T-1007", { team: "orders" });
    const secondChange = await usage(name);
    await stub.addNote("T-1007", "A note.");
    const note = await usage(name);
    await stub.recordCredit("KC-10482", 1800, [
      { sku: "KC-GR-02", quantity: 1 },
    ]);
    const credit = await usage(name);
    await stub.closeTicket("T-1007");
    const close = await usage(name);
    await stub.setChargeDay("C-0012", 15);
    const chargeDay = await usage(name);
    await stub.eraseCustomer("C-0035");
    const erase = await usage(name);
    await stub.reset();
    const reset = await usage(name);
    const rows = {
      openAndRead: opened.rowsWritten,
      firstChange: firstChange.rowsWritten - opened.rowsWritten,
      firstChangeAlarms: firstChange.alarmsSet - opened.alarmsSet,
      secondChange: secondChange.rowsWritten - firstChange.rowsWritten,
      note: note.rowsWritten - secondChange.rowsWritten,
      credit: credit.rowsWritten - note.rowsWritten,
      close: close.rowsWritten - credit.rowsWritten,
      chargeDay: chargeDay.rowsWritten - close.rowsWritten,
      erase: erase.rowsWritten - chargeDay.rowsWritten,
      reset: reset.rowsWritten - erase.rowsWritten,
      laterAlarms: reset.alarmsSet - firstChange.alarmsSet,
    };
    console.log(
      JSON.stringify({ ...rows, openAndReadRowsRead: opened.rowsRead }),
    );
    expect(rows).toEqual({
      openAndRead: 0,
      firstChange: 20,
      firstChangeAlarms: 1,
      secondChange: 1,
      note: 1,
      credit: 2,
      close: 1,
      chargeDay: 1,
      erase: 1,
      reset: 8,
      laterAlarms: 0,
    });
  });
});

describe("a sandbox whose schema or alarm went wrong", () => {
  it("refuses reads and writes on a newer schema, and reset still deletes it", async () => {
    const name = "newer-schema";
    await plant(name, schemaVersion, hoursAgo(1));
    await sql(
      name,
      "UPDATE overlay_meta SET value = ? WHERE key = 'schema_version'",
      String(schemaVersion + 1),
    );
    await worker.evictDurableObject("SANDBOX", { name });
    const stub = sandbox(name);
    await expect(stub.ticket("T-1007")).rejects.toThrow(/newer than this code/);
    await expect(stub.addNote("T-1007", "No.")).rejects.toThrow(
      /newer than this code/,
    );
    await stub.reset();
    expect(await tablesOf(name)).toEqual([]);
    expect((await stub.ticket("T-1007"))?.priority).toBeNull();
  });

  it("keeps the rows of an upgrade that fails, refuses reads, and reset still deletes it", async () => {
    const name = "failing-upgrade";
    await plant(
      name,
      1,
      hoursAgo(1),
      "CREATE TABLE charge_days (planted INTEGER)",
    );
    const stub = sandbox(name);
    await expect(stub.ticket("T-1007")).rejects.toThrow(
      /could not be upgraded/,
    );
    expect(await sql(name, "SELECT priority FROM ticket_changes")).toEqual([
      { priority: "high" },
    ]);
    await stub.reset();
    expect(await tablesOf(name)).toEqual([]);
    expect((await stub.ticket("T-1007"))?.priority).toBeNull();
  });

  it("sets a lost alarm again from the first change, on any access", async () => {
    const name = "lost-alarm";
    const firstChangeAt = hoursAgo(1);
    await plant(name, schemaVersion, firstChangeAt);
    const stub = sandbox(name);
    expect((await stub.ticket("T-1007"))?.priority).toBe("high");
    expect(await stub.expiresAt()).toBe(
      Date.parse(firstChangeAt) + 24 * 60 * 60 * 1000,
    );
  });

  it("deletes a sandbox past its lifetime on the next access, with no alarm", async () => {
    const name = "overdue";
    await plant(name, schemaVersion, hoursAgo(25));
    const stub = sandbox(name);
    expect((await stub.ticket("T-1007"))?.priority).toBeNull();
    expect(await tablesOf(name)).toEqual([]);
    expect(await stub.expiresAt()).toBeNull();
  });
});

describe("what a caller is told", () => {
  it("sums a credit's items by product", async () => {
    const stub = sandbox("summed");
    await stub.recordCredit("KC-10410", 2200, [
      { sku: "KC-GM-01", quantity: 1 },
      { sku: "KC-GM-01", quantity: 1 },
    ]);
    expect((await plain(stub.order("KC-10410")))?.credits).toMatchObject([
      { source: "sandbox", items: [{ sku: "KC-GM-01", quantity: 2 }] },
    ]);
    await expect(
      stub.recordCredit("KC-10410", 1, [{ sku: "KC-GM-01", quantity: 1 }]),
    ).rejects.toThrow("KC-GM-01: 2 of 2 units were already credited (KB-01)");
  });

  it.each([
    [
      "more units than were bought",
      [{ sku: "KC-GM-01", quantity: 3 }],
      "KC-GM-01: 3 units asked, but the order has 2",
    ],
    ["no list of items", null, "items must be a list of { sku, quantity }"],
    ["an item without a sku", [{ quantity: 1 }], "each item needs a sku"],
  ])("refuses %s with a true message", async (_, items, message) => {
    await expect(
      sandbox("credit-messages").recordCredit(
        "KC-10410",
        100,
        items as unknown as { sku: string; quantity: number }[],
      ),
    ).rejects.toThrow(message);
  });

  it("refuses fields that are not an object, without a TypeError", async () => {
    const refused = sandbox("field-messages").setTicketFields(
      "T-1007",
      null as unknown as { priority: "high" },
    );
    await expect(refused).rejects.toThrow(
      "fields must be an object with a priority, a team or both",
    );
  });

  it("caps a note's size and refuses a NUL character", async () => {
    const stub = sandbox("note-messages");
    await expect(stub.addNote("T-1007", "x".repeat(2001))).rejects.toThrow(
      "a note is at most 2000 characters",
    );
    await expect(stub.addNote("T-1007", "\u0000hidden")).rejects.toThrow(
      "a note cannot contain a NUL character",
    );
    await stub.addNote("T-1007", "x".repeat(2000));
    expect((await stub.ticket("T-1007"))?.notes).toHaveLength(1);
  });
});

describe("the module a sandbox shares with others", () => {
  it("cannot be changed from one sandbox so that another reads it", async () => {
    const shared = createTestHarness({
      workers: [
        {
          config: {
            name: "tampering",
            main: "mcp-server/src/tamper.fixture.ts",
            compatibility_date: "2026-12-17",
            durable_objects: {
              bindings: [{ name: "SANDBOX", class_name: "TamperingSandbox" }],
            },
            migrations: [
              { tag: "v1", new_sqlite_classes: ["TamperingSandbox"] },
            ],
            vars: { SANDBOX_LIFETIME_SECONDS: 86400 },
          },
        },
      ],
    });
    await shared.listen();
    try {
      const namespace = (await shared.getWorker<Env>().getEnv()).SANDBOX;
      const stubOf = (name: string) =>
        namespace.get(
          namespace.idFromName(name),
        ) as unknown as DurableObjectStub<TamperingSandbox>;
      const changed = await stubOf("tamperer").tamper();
      const other = stubOf("bystander");
      expect(changed).toEqual([]);
      expect(await plain(other.tickets())).toEqual(seedView.tickets);
      await other.setTicketFields("T-1007", { priority: "high" });
      expect((await other.ticket("T-1007"))?.priority).toBe("high");
    } finally {
      await shared.close();
    }
  });
});
