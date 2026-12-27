import { readFileSync } from "node:fs";
import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cookieName } from "./approve.ts";
import { handlerFor } from "./exchange.fixture.ts";
import { localHostnames } from "./mcp.ts";
import type { ClockedSandbox } from "./sandbox.fixture.ts";
import { testSignIn } from "./sign-in.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";

const hour = 60 * 60 * 1000;

const start = async () => {
  const server = createTestHarness({
    workers: [
      {
        config: {
          name: "approval",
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
  return { server, base, worker, env };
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

interface Seen {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
}

const visit = async (
  path: string,
  options: {
    readonly method?: string;
    readonly cookie?: string;
    readonly form?: Record<string, string> | string;
    readonly origin?: string | null;
    readonly headers?: Record<string, string>;
  } = {},
): Promise<Seen> => {
  const form =
    options.form === undefined
      ? undefined
      : typeof options.form === "string"
        ? options.form
        : new URLSearchParams(options.form).toString();
  const method = options.method ?? (form === undefined ? "GET" : "POST");
  const origin =
    options.origin === undefined ? main.base.origin : options.origin;
  const response = await fetch(new URL(path, main.base), {
    method,
    redirect: "manual",
    headers: {
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
      ...(form === undefined
        ? {}
        : { "content-type": "application/x-www-form-urlencoded" }),
      ...(origin === null || method === "GET" || method === "HEAD"
        ? {}
        : { origin }),
      ...options.headers,
    },
    ...(form === undefined ? {} : { body: form }),
  });
  return {
    status: response.status,
    headers: response.headers,
    text: method === "HEAD" ? "" : await response.text(),
  };
};

const cookieOf = (seen: Seen) =>
  (seen.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

let addresses = 0;

const nextAddress = () => {
  addresses += 1;
  return `198.51.100.${String(addresses)}`;
};

const signIn = async (person: string, role: string, back = "/approve") => {
  const seen = await visit("/sign-in", {
    form: { person, role, return: back },
    headers: { "cf-connecting-ip": nextAddress() },
  });
  expect(seen.status, seen.text).toBe(303);
  return cookieOf(seen);
};

const fieldIn = (html: string, form: "approve" | "reject", name: string) => {
  const forms = html
    .split("<form")
    .filter((part) => part.includes(`name="verdict" value="${form}"`));
  return /name="(?:[^"]+)" value="([^"]*)"/g.exec(
    (forms[0] ?? "").slice((forms[0] ?? "").indexOf(`name="${name}"`)),
  )?.[1];
};

const toolCall = async (name: string, args: unknown, token: string) => {
  const response = await fetch(new URL("/mcp", main.base), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": name,
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  return (await response.json()) as {
    readonly result?: {
      readonly isError?: boolean;
      readonly structuredContent?: Record<string, unknown>;
      readonly content?: readonly { readonly text: string }[];
    };
  };
};

const propose = async (
  tool: string,
  args: Record<string, unknown>,
  token = testTokens.agent.token,
) => {
  const answer = await toolCall(tool, args, token);
  const id = (
    answer.result?.structuredContent?.["proposal"] as
      { readonly id?: string } | undefined
  )?.id;
  if (id === undefined) {
    throw new Error(JSON.stringify(answer));
  }
  return id;
};

const demoCredit = {
  ticket_id: "T-1007",
  order_id: "KC-10482",
  basis: "items",
  items: [{ sku: "KC-GR-02", quantity: 1 }],
  amount_cents: 1800,
};

const decideOnPage = async (
  cookie: string,
  id: string,
  verdict: "approve" | "reject",
  reason?: string,
) => {
  const read = await visit(`/approve/${id}`, { cookie });
  const form: Record<string, string> = {
    hash: fieldIn(read.text, verdict, "hash") ?? "",
    verdict,
    token: fieldIn(read.text, verdict, "token") ?? "",
    ...(reason === undefined ? {} : { reason }),
  };
  return visit(`/approve/${id}`, { cookie, form });
};

const securityOf = (seen: Seen) => ({
  csp: seen.headers.get("content-security-policy"),
  frame: seen.headers.get("x-frame-options"),
  referrer: seen.headers.get("referrer-policy"),
  sniff: seen.headers.get("x-content-type-options"),
  cors: seen.headers.get("access-control-allow-origin"),
  challenge: seen.headers.get("www-authenticate"),
});

const expectedSecurity = {
  csp: "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  frame: "DENY",
  referrer: "same-origin",
  sniff: "nosniff",
  cors: null,
  challenge: null,
};

describe("the approval page, its sign-in and its session", () => {
  it("signs a person in with a new session, shows who they are, and signs them out for good", async () => {
    const fixed = `${cookieName}=v1.c2FuZGJveC1hZ2VudA.dGVzdC1wZXJzb24tbGVhZA.0.${"A".repeat(43)}`;
    const signed = await visit("/sign-in", {
      cookie: fixed,
      form: { person: "lead", role: "admin", return: "/approve" },
    });
    expect(signed.status).toBe(303);
    expect(signed.headers.get("location")).toBe("/approve");
    const cookie = cookieOf(signed);
    expect(cookie).not.toBe(fixed);
    expect(signed.headers.get("set-cookie")).toMatch(
      /^__Host-countersign=v1\.[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=1800$/,
    );
    expect((await visit("/approve", { cookie: fixed })).status).toBe(303);
    const list = await visit("/approve", { cookie });
    expect(list.status).toBe(200);
    expect(list.text).toContain(
      "Signed in as <strong>test-person-lead</strong>, admin",
    );
    const token = /name="token" value="([^"]+)"/.exec(list.text)?.[1] ?? "";
    const out = await visit("/sign-out", { cookie, form: { token } });
    expect(out.status).toBe(303);
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    const stolen = await visit("/approve", { cookie });
    expect(stolen.status).toBe(303);
    expect(stolen.headers.get("location")).toBe(
      "/sign-in?return=%2Fapprove&notice=ended",
    );
  });

  it("ends a session 30 minutes after sign-in, and brings the person back to the same proposal after signing in again", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1002" });
    const cookie = await signIn("supervisor", "supervisor");
    expect((await visit(`/approve/${id}`, { cookie })).status).toBe(200);
    await sandboxOf("sandbox-agent").travel(30 * 60 * 1000);
    const ended = await visit(`/approve/${id}`, { cookie });
    expect(ended.headers.get("location")).toBe(
      `/sign-in?return=%2Fapprove%2F${id}&notice=ended`,
    );
    const again = await visit("/sign-in", {
      form: {
        person: "supervisor",
        role: "supervisor",
        return: `/approve/${id}`,
      },
    });
    expect(again.headers.get("location")).toBe(`/approve/${id}`);
  });

  it("keeps a session to its sandbox: another sandbox, a made-up id, two cookies and an 8 KB cookie are no session", async () => {
    const cookie = await signIn("supervisor", "supervisor");
    const [, value = ""] = cookie.split("=");
    const parts = value.split(".");
    const other = `${cookieName}=${[parts[0], Buffer.from("sandbox-other-agent").toString("base64url"), ...parts.slice(2)].join(".")}`;
    const madeUp = `${cookieName}=${[...parts.slice(0, 4), "B".repeat(43)].join(".")}`;
    const anotherSubject = `${cookieName}=${[parts[0], parts[1], Buffer.from("test-person-lead").toString("base64url"), ...parts.slice(3)].join(".")}`;
    for (const attempt of [
      other,
      madeUp,
      anotherSubject,
      `${cookie}; ${madeUp}`,
      `${cookieName}=${"x".repeat(8192)}`,
      `${cookieName}=${testTokens.supervisor.token}`,
    ]) {
      const seen = await visit("/approve", { cookie: attempt });
      expect(seen.status, attempt.slice(0, 80)).toBe(303);
      expect(seen.headers.get("location")).toMatch(/^\/sign-in\?return=/);
    }
  });

  it("returns after sign-in only to a proposal page of this site", async () => {
    for (const back of [
      "https://evil.example/approve",
      "//evil.example/approve",
      "javascript:alert(1)",
      "/approve/../mcp",
      "/approve/P-1?x=1",
    ]) {
      const seen = await visit("/sign-in", {
        form: { person: "supervisor", role: "supervisor", return: back },
      });
      expect(seen.headers.get("location"), back).toBe("/approve");
    }
  });

  it("refuses a person in a role they may not take, a person who does not exist, and says nothing can be signed where sign-in is closed", async () => {
    for (const form of [
      { person: "supervisor", role: "admin", return: "/approve" },
      { person: "nobody", role: "supervisor", return: "/approve" },
      { person: "lead", role: "agent", return: "/approve" },
    ]) {
      const seen = await visit("/sign-in", { form });
      expect(seen.status).toBe(400);
      expect(seen.text).toContain('aria-describedby="sign-in-error"');
      expect(seen.headers.get("set-cookie")).toBeNull();
    }
    const closed = handlerFor({ signIn: null });
    const page = await closed(
      new Request("http://localhost/sign-in", {
        headers: { host: "localhost" },
      }),
    );
    const text = await page.text();
    expect(text).toContain("Signing in is not available on this site yet");
    expect(text).not.toContain("<form");
    expect(
      testSignIn.choices.find((choice) => choice.id === "lead")?.roles,
    ).toEqual(["supervisor", "admin"]);
  });
});

describe("a decision on the page", () => {
  it("approves a waiting credit once, by redirect, so that a reload signs nothing again", async () => {
    const id = await propose("propose_credit", demoCredit);
    const cookie = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    expect(read.text).toContain("Approve the credit of 18.00 USD");
    expect(read.text).toContain("Waiting for you");
    const form = {
      hash: fieldIn(read.text, "approve", "hash") ?? "",
      verdict: "approve",
      token: fieldIn(read.text, "approve", "token") ?? "",
    };
    const decided = await visit(`/approve/${id}`, { cookie, form });
    expect(decided.status).toBe(303);
    expect(decided.headers.get("location")).toBe(
      `/approve/${id}?notice=approved#news`,
    );
    const shown = await visit(`/approve/${id}?notice=approved`, { cookie });
    expect(shown.text).toContain(`You approved ${id}.`);
    expect(shown.text).toContain("Approved, not run yet");
    expect(shown.text).not.toContain('name="verdict"');
    const twice = await visit(`/approve/${id}`, { cookie, form });
    expect(twice.headers.get("location")).toBe(
      `/approve/${id}?notice=already_decided#news`,
    );
  });

  it("refuses with a reason from the list only, stores it, and the agent reads it with get_proposal", async () => {
    const id = await propose("propose_reply", {
      ticket_id: "T-1022",
      body: "Your teapot is on its way.",
    });
    const cookie = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    const form = {
      hash: fieldIn(read.text, "reject", "hash") ?? "",
      verdict: "reject",
      token: fieldIn(read.text, "reject", "token") ?? "",
    };
    expect(
      (await visit(`/approve/${id}`, { cookie, form })).headers.get("location"),
    ).toBe(`/approve/${id}?notice=reason#refuse`);
    expect(
      (
        await visit(`/approve/${id}`, {
          cookie,
          form: { ...form, reason: "rude" },
        })
      ).headers.get("location"),
    ).toBe(`/approve/${id}?notice=reason#refuse`);
    const error = await visit(`/approve/${id}?notice=reason`, { cookie });
    expect(error.text).toContain('aria-describedby="reason-error"');
    expect(error.text).toContain('<fieldset aria-invalid="true">');
    expect(
      (
        await visit(`/approve/${id}`, {
          cookie,
          form: { ...form, reason: "tone" },
        })
      ).headers.get("location"),
    ).toBe(`/approve/${id}?notice=refused#news`);
    const read2 = await toolCall(
      "get_proposal",
      { proposal_id: id },
      testTokens.agent.token,
    );
    expect(read2.result?.structuredContent).toMatchObject({
      status: "rejected",
      refusal_reason: "tone",
    });
  });

  it("gives one decision to two people at once, and tells the other one", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1027" });
    const first = await signIn("supervisor", "supervisor");
    const second = await signIn("lead", "admin");
    const [a, b] = await Promise.all([
      decideOnPage(first, id, "approve"),
      decideOnPage(second, id, "approve"),
    ]);
    expect(
      [a.headers.get("location"), b.headers.get("location")].sort(),
    ).toEqual(
      [
        `/approve/${id}?notice=already_decided#news`,
        `/approve/${id}?notice=approved#news`,
      ].sort(),
    );
  });

  it("takes a decision in the last seconds of the hour, and refuses one that arrives after it as expired", async () => {
    const early = await propose("propose_close", { ticket_id: "T-1030" });
    const late = await propose("propose_close", { ticket_id: "T-1032" });
    await sandboxOf("sandbox-agent").travel(hour - 60 * 1000);
    const cookie = await signIn("supervisor", "supervisor");
    const formFor = async (id: string) => {
      const read = await visit(`/approve/${id}`, { cookie });
      return {
        hash: fieldIn(read.text, "approve", "hash") ?? "",
        verdict: "approve",
        token: fieldIn(read.text, "approve", "token") ?? "",
      };
    };
    const first = await formFor(early);
    const second = await formFor(late);
    await sandboxOf("sandbox-agent").travel(50 * 1000);
    expect(
      (await visit(`/approve/${early}`, { cookie, form: first })).headers.get(
        "location",
      ),
    ).toBe(`/approve/${early}?notice=approved#news`);
    await sandboxOf("sandbox-agent").travel(15 * 1000);
    expect(
      (await visit(`/approve/${late}`, { cookie, form: second })).headers.get(
        "location",
      ),
    ).toBe(`/approve/${late}?notice=expired#news`);
    expect((await visit(`/approve/${late}`, { cookie })).text).toContain(
      "Expired",
    );
  });

  it("refuses a form for the proposal as it was before it changed: the proposal is not what you were shown", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1052" });
    const cookie = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    const form = {
      hash: fieldIn(read.text, "approve", "hash") ?? "",
      verdict: "approve",
      token: fieldIn(read.text, "approve", "token") ?? "",
    };
    await (
      await main.worker.getDurableObjectStorage("SANDBOX", {
        name: "sandbox-agent",
      })
    ).exec(
      "UPDATE proposals SET arguments = '{ }' WHERE id = ?",
      Number(id.slice(2)),
    );
    expect(
      (await visit(`/approve/${id}`, { cookie, form })).headers.get("location"),
    ).toBe(`/approve/${id}?notice=mismatch#news`);
    const shown = await visit(`/approve/${id}?notice=mismatch`, { cookie });
    expect(shown.text).toContain(`${id} is not what you were shown`);
  });

  it("offers neither button on a person's own proposal, and refuses it when forced", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1035" });
    const cookie = await signIn("agent-owner", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    expect(read.text).toContain("Your own proposal");
    expect(read.text).not.toContain('name="verdict"');
    const supervisor = await signIn("supervisor", "supervisor");
    const theirs = await visit(`/approve/${id}`, { cookie: supervisor });
    const hash = fieldIn(theirs.text, "approve", "hash") ?? "";
    const token = /name="token" value="([^"]+)"/.exec(read.text)?.[1] ?? "";
    expect(
      (
        await visit(`/approve/${id}`, {
          cookie,
          form: { hash, verdict: "approve", token },
        })
      ).status,
    ).toBe(403);
  });

  it("offers only refusing above the person's role, and refuses a forced approval", async () => {
    const id = await propose("propose_credit", {
      ticket_id: "T-1013",
      order_id: "KC-10477",
      basis: "items",
      items: [{ sku: "KC-MS-01", quantity: 1 }],
      amount_cents: 5800,
    });
    const cookie = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    expect(read.text).toContain("Above your role");
    expect(read.text).not.toContain('name="verdict" value="approve"');
    const hash = fieldIn(read.text, "reject", "hash") ?? "";
    const token = fieldIn(read.text, "reject", "token") ?? "";
    expect(
      (
        await visit(`/approve/${id}`, {
          cookie,
          form: { hash, verdict: "approve", token },
        })
      ).headers.get("location"),
    ).toBe(`/approve/${id}?notice=role#news`);
  });

  it("refuses a form posted from another site, without an origin, cross-site by fetch metadata, with another session's token, another proposal's or an old hash's", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1040" });
    const other = await propose("propose_close", { ticket_id: "T-1045" });
    const cookie = await signIn("supervisor", "supervisor");
    const someoneElse = await signIn("lead", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    const good = {
      hash: fieldIn(read.text, "approve", "hash") ?? "",
      verdict: "approve",
      token: fieldIn(read.text, "approve", "token") ?? "",
    };
    const theirs = await visit(`/approve/${id}`, { cookie: someoneElse });
    const otherPage = await visit(`/approve/${other}`, { cookie });
    for (const [label, options] of [
      ["another site", { origin: "https://evil.example" }],
      ["no origin", { origin: null }],
      ["cross-site", { headers: { "sec-fetch-site": "cross-site" } }],
      [
        "another session's token",
        {
          form: {
            ...good,
            token: fieldIn(theirs.text, "approve", "token") ?? "",
          },
        },
      ],
      [
        "another proposal's token",
        {
          form: {
            ...good,
            token: fieldIn(otherPage.text, "approve", "token") ?? "",
          },
        },
      ],
      ["a role in the form", { form: { ...good, role: "admin" } }],
      [
        "a bearer token in the form",
        { form: { ...good, bearer: testTokens.admin.token } },
      ],
    ] as const) {
      const seen = await visit(`/approve/${id}`, {
        cookie,
        form: good,
        ...options,
      });
      expect([400, 403], label).toContain(seen.status);
      expect(seen.headers.get("location"), label).toBeNull();
    }
    const withoutCookie = await visit(`/approve/${id}`, {
      form: good,
      origin: "https://evil.example",
    });
    expect(withoutCookie.status).toBe(403);
    expect(withoutCookie.headers.get("location")).toBeNull();
    expect((await visit(`/approve/${id}`, { cookie })).text).toContain(
      "Waiting for you",
    );
    expect(
      (
        await visit(`/approve/${id}`, {
          cookie,
          form: { ...good, hash: "f".repeat(64), token: good.token },
        })
      ).status,
    ).toBe(403);
  });

  it("shows a reply exactly as stored: no markup, no link, direction controls and invisible characters as marks, a thousand combining marks cut short", async () => {
    const body = `<b>Bold</b> <a href="https://evil.example">click</a> ${main.base.origin}/approve/P-1 Refund \u202e02\u202c USD ok\u200b e${"\u0301".repeat(1000)}`;
    const id = await propose("propose_reply", { ticket_id: "T-1037", body });
    const cookie = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    const draft = read.text.slice(
      read.text.indexOf('<div class="draft-text"'),
      read.text.indexOf("</figure>"),
    );
    expect(draft).toContain("&lt;b&gt;Bold&lt;/b&gt;");
    expect(draft).not.toContain("<a ");
    expect(draft).not.toContain("<b>");
    expect(draft).toContain('<span class="char-mark">[U+202E]</span>02');
    expect(draft).toContain('<span class="char-mark">[U+200B]</span>');
    expect(draft).toContain("[996 more combining marks]");
    expect(draft).not.toContain("\u202e");
  });

  it("shows a reply that names an erased customer as one that cannot run, and refuses a forced approval", async () => {
    const id = await propose("propose_reply", {
      ticket_id: "T-1039",
      body: "Please write to Ivy Qureshi about it.",
    });
    await sandboxOf("sandbox-agent").eraseCustomer("C-0035");
    const cookie = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    expect(read.text).toContain("Cannot run as written");
    expect(read.text).toContain("Please write to [erased] about it.");
    expect(read.text).not.toContain('name="verdict" value="approve"');
    const hash = fieldIn(read.text, "reject", "hash") ?? "";
    const token = fieldIn(read.text, "reject", "token") ?? "";
    expect(
      (
        await visit(`/approve/${id}`, {
          cookie,
          form: { hash, verdict: "approve", token },
        })
      ).headers.get("location"),
    ).toBe(`/approve/${id}?notice=hidden#news`);
  });

  it("shows a credit's order, delivery, window and the credits on the same order approved and not run", async () => {
    const first = await propose(
      "propose_credit",
      {
        ticket_id: "T-1040",
        order_id: "KC-10507",
        basis: "items",
        items: [{ sku: "KC-OL-01", quantity: 1 }],
        amount_cents: 1450,
      },
      testTokens.agent.token,
    );
    const admin = await signIn("lead", "admin");
    await decideOnPage(admin, first, "approve");
    const second = await propose("propose_credit", {
      ticket_id: "T-1040",
      order_id: "KC-10507",
      basis: "items",
      items: [{ sku: "KC-OL-01", quantity: 1 }],
      amount_cents: 1450,
    });
    const read = await visit(`/approve/${second}`, { cookie: admin });
    expect(read.text).toContain("<dt>Delivered</dt><dd>2026-11-28</dd>");
    expect(read.text).toContain(
      "<dt>Window counts from</dt><dd>2026-11-30</dd>",
    );
    expect(read.text).toContain(
      `<a href="/approve/${first}">${first}</a>, 14.50 USD`,
    );
    expect(read.text).toContain("test-agent, role agent");
  });
});

describe("what the page refuses outright", () => {
  it("refuses a bearer token, the wrong method, HEAD and OPTIONS as they should be, a body of 1 MB and a proposal id of 10 KB", async () => {
    for (const token of [testTokens.supervisor.token, testTokens.admin.token]) {
      const seen = await visit("/approve", {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(seen.status).toBe(403);
      expect(seen.text).toMatch(/takes no Authorization header/);
      expect(seen.headers.get("content-type")).toMatch(/^text\/plain/);
    }
    const wrong = await visit("/approve", { method: "DELETE" });
    expect([wrong.status, wrong.headers.get("allow")]).toEqual([
      405,
      "GET, HEAD",
    ]);
    const options = await visit("/approve/P-1", { method: "OPTIONS" });
    expect([options.status, options.headers.get("allow")]).toEqual([
      405,
      "GET, HEAD, POST",
    ]);
    const head = await visit("/sign-in", { method: "HEAD" });
    expect([head.status, head.text]).toEqual([200, ""]);
    const big = await visit("/sign-in", {
      form: `person=${"x".repeat(1024 * 1024)}`,
    });
    expect(big.status).toBe(413);
    const long = `/approve/P-${"9".repeat(10 * 1024)}`;
    const seen = await visit(long);
    expect(seen.status).toBe(404);
    expect(seen.text).not.toContain("9".repeat(50));
  });

  it("is never shown in a frame, never sends a referrer elsewhere and carries none of /mcp's CORS headers, on every path and in every state", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1048" });
    const cookie = await signIn("supervisor", "supervisor");
    const seen = [
      await visit("/approve"),
      await visit("/approve", { cookie }),
      await visit(`/approve/${id}`, { cookie }),
      await visit(`/approve/${id}?notice=mismatch`, { cookie }),
      await visit("/approve/P-99999", { cookie }),
      await visit("/sign-in"),
      await visit("/sign-in", {
        form: { person: "nobody", role: "x", return: "/" },
      }),
      await visit("/sign-out", { cookie, form: { token: "x" } }),
      await visit(`/approve/${id}`, {
        cookie,
        form: { hash: "x" },
        origin: "https://evil.example",
      }),
      await visit("/approve", { headers: { authorization: "Bearer x" } }),
      await visit("/approve", { method: "DELETE" }),
      await visit("/approve/nothing"),
      await visit("/approve/assets/tokens.css"),
      await visit("/approve/assets/approval.css"),
      await visit(
        "/approve/assets/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2",
      ),
      await visit("/sign-in", {
        form: "x=1",
        headers: { "content-type": "text/plain" },
      }),
    ];
    for (const answer of seen) {
      expect(securityOf(answer), String(answer.status)).toEqual(
        expectedSecurity,
      );
    }
  });

  it("counts every request in the quota object, and stops a flood of sign-ins from one address", async () => {
    const address = "203.0.113.77";
    const statuses: number[] = [];
    for (let index = 0; index < 21; index += 1) {
      statuses.push(
        (
          await visit("/sign-in", {
            form: {
              person: "supervisor",
              role: "supervisor",
              return: "/approve",
            },
            headers: { "cf-connecting-ip": address },
          })
        ).status,
      );
    }
    expect(statuses.slice(0, 20).every((status) => status === 303)).toBe(true);
    const last = await visit("/sign-in", {
      form: { person: "supervisor", role: "supervisor", return: "/approve" },
      headers: { "cf-connecting-ip": address },
    });
    expect(last.status).toBe(429);
    expect(last.text).toContain("signed in 20 times today from this address");
    expect(last.headers.get("retry-after")).not.toBeNull();
  });

  it("refuses every page with 503 when the quota object fails, before any sandbox is touched", async () => {
    const touched: string[] = [];
    const failing = handlerFor({
      quota: {
        admit: async () => {
          throw new Error("quota down");
        },
      },
      sandboxes: {
        idFromName: (name: string) => {
          touched.push(name);
          return name;
        },
        get: () => {
          throw new Error("no sandbox");
        },
      } as unknown as DurableObjectNamespace<never>,
    });
    for (const path of ["/approve", "/approve/P-1", "/sign-in"]) {
      const seen = await failing(
        new Request(`http://localhost${path}`, {
          headers: { host: "localhost" },
        }),
      );
      expect(seen.status).toBe(503);
      expect(seen.headers.get("retry-after")).toBe("30");
    }
    expect(touched).toEqual([]);
  });

  it("serves no script: no script element, no event attribute and no inline style anywhere on the page", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1059" });
    const cookie = await signIn("supervisor", "supervisor");
    for (const path of ["/approve", `/approve/${id}`, "/sign-in"]) {
      const { text } = await visit(path, { cookie });
      expect(text).not.toMatch(/<script|\son[a-z]+=|style=/i);
    }
    expect(readFileSync("mcp-server/src/page.ts", "utf8")).not.toMatch(
      /<script/,
    );
  });
});

describe("a reset of the sandbox", () => {
  it("ends every session in it, says so, and leaves no proposal to decide", async () => {
    const id = await propose(
      "propose_close",
      { ticket_id: "T-1064" },
      testTokens.otherAgent.token,
    );
    const cookie = await signIn("other-sandbox", "supervisor");
    expect((await visit(`/approve/${id}`, { cookie })).status).toBe(200);
    await sandboxOf("sandbox-other-agent").reset();
    const seen = await visit(`/approve/${id}`, { cookie });
    expect(seen.headers.get("location")).toBe(
      `/sign-in?return=%2Fapprove%2F${id}&notice=reset`,
    );
  });
});
