import { randomBytes } from "node:crypto";
import {
  type McpConfig,
  type QuotaGate,
  RefusalCache,
  mcpHandler,
} from "./mcp.ts";
import type { Quota } from "./quota-object.ts";
import type { Admission, Ticket } from "./quota.ts";
import type { Sandbox } from "./sandbox.ts";
import {
  type AuditEntry,
  type AuditReason,
  type DeskView,
  type FieldChange,
  type GateReason,
  type ProposalInput,
  type RecordedReason,
  seedView,
} from "./store.ts";
import { staticTestTokens, testTokenAudience } from "./test-tokens.ts";

export const protocolVersion = "2026-07-28";

export const metaFor = (client: string) => ({
  "io.modelcontextprotocol/protocolVersion": protocolVersion,
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: client, version: "1.0.0" },
});

export interface JsonSchema {
  readonly type?: string;
  readonly description?: string;
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly additionalProperties?: boolean;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly enum?: readonly unknown[];
  readonly minimum?: number;
  readonly maximum?: number;
}

export interface ListedTool {
  readonly name: string;
  readonly title?: string;
  readonly description?: string;
  readonly inputSchema: JsonSchema;
  readonly outputSchema?: JsonSchema;
  readonly annotations?: Readonly<Record<string, unknown>>;
}

export interface RpcBody {
  readonly result?: {
    readonly isError?: boolean;
    readonly content?: readonly {
      readonly type: string;
      readonly text: string;
    }[];
    readonly structuredContent?: Readonly<Record<string, unknown>>;
    readonly tools?: readonly ListedTool[];
    readonly cacheScope?: string;
    readonly ttlMs?: number;
  };
  readonly error?:
    | string
    | {
        readonly code: number;
        readonly message: string;
        readonly data?: unknown;
      };
  readonly error_description?: string;
}

export interface Exchange {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  readonly body: RpcBody;
}

export type Handler = ReturnType<typeof mcpHandler>;

export interface SandboxCall {
  readonly sandbox: string;
  readonly method: string;
  readonly entry: AuditEntry;
  readonly reason?: AuditReason;
}

const stubOf = (sandbox: string, view: DeskView, calls: SandboxCall[]) => {
  const noted = (method: string, entry: AuditEntry, reason?: AuditReason) => {
    calls.push(
      reason === undefined
        ? { sandbox, method, entry }
        : { sandbox, method, entry, reason },
    );
  };
  return {
    readTickets: (entry: AuditEntry) => {
      noted("readTickets", entry);
      return view.tickets();
    },
    readTicket: (entry: AuditEntry, id: string) => {
      noted("readTicket", entry);
      return view.ticket(id);
    },
    readCustomer: (entry: AuditEntry, id: string) => {
      noted("readCustomer", entry);
      return view.customer(id);
    },
    readCustomerOrders: (
      entry: AuditEntry,
      customerId: string,
      orderId?: string,
    ) => {
      noted("readCustomerOrders", entry);
      return view.customerOrders(customerId, orderId);
    },
    recordCall: (entry: AuditEntry, reason: RecordedReason) => {
      noted("recordCall", entry, reason);
      return view.record(reason);
    },
    refuseCall: async (entry: AuditEntry, reason: GateReason) => {
      noted("refuseCall", entry, reason);
      await view.refuse(reason);
      return { refused: reason };
    },
    writeNote: (entry: AuditEntry, ticketId: string, body: string) => {
      noted("writeNote", entry);
      return view.addNote(ticketId, body);
    },
    writeTicketFields: (
      entry: AuditEntry,
      ticketId: string,
      fields: FieldChange,
    ) => {
      noted("writeTicketFields", entry);
      return view.setTicketFields(ticketId, fields);
    },
    propose: (entry: AuditEntry, input: ProposalInput) => {
      noted("propose", entry);
      return view.propose(input);
    },
    readProposal: (entry: AuditEntry, id: string) => {
      noted("readProposal", entry);
      return view.proposal(id);
    },
    executeProposal: (entry: AuditEntry, id: string) => {
      noted("executeProposal", entry);
      return view.execute(id);
    },
  };
};

export const fakeSandboxes = (
  viewFor: (sandbox: string) => DeskView,
  touched: string[] = [],
  calls: SandboxCall[] = [],
) =>
  ({
    idFromName: (name: string) => {
      touched.push(`idFromName ${name}`);
      return name;
    },
    get: (id: string) => {
      touched.push(`get ${id}`);
      return stubOf(id, viewFor(id), calls);
    },
  }) as unknown as DurableObjectNamespace<Sandbox>;

export const recordingQuota = (
  tickets: Ticket[] = [],
  answer: (ticket: Ticket) => Admission = () => ({ admitted: true }),
): QuotaGate => ({
  admit: async (ticket) => {
    tickets.push(ticket);
    return answer(ticket);
  },
});

export const fakeQuotas = (tickets: Ticket[] = []) =>
  ({
    idFromName: (name: string) => name,
    get: () => recordingQuota(tickets),
  }) as unknown as DurableObjectNamespace<Quota>;

export const configFor = (overrides: Partial<McpConfig> = {}): McpConfig => ({
  hostnames: ["localhost"],
  resource: testTokenAudience,
  authorizationServers: [],
  verify: staticTestTokens,
  sandboxes: fakeSandboxes(() => seedView),
  quota: recordingQuota(),
  refusals: new RefusalCache(),
  sessionSecret: randomBytes(32).toString("base64url"),
  ...overrides,
});

export const handlerFor = (overrides: Partial<McpConfig> = {}) =>
  mcpHandler(configFor(overrides));

export const anonymousHandler = handlerFor();

export interface SendOptions {
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method?: string;
  readonly handler?: Handler;
  readonly token?: string;
  readonly url?: string;
}

export const send = async ({
  body,
  headers = {},
  method = "POST",
  handler = anonymousHandler,
  token,
  url = "http://localhost/mcp",
}: SendOptions): Promise<Exchange> => {
  const response = await handler(
    new Request(url, {
      method,
      headers: {
        host: "localhost",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": protocolVersion,
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        ...headers,
      },
      ...(method === "POST"
        ? { body: typeof body === "string" ? body : JSON.stringify(body) }
        : {}),
    }),
  );
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    body: (response.headers.get("content-type")?.includes("json") === true
      ? JSON.parse(text)
      : {}) as RpcBody,
  };
};

export const call = (
  name: string,
  args: unknown,
  options: SendOptions & {
    readonly client?: string;
    readonly meta?: Readonly<Record<string, unknown>>;
  } = {},
) =>
  send({
    ...options,
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: { ...metaFor(options.client ?? "tools-test"), ...options.meta },
      },
    },
    headers: {
      "mcp-method": "tools/call",
      "mcp-name": name,
      ...options.headers,
    },
  });

export const listTools = async (options: SendOptions = {}) =>
  (
    await send({
      ...options,
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: { _meta: metaFor("tools-test") },
      },
      headers: { "mcp-method": "tools/list", ...options.headers },
    })
  ).body.result?.tools ?? [];

export const rpcError = (exchange: Exchange) =>
  typeof exchange.body.error === "object" ? exchange.body.error : undefined;
