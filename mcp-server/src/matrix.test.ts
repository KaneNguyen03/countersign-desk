import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toolNames } from "@countersign-desk/core";
import { localHostnames } from "./mcp.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";

type Outcome = "answer" | "tool error" | "401" | "403" | "unknown";

const callers = [
  ["anonymous", undefined],
  ["agent", testTokens.agent.token],
  ["supervisor", testTokens.supervisor.token],
  ["admin", testTokens.admin.token],
  ["agent, read scope only", testTokens.readOnly.token],
] as const;

const expected: readonly (readonly [
  string,
  Outcome,
  Outcome,
  Outcome,
  Outcome,
  Outcome,
])[] = [
  ["search_tickets", "answer", "answer", "answer", "answer", "answer"],
  ["get_ticket", "answer", "answer", "answer", "answer", "answer"],
  ["get_customer", "answer", "answer", "answer", "answer", "answer"],
  ["list_orders", "answer", "answer", "answer", "answer", "answer"],
  ["search_kb", "answer", "answer", "answer", "answer", "answer"],
  [
    "get_proposal",
    "tool error",
    "tool error",
    "tool error",
    "tool error",
    "tool error",
  ],
  ["add_internal_note", "401", "answer", "answer", "answer", "403"],
  ["set_ticket_fields", "401", "answer", "answer", "answer", "403"],
  ["propose_reply", "401", "answer", "answer", "answer", "403"],
  ["propose_credit", "401", "answer", "answer", "answer", "403"],
  ["propose_close", "401", "answer", "answer", "answer", "403"],
  ["propose_erase_customer", "401", "answer", "answer", "answer", "403"],
  ["execute_proposal", "401", "answer", "answer", "answer", "403"],
  ["Get_Ticket", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["GET_TICKET", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["get_ticket ", "unknown", "unknown", "unknown", "unknown", "unknown"],
  [" get_ticket", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["get-ticket", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["constructor", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["__proto__", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["toString", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["hasOwnProperty", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["send_reply", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["approve_proposal", "unknown", "unknown", "unknown", "unknown", "unknown"],
  ["admin", "unknown", "unknown", "unknown", "unknown", "unknown"],
];

const argumentsFor: Readonly<Record<string, unknown>> = {
  search_tickets: { query: "grinder" },
  get_ticket: { ticket_id: "T-1007" },
  get_customer: { customer_id: "C-0061" },
  list_orders: { customer_id: "C-0061" },
  search_kb: { query: "refund" },
  get_proposal: { proposal_id: "P-1" },
  add_internal_note: { ticket_id: "T-1007", body: "Checked by the matrix." },
  set_ticket_fields: { ticket_id: "T-1007", priority: "high" },
  propose_reply: { ticket_id: "T-1007", body: "Checked by the matrix." },
  propose_credit: {
    ticket_id: "T-1007",
    order_id: "KC-10482",
    basis: "items",
    items: [{ sku: "KC-GR-02", quantity: 1 }],
    amount_cents: 1800,
  },
  propose_close: { ticket_id: "T-1007" },
  propose_erase_customer: { ticket_id: "T-1007", customer_id: "C-0061" },
  execute_proposal: { proposal_id: "P-1" },
};

const headerValue = (name: string) =>
  /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(name) &&
  !name.startsWith("=?base64?")
    ? name
    : `=?base64?${btoa(name)}?=`;

let server: ReturnType<typeof createTestHarness>;
let endpoint: URL;

beforeAll(async () => {
  server = createTestHarness({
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
  endpoint = new URL("/mcp", (await server.listen()).url);
});

afterAll(async () => {
  await server.close();
});

const outcomeOf = async (name: string, token: string | undefined) => {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": headerValue(name),
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: argumentsFor[name] ?? {},
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  if (response.status === 401 || response.status === 403) {
    return String(response.status) as Outcome;
  }
  const body = (await response.json()) as {
    readonly result?: { readonly isError?: boolean };
    readonly error?: { readonly code: number; readonly message: string };
  };
  if (body.result !== undefined) {
    return body.result.isError === true ? "tool error" : "answer";
  }
  return body.error?.code === -32602 &&
    body.error.message.startsWith("Unknown tool.")
    ? "unknown"
    : `${String(response.status)} ${JSON.stringify(body.error)}`;
};

describe("every role and every tool name, over HTTP, against the table by hand", () => {
  it("covers every tool name in the table and a dozen that are not", () => {
    expect(expected.slice(0, toolNames.length).map(([name]) => name)).toEqual([
      ...toolNames,
    ]);
    expect(expected.length - toolNames.length).toBe(12);
  });

  it.each(
    callers.map(([label, token], index) => [label, token, index] as const),
  )(
    "%s",
    async (_label, token, index) => {
      const seen: [string, string][] = [];
      for (const row of expected) {
        seen.push([row[0], await outcomeOf(row[0], token)]);
      }
      expect(seen).toEqual(
        expected.map((row) => [row[0], row[index + 1] as Outcome]),
      );
    },
    60_000,
  );
});
