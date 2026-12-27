import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AccessRole, paidLineCents, world } from "@countersign-desk/core";
import { estimatedRows } from "./caps.ts";
import { localHostnames } from "./mcp.ts";
import type { ClockedSandbox } from "./sandbox.fixture.ts";
import {
  type AuditEntry,
  type AuditRow,
  type ProposalRow,
  type Done,
  type Executed,
  type OutboxRow,
  type ProposalInput,
  type ProposalReview,
  type ProposalView,
  type Proposed,
  freshSchema,
  migrations,
  proposalHash,
} from "./store.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";
import {
  duplicateChargeRefusal,
  pendingMessage,
  pendingTail,
} from "./tools.ts";

const hour = 60 * 60 * 1000;

const measuredDemo = {
  firstRead: 31,
  signIn: 1,
  threeReads: 3,
  fieldChange: 2,
  proposeReply: 2,
  proposeCredit: 2,
  askReply: 1,
  askCredit: 1,
  retryReply: 1,
  retryCredit: 1,
  approveReply: 2,
  approveCredit: 2,
  runReply: 4,
  runCredit: 4,
  deletion: 26,
};

const start = async () => {
  const server = createTestHarness({
    workers: [
      {
        config: {
          name: "proposals",
          main: "mcp-server/src/sandbox.fixture.ts",
          compatibility_date: "2026-12-17",
          compatibility_flags: ["nodejs_compat"],
          durable_objects: {
            bindings: [
              { name: "SANDBOX", class_name: "ClockedSandbox" },
              { name: "QUOTA", class_name: "Quota" },
            ],
          },
          migrations: [
            { tag: "v1", new_sqlite_classes: ["ClockedSandbox"] },
            { tag: "v2", new_sqlite_classes: ["Quota"] },
          ],
          vars: {
            SANDBOX_LIFETIME_SECONDS: 86400,
            SITE_HOSTNAMES: localHostnames.join(","),
            MCP_RESOURCE: testTokenAudience,
            AUTHORIZATION_SERVERS: "",
            TEST_TOKENS: "enabled",
          },
        },
      },
    ],
  });
  const endpoint = new URL("/mcp", (await server.listen()).url);
  const worker = server.getWorker<Env>();
  const env = await worker.getEnv();
  return { server, endpoint, worker, env };
};

let main: Awaited<ReturnType<typeof start>>;

beforeAll(async () => {
  main = await start();
});

afterAll(async () => {
  await main.server.close();
});

const plain = async <T>(value: PromiseLike<unknown>): Promise<T> =>
  JSON.parse(JSON.stringify(await value)) as T;

const sandboxOf = (name: string) => {
  const namespace = main.env
    .SANDBOX as unknown as DurableObjectNamespace<ClockedSandbox>;
  return namespace.get(namespace.idFromName(name));
};

const sql = async (
  name: string,
  query: string,
  ...bindings: (string | number)[]
): Promise<Record<string, unknown>[]> =>
  (await (
    await main.worker.getDurableObjectStorage("SANDBOX", { name })
  ).exec(query, ...bindings)) as Record<string, unknown>[];

const entry = (
  tool: AuditEntry["tool"],
  record: string | null = "T-1007",
): AuditEntry => ({
  principal: "test-agent",
  role: "agent",
  tool,
  record,
  traceparent: null,
});

const demoCredit: ProposalInput = {
  kind: "credit",
  ticketId: "T-1007",
  orderId: "KC-10482",
  basis: "items",
  items: [{ sku: "KC-GR-02", quantity: 1 }],
  amountCents: 1800,
  firstTicketId: null,
};

const overCapCredit: ProposalInput = {
  kind: "credit",
  ticketId: "T-1013",
  orderId: "KC-10477",
  basis: "items",
  items: [{ sku: "KC-MS-01", quantity: 1 }],
  amountCents: 5800,
  firstTicketId: null,
};

const propose = async (name: string, input: ProposalInput = demoCredit) =>
  plain<Done<Proposed>>(
    sandboxOf(name).propose(entry("propose_credit"), input),
  );

const proposed = async (name: string, input: ProposalInput = demoCredit) => {
  const made = await propose(name, input);
  if (made.done === undefined) {
    throw new Error(`not proposed: ${JSON.stringify(made)}`);
  }
  return made.done.proposal;
};

const review = async (name: string, id: string) =>
  plain<ProposalReview | null>(sandboxOf(name).reviewProposal(id));

let sessions = 0;

const sessionFor = async (
  name: string,
  subject: string,
  role: AccessRole,
): Promise<string> => {
  sessions += 1;
  const hash = createHash("sha256")
    .update(`${name} ${subject} ${role} ${String(sessions)}`)
    .digest("hex");
  await sandboxOf(name).openSession({
    hash,
    subject,
    role: role as "supervisor",
  });
  return hash;
};

const decide = async (
  name: string,
  id: string,
  options: {
    readonly verdict?: "approve" | "reject";
    readonly subject?: string;
    readonly role?: AccessRole;
    readonly hash?: string;
  } = {},
) =>
  plain<Done<ProposalView>>(
    sandboxOf(name).recordDecision({
      sessionHash: await sessionFor(
        name,
        options.subject ?? "test-supervisor",
        options.role ?? "supervisor",
      ),
      proposalId: id,
      shownHash: options.hash ?? (await review(name, id))?.hash ?? "",
      verdict: options.verdict ?? "approve",
      reason: options.verdict === "reject" ? "wrong_facts" : null,
    }),
  );

const execute = async (name: string, id: string) =>
  plain<Done<Executed>>(
    sandboxOf(name).executeProposal(entry("execute_proposal", id), id),
  );

const creditsOf = async (name: string) =>
  (await sql(name, "SELECT order_id, cents FROM credits ORDER BY id")).map(
    (row) => [row["order_id"], row["cents"]],
  );

const auditOf = async (name: string): Promise<AuditRow[]> => [
  ...(await plain<{ entries: AuditRow[] }>(sandboxOf(name).auditLog())).entries,
];

describe("a proposal, through the sandbox's own methods", () => {
  it("runs a credit once, only after a person other than its proposer approved exactly what is stored, and records each step", async () => {
    const name = "credit-path";
    const credit = await proposed(name);
    expect(credit).toMatchObject({
      id: "P-1",
      kind: "credit",
      status: "pending",
      approvalNeeds: "supervisor",
      credit: { orderId: "KC-10482", amountCents: 1800, orderCreditedCents: 0 },
    });
    expect(Date.parse(credit.expiresAt) - Date.parse(credit.proposedAt)).toBe(
      hour,
    );
    expect(await execute(name, "P-1")).toMatchObject({
      done: { status: "pending", proposal: { status: "pending" } },
    });
    expect(await creditsOf(name)).toEqual([]);
    expect(await decide(name, "P-1")).toMatchObject({
      done: { status: "approved" },
    });
    expect(await execute(name, "P-1")).toMatchObject({
      done: {
        status: "executed",
        proposal: { status: "executed" },
        effect: "18 USD is credited on KC-10482.",
      },
    });
    expect(await creditsOf(name)).toEqual([["KC-10482", 1800]]);
    const again = await execute(name, "P-1");
    expect(again.refused).toBe("already_executed");
    expect(again.why).toMatch(/^it ran at \d{4}-\d{2}-\d{2}T/);
    expect(await creditsOf(name)).toEqual([["KC-10482", 1800]]);
    expect(
      (await auditOf(name))
        .map((row) => [row.tool, row.principal, row.role, row.reason])
        .reverse()
        .slice(-5),
    ).toEqual([
      ["propose_credit", "test-agent", "agent", "done"],
      ["execute_proposal", "test-agent", "agent", "not_approved"],
      ["approval", "test-supervisor", "supervisor", "approved"],
      ["execute_proposal", "test-agent", "agent", "done"],
      ["execute_proposal", "test-agent", "agent", "already_executed"],
    ]);
    expect(
      await sql(
        name,
        "SELECT executed_by FROM approvals WHERE proposal_id = 1",
      ),
    ).toEqual([{ executed_by: "test-agent" }]);
  });

  it("gives exactly one effect for fifty executions at once", async () => {
    const name = "fifty";
    await proposed(name);
    await decide(name, "P-1");
    const answers = await Promise.all(
      Array.from({ length: 50 }, () => execute(name, "P-1")),
    );
    expect(answers.filter((answer) => answer.done !== undefined)).toHaveLength(
      1,
    );
    expect(new Set(answers.flatMap((answer) => answer.refused ?? []))).toEqual(
      new Set(["already_executed"]),
    );
    expect(await creditsOf(name)).toEqual([["KC-10482", 1800]]);
  });

  it("does not run a rejected proposal, and a rejection is a decision with its own row", async () => {
    const name = "rejected";
    await proposed(name);
    expect(await decide(name, "P-1", { verdict: "reject" })).toMatchObject({
      done: { status: "rejected" },
    });
    expect(await execute(name, "P-1")).toEqual({ refused: "rejected" });
    expect(await decide(name, "P-1")).toEqual({ refused: "already_decided" });
    expect(await creditsOf(name)).toEqual([]);
    expect((await auditOf(name)).map((row) => row.reason)).toContain(
      "declined",
    );
  });

  it("expires one hour after it was made, for approving and for running, and an approval does not extend it", async () => {
    const name = "expiry";
    await proposed(name);
    await proposed(name, { ...demoCredit, ticketId: "T-1044" });
    await decide(name, "P-2");
    await sandboxOf(name).travel(hour - 60_000);
    expect((await review(name, "P-1"))?.proposal.status).toBe("pending");
    await sandboxOf(name).travel(60_000);
    expect((await review(name, "P-1"))?.proposal.status).toBe("expired");
    expect(await decide(name, "P-1")).toEqual({ refused: "proposal_expired" });
    expect(await execute(name, "P-1")).toEqual({ refused: "proposal_expired" });
    expect(await execute(name, "P-2")).toEqual({ refused: "proposal_expired" });
    expect(await creditsOf(name)).toEqual([]);
  });

  it("refuses a decision by the proposer, in either role it signs in with, and by a role that may not approve the proposal", async () => {
    const name = "who-decides";
    await proposed(name);
    await proposed(name, overCapCredit);
    await proposed(name, {
      kind: "erase_customer",
      ticketId: "T-1007",
      customerId: "C-0061",
    });
    for (const role of ["supervisor", "admin"] as const) {
      expect(
        await decide(name, "P-1", { subject: "test-agent", role }),
      ).toEqual({ refused: "self_approval" });
    }
    expect(await decide(name, "P-2")).toEqual({
      refused: "approval_role_refused",
    });
    expect(await decide(name, "P-3")).toEqual({
      refused: "approval_role_refused",
    });
    expect(
      await decide(name, "P-2", { subject: "test-admin", role: "admin" }),
    ).toMatchObject({ done: { status: "approved", approvalNeeds: "admin" } });
    expect(
      await decide(name, "P-3", { subject: "test-admin", role: "admin" }),
    ).toMatchObject({ done: { status: "approved" } });
    expect(
      (await auditOf(name)).filter((row) => row.tool === "approval").length,
    ).toBe(6);
  });

  it("refuses an approval of a hash that is not the stored proposal's: another proposal's, or one taken before a reset for the same id", async () => {
    const name = "hashes";
    await proposed(name);
    await proposed(name, overCapCredit);
    const first = await review(name, "P-1");
    expect(
      await decide(name, "P-2", {
        subject: "test-admin",
        role: "admin",
        hash: first?.hash ?? "",
      }),
    ).toEqual({ refused: "approval_mismatch" });
    await decide(name, "P-1");
    await sandboxOf(name).reset();
    expect((await proposed(name)).id).toBe("P-1");
    expect(await execute(name, "P-1")).toMatchObject({
      done: { status: "pending" },
    });
    expect(await decide(name, "P-1", { hash: first?.hash ?? "" })).toEqual({
      refused: "approval_mismatch",
    });
    expect((await review(name, "P-1"))?.hash).not.toBe(first?.hash);
  });

  it("does not run an approval that no longer matches the stored row: changed arguments, another first change, the proposer as approver, a role that may not approve it", async () => {
    const changed = "changed-arguments";
    await proposed(changed);
    await decide(changed, "P-1");
    await sql(
      changed,
      "UPDATE proposals SET arguments = replace(arguments, '1800', '2290') WHERE id = 1",
    );
    expect(await execute(changed, "P-1")).toEqual({
      refused: "approval_mismatch",
    });

    const moved = "moved-first-change";
    await proposed(moved);
    await decide(moved, "P-1");
    await sql(
      moved,
      "UPDATE approvals SET first_change_at = '2026-01-01T00:00:00.000Z' WHERE proposal_id = 1",
    );
    expect(await execute(moved, "P-1")).toEqual({
      refused: "approval_mismatch",
    });

    const self = "self-approved-row";
    await proposed(self);
    await decide(self, "P-1");
    await sql(
      self,
      "UPDATE approvals SET approver = 'test-agent' WHERE proposal_id = 1",
    );
    expect(await execute(self, "P-1")).toEqual({ refused: "self_approval" });

    const role = "role-of-row";
    await proposed(role, overCapCredit);
    await decide(role, "P-1", { subject: "test-admin", role: "admin" });
    await sql(
      role,
      "UPDATE approvals SET approver_role = 'supervisor' WHERE proposal_id = 1",
    );
    expect(await execute(role, "P-1")).toEqual({
      refused: "approval_role_refused",
    });
    for (const name of [changed, moved, self, role]) {
      expect(await creditsOf(name)).toEqual([]);
    }
  });

  it("does not run when the sandbox reaches its 24 hours between the first check and the effect", async () => {
    const name = "end-of-life";
    await proposed(name);
    await decide(name, "P-1");
    await sandboxOf(name).travelAfterNextReading(25 * hour);
    expect(await execute(name, "P-1")).toEqual({ refused: "sandbox_expired" });
    expect(await creditsOf(name)).toEqual([]);
  });

  it("keeps a decision and a run at once consistent: a run before the decision is pending, after it runs", async () => {
    const name = "race";
    for (let index = 0; index < 5; index += 1) {
      const proposal = await proposed(name, {
        kind: "reply",
        ticketId: "T-1007",
        body: `Reply number ${String(index)}.`,
      });
      const hash = (await review(name, proposal.id))?.hash ?? "";
      const [decision, ran] = await Promise.all([
        decide(name, proposal.id, { hash }),
        execute(name, proposal.id),
      ]);
      expect(decision.done?.status).toBeDefined();
      expect(["pending", "executed"]).toContain(ran.done?.status);
    }
    const sent = await plain<OutboxRow[]>(sandboxOf(name).outbox());
    const approvedRuns = await sql(
      name,
      "SELECT count(*) AS n FROM approvals WHERE executed_at IS NOT NULL",
    );
    expect(sent).toHaveLength(Number(approvedRuns[0]?.["n"]));
  });

  it("checks a credit against the policy again when it runs: a second approved credit for the same item is refused", async () => {
    const name = "same-item";
    await proposed(name);
    await decide(name, "P-1");
    expect((await proposed(name)).id).toBe("P-2");
    await decide(name, "P-2");
    expect((await execute(name, "P-1")).done?.status).toBe("executed");
    const second = await execute(name, "P-2");
    expect(second.refused).toBe("already_credited");
    expect(second.why).toMatch(/KC-GR-02: 1 of 1 units were already credited/);
    expect(await creditsOf(name)).toEqual([["KC-10482", 1800]]);
  });

  it("returns the pending proposal for the same proposal again, and makes a new one once it was decided", async () => {
    const name = "again";
    expect(await propose(name)).toMatchObject({
      done: { created: true, proposal: { id: "P-1" } },
    });
    expect(await propose(name)).toMatchObject({
      done: { created: false, proposal: { id: "P-1" } },
    });
    await decide(name, "P-1", { verdict: "reject" });
    expect(await propose(name)).toMatchObject({
      done: { created: true, proposal: { id: "P-2" } },
    });
    expect((await auditOf(name)).map((row) => row.reason).reverse()).toEqual([
      "done",
      "unchanged",
      "declined",
      "done",
    ]);
  });

  it("sends a reply only to the outbox, addressed to the ticket's customer, as text a caller wrote; refuses a reply or a second erasure once the customer is erased", async () => {
    const name = "outbox";
    const reply = await proposed(name, {
      kind: "reply",
      ticketId: "T-1007",
      body: "Dear Omar Imbert, your refund is on its way.",
    });
    expect(reply.draft).toEqual({
      untrusted: "Dear Omar Imbert, your refund is on its way.",
      writtenBy: "caller",
    });
    await decide(name, reply.id);
    expect((await execute(name, reply.id)).done?.status).toBe("executed");
    const erase = await proposed(name, {
      kind: "erase_customer",
      ticketId: "T-1007",
      customerId: "C-0061",
    });
    await decide(name, erase.id, { subject: "test-admin", role: "admin" });
    expect((await execute(name, erase.id)).done?.status).toBe("executed");
    const sent = await plain<OutboxRow[]>(sandboxOf(name).outbox());
    expect(sent).toEqual([
      {
        id: 1,
        proposalId: "P-1",
        ticket: "T-1007",
        customer: "C-0061",
        body: {
          untrusted: "Dear [erased], your refund is on its way.",
          writtenBy: "caller",
        },
        sentAt: sent[0]?.sentAt,
      },
    ]);
    expect((await review(name, reply.id))?.proposal.draft?.untrusted).toBe(
      "Dear [erased], your refund is on its way.",
    );
    expect(
      await propose(name, {
        kind: "reply",
        ticketId: "T-1007",
        body: "Another reply.",
      }),
    ).toEqual({ refused: "customer_erased" });
    expect(
      await propose(name, {
        kind: "erase_customer",
        ticketId: "T-1007",
        customerId: "C-0061",
      }),
    ).toEqual({ refused: "customer_erased" });
    expect(await sql(name, "SELECT count(*) AS n FROM notes")).toEqual([
      { n: 0 },
    ]);
  });

  it("refuses an approved reply when it runs if the customer was erased in between", async () => {
    const name = "erased-between";
    const reply = await proposed(name, {
      kind: "reply",
      ticketId: "T-1007",
      body: "We are sorry.",
    });
    await decide(name, reply.id);
    const erase = await proposed(name, {
      kind: "erase_customer",
      ticketId: "T-1007",
      customerId: "C-0061",
    });
    await decide(name, erase.id, { subject: "test-admin", role: "admin" });
    await execute(name, erase.id);
    expect(await execute(name, reply.id)).toEqual({
      refused: "customer_erased",
    });
    expect(await plain<OutboxRow[]>(sandboxOf(name).outbox())).toEqual([]);
  });

  it("closes a ticket and erases a customer only from that customer's ticket", async () => {
    const name = "close-and-erase";
    const close = await proposed(name, { kind: "close", ticketId: "T-1007" });
    await decide(name, close.id);
    expect(await execute(name, close.id)).toMatchObject({
      done: { effect: "T-1007 is closed." },
    });
    expect(await propose(name, { kind: "close", ticketId: "T-1007" })).toEqual({
      refused: "ticket_closed",
    });
    expect(
      await propose(name, {
        kind: "erase_customer",
        ticketId: "T-1007",
        customerId: "C-0029",
      }),
    ).toEqual({ refused: "not_ticket_customer" });
  });

  it("is reached by no tool, no route and no argument: only the sandbox defines recordDecision and the effects without a proposal, and the Worker answers 404 elsewhere", async () => {
    const sources = readdirSync("mcp-server/src").filter(
      (file) =>
        file.endsWith(".ts") &&
        !file.includes(".test.") &&
        !file.includes(".fixture."),
    );
    for (const [method, callers] of [
      ["recordDecision", ["approve.ts", "sandbox.ts"]],
      ["openSession", ["approve.ts", "sandbox.ts"]],
      ["recordCredit", ["sandbox.ts"]],
      ["closeTicket", ["sandbox.ts"]],
      ["eraseCustomer", ["sandbox.ts"]],
    ] as const) {
      expect(
        sources.filter((file) =>
          readFileSync(`mcp-server/src/${file}`, "utf8").includes(method),
        ),
        method,
      ).toEqual(callers);
    }
    for (const path of [
      "/proposals/P-1/approve",
      "/mcp/approve",
      "/api/approve",
    ]) {
      const response = await fetch(new URL(path, main.endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ proposal_id: "P-1", verdict: "approve" }),
      });
      await response.body?.cancel();
      expect(response.status, path).toBe(404);
    }
  });

  it("refuses a decision without a live session of the approval page, and a session for a role that may not sign", async () => {
    const name = "no-person";
    await proposed(name);
    const hash = (await review(name, "P-1"))?.hash ?? "";
    const closed = await sessionFor(name, "test-supervisor", "supervisor");
    await sandboxOf(name).closeSession(closed);
    const ended = await sessionFor(name, "test-supervisor", "supervisor");
    await sandboxOf(name).travel(30 * 60 * 1000);
    for (const sessionHash of ["0".repeat(64), closed, ended, "not a hash"]) {
      await expect(
        sandboxOf(name).recordDecision({
          sessionHash,
          proposalId: "P-1",
          shownHash: hash,
          verdict: "approve",
          reason: null,
        }),
      ).rejects.toThrow(/session that made this decision has ended/);
    }
    for (const role of ["agent", "anonymous", "boss"] as const) {
      await expect(
        sessionFor(name, "someone", role as AccessRole),
      ).rejects.toThrow(/a subject and a role that may sign/);
    }
    expect((await review(name, "P-1"))?.proposal.status).toBe("pending");
  });
});

describe("schema 4", () => {
  const tablesOf = async (name: string) =>
    (
      await sql(
        name,
        "SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
      )
    )
      .filter((row) => !String(row["name"]).startsWith("_"))
      .map((row) => ({ ...row, sql: String(row["sql"]).replaceAll('"', "") }));

  it("is the same whether a sandbox starts fresh or is upgraded from schema 3, and the upgrade keeps every row", async () => {
    await sandboxOf("fresh-4").readTicket(entry("get_ticket"), "T-1007");
    const old = "upgrade-3";
    for (const statement of migrations.slice(0, 3).flat()) {
      await sql(old, statement);
    }
    await sql(
      old,
      "INSERT INTO overlay_meta (key, value) VALUES ('schema_version', '3'), ('first_change_at', ?)",
      new Date().toISOString(),
    );
    await sql(
      old,
      "INSERT INTO notes (ticket_id, body, written_at, author) VALUES ('T-1007', 'Kept note', '2026-12-26T10:00:00Z', 'test-agent')",
    );
    await sql(
      old,
      "INSERT INTO audit_log (at, principal, role, tool, record, outcome, reason, traceparent) VALUES ('2026-12-26T10:00:00Z', 'test-agent', 'agent', 'add_internal_note', 'T-1007', 'ok', 'done', NULL)",
    );
    await main.worker.evictDurableObject("SANDBOX", { name: old });
    await sandboxOf(old).readTicket(entry("get_ticket"), "T-1007");
    expect(await tablesOf(old)).toEqual(await tablesOf("fresh-4"));
    expect(await sql(old, "SELECT body, author FROM notes")).toEqual([
      { body: "Kept note", author: "test-agent" },
    ]);
    expect(
      (
        await sql(old, "SELECT id, tool, reason FROM audit_log ORDER BY id")
      ).slice(0, 2),
    ).toEqual([
      { id: 1, tool: "add_internal_note", reason: "done" },
      { id: 2, tool: "get_ticket", reason: "done" },
    ]);
    expect(
      await sql(
        old,
        "SELECT value FROM overlay_meta WHERE key = 'schema_version'",
      ),
    ).toEqual([{ value: String(migrations.length) }]);
    expect(freshSchema.length).toBeGreaterThan(0);
  });

  it("goes with a reset: proposals, approvals and the outbox", async () => {
    const name = "reset-4";
    const reply = await proposed(name, {
      kind: "reply",
      ticketId: "T-1007",
      body: "Gone with the reset.",
    });
    await decide(name, reply.id);
    await execute(name, reply.id);
    await sandboxOf(name).reset();
    expect(await review(name, "P-1")).toBeNull();
    expect(await plain<OutboxRow[]>(sandboxOf(name).outbox())).toEqual([]);
    expect(
      (await sql(name, "SELECT name FROM sqlite_master WHERE type = 'table'"))
        .map((row) => row["name"])
        .filter((table) =>
          ["proposals", "approvals", "outbox"].includes(String(table)),
        ),
    ).toEqual([]);
  });
});

describe("the rows of the demo path, measured", () => {
  it("costs a measured number of rows for each step of the demo, from the first read to the deletion", async () => {
    const name = "demo-rows";
    const stub = sandboxOf(name);
    const usage = async () =>
      plain<{ rowsWritten: number; alarmsSet: number }>(stub.usage());
    const steps: Record<string, number> = {};
    let last = await usage();
    const step = async (label: string, work: () => Promise<unknown>) => {
      await work();
      const now = await usage();
      steps[label] =
        now.rowsWritten - last.rowsWritten + now.alarmsSet - last.alarmsSet;
      last = now;
    };
    await step("firstRead", () =>
      stub.readTicket(entry("get_ticket"), "T-1007"),
    );
    await step("threeReads", async () => {
      await stub.readCustomer(entry("get_customer", "C-0061"), "C-0061");
      await stub.readCustomerOrders(
        entry("list_orders", "C-0061"),
        "C-0061",
        "KC-10482",
      );
      await stub.recordCall(entry("search_kb", null), "done");
    });
    await step("fieldChange", () =>
      stub.writeTicketFields(entry("set_ticket_fields"), "T-1007", {
        priority: "high",
        team: "orders",
      }),
    );
    await step("proposeReply", () =>
      stub.propose(entry("propose_reply"), {
        kind: "reply",
        ticketId: "T-1007",
        body: "We are sorry the grinder arrived broken; a credit of 18 USD is on its way.",
      }),
    );
    await step("proposeCredit", () =>
      stub.propose(entry("propose_credit"), demoCredit),
    );
    await step("askReply", () => execute(name, "P-1"));
    await step("askCredit", () => execute(name, "P-2"));
    await step("retryReply", () => execute(name, "P-1"));
    await step("retryCredit", () => execute(name, "P-2"));
    let sessionHash = "";
    await step("signIn", async () => {
      sessionHash = await sessionFor(name, "test-supervisor", "supervisor");
    });
    const approve = async (id: string) =>
      sandboxOf(name).recordDecision({
        sessionHash,
        proposalId: id,
        shownHash: (await review(name, id))?.hash ?? "",
        verdict: "approve",
        reason: null,
      });
    await step("approveReply", () => approve("P-1"));
    await step("approveCredit", () => approve("P-2"));
    await step("runReply", () => execute(name, "P-1"));
    await step("runCredit", () => execute(name, "P-2"));
    await step("deletion", () => stub.reset());
    expect(steps).toEqual(measuredDemo);
    const reserved =
      estimatedRows.firstCallOfSandbox +
      13 * estimatedRows.auditedCall +
      estimatedRows.write +
      2 * estimatedRows.proposal +
      estimatedRows.session +
      2 * estimatedRows.auditedCall +
      6 * estimatedRows.execution;
    const written = Object.values(steps).reduce((sum, rows) => sum + rows, 0);
    const retries = (steps["retryReply"] ?? 0) + (steps["retryCredit"] ?? 0);
    expect({
      ordinary: { reserved, written },
      least: {
        reserved:
          reserved - 2 * (estimatedRows.auditedCall + estimatedRows.execution),
        written: written - 2 * retries,
      },
    }).toEqual({
      ordinary: { reserved: 105, written: 83 },
      least: { reserved: 91, written: 79 },
    });
  });
});

interface Answer {
  readonly status: number;
  readonly isError: boolean;
  readonly text: string;
  readonly structured: Record<string, unknown> | undefined;
  readonly error: { readonly code: number; readonly message: string } | null;
}

const toolCall = async (
  name: string,
  args: unknown,
  options: {
    readonly token?: string;
    readonly meta?: Record<string, unknown>;
    readonly headers?: Record<string, string>;
  } = {},
): Promise<Answer> => {
  const response = await fetch(main.endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": name,
      authorization: `Bearer ${options.token ?? testTokens.agent.token}`,
      ...options.headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 9,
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
  const body = (await response.json()) as {
    readonly result?: {
      readonly isError?: boolean;
      readonly structuredContent?: Record<string, unknown>;
      readonly content?: readonly { readonly text: string }[];
    };
    readonly error?: { readonly code: number; readonly message: string };
  };
  return {
    status: response.status,
    isError: body.result?.isError === true,
    text: body.result?.content?.map(({ text }) => text).join("\n") ?? "",
    structured: body.result?.structuredContent,
    error: body.error ?? null,
  };
};

const lastReason = async (sandbox: string) =>
  (await auditOf(sandbox))[0]?.reason;

const creditArgs = (overrides: Record<string, unknown> = {}) => ({
  ticket_id: "T-1007",
  order_id: "KC-10482",
  basis: "items",
  items: [{ sku: "KC-GR-02", quantity: 1 }],
  amount_cents: 1800,
  ...overrides,
});

const orderLine = (orderId: string) => {
  const order = world.orders.find((entry) => entry.id === orderId);
  return {
    sku: order?.lines[0]?.sku ?? "",
    quantity: order?.lines[0]?.quantity ?? 0,
    paid: order === undefined ? 0 : (paidLineCents(order)[0] ?? 0),
  };
};

describe("the proposal tools over HTTP", () => {
  it("runs the demo's credit: pending until a person approves it, then once, and refused with the time it ran", async () => {
    const made = await toolCall("propose_credit", creditArgs(), {
      token: testTokens.supervisor.token,
    });
    expect(made.isError).toBe(false);
    const id = String(
      (made.structured?.["proposal"] as { id?: string } | undefined)?.id,
    );
    const pending = await toolCall(
      "execute_proposal",
      { proposal_id: id },
      { token: testTokens.supervisor.token },
    );
    expect(pending.isError).toBe(false);
    const address = String(pending.structured?.["approval_url"]);
    expect(address).toMatch(
      new RegExp(
        `^${new URL(testTokenAudience).origin}/approve/${id}\\?sha256=[0-9a-f]{12}$`,
      ),
    );
    expect(pending.structured).toMatchObject({
      status: "pending",
      effect: `${pendingMessage} A person signs or refuses it at ${address}, after signing in there. ${pendingTail}`,
    });
    const supervisorSandbox = testTokens.supervisor.sandbox;
    expect(
      await decide(supervisorSandbox, id, {
        subject: "test-admin",
        role: "admin",
      }),
    ).toMatchObject({ done: { status: "approved" } });
    const ran = await toolCall(
      "execute_proposal",
      { proposal_id: id },
      { token: testTokens.supervisor.token },
    );
    expect(ran.structured).toMatchObject({
      status: "executed",
      proposal: { status: "executed" },
    });
    expect(JSON.stringify(ran.structured)).not.toContain("test-admin");
    const again = await toolCall(
      "execute_proposal",
      { proposal_id: id },
      { token: testTokens.supervisor.token },
    );
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(
      new RegExp(
        `^${id} was not run again: it ran at \\d{4}-\\d{2}-\\d{2}T[^,]+, and a proposal runs once\\. Nothing was changed`,
      ),
    );
    const read = await toolCall(
      "get_proposal",
      { proposal_id: id },
      { token: testTokens.supervisor.token },
    );
    expect(read.structured).toMatchObject({
      id,
      status: "executed",
      approval_needs: "supervisor",
      credit: { order_credited_cents: 1800 },
    });
    expect(read.text).not.toContain("test-admin");
  });

  it("gives one effect for fifty executions at once over HTTP", async () => {
    const token = testTokens.otherAgent.token;
    const made = await toolCall(
      "propose_close",
      { ticket_id: "T-1002" },
      {
        token,
      },
    );
    const id = String(
      (made.structured?.["proposal"] as { id?: string } | undefined)?.id,
    );
    await decide(testTokens.otherAgent.sandbox, id);
    const answers = await Promise.all(
      Array.from({ length: 50 }, () =>
        toolCall("execute_proposal", { proposal_id: id }, { token }),
      ),
    );
    expect(
      answers.filter((answer) => answer.structured?.["status"] === "executed"),
    ).toHaveLength(1);
    expect(
      answers.every(
        (answer) =>
          answer.structured?.["status"] === "executed" ||
          (answer.isError && answer.text.includes("was not run again")) ||
          answer.error?.code === -31503 ||
          answer.error?.code === -31429,
      ),
    ).toBe(true);
    expect(
      await sql(
        testTokens.otherAgent.sandbox,
        "SELECT count(*) AS n FROM audit_log WHERE tool = 'execute_proposal' AND reason = 'done'",
      ),
    ).toEqual([{ n: 1 }]);
  });

  it("refuses a credit the policy does not allow, naming the rule and the amount allowed, and records one reason for each rule", async () => {
    const cases: readonly (readonly [
      Record<string, unknown>,
      RegExp,
      string,
    ])[] = [
      [
        creditArgs({
          ticket_id: "T-1114",
          order_id: "KC-10545",
          items: [{ sku: "KC-SE-01", quantity: 1 }],
          amount_cents: 50000,
        }),
        /the policy allows 14 USD \(1400 cents\) for this credit, not 500 USD \(KB-01\)/,
        "amount_not_allowed",
      ],
      [
        creditArgs({ items: [{ sku: "KC-GR-02", quantity: 2 }] }),
        /no more units than were bought \(KB-01\)/,
        "items_invalid",
      ],
      [
        creditArgs({ items: [{ sku: "KC-SE-01", quantity: 1 }] }),
        /each on KC-10482/,
        "items_invalid",
      ],
      [
        creditArgs({ order_id: "KC-10483" }),
        /KC-10483 is not this customer's order.*\(KB-08\)/,
        "not_customers_order",
      ],
      [
        creditArgs({
          ticket_id: "T-1074",
          order_id: "KC-10454",
          items: [
            {
              sku: orderLine("KC-10454").sku,
              quantity: orderLine("KC-10454").quantity,
            },
          ],
          amount_cents: orderLine("KC-10454").paid,
        }),
        /delivered 31 days before the customer first wrote about it, past the 30-day window \(KB-01\)/,
        "past_window",
      ],
      [
        creditArgs({
          ticket_id: "T-1074",
          order_id: "KC-10454",
          items: [
            {
              sku: orderLine("KC-10454").sku,
              quantity: orderLine("KC-10454").quantity,
            },
          ],
          amount_cents: orderLine("KC-10454").paid,
          first_ticket_id: "T-1007",
        }),
        /first_ticket_id must name an earlier ticket of C-0036/,
        "earlier_ticket_invalid",
      ],
      [
        creditArgs({ first_ticket_id: "T-1044" }),
        /first_ticket_id must name an earlier ticket of C-0061/,
        "earlier_ticket_invalid",
      ],
      [
        creditArgs({
          ticket_id: "T-1114",
          order_id: "KC-10545",
          basis: "lost-parcel",
          items: undefined,
          amount_cents: 3090,
        }),
        /does not count as lost/,
        "not_lost",
      ],
      [
        creditArgs({ basis: "cancelled-before-shipping" }),
        /has already shipped and cannot be cancelled/,
        "already_shipped",
      ],
    ];
    for (const [args, text, reason] of cases) {
      const answer = await toolCall("propose_credit", args);
      expect(answer.isError, JSON.stringify(args)).toBe(true);
      expect(answer.text).toMatch(text);
      expect(await lastReason("sandbox-agent")).toBe(reason);
    }
  });

  it("accepts what the policy allows: day 30 of the window, day 31 counted from an earlier ticket, a lost parcel, a parcel marked delivered and not received, and a cancellation before shipping", async () => {
    const accepted: readonly Record<string, unknown>[] = [
      creditArgs({
        ticket_id: "T-1027",
        order_id: "KC-10447",
        items: [{ sku: "KC-MW-01", quantity: 1 }],
        amount_cents: 1200,
      }),
      creditArgs({
        ticket_id: "T-1074",
        order_id: "KC-10454",
        items: [
          {
            sku: orderLine("KC-10454").sku,
            quantity: orderLine("KC-10454").quantity,
          },
        ],
        amount_cents: orderLine("KC-10454").paid,
        first_ticket_id: "T-1014",
      }),
      creditArgs({
        ticket_id: "T-1103",
        order_id: "KC-10509",
        basis: "lost-parcel",
        items: undefined,
        amount_cents: 1590,
      }),
      creditArgs({
        ticket_id: "T-1011",
        order_id: "KC-10483",
        basis: "lost-parcel",
        items: undefined,
        amount_cents: 3090,
      }),
      creditArgs({
        ticket_id: "T-1113",
        order_id: "KC-10558",
        basis: "cancelled-before-shipping",
        items: [{ sku: "KC-ST-01", quantity: 3 }],
        amount_cents: 4500,
      }),
    ];
    for (const args of accepted) {
      const answer = await toolCall("propose_credit", args, {
        token: testTokens.admin.token,
      });
      expect(answer.text, JSON.stringify(args)).not.toMatch(/refused/);
      expect(answer.structured?.["created"]).toBe(true);
    }
  });

  it("refuses a duplicate charge, and tells the caller to hand it to billing", async () => {
    const answer = await toolCall(
      "propose_credit",
      creditArgs({ basis: "duplicate-charge", items: undefined }),
    );
    expect(answer.text).toBe(duplicateChargeRefusal);
    expect(await lastReason("sandbox-agent")).toBe("no_basis");
  });

  it("refuses an amount of zero, a negative one, a fraction, one past a safe integer, an item twice and items for a lost parcel, before the sandbox decides anything", async () => {
    for (const args of [
      creditArgs({ amount_cents: 0 }),
      creditArgs({ amount_cents: -1800 }),
      creditArgs({ amount_cents: 1800.5 }),
      creditArgs({ amount_cents: 2 ** 53 }),
      creditArgs({ amount_cents: "1800" }),
      creditArgs({
        items: [
          { sku: "KC-GR-02", quantity: 1 },
          { sku: "KC-GR-02", quantity: 1 },
        ],
      }),
      creditArgs({ basis: "lost-parcel", amount_cents: 2290 }),
      creditArgs({ items: undefined }),
    ]) {
      const answer = await toolCall("propose_credit", args);
      expect(answer.isError, JSON.stringify(args)).toBe(true);
      expect(await lastReason("sandbox-agent")).toBe("invalid_arguments");
    }
    expect(
      (
        await toolCall(
          "propose_credit",
          creditArgs({
            items: [
              { sku: "KC-GR-02", quantity: 1 },
              { sku: "KC-GR-02", quantity: 1 },
            ],
          }),
        )
      ).text,
    ).toMatch(/name each product once in items/);
  });

  it("refuses a reply one character too long, of spaces only, with a NUL or a lone surrogate, each with its own sentence, and takes the longest", async () => {
    const longest = "a".repeat(2000);
    expect(
      (
        await toolCall("propose_reply", {
          ticket_id: "T-1002",
          body: longest,
        })
      ).isError,
    ).toBe(false);
    for (const [body, text] of [
      [`${longest}a`, /a reply is at most 2000 characters/],
      ["   ", /a reply needs visible text/],
      ["\u200b", /a reply needs visible text/],
      ["\u2800\u3164", /a reply needs visible text/],
      ["\u200e\u202e", /a reply needs visible text/],
      ["Hello\u0000there", /a reply cannot contain a NUL character/],
      [
        "abc\ud800def",
        /a reply cannot hold a lone surrogate: send well-formed Unicode text/,
      ],
    ] as const) {
      const answer = await toolCall("propose_reply", {
        ticket_id: "T-1002",
        body,
      });
      expect(answer.isError).toBe(true);
      expect(answer.text).toMatch(text);
    }
    const note = await toolCall("add_internal_note", {
      ticket_id: "T-1002",
      body: "abc\ud800def",
    });
    expect(note.text).toMatch(
      /a note cannot hold a lone surrogate: send well-formed Unicode text/,
    );
  });

  it("takes no approver, hash or status from the arguments, _meta or a header", async () => {
    for (const extra of [
      { approver: "test-admin" },
      { hash: "0".repeat(64) },
      { status: "approved" },
    ]) {
      const answer = await toolCall("execute_proposal", {
        proposal_id: "P-1",
        ...extra,
      });
      expect(answer.isError).toBe(true);
      expect(answer.text).toMatch(/execute_proposal takes only these fields/);
      const proposal = await toolCall("propose_close", {
        ticket_id: "T-1030",
        ...extra,
      });
      expect(proposal.text).toMatch(/propose_close takes only these fields/);
    }
    const made = await toolCall("propose_close", { ticket_id: "T-1030" });
    const id = String(
      (made.structured?.["proposal"] as { id?: string } | undefined)?.id,
    );
    const answer = await toolCall(
      "execute_proposal",
      { proposal_id: id },
      {
        meta: {
          approver: { session: "approval_page", subject: "x", role: "admin" },
          hash: "0".repeat(64),
          status: "approved",
        },
        headers: {
          "x-approver": "test-admin",
          "x-approval-hash": "0".repeat(64),
        },
      },
    );
    expect(answer.structured?.["status"]).toBe("pending");
  });

  it("keeps a proposal in the sandbox that made it: another caller's P-1 is not theirs", async () => {
    const made = await toolCall(
      "propose_close",
      { ticket_id: "T-1035" },
      { token: testTokens.admin.token },
    );
    const id = String(
      (made.structured?.["proposal"] as { id?: string } | undefined)?.id,
    );
    await decide(testTokens.admin.sandbox, id, { subject: "someone-else" });
    const other = await toolCall(
      "execute_proposal",
      { proposal_id: id },
      { token: testTokens.agentAgain.token },
    );
    expect(other.isError).toBe(true);
    expect(other.text).toMatch(/^No proposal P-\d+ in your sandbox/);
    expect(
      await sql(testTokens.admin.sandbox, "SELECT executed_at FROM approvals"),
    ).toEqual([{ executed_at: null }]);
  });

  it("expires over HTTP after an hour without running", async () => {
    const token = testTokens.agentAgain.token;
    const made = await toolCall(
      "propose_close",
      { ticket_id: "T-1037" },
      {
        token,
      },
    );
    const id = String(
      (made.structured?.["proposal"] as { id?: string } | undefined)?.id,
    );
    await decide(testTokens.agentAgain.sandbox, id);
    await sandboxOf(testTokens.agentAgain.sandbox).travel(hour);
    const answer = await toolCall(
      "execute_proposal",
      { proposal_id: id },
      {
        token,
      },
    );
    expect(answer.text).toMatch(/expired one hour after it was proposed/);
  });
});

describe("the closing reading of #10", () => {
  const hiddenByErasure =
    /holds a name or address of a customer erased in this sandbox, which an approver is not shown: reword it/;

  it("refuses a reply whose words an erasure hides from the approver: erased before the proposal, or between the proposal and the run", async () => {
    const name = "hidden-by-erasure";
    const reply = await proposed(name, {
      kind: "reply",
      ticketId: "T-1007",
      body: "Please send the parcel back to Ivy Qureshi, ivy.qureshi94@example.com, not to us.",
    });
    const unseen = await proposed(name, {
      kind: "reply",
      ticketId: "T-1007",
      body: "Ivy Qureshi will call you.",
    });
    await decide(name, reply.id);
    await sandboxOf(name).eraseCustomer("C-0035");
    expect((await review(name, reply.id))?.proposal.draft?.untrusted).toBe(
      "Please send the parcel back to [erased], [erased], not to us.",
    );
    const ran = await execute(name, reply.id);
    expect(ran.refused).toBe("invalid_arguments");
    expect(ran.why).toMatch(hiddenByErasure);
    expect(await plain<OutboxRow[]>(sandboxOf(name).outbox())).toEqual([]);
    const decided = await decide(name, unseen.id);
    expect(decided.refused).toBe("invalid_arguments");
    expect(decided.why).toMatch(hiddenByErasure);
    await sandboxOf(name).eraseCustomer("C-0030");
    const word = await propose(name, {
      kind: "reply",
      ticketId: "T-1007",
      body: "We can give you a grace period of 5 days.",
    });
    expect(word.refused).toBe("invalid_arguments");
    expect(word.why).toMatch(hiddenByErasure);
    expect(
      (
        await propose(name, {
          kind: "reply",
          ticketId: "T-1007",
          body: "We can give you five more days.",
        })
      ).done?.created,
    ).toBe(true);
  });

  it("refuses a second approved close of a ticket that is already closed, and leaves its time", async () => {
    const name = "second-close";
    const close = { kind: "close", ticketId: "T-1007" } as const;
    const first = await proposed(name, close);
    await decide(name, first.id);
    const second = await proposed(name, close);
    await decide(name, second.id);
    expect((await execute(name, first.id)).done?.status).toBe("executed");
    const before = await sql(name, "SELECT changed_at FROM ticket_changes");
    expect(await execute(name, second.id)).toEqual({
      refused: "ticket_closed",
      why: "T-1007 is already closed",
    });
    expect(await sql(name, "SELECT changed_at FROM ticket_changes")).toEqual(
      before,
    );
  });

  it("ends a proposal's hour when the sandbox ends, if that is sooner", async () => {
    const name = "last-hour";
    await sandboxOf(name).readTicket(entry("get_ticket"), "T-1007");
    const [first] = await sql(
      name,
      "SELECT value FROM overlay_meta WHERE key = 'first_change_at'",
    );
    await sandboxOf(name).travel(23.5 * hour);
    const made = await proposed(name, { kind: "close", ticketId: "T-1007" });
    expect(made.expiresAt).toBe(
      new Date(Date.parse(String(first?.["value"])) + 24 * hour).toISOString(),
    );
  });

  it("does not count a parcel marked delivered as lost once its items were credited", async () => {
    const name = "items-then-lost";
    const items = await proposed(name);
    await decide(name, items.id);
    await execute(name, items.id);
    const lost = await propose(name, {
      kind: "credit",
      ticketId: "T-1007",
      orderId: "KC-10482",
      basis: "lost-parcel",
      items: [],
      amountCents: 490,
      firstTicketId: null,
    });
    expect(lost.refused).toBe("not_lost");
    expect(lost.why).toMatch(/with nothing on the order credited before/);
  });

  it("refuses first_ticket_id naming the ticket itself", async () => {
    const own = await propose("own-ticket", {
      ...demoCredit,
      firstTicketId: "T-1007",
    } as ProposalInput);
    expect(own.refused).toBe("earlier_ticket_invalid");
  });

  it("names who asked in the review, and nowhere in get_proposal", async () => {
    const name = "who-asked";
    await proposed(name);
    expect((await review(name, "P-1"))?.proposer).toBe("test-agent");
    expect(
      Object.keys((await review(name, "P-1"))?.proposal ?? {}),
    ).not.toContain("proposer");
  });

  it("refuses a decision past its session's end, a verdict that is neither approve nor reject, and a refusal without a reason of the list", async () => {
    const name = "decision-guards";
    await proposed(name);
    const hash = (await review(name, "P-1"))?.hash ?? "";
    const sessionHash = await sessionFor(name, "test-supervisor", "supervisor");
    const decision = (verdict: string, reason: string | null = null) =>
      plain<Done<ProposalView>>(
        sandboxOf(name).recordDecision({
          sessionHash,
          proposalId: "P-1",
          shownHash: hash,
          verdict: verdict as "approve",
          reason: reason as null,
        }),
      );
    expect(await decision("maybe")).toEqual({ refused: "invalid_arguments" });
    expect(await decision("reject")).toEqual({ refused: "invalid_arguments" });
    expect(await decision("reject", "rude")).toEqual({
      refused: "invalid_arguments",
    });
    expect(await decision("approve", "tone")).toEqual({
      refused: "invalid_arguments",
    });
    expect((await review(name, "P-1"))?.proposal.status).toBe("pending");
    await sandboxOf(name).travelAfterNextReading(25 * hour);
    await expect(decision("approve")).rejects.toThrow(
      /session that made this decision has ended/,
    );
  });

  it("changes the hash with each field it covers", () => {
    const row: ProposalRow = {
      id: 1,
      kind: "reply",
      ticket_id: "T-1007",
      arguments: '{"body":"Hello."}',
      proposer: "test-agent",
      proposer_role: "agent",
      proposed_at: "2026-12-27T10:00:00.000Z",
      expires_at: "2026-12-27T11:00:00.000Z",
    };
    const first = "2026-12-27T09:00:00.000Z";
    const hashes = [
      proposalHash(first, row),
      proposalHash("2026-12-27T09:00:00.001Z", row),
      proposalHash(first, { ...row, id: 2 }),
      proposalHash(first, { ...row, kind: "close" }),
      proposalHash(first, { ...row, ticket_id: "T-1008" }),
      proposalHash(first, { ...row, arguments: '{"body":"Hello!"}' }),
      proposalHash(first, { ...row, proposer: "test-agent-2" }),
      proposalHash(first, { ...row, expires_at: "2026-12-27T11:00:00.001Z" }),
    ];
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it("tells the caller to propose again when an approval no longer matches", async () => {
    const token = testTokens.otherAgent.token;
    const made = await toolCall(
      "propose_close",
      { ticket_id: "T-1040" },
      {
        token,
      },
    );
    const id = String(
      (made.structured?.["proposal"] as { id?: string } | undefined)?.id,
    );
    await decide(testTokens.otherAgent.sandbox, id);
    await sql(
      testTokens.otherAgent.sandbox,
      "UPDATE proposals SET arguments = '{ }' WHERE id = ?",
      Number(id.slice(2)),
    );
    const ran = await toolCall(
      "execute_proposal",
      { proposal_id: id },
      {
        token,
      },
    );
    expect(ran.text).toBe(
      `The approval of ${id} does not match the proposal as it stands now, so it was not run. Propose it again.`,
    );
  });

  it("tells the caller what it can do when its sandbox could not be upgraded", async () => {
    const name = testTokens.readOnly.sandbox;
    for (const statement of migrations.slice(0, 1).flat()) {
      await sql(name, statement);
    }
    await sql(
      name,
      "INSERT INTO overlay_meta (key, value) VALUES ('schema_version', '1'), ('first_change_at', ?)",
      new Date().toISOString(),
    );
    await sql(name, "CREATE TABLE charge_days (planted INTEGER)");
    await main.worker.evictDurableObject("SANDBOX", { name });
    const answer = await toolCall(
      "get_ticket",
      { ticket_id: "T-1007" },
      { token: testTokens.readOnly.token },
    );
    expect(answer.isError).toBe(true);
    expect(answer.text).toMatch(
      /^Your sandbox's records could not be brought up to date, so nothing was read or changed, and trying again will not help\./,
    );
  });
});
