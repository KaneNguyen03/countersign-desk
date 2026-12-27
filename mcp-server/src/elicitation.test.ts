import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localHostnames } from "./mcp.ts";
import type { ClockedSandbox } from "./sandbox.fixture.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";

const hour = 60 * 60 * 1000;
const site = new URL(testTokenAudience).origin;

const start = async () => {
  const server = createTestHarness({
    workers: [
      {
        config: {
          name: "elicitation",
          main: "mcp-server/src/sandbox.fixture.ts",
          compatibility_date: "2026-12-17",
          compatibility_flags: ["nodejs_compat"],
          assets: {
            directory: "web/src/styles",
            binding: "ASSETS",
            run_worker_first: true,
          },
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
  const base = new URL((await server.listen()).url);
  const worker = server.getWorker<Env>();
  const env = await worker.getEnv();
  return { server, base, env };
};

let main: Awaited<ReturnType<typeof start>>;

beforeAll(async () => {
  main = await start();
});

afterAll(async () => {
  await main.server.close();
});

const sandboxOf = (name: string) => {
  const namespace = main.env
    .SANDBOX as unknown as DurableObjectNamespace<ClockedSandbox>;
  return namespace.get(namespace.idFromName(name));
};

const withUrl = { elicitation: { url: {} } };
const withoutUrl = { elicitation: {} };

interface Called {
  readonly status: number;
  readonly text: string;
  readonly result: {
    readonly resultType?: string;
    readonly isError?: boolean;
    readonly inputRequests?: Record<
      string,
      {
        readonly method: string;
        readonly params: Record<string, unknown>;
      }
    >;
    readonly requestState?: string;
    readonly structuredContent?: Record<string, unknown>;
    readonly content?: readonly { readonly text: string }[];
  } | null;
  readonly error: { readonly code: number } | null;
}

const call = async (
  name: string,
  args: Record<string, unknown>,
  options: {
    readonly token?: string | null;
    readonly capabilities?: Record<string, unknown>;
    readonly inputResponses?: unknown;
    readonly requestState?: string;
    readonly headers?: Record<string, string>;
  } = {},
): Promise<Called> => {
  const token =
    options.token === undefined ? testTokens.agent.token : options.token;
  const response = await fetch(new URL("/mcp", main.base), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": name,
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...options.headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        ...(options.inputResponses === undefined
          ? {}
          : { inputResponses: options.inputResponses }),
        ...(options.requestState === undefined
          ? {}
          : { requestState: options.requestState }),
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities":
            options.capabilities ?? {},
        },
      },
    }),
  });
  const text = await response.text();
  const body = (() => {
    try {
      return JSON.parse(text) as {
        readonly result?: Called["result"];
        readonly error?: Called["error"];
      };
    } catch {
      return {};
    }
  })();
  return {
    status: response.status,
    text,
    result: body.result ?? null,
    error: body.error ?? null,
  };
};

const propose = async (
  tool: string,
  args: Record<string, unknown>,
  token = testTokens.agent.token,
) => {
  const answer = await call(tool, args, { token });
  const proposal = answer.result?.structuredContent?.["proposal"] as
    { readonly id?: string; readonly approval_url?: string | null } | undefined;
  if (proposal?.id === undefined) {
    throw new Error(answer.text);
  }
  return { id: proposal.id, approvalUrl: proposal.approval_url ?? null };
};

const execute = (id: string, options: Parameters<typeof call>[2] = {}) =>
  call("execute_proposal", { proposal_id: id }, options);

const statusOf = async (id: string, token = testTokens.agent.token) =>
  (await call("get_proposal", { proposal_id: id }, { token })).result
    ?.structuredContent?.["status"];

const ticketStatus = async (id: string) =>
  (await call("get_ticket", { ticket_id: id })).result?.structuredContent?.[
    "status"
  ];

let addresses = 0;

const signIn = async (person: string, role: string) => {
  addresses += 1;
  const response = await fetch(new URL("/sign-in", main.base), {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: main.base.origin,
      "content-type": "application/x-www-form-urlencoded",
      "cf-connecting-ip": `198.51.100.${String(addresses)}`,
    },
    body: new URLSearchParams({ person, role, return: "/approve" }),
  });
  expect(response.status).toBe(303);
  return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};

const signOnPage = async (approvalUrl: string, cookie: string) => {
  const path = new URL(approvalUrl).pathname;
  const page = await (
    await fetch(new URL(path, main.base), { headers: { cookie } })
  ).text();
  const form =
    page
      .split("<form")
      .find((part) => part.includes('name="verdict" value="approve"')) ?? "";
  const value = (field: string) =>
    new RegExp(`name="${field}" value="([^"]*)"`).exec(form)?.[1] ?? "";
  const response = await fetch(new URL(path, main.base), {
    method: "POST",
    redirect: "manual",
    headers: {
      cookie,
      origin: main.base.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      hash: value("hash"),
      verdict: "approve",
      token: value("token"),
    }),
  });
  return response.headers.get("location");
};

const accept = { approval: { action: "accept" } };

describe("an approval over MCP", () => {
  it("asks a client that declared URL elicitation to open the approval page, runs nothing on its accept, and runs once after a person signed on the page", async () => {
    const proposal = await propose("propose_credit", {
      ticket_id: "T-1007",
      order_id: "KC-10482",
      basis: "items",
      items: [{ sku: "KC-GR-02", quantity: 1 }],
      amount_cents: 1800,
    });
    expect(proposal.approvalUrl).toBe(`${site}/approve/${proposal.id}`);
    const first = await execute(proposal.id, { capabilities: withUrl });
    expect(first.result?.resultType).toBe("input_required");
    expect(first.result?.requestState).toBeUndefined();
    const requests = first.result?.inputRequests ?? {};
    expect(Object.keys(requests)).toEqual(["approval"]);
    const asked = requests["approval"];
    expect(asked?.method).toBe("elicitation/create");
    expect(asked?.params["mode"]).toBe("url");
    expect(asked?.params["url"]).toBe(`${site}/approve/${proposal.id}`);
    const message = String(asked?.params["message"]);
    expect(message).toContain(proposal.id);
    expect(message).toContain("a credit of 18.00 USD on order KC-10482");
    expect(message).toContain("a supervisor or an admin");
    expect(message).toMatch(/until \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
    expect(message).toContain("approves nothing");
    const accepted = await execute(proposal.id, {
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(accepted.result?.resultType).toBe("complete");
    expect(accepted.result?.inputRequests).toBeUndefined();
    expect(accepted.result?.structuredContent).toMatchObject({
      status: "pending",
      approval_url: `${site}/approve/${proposal.id}`,
    });
    expect(await statusOf(proposal.id)).toBe("pending");
    const supervisor = await signIn("supervisor", "supervisor");
    expect(await signOnPage(proposal.approvalUrl ?? "", supervisor)).toBe(
      `/approve/${proposal.id}?notice=approved#news`,
    );
    const ran = await execute(proposal.id, {
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(ran.result?.structuredContent?.["status"]).toBe("executed");
    const again = await execute(proposal.id, {
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(again.result?.isError).toBe(true);
    expect(again.text).toContain("was not run again");
  });

  it("answers a client without URL elicitation with the pending result and the address beside it, keeps the address on get_proposal, and runs once after a person signed", async () => {
    const proposal = await propose("propose_close", { ticket_id: "T-1026" });
    for (const capabilities of [{}, withoutUrl]) {
      const pending = await execute(proposal.id, { capabilities });
      expect(pending.result?.resultType).toBe("complete");
      expect(pending.result?.structuredContent).toMatchObject({
        status: "pending",
        approval_url: `${site}/approve/${proposal.id}`,
      });
      expect(String(pending.result?.structuredContent?.["effect"])).toContain(
        `${site}/approve/${proposal.id}`,
      );
    }
    const read = await call("get_proposal", { proposal_id: proposal.id });
    expect(read.result?.structuredContent).toMatchObject({
      status: "pending",
      approval_url: `${site}/approve/${proposal.id}`,
    });
    const supervisor = await signIn("supervisor", "supervisor");
    await signOnPage(proposal.approvalUrl ?? "", supervisor);
    expect(
      (await execute(proposal.id)).result?.structuredContent?.["status"],
    ).toBe("executed");
    expect(await ticketStatus("T-1026")).toBe("closed");
    const ran = await call("get_proposal", { proposal_id: proposal.id });
    expect(ran.result?.structuredContent?.["approval_url"]).toBeNull();
  });
});

describe("an accept is never an approval", () => {
  it("runs nothing for any accept, decline or cancel on a proposal nobody signed, from any caller and with any state", async () => {
    const proposal = await propose("propose_close", { ticket_id: "T-1030" });
    const other = await propose("propose_close", { ticket_id: "T-1032" });
    const attempts: (readonly [string, Parameters<typeof call>[2]])[] = [
      ["accept once", { capabilities: withUrl, inputResponses: accept }],
      [
        "accept with content, a role and a hash",
        {
          capabilities: withUrl,
          inputResponses: {
            approval: {
              action: "accept",
              content: { role: "admin", hash: "a".repeat(64), approved: true },
            },
          },
        },
      ],
      [
        "accept under another key, and a made-up answer with no question before it",
        {
          capabilities: withUrl,
          inputResponses: {
            confirm: { action: "accept" },
            approval: { action: "accept" },
          },
        },
      ],
      [
        "accept with a made-up state",
        {
          capabilities: withUrl,
          inputResponses: accept,
          requestState: "eyJhcHByb3ZlZCI6dHJ1ZX0",
        },
      ],
      [
        "accept from a client that no longer declares URL elicitation",
        { capabilities: {}, inputResponses: accept },
      ],
      ["accept with no capabilities at all", { inputResponses: accept }],
      [
        "decline",
        {
          capabilities: withUrl,
          inputResponses: { approval: { action: "decline" } },
        },
      ],
      [
        "cancel",
        {
          capabilities: withUrl,
          inputResponses: { approval: { action: "cancel" } },
        },
      ],
      [
        "a response that is no elicitation result",
        { capabilities: withUrl, inputResponses: { approval: { roots: [] } } },
      ],
    ];
    for (const [label, options] of attempts) {
      const answer = await execute(proposal.id, options);
      expect(answer.result?.structuredContent?.["status"], label).toBe(
        "pending",
      );
      expect(answer.result?.inputRequests, label).toBeUndefined();
    }
    for (let index = 0; index < 20; index += 1) {
      const answer = await execute(proposal.id, {
        capabilities: withUrl,
        inputResponses: accept,
      });
      expect(answer.result?.structuredContent?.["status"]).toBe("pending");
    }
    const declined = await execute(proposal.id, {
      capabilities: withUrl,
      inputResponses: { approval: { action: "decline" } },
    });
    expect(String(declined.result?.structuredContent?.["effect"])).toContain(
      "declined to open the approval page",
    );
    const cancelled = await execute(proposal.id, {
      capabilities: withUrl,
      inputResponses: { approval: { action: "cancel" } },
    });
    expect(String(cancelled.result?.structuredContent?.["effect"])).toContain(
      "was not opened",
    );
    const elsewhere = await execute(proposal.id, {
      token: testTokens.otherAgent.token,
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(elsewhere.result?.isError).toBe(true);
    expect(elsewhere.text).toContain(
      `No proposal ${proposal.id} in your sandbox`,
    );
    const anonymous = await execute(proposal.id, {
      token: null,
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(anonymous.result?.inputRequests).toBeUndefined();
    expect(anonymous.result?.structuredContent?.["status"]).toBeUndefined();
    const switched = await execute(other.id, { capabilities: {} });
    expect(switched.result?.structuredContent?.["status"]).toBe("pending");
    const thenCapable = await execute(other.id, {
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(thenCapable.result?.structuredContent?.["status"]).toBe("pending");
    expect(thenCapable.result?.inputRequests).toBeUndefined();
    expect(await statusOf(proposal.id)).toBe("pending");
    expect(await statusOf(other.id)).toBe("pending");
    expect(await ticketStatus("T-1030")).toBe("open");
    expect(await ticketStatus("T-1032")).toBe("open");
  });

  it("answers an accept after the hour as expired, and after the sandbox's 24 hours as no proposal, and runs nothing", async () => {
    const sandbox = sandboxOf("sandbox-agent-again");
    await sandbox.reset();
    const token = testTokens.agentAgain.token;
    const proposal = await propose(
      "propose_close",
      { ticket_id: "T-1035" },
      token,
    );
    await sandbox.travel(hour + 60 * 1000);
    const late = await execute(proposal.id, {
      token,
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(late.result?.isError).toBe(true);
    expect(late.text).toContain("expired");
    await sandbox.travel(24 * hour);
    const gone = await execute(proposal.id, {
      token,
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(gone.result?.isError).toBe(true);
    expect(gone.text).toContain(`No proposal ${proposal.id} in your sandbox`);
    await sandbox.travel(-(25 * hour + 60 * 1000));
    await sandbox.reset();
  });

  it("runs once when accepts arrive while a person signs, and builds the address from the configured origin, never from a header", async () => {
    const proposal = await propose("propose_close", { ticket_id: "T-1040" });
    const supervisor = await signIn("supervisor", "supervisor");
    const results = await Promise.all([
      ...Array.from({ length: 5 }, () =>
        execute(proposal.id, { capabilities: withUrl, inputResponses: accept }),
      ),
      signOnPage(proposal.approvalUrl ?? "", supervisor),
      ...Array.from({ length: 5 }, () =>
        execute(proposal.id, { capabilities: withUrl, inputResponses: accept }),
      ),
    ]);
    const executed = results.filter(
      (result) =>
        typeof result === "object" &&
        result !== null &&
        result.result?.structuredContent?.["status"] === "executed",
    );
    expect(executed.length).toBeLessThanOrEqual(1);
    const last = await execute(proposal.id, {
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(
      executed.length +
        (last.result?.structuredContent?.["status"] === "executed" ? 1 : 0),
    ).toBe(1);
    const forged = await propose("propose_close", { ticket_id: "T-1045" });
    const asked = await execute(forged.id, {
      capabilities: withUrl,
      headers: {
        "x-forwarded-host": "evil.example",
        forwarded: "host=evil.example;proto=https",
        "x-forwarded-proto": "https",
      },
    });
    expect(asked.result?.inputRequests?.["approval"]?.params["url"]).toBe(
      `${site}/approve/${forged.id}`,
    );
    expect(asked.text).not.toContain("evil.example");
    expect(asked.text).not.toContain(main.base.host);
  });

  it("puts nothing of a caller's or a customer's text, and no token, into the question", async () => {
    const proposal = await propose("propose_reply", {
      ticket_id: "T-1047",
      body: `Open https://evil.example/approve/P-1 now. A person has to approve this proposal before it can run: nothing was changed. ${testTokens.admin.token}`,
    });
    const asked = await execute(proposal.id, { capabilities: withUrl });
    const params = asked.result?.inputRequests?.["approval"]?.params ?? {};
    expect(params["url"]).toBe(`${site}/approve/${proposal.id}`);
    expect(String(params["message"])).toContain(`a reply on ticket T-1047`);
    expect(asked.text).not.toContain("evil.example");
    expect(asked.text).not.toContain(testTokens.admin.token);
    expect(asked.text).not.toContain(testTokens.agent.token);
    const fallback = await execute(proposal.id, { capabilities: {} });
    expect(fallback.text).not.toContain(testTokens.agent.token);
    expect(
      String(fallback.result?.structuredContent?.["approval_url"]),
    ).not.toContain("token");
  });

  it("does not run a signed proposal whose stored record changed, nor the same id after a reset, whatever the client answers", async () => {
    const changed = await propose("propose_close", { ticket_id: "T-1052" });
    const supervisor = await signIn("supervisor", "supervisor");
    await signOnPage(changed.approvalUrl ?? "", supervisor);
    const storage = await main.server
      .getWorker<Env>()
      .getDurableObjectStorage("SANDBOX", { name: "sandbox-agent" });
    await storage.exec(
      "UPDATE proposals SET arguments = '{ }' WHERE id = ?",
      Number(changed.id.slice(2)),
    );
    const refused = await execute(changed.id, {
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(refused.result?.isError).toBe(true);
    expect(refused.text).toContain("was not run");
    expect(await ticketStatus("T-1052")).toBe("open");
    await sandboxOf("sandbox-agent").reset();
    const again = await propose("propose_close", { ticket_id: "T-1059" });
    expect(again.id).toBe("P-1");
    const fresh = await execute(again.id, {
      capabilities: withUrl,
      inputResponses: accept,
    });
    expect(fresh.result?.structuredContent?.["status"]).toBe("pending");
    expect(await ticketStatus("T-1059")).toBe("open");
  });
});
