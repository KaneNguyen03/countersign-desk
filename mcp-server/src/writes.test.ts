import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { world } from "@countersign-desk/core";
import { dailyCaps, persistEvery, principalLimits } from "./caps.ts";
import { startDesk } from "./desk.fixture.ts";
import { localHostnames, rateLimitedCode, unavailableCode } from "./mcp.ts";
import type { RestartingQuota } from "./quota.fixture.ts";
import type { Admission, Ticket } from "./quota.ts";
import {
  type AuditEntry,
  type AuditRow,
  type Done,
  type FieldsSet,
  type NoteWritten,
  type TicketView,
  migrations,
} from "./store.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";
import { statusRefusal } from "./tools.ts";

const start = async () => {
  const server = createTestHarness({
    workers: [
      {
        configPath: "mcp-server/wrangler.jsonc",
        vars: {
          SITE_HOSTNAMES: localHostnames.join(","),
          MCP_RESOURCE: testTokenAudience,
          TEST_TOKENS: "enabled",
        },
      },
    ],
  });
  const endpoint = new URL("/mcp", (await server.listen()).url);
  const worker = server.getWorker<Env>();
  const env = await worker.getEnv();
  return { server, endpoint, worker, env };
};

type Started = Awaited<ReturnType<typeof start>>;

const longerThanAnyStall = 600_000;

const startPatient = async (): Promise<Started> => {
  const { server, base } = await startDesk("patient");
  const worker = server.getWorker<Env>();
  const env = await worker.getEnv();
  const clock = env.SANDBOX.get(env.SANDBOX.idFromName("clock")) as unknown as {
    waitForQuota(ms: number): Promise<void>;
  };
  await clock.waitForQuota(longerThanAnyStall);
  return { server, endpoint: new URL("/mcp", base), worker, env };
};

let main: Started;

beforeAll(async () => {
  main = await start();
});

afterAll(async () => {
  await main.server.close();
});

const plain = async <T>(value: PromiseLike<T>): Promise<T> =>
  JSON.parse(JSON.stringify(await value)) as T;

const admission = async (value: PromiseLike<unknown>): Promise<Admission> =>
  JSON.parse(JSON.stringify(await value)) as Admission;

const settled = async <T>(value: PromiseLike<unknown>): Promise<Done<T>> =>
  JSON.parse(JSON.stringify(await value)) as Done<T>;

const sandboxOf = (name: string, started = main) =>
  started.env.SANDBOX.get(started.env.SANDBOX.idFromName(name));

const quotaStubs = new Map<unknown, unknown>();

const quotaOf = (started = main) => {
  const found = quotaStubs.get(started) as
    ReturnType<typeof started.env.QUOTA.get> | undefined;
  if (found !== undefined) {
    return found;
  }
  const made = started.env.QUOTA.get(started.env.QUOTA.idFromName("site"));
  quotaStubs.set(started, made);
  return made;
};

const sql = async (
  name: string,
  query: string,
  ...bindings: string[]
): Promise<Record<string, unknown>[]> =>
  (await (
    await main.worker.getDurableObjectStorage("SANDBOX", { name })
  ).exec(query, ...bindings)) as Record<string, unknown>[];

const auditOf = async (name: string, started = main): Promise<AuditRow[]> => [
  ...(await plain(sandboxOf(name, started).auditLog({ limit: 100 }))).entries,
];

const entryFor = (overrides: Partial<AuditEntry> = {}): AuditEntry => ({
  principal: "test-agent",
  role: "agent",
  tool: "get_ticket",
  record: "T-1007",
  traceparent: null,
  ...overrides,
});

const traceparent = "00-0af7651916cd43dd8448eb211c80319c-00f067aa0ba902b7-01";

interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  readonly body: {
    readonly result?: {
      readonly isError?: boolean;
      readonly structuredContent?: Record<string, unknown>;
      readonly content?: readonly { readonly text: string }[];
    };
    readonly error?: {
      readonly code: number;
      readonly message: string;
      readonly data?: unknown;
    };
  };
}

const toolCall = async (
  name: string,
  args: unknown,
  options: {
    readonly token?: string;
    readonly meta?: Record<string, unknown>;
    readonly headers?: Record<string, string>;
    readonly started?: Started;
  } = {},
): Promise<Answer> => {
  const response = await fetch((options.started ?? main).endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": name,
      ...(options.token === undefined
        ? {}
        : { authorization: `Bearer ${options.token}` }),
      ...options.headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
          ...options.meta,
        },
      },
    }),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    body: (text.startsWith("{") ? JSON.parse(text) : {}) as Answer["body"],
  };
};

const toolText = (answer: Answer) =>
  answer.body.result?.content?.map(({ text }) => text).join("\n") ?? "";

describe("the audit log, through the sandbox's own methods", () => {
  it("writes one row for each call, a read included, and holds no free text", async () => {
    const stub = sandboxOf("audit-rows");
    expect(
      (await settled<TicketView>(stub.readTicket(entryFor(), "T-1007"))).done
        ?.id,
    ).toBe("T-1007");
    expect(
      await settled<TicketView>(
        stub.readTicket(entryFor({ record: "T-9999" }), "T-9999"),
      ),
    ).toEqual({ refused: "not_found" });
    await stub.writeNote(
      entryFor({ tool: "add_internal_note" }),
      "T-1007",
      "Ring Ivy Qureshi about KC-10482 before noon.",
    );
    await stub.refuseCall(
      entryFor({ tool: "unknown", record: null }),
      "unknown_tool",
    );
    const rows = await auditOf("audit-rows");
    expect(
      rows.map(({ principal, role, tool, record, outcome, reason }) => [
        principal,
        role,
        tool,
        record,
        outcome,
        reason,
      ]),
    ).toEqual([
      ["test-agent", "agent", "unknown", null, "refused", "unknown_tool"],
      ["test-agent", "agent", "add_internal_note", "T-1007", "ok", "done"],
      ["test-agent", "agent", "get_ticket", "T-9999", "refused", "not_found"],
      ["test-agent", "agent", "get_ticket", "T-1007", "ok", "done"],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Ring|Qureshi|noon/);
    expect(
      (await sql("audit-rows", "PRAGMA table_info(audit_log)")).map(
        ({ name }) => name,
      ),
    ).toEqual([
      "id",
      "at",
      "principal",
      "role",
      "tool",
      "record",
      "outcome",
      "reason",
      "traceparent",
    ]);
  });

  it("writes a change and its row in one transaction, so neither exists without the other", async () => {
    const stub = sandboxOf("audit-atomic");
    const note = entryFor({ tool: "add_internal_note" });
    await stub.writeNote(note, "T-1007", "The first note.");
    const count = async (table: string) =>
      (await sql("audit-atomic", `SELECT count(*) AS n FROM ${table}`))[0]?.[
        "n"
      ];
    expect([await count("notes"), await count("audit_log")]).toEqual([1, 1]);
    await expect(
      stub.writeNote(
        { ...note, role: "root" as AuditEntry["role"] },
        "T-1007",
        "A note whose audit row the table refuses.",
      ),
    ).rejects.toThrow("the sandbox could not complete this request");
    expect([await count("notes"), await count("audit_log")]).toEqual([1, 1]);
  });

  it("keeps a traceparent only when it is well formed", async () => {
    const stub = sandboxOf("audit-trace");
    for (const value of [
      traceparent,
      `00-${"a".repeat(5000)}`,
      `${traceparent}\n`,
      traceparent.toUpperCase(),
    ]) {
      await stub.recordCall(entryFor({ traceparent: value }), "done");
    }
    expect(
      (await auditOf("audit-trace")).reverse().map((row) => row.traceparent),
    ).toEqual([traceparent, null, null, null]);
  });

  it("adds the same note by the same author once", async () => {
    const stub = sandboxOf("audit-idempotent");
    const note = entryFor({ tool: "add_internal_note" });
    const first = await settled<NoteWritten>(
      stub.writeNote(note, "T-1007", "Call back."),
    );
    const again = await settled<NoteWritten>(
      stub.writeNote(note, "T-1007", "Call back."),
    );
    const other = await settled<NoteWritten>(
      stub.writeNote(
        { ...note, principal: "someone-else" },
        "T-1007",
        "Call back.",
      ),
    );
    expect(first.done?.created).toBe(true);
    expect(again.done).toEqual({ ...first.done, created: false });
    expect(other.done?.created).toBe(true);
    expect(other.done?.note.id).not.toBe(first.done?.note.id);
    expect(
      await sql("audit-idempotent", "SELECT author FROM notes ORDER BY id"),
    ).toEqual([{ author: "test-agent" }, { author: "someone-else" }]);
    expect(
      (await auditOf("audit-idempotent")).map((row) => row.reason),
    ).toEqual(["done", "unchanged", "done"]);
  });

  it("answers a field change with the values before and after, so the same tool takes it back", async () => {
    const stub = sandboxOf("audit-fields");
    const fields = entryFor({ tool: "set_ticket_fields" });
    const seed = world.tickets.find((ticket) => ticket.id === "T-1007");
    const set = await settled<FieldsSet>(
      stub.writeTicketFields(fields, "T-1007", { priority: "urgent" }),
    );
    expect(set.done).toEqual({
      before: { priority: seed?.priority ?? null, team: seed?.team ?? null },
      after: { priority: "urgent", team: seed?.team ?? null },
      changed: true,
    });
    const rows = (await plain(stub.usage())).rowsWritten;
    const same = await settled<FieldsSet>(
      stub.writeTicketFields(fields, "T-1007", { priority: "urgent" }),
    );
    expect(same.done?.changed).toBe(false);
    expect((await plain(stub.usage())).rowsWritten - rows).toBe(1);
    const back = await settled<FieldsSet>(
      stub.writeTicketFields(fields, "T-1007", {
        priority: set.done?.before.priority ?? null,
      }),
    );
    expect(back.done?.after).toEqual(set.done?.before);
    expect((await plain(stub.ticket("T-1007")))?.priority).toBe(
      seed?.priority ?? null,
    );
    expect(
      await settled<FieldsSet>(
        stub.writeTicketFields(fields, "T-1007", { status: "closed" } as never),
      ),
    ).toEqual({ refused: "invalid_arguments" });
  });

  it("upgrades a sandbox written by schema 2 with every row intact, and records the call", async () => {
    const name = "audit-schema-two";
    for (const statement of migrations.slice(0, 2).flat()) {
      await sql(name, statement);
    }
    const at = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await sql(
      name,
      "INSERT INTO overlay_meta (key, value) VALUES ('schema_version', '2'), ('first_change_at', ?)",
      at,
    );
    await sql(
      name,
      "INSERT INTO notes (ticket_id, body, written_at) VALUES ('T-1007', 'Written by schema 2.', ?)",
      at,
    );
    await sql(
      name,
      "INSERT INTO credits (order_id, cents, credited_at) VALUES ('KC-10482', 1800, ?)",
      at,
    );
    await main.worker.evictDurableObject("SANDBOX", { name });
    const read = await settled<TicketView>(
      sandboxOf(name).readTicket(entryFor(), "T-1007"),
    );
    expect(read.done?.notes.map((note) => note.body.untrusted)).toEqual([
      "Written by schema 2.",
    ]);
    expect(
      await sql(
        name,
        "SELECT value FROM overlay_meta WHERE key = 'schema_version'",
      ),
    ).toEqual([{ value: String(migrations.length) }]);
    expect(await sql(name, "SELECT author FROM notes")).toEqual([
      { author: null },
    ]);
    expect(await sql(name, "SELECT cents FROM credits")).toEqual([
      { cents: 1800 },
    ]);
    expect((await auditOf(name)).map((row) => row.reason)).toEqual(["done"]);
  });

  it("leaves nothing to redact when a customer is erased", async () => {
    const stub = sandboxOf("audit-erasure");
    const customer = world.customers.find((entry) => entry.id === "C-0035");
    await stub.readCustomer(
      entryFor({ tool: "get_customer", record: "C-0035" }),
      "C-0035",
    );
    await stub.writeNote(
      entryFor({ tool: "add_internal_note" }),
      "T-1058",
      `Spoke to ${customer?.name ?? ""}.`,
    );
    const before = await auditOf("audit-erasure");
    await stub.eraseCustomer("C-0035");
    expect(await auditOf("audit-erasure")).toEqual(before);
    const text = JSON.stringify(before);
    for (const word of [
      customer?.email ?? "",
      ...(customer?.name.split(" ") ?? []),
    ]) {
      expect(text).not.toContain(word);
    }
  });

  it("pages the log newest first", async () => {
    const stub = sandboxOf("audit-pages");
    for (let index = 0; index < 5; index += 1) {
      await stub.recordCall(
        entryFor({ tool: "search_kb", record: null }),
        "done",
      );
    }
    const first = await plain(stub.auditLog({ limit: 2 }));
    const second = await plain(
      stub.auditLog({ limit: 2, before: first.nextBefore ?? 0 }),
    );
    const third = await plain(
      stub.auditLog({ limit: 2, before: second.nextBefore ?? 0 }),
    );
    expect(
      [first, second, third].map((page) => page.entries.map((row) => row.id)),
    ).toEqual([[5, 4], [3, 2], [1]]);
    expect(third.nextBefore).toBeNull();
  });

  it("costs one row for each read and two for each change, measured, and starts the sandbox's life", async () => {
    const stub = sandboxOf("audit-measured");
    const written = async () => (await plain(stub.usage())).rowsWritten;
    const steps: Record<string, number> = {};
    let last = await written();
    const step = async (label: string, work: () => Promise<unknown>) => {
      await work();
      const now = await written();
      steps[label] = now - last;
      last = now;
    };
    await step("firstCall", () => stub.readTicket(entryFor(), "T-1007"));
    await step("read", () => stub.readTicket(entryFor(), "T-1007"));
    await step("note", () =>
      stub.writeNote(
        entryFor({ tool: "add_internal_note" }),
        "T-1007",
        "Measured.",
      ),
    );
    await step("sameNote", () =>
      stub.writeNote(
        entryFor({ tool: "add_internal_note" }),
        "T-1007",
        "Measured.",
      ),
    );
    await step("fields", () =>
      stub.writeTicketFields(
        entryFor({ tool: "set_ticket_fields" }),
        "T-1007",
        { team: "orders" },
      ),
    );
    await step("refusal", () =>
      stub.refuseCall(entryFor(), "insufficient_scope"),
    );
    await step("reset", () => stub.reset());
    expect(steps).toEqual({
      firstCall: 32,
      read: 1,
      note: 2,
      sameNote: 1,
      fields: 2,
      refusal: 1,
      reset: 10,
    });
    expect((await plain(stub.usage())).alarmsSet).toBe(1);
  });

  it("sets first_change_at and the 24-hour alarm on its first row, even a read", async () => {
    const stub = sandboxOf("audit-first-row");
    const before = Date.now();
    await stub.readTicket(entryFor(), "T-1007");
    const [first] = await sql(
      "audit-first-row",
      "SELECT value FROM overlay_meta WHERE key = 'first_change_at'",
    );
    const at = Date.parse(String(first?.["value"]));
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(await stub.expiresAt()).toBe(at + 24 * 60 * 60 * 1000);
  });
});

describe("the quota object, through its own methods", () => {
  let own: Started;

  beforeAll(async () => {
    own = await start();
  });

  afterAll(async () => {
    await own.server.close();
  });

  it("keeps its counts when it leaves memory, and removes old days", async () => {
    for (let index = 0; index < 3; index += 1) {
      expect(
        (
          await toolCall(
            "search_kb",
            { query: "refund" },
            { started: own, token: testTokens.supervisor.token },
          )
        ).status,
      ).toBe(200);
    }
    await own.worker.evictDurableObject("QUOTA", { name: "site" });
    const used = (await plain(quotaOf(own).report(Date.now()))).used.tool_calls;
    expect(used).toBeGreaterThanOrEqual(3);
    expect(used).toBeLessThanOrEqual(3 + persistEvery.tool_calls);
    await quotaOf(own).report(dayAt(1));
    const storage = await own.worker.getDurableObjectStorage("QUOTA", {
      name: "site",
    });
    expect(
      await storage.exec(
        "SELECT count(*) AS n FROM quota_counters WHERE day < '2031-01-01'",
      ),
    ).toEqual([{ n: 0 }]);
    expect(
      await storage.exec(
        "SELECT count(*) AS n FROM quota_days WHERE day < '2031-01-01'",
      ),
    ).toEqual([{ n: 0 }]);
  });

  const dayAt = (day: number) => Date.UTC(2031, 0, day, 12);
  const signedIn = (subject: string, sandbox = "quota-sandbox") => ({
    kind: "subject" as const,
    subject,
    sandbox,
  });
  const ticket = (
    at: number,
    who: ReturnType<typeof signedIn>,
    toolCall = true,
  ) => ({
    at,
    who,
    toolCall,
    sandboxRows: 2,
    outcome: "admitted" as const,
  });

  it("gives the last place to exactly one of fifty calls at once", async () => {
    const at = dayAt(1);
    await quotaOf(own).spend(at, "tool_calls", dailyCaps.tool_calls - 1);
    const answers = await Promise.all(
      Array.from({ length: 50 }, (_unused, index) =>
        admission(
          quotaOf(own).admit(ticket(at, signedIn(`racer-${String(index)}`))),
        ),
      ),
    );
    expect(answers.filter((answer) => answer.admitted)).toHaveLength(1);
    expect(
      new Set(
        answers
          .filter((answer) => !answer.admitted)
          .map((answer) => answer.limit),
      ),
    ).toEqual(new Set(["tool_calls"]));
  });

  it("writes no row of tool calls for a flood past that cap", async () => {
    const at = dayAt(5);
    await quotaOf(own).spend(at, "tool_calls", dailyCaps.tool_calls);
    await quotaOf(own).admit(ticket(at, signedIn("flood")));
    const before = await plain(quotaOf(own).report(at));
    for (let index = 0; index < 100; index += 1) {
      await quotaOf(own).admit(ticket(at, signedIn(`flood-${String(index)}`)));
    }
    const after = await plain(quotaOf(own).report(at));
    expect(after.persisted["tool_calls"]).toBe(before.persisted["tool_calls"]);
    expect(
      after.rowsWrittenByQuota - before.rowsWrittenByQuota,
    ).toBeLessThanOrEqual(4 * Math.ceil(Math.log2(100)));
  });

  it("costs a measured number of rows for a demo visitor's twelve requests, early in a lifetime and on a busy day", async () => {
    const rowsNow = async (at: number) =>
      (await plain(quotaOf(own).report(at))).rowsWrittenByQuota;
    const demo = async (at: number, name: string) => {
      const before = await rowsNow(at);
      for (let index = 0; index < 9; index += 1) {
        await quotaOf(own).admit(ticket(at, signedIn(name, `${name}-sandbox`)));
      }
      for (let index = 0; index < 3; index += 1) {
        await quotaOf(own).admit(
          ticket(at, signedIn(name, `${name}-sandbox`), false),
        );
      }
      return (await rowsNow(at)) - before;
    };
    await quotaOf(own).admit(
      ticket(dayAt(6), signedIn("day-before", "day-before-sandbox")),
    );
    const early = dayAt(7);
    await quotaOf(own).admit(ticket(early, signedIn("warm", "warm-sandbox")));
    const first = await demo(early, "first");
    await quotaOf(own).spend(early, "requests", 5000);
    await quotaOf(own).spend(early, "tool_calls", 1000);
    await quotaOf(own).spend(early, "rows", 5000);
    await quotaOf(own).admit(
      ticket(early, signedIn("warm-again", "warm-sandbox")),
    );
    const busy = await demo(early, "busy");
    const beforeSave = await rowsNow(early);
    await quotaOf(own).spend(early, "requests", persistEvery.requests);
    const save = (await rowsNow(early)) - beforeSave;
    expect({ first, busy, save }).toEqual({ first: 11, busy: 7, save: 1 });
  });

  it("counts 100 made-up sandboxes, and opens no more than 300 in a day", async () => {
    const at = dayAt(9);
    const open = (from: number, to: number, subject?: string) =>
      Promise.all(
        Array.from({ length: to - from }, (_unused, index) =>
          admission(
            quotaOf(own).admit(
              ticket(
                at,
                signedIn(
                  subject ?? `maker-${String(from + index)}`,
                  `made-up-${String(from + index)}`,
                ),
              ),
            ),
          ),
        ),
      );
    expect((await open(0, 100, "maker")).every((a) => a.admitted)).toBe(true);
    expect((await plain(quotaOf(own).report(at))).used.sandboxes).toBe(100);
    expect(
      (await open(100, dailyCaps.sandboxes)).every((a) => a.admitted),
    ).toBe(true);
    expect((await plain(quotaOf(own).report(at))).used.sandboxes).toBe(
      dailyCaps.sandboxes,
    );
    expect(
      await admission(
        quotaOf(own).admit(ticket(at, signedIn("late", "made-up-new"))),
      ),
    ).toMatchObject({
      admitted: false,
      limit: "sandboxes",
    });
    expect(
      await admission(
        quotaOf(own).admit(ticket(at, signedIn("late", "made-up-3"))),
      ),
    ).toEqual({
      admitted: true,
    });
  });
});

describe("the write tools over HTTP", () => {
  it("take the author from the token, never from the arguments, _meta or a header", async () => {
    const named = await toolCall(
      "add_internal_note",
      { ticket_id: "T-1044", body: "Who wrote this?", author: "admin" },
      { token: testTokens.agent.token },
    );
    expect(named.body.result?.isError).toBe(true);
    expect(toolText(named)).toContain(
      "add_internal_note takes only these fields",
    );
    const elsewhere = await toolCall(
      "add_internal_note",
      { ticket_id: "T-1044", body: "Who wrote this?" },
      {
        token: testTokens.agent.token,
        meta: { principal: "admin", author: "admin" },
        headers: { "x-principal": "admin", "x-author": "admin" },
      },
    );
    expect(elsewhere.body.result?.structuredContent?.["created"]).toBe(true);
    expect(
      await sql(
        "sandbox-agent",
        "SELECT author FROM notes WHERE body = 'Who wrote this?'",
      ),
    ).toEqual([{ author: "test-agent" }]);
  });

  it("change only the fields a call names, and answer the values before and after", async () => {
    const answer = (
      await toolCall(
        "set_ticket_fields",
        { ticket_id: "T-1050", team: "billing" },
        { token: testTokens.agent.token },
      )
    ).body.result?.structuredContent as
      | { before: { priority: unknown }; after: unknown; changed: boolean }
      | undefined;
    expect(answer?.after).toEqual({
      priority: answer?.before.priority,
      team: "billing",
    });
    expect(answer?.changed).toBe(true);
  });

  it("refuse status by name, and record the refusal", async () => {
    const refused = await toolCall(
      "set_ticket_fields",
      { ticket_id: "T-1044", status: "closed" },
      { token: testTokens.agent.token },
    );
    expect(refused.body.result?.isError).toBe(true);
    expect(toolText(refused)).toContain(statusRefusal);
    const [last] = await auditOf("sandbox-agent");
    expect([last?.tool, last?.record, last?.reason]).toEqual([
      "set_ticket_fields",
      "T-1044",
      "invalid_arguments",
    ]);
  });

  it("take a note of 2,000 characters, four-byte ones too, and refuse every other size and shape without repeating it", async () => {
    const note = (body: string) =>
      toolCall(
        "add_internal_note",
        { ticket_id: "T-1044", body },
        { token: testTokens.agent.token },
      );
    const longest = "a".repeat(2000);
    const emoji = "\u{1F375}".repeat(2000);
    expect(
      (await note(longest)).body.result?.structuredContent?.["created"],
    ).toBe(true);
    expect(
      (await note(emoji)).body.result?.structuredContent?.["created"],
    ).toBe(true);
    for (const body of [
      `${longest}b`,
      "   ",
      "with a \u0000 NUL",
      `${emoji}x`,
    ]) {
      const answer = await note(body);
      expect(answer.body.result?.isError).toBe(true);
      expect(answer.text).not.toContain(body.slice(0, 50));
    }
  });

  it("drop a trace context that is long or holds a line break", async () => {
    for (const meta of [
      { traceparent },
      { traceparent: "x".repeat(5000) },
      { traceparent: `${traceparent}\r\n` },
    ]) {
      expect(
        (
          await toolCall(
            "search_kb",
            { query: "refund" },
            { token: testTokens.agent.token, meta },
          )
        ).status,
      ).toBe(200);
    }
    expect(
      (await auditOf("sandbox-agent"))
        .slice(0, 3)
        .map((row) => row.traceparent),
    ).toEqual([null, null, traceparent]);
  });

  it("answer an unknown tool with a name of 10 KB as unknown, and keep no part of the name", async () => {
    const name = "x".repeat(10 * 1024);
    const answer = await toolCall(name, {}, { token: testTokens.agent.token });
    expect(answer.body.error?.code).toBe(-32602);
    expect(answer.body.error?.message).toMatch(/^Unknown tool\./);
    const [last] = await auditOf("sandbox-agent");
    expect([last?.tool, last?.reason]).toEqual(["unknown", "unknown_tool"]);
    expect(JSON.stringify(last)).not.toContain("xxxx");
  });

  it("record a refused list_orders as refused, for another customer's order and for one that does not exist", async () => {
    const token = testTokens.agent.token;
    const rowOf = async () => {
      const [last] = await auditOf("sandbox-agent");
      return [last?.tool, last?.record, last?.outcome, last?.reason];
    };
    const other = await toolCall(
      "list_orders",
      { customer_id: "C-0001", order_id: "KC-10482" },
      { token },
    );
    expect(toolText(other)).toContain(
      "Order KC-10482 is not one of C-0001's orders",
    );
    expect(await rowOf()).toEqual([
      "list_orders",
      "KC-10482",
      "refused",
      "order_not_found",
    ]);
    const missing = await toolCall(
      "list_orders",
      { customer_id: "C-0001", order_id: "KC-99999" },
      { token },
    );
    expect(toolText(missing)).toContain("No order KC-99999");
    expect(await rowOf()).toEqual([
      "list_orders",
      "KC-99999",
      "refused",
      "order_not_found",
    ]);
    const own = await toolCall(
      "list_orders",
      { customer_id: "C-0061", order_id: "KC-10482" },
      { token },
    );
    expect(own.body.result?.isError).not.toBe(true);
    expect(await rowOf()).toEqual(["list_orders", "KC-10482", "ok", "done"]);
  });

  it("store no tracestate, which holds the caller's own words, and keep the traceparent", async () => {
    await toolCall(
      "search_kb",
      { query: "refund" },
      {
        token: testTokens.agent.token,
        meta: {
          traceparent,
          tracestate: "note=Ivy Qureshi ivy.qureshi94@example.com",
        },
      },
    );
    const [last] = await auditOf("sandbox-agent");
    expect(last?.traceparent).toBe(traceparent);
    expect(JSON.stringify(last)).not.toContain("Ivy");
    expect(
      (await sql("sandbox-agent", "PRAGMA table_info(audit_log)")).map(
        ({ name }) => name,
      ),
    ).not.toContain("tracestate");
  });

  it("leave no row for a call the SDK refuses as malformed before the tool list", async () => {
    const newest = async () => (await auditOf("sandbox-agent"))[0]?.id;
    const before = await newest();
    const wrongName = await toolCall(
      "get_ticket",
      { ticket_id: "T-1007" },
      { token: testTokens.agent.token, headers: { "mcp-name": "search_kb" } },
    );
    expect(wrongName.status).toBe(400);
    const wrongType = await toolCall(
      "get_ticket",
      { ticket_id: "T-1007" },
      {
        token: testTokens.agent.token,
        headers: { "content-type": "text/plain" },
      },
    );
    expect(wrongType.status).toBe(415);
    expect(await newest()).toBe(before);
  });

  it("leave exactly one row for a refused call", async () => {
    const refused = await toolCall(
      "add_internal_note",
      { ticket_id: "T-1007", body: "x" },
      { token: testTokens.readOnly.token },
    );
    expect(refused.status).toBe(403);
    expect(
      (await auditOf("sandbox-read-only")).map((row) => [row.tool, row.reason]),
    ).toEqual([["add_internal_note", "insufficient_scope"]]);
  });

  it("read the address only from CF-Connecting-IP, which the local runtime takes as the client sent it, never from X-Forwarded-For", async () => {
    await quotaOf().spend(
      Date.now(),
      { kind: "address", address: "198.51.100.200" },
      principalLimits.anonymousToolCallsPerDay,
    );
    const forwarded = await toolCall(
      "search_kb",
      { query: "refund" },
      {
        headers: {
          "x-forwarded-for": "198.51.100.200",
          "x-real-ip": "198.51.100.200",
          "true-client-ip": "198.51.100.200",
        },
      },
    );
    expect(forwarded.status).toBe(200);
    const connecting = await toolCall(
      "search_kb",
      { query: "refund" },
      {
        headers: { "cf-connecting-ip": "198.51.100.200" },
      },
    );
    expect(connecting.status).toBe(429);
  });
});

describe("the limits over HTTP", () => {
  let capped: Started;

  beforeAll(async () => {
    capped = await startPatient();
  });

  afterAll(async () => {
    await capped.server.close();
  });

  it("refuse a subject at its daily limit with 429 and Retry-After, across tokens and a sandbox reset", async () => {
    await quotaOf(capped).spend(
      Date.now(),
      { kind: "subject", subject: "test-agent", sandbox: "sandbox-agent" },
      principalLimits.signedInToolCallsPerDay,
    );
    const answers = [];
    answers.push(
      await toolCall(
        "search_kb",
        { query: "refund" },
        { started: capped, token: testTokens.agent.token },
      ),
    );
    answers.push(
      await toolCall(
        "search_kb",
        { query: "refund" },
        { started: capped, token: testTokens.agentAgain.token },
      ),
    );
    await sandboxOf("sandbox-agent", capped).reset();
    answers.push(
      await toolCall(
        "search_kb",
        { query: "refund" },
        { started: capped, token: testTokens.agent.token },
      ),
    );
    for (const answer of answers) {
      expect(answer.status).toBe(429);
      expect(Number(answer.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(answer.body.error).toMatchObject({
        code: rateLimitedCode,
        data: { limit: "principal_day" },
      });
      expect(answer.body).toMatchObject({ id: 7 });
    }
    expect(
      (
        await toolCall(
          "search_kb",
          { query: "refund" },
          { started: capped, token: testTokens.otherAgent.token },
        )
      ).status,
    ).toBe(200);
  });

  it("stop callers without a token at their share, and still serve a signed-in caller, with few requests to the object", async () => {
    const at = Date.now();
    await quotaOf(capped).spend(
      at,
      "anonymous_tool_calls",
      dailyCaps.anonymous_tool_calls,
    );
    const first = await toolCall(
      "search_kb",
      { query: "refund" },
      { started: capped },
    );
    expect(first.status).toBe(503);
    expect(first.body.error).toMatchObject({
      code: unavailableCode,
      data: { limit: "anonymous_tool_calls" },
    });
    const before = await plain(quotaOf(capped).report(at));
    for (let index = 0; index < 20; index += 1) {
      expect(
        (await toolCall("search_kb", { query: "refund" }, { started: capped }))
          .status,
      ).toBe(503);
    }
    const after = await plain(quotaOf(capped).report(at));
    expect(
      after.admissionsReceived - before.admissionsReceived,
    ).toBeLessThanOrEqual(1);
    expect(after.rowsWrittenByQuota).toBe(before.rowsWrittenByQuota);
    expect(
      (
        await toolCall(
          "search_kb",
          { query: "refund" },
          { started: capped, token: testTokens.admin.token },
        )
      ).status,
    ).toBe(200);
  });

  it("give the last tool call of the day to exactly one of fifty at once", async () => {
    const at = Date.now();
    const used = (await plain(quotaOf(capped).report(at))).used.tool_calls;
    await quotaOf(capped).spend(
      at,
      "tool_calls",
      dailyCaps.tool_calls - used - 1,
    );
    const answers = await Promise.all(
      Array.from({ length: 50 }, () =>
        toolCall(
          "search_kb",
          { query: "refund" },
          { started: capped, token: testTokens.supervisor.token },
        ),
      ),
    );
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1);
    for (const answer of answers.filter((entry) => entry.status !== 200)) {
      expect(answer.status).toBe(503);
      expect(answer.body.error).toMatchObject({
        data: { limit: "tool_calls" },
      });
      expect(Number(answer.headers.get("retry-after"))).toBeGreaterThan(0);
    }
  });

  it("stop requests without a token at their share, still answer a bad token with the 401 that starts a sign-in, and still serve a signed-in caller", async () => {
    await quotaOf(capped).spend(Date.now(), "anonymous_requests", 20_000);
    const rpc = async (method: string, token?: string) => {
      const response = await fetch(capped.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": method,
          ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method,
          params: {
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      });
      return {
        status: response.status,
        body: (await response.json()) as Answer["body"],
      };
    };
    const anonymous = await rpc("tools/list");
    expect(anonymous.status).toBe(503);
    expect(anonymous.body.error).toMatchObject({
      data: { limit: "anonymous_requests" },
    });
    expect((await rpc("tools/list", "cd-test-nobody")).status).toBe(401);
    expect((await rpc("tools/list", testTokens.expired.token)).status).toBe(
      401,
    );
    expect((await rpc("tools/list", testTokens.admin.token)).status).toBe(200);
  });
});

describe("a start of the quota object", () => {
  it("reads a small, fixed number of rows on a day of 2,000 principals and 300 sandboxes, and so does its first request", async () => {
    const fixture = createTestHarness({
      workers: [
        {
          config: {
            name: "restarting",
            main: "mcp-server/src/quota.fixture.ts",
            compatibility_date: "2026-12-17",
            compatibility_flags: ["nodejs_compat"],
            durable_objects: {
              bindings: [{ name: "QUOTA", class_name: "RestartingQuota" }],
            },
            migrations: [
              { tag: "v1", new_sqlite_classes: ["RestartingQuota"] },
            ],
          },
        },
      ],
    });
    await fixture.listen();
    try {
      const namespace = (await fixture.getWorker<Env>().getEnv()).QUOTA;
      const quota = namespace.get(
        namespace.idFromName("site"),
      ) as unknown as DurableObjectStub<RestartingQuota>;
      const at = Date.UTC(2031, 1, 1, 12);
      const admitAll = async (tickets: readonly Ticket[]) => {
        expect(await quota.admitMany(tickets)).toBe(tickets.length);
      };
      await admitAll(
        Array.from({ length: 2000 }, (_unused, index) => ({
          at,
          who: {
            kind: "address" as const,
            address: `10.${String(index >> 8)}.${String(index & 255)}.1`,
          },
          toolCall: true,
          sandboxRows: 0,
          outcome: "admitted" as const,
        })),
      );
      await admitAll(
        Array.from({ length: 300 }, (_unused, index) => ({
          at,
          who: {
            kind: "subject" as const,
            subject: `visitor-${String(index)}`,
            sandbox: `sandbox-${String(index)}`,
          },
          toolCall: true,
          sandboxRows: 2,
          outcome: "admitted" as const,
        })),
      );
      expect((await plain(quota.report(at))).used).toMatchObject({
        anonymous_tool_calls: 2000,
        sandboxes: 300,
      });
      const start = await quota.restart();
      expect(
        await admission(
          quota.admit({
            at,
            who: {
              kind: "subject",
              subject: "visitor-7",
              sandbox: "sandbox-7",
            },
            toolCall: true,
            sandboxRows: 2,
            outcome: "admitted",
          }),
        ),
      ).toEqual({ admitted: true });
      const readSoFar = async () =>
        (await plain(quota.report(at))).rowsReadByQuota;
      const firstRequest = (await readSoFar()) - start;
      expect(
        await admission(
          quota.admit({
            at,
            who: { kind: "address", address: "10.0.9.1" },
            toolCall: false,
            sandboxRows: 0,
            outcome: "admitted",
          }),
        ),
      ).toEqual({ admitted: true });
      const laterRequest = (await readSoFar()) - start - firstRequest;
      expect({ start, firstRequest, laterRequest }).toEqual({
        start: 0,
        firstRequest: 9,
        laterRequest: 1,
      });
    } finally {
      await fixture.close();
    }
  });
});
