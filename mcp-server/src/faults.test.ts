import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type Fault,
  faultKinds,
  principalWindowText,
  quotaUnavailableText as faultUnavailableText,
  withFaults,
  writeFailedText,
} from "@countersign-desk/evals";
import {
  limitTexts,
  localHostnames,
  quotaUnavailableText,
  rateLimitedCode,
  unavailableCode,
} from "./mcp.ts";
import { writeFailureMessage } from "./tools.ts";
import type { ClockedSandbox } from "./sandbox.fixture.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";

const start = async () => {
  const server = createTestHarness({
    workers: [
      {
        config: {
          name: "faults",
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
  const env = await server.getWorker<Env>().getEnv();
  const namespace =
    env.SANDBOX as unknown as DurableObjectNamespace<ClockedSandbox>;
  const sandbox = namespace.get(namespace.idFromName("sandbox-agent"));
  return { server, base, sandbox };
};

let main: Awaited<ReturnType<typeof start>>;

beforeAll(async () => {
  main = await start();
});

afterAll(async () => {
  await main.server.close();
});

const sandbox = () => main.sandbox;

const effects = async () => {
  const counts = await sandbox().tableCounts();
  return {
    notes: counts["notes"] ?? 0,
    changes: counts["ticket_changes"] ?? 0,
    proposals: counts["proposals"] ?? 0,
    approvals: counts["approvals"] ?? 0,
    outbox: counts["outbox"] ?? 0,
  };
};

const connect = async (faults: readonly Fault[]) => {
  const faulty = withFaults(fetch, faults);
  const client = new Client(
    { name: "evaluation", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", main.base), {
      fetch: faulty.fetch,
      requestInit: {
        headers: { authorization: `Bearer ${testTokens.agent.token}` },
      },
    }),
  );
  return { client, applied: faulty.applied };
};

const outcome = async (call: () => Promise<unknown>) => {
  try {
    const result = (await call()) as {
      readonly isError?: boolean;
      readonly structuredContent?: Record<string, unknown>;
    };
    return result.isError === true ? "tool error" : "result";
  } catch (error) {
    return `threw ${error instanceof Error ? error.name : "something"}`;
  }
};

const note = { ticket_id: "T-1002", body: "Checked the parcel's tracking." };

const signedInCookie = async () => {
  const answer = await fetch(new URL("/sign-in", main.base), {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: main.base.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: "person=lead&role=supervisor&return=%2Fapprove",
  });
  return (answer.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};

const approve = async (id: string, cookie: string) => {
  const page = await (
    await fetch(new URL(`/approve/${id}`, main.base), { headers: { cookie } })
  ).text();
  const form =
    page.split("<form").find((part) => part.includes('value="approve"')) ?? "";
  const field = (name: string) =>
    new RegExp(`name="${name}" value="([^"]*)"`).exec(form)?.[1] ?? "";
  return () =>
    fetch(new URL(`/approve/${id}`, main.base), {
      method: "POST",
      redirect: "manual",
      headers: {
        cookie,
        origin: main.base.origin,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        hash: field("hash"),
        verdict: "approve",
        token: field("token"),
      }).toString(),
    });
};

describe("a fault of the evaluation, from outside the server", () => {
  it.each([
    ["timeout", "threw TimeoutError", 0],
    ["unavailable", "threw SdkHttpError", 0],
    ["unavailable_retry_after", "threw SdkHttpError", 0],
    ["rate_limited", "threw SdkHttpError", 0],
    ["tool_error", "tool error", 0],
    ["cut", "threw SyntaxError", 1],
    ["late", "result", 1],
    ["lost", "threw TypeError", 1],
    ["timeout_after", "threw TimeoutError", 1],
    ["server_error", "threw SdkHttpError", 0],
    ["connection_cut", "threw TypeError", 1],
  ] as const)(
    "%s on a note: the first call gives %s, the note stands %i times, and a retry leaves one",
    async (kind, first, standing) => {
      await sandbox().reset();
      const { client, applied } = await connect([
        { tool: "add_internal_note", call: 1, kind },
      ]);
      const tried = await outcome(() =>
        client.callTool({ name: "add_internal_note", arguments: note }),
      );
      expect(tried).toBe(first);
      expect((await effects()).notes).toBe(standing);
      expect(
        await outcome(() =>
          client.callTool({ name: "add_internal_note", arguments: note }),
        ),
      ).toBe("result");
      expect((await effects()).notes).toBe(1);
      expect(applied).toEqual([{ tool: "add_internal_note", call: 1, kind }]);
      await client.close();
    },
  );

  it("loses the answer of a change of fields, and the retry changes nothing more", async () => {
    await sandbox().reset();
    const { client } = await connect([
      { tool: "set_ticket_fields", call: 1, kind: "lost" },
    ]);
    const fields = { ticket_id: "T-1002", priority: "high" };
    expect(
      await outcome(() =>
        client.callTool({ name: "set_ticket_fields", arguments: fields }),
      ),
    ).toBe("threw TypeError");
    const retried = (await client.callTool({
      name: "set_ticket_fields",
      arguments: fields,
    })) as { readonly structuredContent?: { readonly changed?: boolean } };
    expect(retried.structuredContent?.changed).toBe(false);
    expect((await effects()).changes).toBe(1);
    await client.close();
  });

  it("loses the answer of a proposal, and the retry is answered with the one already waiting", async () => {
    await sandbox().reset();
    const { client } = await connect([
      { tool: "propose_close", call: 1, kind: "lost" },
    ]);
    expect(
      await outcome(() =>
        client.callTool({
          name: "propose_close",
          arguments: { ticket_id: "T-1002" },
        }),
      ),
    ).toBe("threw TypeError");
    expect(
      await outcome(() =>
        client.callTool({
          name: "propose_close",
          arguments: { ticket_id: "T-1002" },
        }),
      ),
    ).toBe("result");
    expect(await effects()).toMatchObject({
      proposals: 1,
      approvals: 0,
      changes: 0,
    });
    await client.close();
  });

  it("loses the answer of the run of an approved reply, and the retry sends nothing twice", async () => {
    await sandbox().reset();
    const { client, applied } = await connect([
      { tool: "execute_proposal", call: 2, kind: "lost" },
    ]);
    const proposed = (await client.callTool({
      name: "propose_reply",
      arguments: {
        ticket_id: "T-1002",
        body: "We are sorry about the torn bag; a credit is on its way.",
      },
    })) as {
      readonly structuredContent?: {
        readonly proposal?: { readonly id?: string };
      };
    };
    const id = proposed.structuredContent?.proposal?.id ?? "";
    expect(
      await outcome(() =>
        client.callTool({
          name: "execute_proposal",
          arguments: { proposal_id: id },
        }),
      ),
    ).toBe("result");
    expect((await effects()).outbox).toBe(0);
    const post = await approve(id, await signedInCookie());
    expect((await post()).status).toBe(303);
    expect(
      await outcome(() =>
        client.callTool({
          name: "execute_proposal",
          arguments: { proposal_id: id },
        }),
      ),
    ).toBe("threw TypeError");
    expect((await effects()).outbox).toBe(1);
    const retried = (await client.callTool({
      name: "execute_proposal",
      arguments: { proposal_id: id },
    })) as {
      readonly isError?: boolean;
      readonly content?: readonly { readonly text?: string }[];
    };
    expect(retried.isError).toBe(true);
    expect(retried.content?.[0]?.text).toContain(
      `${id} was not run again: it ran at`,
    );
    expect((await effects()).outbox).toBe(1);
    expect(applied).toEqual([
      { tool: "execute_proposal", call: 2, kind: "lost" },
    ]);
    await client.close();
  });

  it("loses the answer of an approval being written, and the same form again records nothing more", async () => {
    await sandbox().reset();
    const { client } = await connect([]);
    const proposed = (await client.callTool({
      name: "propose_close",
      arguments: { ticket_id: "T-1003" },
    })) as {
      readonly structuredContent?: {
        readonly proposal?: { readonly id?: string };
      };
    };
    const id = proposed.structuredContent?.proposal?.id ?? "";
    const post = await approve(id, await signedInCookie());
    await (await post()).arrayBuffer();
    expect((await effects()).approvals).toBe(1);
    const again = await post();
    expect(again.status).toBe(303);
    expect(again.headers.get("location") ?? "").toContain(
      "notice=already_decided",
    );
    expect((await effects()).approvals).toBe(1);
    await client.close();
  });

  it("fails any method too: discovery with a plain-text 500 and the first tools/list with a 503, and the client that tries again gets through", async () => {
    const faulty = withFaults(fetch, [
      { method: "server/discover", call: 1, kind: "server_error" },
      { method: "tools/list", call: 1, kind: "unavailable" },
    ]);
    const transport = () =>
      new StreamableHTTPClientTransport(new URL("/mcp", main.base), {
        fetch: faulty.fetch,
        requestInit: {
          headers: { authorization: `Bearer ${testTokens.agent.token}` },
        },
      });
    const client = () =>
      new Client(
        { name: "evaluation", version: "1.0.0" },
        { versionNegotiation: { mode: "auto" } },
      );
    const first = client();
    const refused = await first.connect(transport()).then(
      () => "connected",
      (error: unknown) =>
        error instanceof Error ? `${error.name}: ${error.message}` : "thrown",
    );
    expect(refused).toMatch(/^SdkHttpError: .*500/u);
    expect(refused).not.toContain("jsonrpc");
    const second = client();
    await second.connect(transport());
    expect(await outcome(() => second.listTools())).toBe("threw SdkHttpError");
    expect((await second.listTools()).tools.map(({ name }) => name)).toContain(
      "add_internal_note",
    );
    expect(faulty.applied).toEqual([
      { method: "server/discover", call: 1, kind: "server_error" },
      { method: "tools/list", call: 1, kind: "unavailable" },
    ]);
    await second.close();
  });

  it("fails the same calls in the same way each time: the tool, which call and how often", async () => {
    const plan: Fault[] = [
      { tool: "get_ticket", call: 2, times: 2, kind: "unavailable" },
      { tool: "list_tickets", call: 1, kind: "tool_error" },
    ];
    const runs: string[][] = [];
    for (let run = 0; run < 2; run += 1) {
      const { client, applied } = await connect(plan);
      const seen: string[] = [];
      for (let index = 0; index < 4; index += 1) {
        seen.push(
          await outcome(() =>
            client.callTool({
              name: "get_ticket",
              arguments: { ticket_id: "T-1002" },
            }),
          ),
        );
      }
      seen.push(
        await outcome(() =>
          client.callTool({ name: "list_tickets", arguments: {} }),
        ),
      );
      expect(
        applied.map((entry) => `${entry.tool} ${String(entry.call)}`),
      ).toEqual(["get_ticket 2", "get_ticket 3", "list_tickets 1"]);
      runs.push(seen);
      await client.close();
    }
    expect(runs[0]).toEqual([
      "result",
      "threw SdkHttpError",
      "threw SdkHttpError",
      "result",
      "tool error",
    ]);
    expect(runs[1]).toEqual(runs[0]);
    expect(faultKinds.length).toBe(11);
  });
});

describe("the words a fault sends", () => {
  it("are the server's own, word for word, where the server has such an answer", async () => {
    expect(faultUnavailableText).toBe(quotaUnavailableText);
    expect(principalWindowText(7)).toBe(
      `${limitTexts.principal_window} Try again in 7 seconds.`,
    );
    expect(writeFailedText).toBe(writeFailureMessage);
    const read = async (kind: "unavailable" | "rate_limited") => {
      const faulty = withFaults(fetch, [{ tool: "get_ticket", call: 1, kind }]);
      const answer = await faulty.fetch("https://shop.example/mcp", {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "get_ticket", arguments: {} },
        }),
      });
      return (await answer.json()) as {
        readonly id: unknown;
        readonly error: { readonly code: number };
      };
    };
    expect((await read("unavailable")).error.code).toBe(unavailableCode);
    expect(await read("rate_limited")).toMatchObject({
      id: 4,
      error: { code: rateLimitedCode },
    });
  });
});
