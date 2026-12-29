import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Browser, type Workers, issuer, mcp } from "./harness.ts";
import {
  agentProposes,
  back,
  codeFor,
  form,
  personSignsIn,
  principalsOfBrowser,
  quota,
  sandboxNamed,
  site,
  start,
  startPersonWorkers,
} from "./person-harness.ts";

const faultSettings = {
  FAULTS: "lost",
  FAULT_INJECTION: "enabled",
  EVALUATION: "true",
  "countersign-desk-evaluation-fault": "lost",
};

let workers: Workers;

beforeAll(async () => {
  workers = await startPersonWorkers(faultSettings);
});

afterAll(async () => {
  await workers.server.close();
});

const tables = async (browser: Browser) => {
  const principals = await principalsOfBrowser(browser);
  const sandbox = (await sandboxNamed(principals.sandbox)) as unknown as {
    tableCounts(): Promise<Readonly<Record<string, number>>>;
  };
  return sandbox.tableCounts();
};

const rawCall = (
  token: string | null,
  name: string,
  args: Record<string, unknown>,
  asked: {
    readonly path?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly meta?: Readonly<Record<string, unknown>>;
    readonly address?: string;
  } = {},
) =>
  workers.server.fetch(`${site}${asked.path ?? "/sandbox/mcp"}`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": name,
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
      ...(asked.address === undefined
        ? {}
        : { "cf-connecting-ip": asked.address }),
      ...asked.headers,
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
          ...asked.meta,
        },
      },
    }),
  }) as unknown as Promise<Response>;

const resultOf = async (answer: Response) => {
  const text = await answer.text();
  try {
    const body = JSON.parse(text) as {
      readonly result?: { readonly isError?: boolean };
      readonly error?: unknown;
    };
    return body.error !== undefined
      ? "error"
      : body.result?.isError === true
        ? "refused"
        : "result";
  } catch {
    return `not JSON: ${String(answer.status)}`;
  }
};

describe("a client that asks the server for a fault", () => {
  it("gets the server's ordinary answer from every place a request has, with fault settings set too", async () => {
    const browser = new Browser(workers);
    const { agent } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1002",
    });
    const asks = [
      {
        headers: {
          "x-fault": "lost",
          fault: "timeout",
          "x-countersign-fault": "cut",
        },
      },
      {
        path: "/sandbox/mcp?fault=lost&countersign-desk-evaluation-fault=late",
      },
      { meta: { fault: "lost", "countersign-desk-evaluation-fault": "lost" } },
      {
        headers: {
          cookie: "fault=lost; countersign-desk-evaluation-fault=lost",
        },
      },
      {
        headers: {
          "x-sandbox": "sandbox-evaluation-faults",
          "mcp-name": "add_internal_note",
        },
      },
      { address: "countersign-desk-evaluation-fault" },
    ] as const;
    let notes = (await tables(browser))["notes"] ?? 0;
    for (const [index, asked] of asks.entries()) {
      const answer = await rawCall(
        agent.access_token,
        "add_internal_note",
        {
          ticket_id: "T-1002",
          body: `Note ${String(index)} of the hostile client.`,
        },
        asked,
      );
      expect(answer.status, JSON.stringify(asked)).toBe(200);
      expect(await resultOf(answer), JSON.stringify(asked)).toBe("result");
      notes += 1;
      expect((await tables(browser))["notes"], JSON.stringify(asked)).toBe(
        notes,
      );
    }
    const challengeOf = async (token: string) => {
      const answer = await rawCall(token, "get_ticket", {
        ticket_id: "T-1002",
      });
      return [answer.status, answer.headers.get("www-authenticate")];
    };
    expect(await challengeOf("countersign-desk-evaluation-fault")).toEqual(
      await challengeOf("a-token-nobody-issued"),
    );
    expect((await challengeOf("countersign-desk-evaluation-fault"))[0]).toBe(
      401,
    );
    const extra = await rawCall(agent.access_token, "add_internal_note", {
      ticket_id: "T-1002",
      body: "A note that asks for a fault.",
      fault: "lost",
    });
    expect(await resultOf(extra)).not.toBe("result");
    expect((await tables(browser))["notes"]).toBe(notes);
    const anonymous = await rawCall(
      null,
      "get_ticket",
      { ticket_id: "T-1002" },
      { path: "/mcp?fault=timeout", headers: { "x-fault": "timeout" } },
    );
    expect(await resultOf(anonymous)).toBe("result");
    const page = await browser.fetch(`${site}/approve?fault=lost`, {
      headers: { "x-fault": "lost" },
    });
    expect(page.status).toBe(303);
  });
});

describe("a pending or a session cookie changed by one character", () => {
  const changedAt = (value: string, at: number) =>
    `${value.slice(0, at)}${value[at] === "A" ? "B" : "A"}${value.slice(at + 1)}`;

  it("signs nobody in and opens no session, at any of twenty places", async () => {
    const browser = new Browser(workers);
    await agentProposes(browser, "propose_close", { ticket_id: "T-1004" });
    await start(browser);
    const pending =
      /__Host-countersign-pending=([^;]+)/.exec(browser.cookie())?.[1] ?? "";
    expect(pending.length).toBeGreaterThan(100);
    const sessions = async () => (await tables(browser))["sessions"] ?? 0;
    const before = await sessions();
    for (let step = 0; step < 20; step += 1) {
      const at = Math.floor((step * (pending.length - 1)) / 19);
      const fresh = await codeFor(
        browser,
        (await start(browser)).headers.get("location") ?? "",
      );
      const forged = new Browser(workers);
      forged.set("__Host-countersign-pending", changedAt(pending, at));
      const answer = await back(forged, fresh.code);
      expect(answer.status, String(at)).toBe(400);
      expect(await answer.text()).toContain(
        "This browser holds no open sign-in",
      );
    }
    expect(await sessions()).toBe(before);
    expect((await personSignsIn(browser)).posted.status).toBe(303);
    const session =
      /__Host-countersign=([^;]+)/.exec(browser.cookie())?.[1] ?? "";
    for (let step = 0; step < 20; step += 1) {
      const at = Math.floor((step * (session.length - 1)) / 19);
      const page = await new Browser(workers).fetch(`${site}/approve`, {
        headers: { cookie: `__Host-countersign=${changedAt(session, at)}` },
      });
      expect(page.status, String(at)).toBe(303);
    }
    expect(await sessions()).toBe(before + 1);
  });
});

describe("one refused step and everybody's tool calls", () => {
  const callsAnswer = async (token: string, address: string) => [
    await resultOf(
      await rawCall(
        null,
        "get_ticket",
        { ticket_id: "T-1002" },
        { path: "/mcp", address },
      ),
    ),
    await resultOf(
      await rawCall(token, "get_ticket", { ticket_id: "T-1002" }, { address }),
    ),
  ];

  it("leaves the tool calls of the same address open after its 21st sign-in is refused", async () => {
    const browser = new Browser(workers);
    const { agent } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1005",
    });
    const address = "198.18.200.7";
    let last = 0;
    for (let index = 0; index < 21; index += 1) {
      last = (
        await new Browser(workers, address).fetch(`${site}/sign-in/back`, {
          method: "POST",
          headers: { origin: issuer, "content-type": form },
          body: "code=x&role=supervisor",
        })
      ).status;
    }
    expect(last).toBe(429);
    expect(await callsAnswer(agent.access_token, address)).toEqual([
      "result",
      "result",
    ]);
  });

  it("leaves everybody's tool calls open after the day's sign-ins, decisions and person pages are refused", async () => {
    const browser = new Browser(workers);
    const { agent, path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1006",
    });
    await personSignsIn(browser, path);
    const ledger = await quota();
    const used = (await ledger.report(Date.now())).used;
    for (const [cap, size] of [
      ["sign_ins", 300],
      ["decisions", 300],
      ["person_requests", 3000],
    ] as const) {
      const left = size - (used[cap] ?? 0);
      if (left > 0) {
        await ledger.spend(Date.now(), cap, left);
      }
    }
    expect(
      (
        await new Browser(workers).fetch(`${site}/sign-in/back`, {
          method: "POST",
          headers: { origin: issuer, "content-type": form },
          body: "code=x&role=supervisor",
        })
      ).status,
    ).toBe(503);
    expect((await browser.fetch(`${site}${path}`)).status).toBe(503);
    expect(await callsAnswer(agent.access_token, browser.address)).toEqual([
      "result",
      "result",
    ]);
    expect((await mcp(workers, agent.access_token, "tools/list")).status).toBe(
      200,
    );
  });
});
