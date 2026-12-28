import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cookieName,
  cookiesNamed,
  decisionPurpose,
  formToken,
  sessionCookieFor,
} from "./approve.ts";
import { estimatedRows } from "./caps.ts";
import { handlerFor, recordingQuota } from "./exchange.fixture.ts";
import { localHostnames } from "./mcp.ts";
import { markedDraft, signInPage, signedInBlock } from "./page.ts";
import type { Ticket } from "./quota.ts";
import type { Quota } from "./quota-object.ts";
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
    const fixed = `${cookieName}=v1.c2FuZGJveC1hZ2VudA.0.${"A".repeat(43)}`;
    const signed = await visit("/sign-in", {
      cookie: fixed,
      form: { person: "lead", role: "admin", return: "/approve" },
    });
    expect(signed.status).toBe(303);
    expect(signed.headers.get("location")).toBe("/approve");
    const cookie = cookieOf(signed);
    expect(cookie).not.toBe(fixed);
    expect(signed.headers.get("set-cookie")).toMatch(
      /^__Host-countersign=v2\.[^;]+; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=1800$/,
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
    const madeUp = `${cookieName}=${[...parts.slice(0, 3), "B".repeat(43)].join(".")}`;
    for (const attempt of [
      other,
      madeUp,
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
    ).toBe(`/approve/${id}?notice=reason#reason-error`);
    expect(
      (
        await visit(`/approve/${id}`, {
          cookie,
          form: { ...form, reason: "rude" },
        })
      ).headers.get("location"),
    ).toBe(`/approve/${id}?notice=reason#reason-error`);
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
    const moved = Date.now();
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
    await sandboxOf("sandbox-agent").travel(50 * 1000 - (Date.now() - moved));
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
    const cut = /\[996 more combining marks: ([^\]]*)\]/.exec(draft)?.[1] ?? "";
    expect(cut.split(" ").filter((code) => code === "U+0301").length).toBe(996);
    expect(draft).not.toContain("\u202e");
  });

  it("shows a reply that names an erased customer as one that can no longer run, and refuses a forced approval", async () => {
    const id = await propose("propose_reply", {
      ticket_id: "T-1039",
      body: "Please write to Ivy Qureshi about it.",
    });
    await sandboxOf("sandbox-agent").eraseCustomer("C-0035");
    const cookie = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie });
    expect(read.text).toContain("Can no longer run");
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
    ).toBe(`/approve/${id}?notice=cannot_run#news`);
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
      "Delivered 2026-11-28. The customer first wrote after the order in T-1040 on 2026-11-30: day 2 of 30.",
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
    const big = await handlerFor({ signIn: testSignIn })(
      new Request("http://localhost/sign-in", {
        method: "POST",
        headers: {
          host: "localhost",
          origin: "http://localhost",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: `person=${"x".repeat(1024 * 1024)}`,
      }),
    );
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
    expect(last.text).toContain(
      "This address has tried to sign in 20 times today",
    );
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

const sectionOf = (html: string, id: string) => {
  const from = html.indexOf(`id="${id}"`);
  return from === -1 ? "" : html.slice(from, html.indexOf("</section>", from));
};

const mcpStatus = async (token: string) =>
  (
    await fetch(new URL("/mcp", main.base), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/list",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    })
  ).status;

const statusOf = async (id: string) =>
  (await toolCall("get_proposal", { proposal_id: id }, testTokens.agent.token))
    .result?.structuredContent?.["status"];

const run = async (id: string, token = testTokens.agent.token) => {
  const answer = await toolCall("execute_proposal", { proposal_id: id }, token);
  expect(
    answer.result?.structuredContent?.["status"],
    JSON.stringify(answer),
  ).toBe("executed");
};

const formFor = async (cookie: string, id: string) => {
  const read = await visit(`/approve/${id}`, { cookie });
  return {
    hash: fieldIn(read.text, "approve", "hash") ?? "",
    verdict: "approve",
    token: fieldIn(read.text, "approve", "token") ?? "",
  };
};

const oldCookie = (sandbox: string, subject: string) =>
  `${cookieName}=v1.${Buffer.from(sandbox).toString("base64url")}.${Buffer.from(subject).toString("base64url")}.${Date.now().toString(36)}.${"C".repeat(43)}`;

const pageSecret = randomBytes(32).toString("base64url");

const sealedCookie = (
  sandbox: string,
  id: string,
  subject = "test-person-supervisor",
) =>
  sessionCookieFor(
    pageSecret,
    { sandbox, began: Date.now(), id, subject },
    Date.now(),
  ).split(";")[0] ?? "";

const madeUpCookie = (sandbox: string, id = "D".repeat(43)) =>
  `${cookieName}=v1.${Buffer.from(sandbox).toString("base64url")}.${Date.now().toString(36)}.${id}`;

describe("what a person signs (the second reading)", () => {
  beforeAll(async () => {
    await sandboxOf("sandbox-agent").reset();
  });

  it("F1: offers only refusing on a credit whose item another proposal credited, and refuses an approval from a form opened before", async () => {
    const first = await propose("propose_credit", demoCredit);
    const supervisor = await signIn("supervisor", "supervisor");
    await decideOnPage(supervisor, first, "approve");
    const second = await propose("propose_credit", demoCredit);
    expect(second).not.toBe(first);
    const opened = await formFor(supervisor, second);
    await run(first);
    const read = await visit(`/approve/${second}`, { cookie: supervisor });
    expect(read.text).toContain("Can no longer run");
    expect(read.text).toContain("KC-GR-02: 1 of 1 units were already credited");
    expect(read.text).toContain(
      "A credit of 18.00 USD on KC-10482 for the items marked below.",
    );
    expect(read.text).not.toContain('name="verdict" value="approve"');
    expect(read.text).toContain('name="verdict" value="reject"');
    expect(read.text).not.toContain("Now, and after it runs");
    expect(read.text).not.toContain("Against the policy");
    const forced = await visit(`/approve/${second}`, {
      cookie: supervisor,
      form: opened,
    });
    expect(forced.headers.get("location")).toBe(
      `/approve/${second}?notice=cannot_run#news`,
    );
    expect(await statusOf(second)).toBe("pending");
    expect(
      (
        await visit(`/approve/${second}?notice=cannot_run`, {
          cookie: supervisor,
        })
      ).text,
    ).toContain(`${second} can no longer run`);
    expect(
      (
        await decideOnPage(supervisor, second, "reject", "not_needed_now")
      ).headers.get("location"),
    ).toBe(`/approve/${second}?notice=refused#news`);
  });

  it("F1: says so of a closed ticket, and of an approved proposal that can no longer run", async () => {
    const first = await propose("propose_close", { ticket_id: "T-1026" });
    const supervisor = await signIn("supervisor", "supervisor");
    const lead = await signIn("lead", "supervisor");
    await decideOnPage(supervisor, first, "approve");
    const second = await propose("propose_close", { ticket_id: "T-1026" });
    await decideOnPage(lead, second, "approve");
    await run(first);
    const read = await visit(`/approve/${second}`, { cookie: supervisor });
    expect(read.text).toContain("Approved, can no longer run");
    expect(read.text).toContain("T-1026 is already closed");
    expect(read.text).not.toContain("It has not run yet");
    expect(read.text).not.toContain("<td>open</td>");
  });

  it("F1: an erased customer: a second erasure, and the reply that confirms it (KB-09)", async () => {
    const erase = await propose("propose_erase_customer", {
      ticket_id: "T-1029",
      customer_id: "C-0050",
    });
    const lead = await signIn("lead", "admin");
    const supervisor = await signIn("supervisor", "supervisor");
    await decideOnPage(lead, erase, "approve");
    const again = await propose("propose_erase_customer", {
      ticket_id: "T-1029",
      customer_id: "C-0050",
    });
    const reply = await propose("propose_reply", {
      ticket_id: "T-1029",
      body: "Your account is erased, as you asked.",
    });
    const opened = await formFor(supervisor, reply);
    await run(erase);
    for (const id of [again, reply]) {
      const read = await visit(`/approve/${id}`, { cookie: lead });
      expect(read.text, id).toContain("Can no longer run");
      expect(read.text, id).not.toContain('name="verdict" value="approve"');
      expect(read.text, id).not.toContain("<td>kept</td>");
    }
    expect((await visit(`/approve/${reply}`, { cookie: lead })).text).toContain(
      "Your account is erased, as you asked.",
    );
    expect(
      (
        await visit(`/approve/${reply}`, { cookie: supervisor, form: opened })
      ).headers.get("location"),
    ).toBe(`/approve/${reply}?notice=cannot_run#news`);
    expect(await statusOf(reply)).toBe("pending");
  });

  it("K1: a credit that ran says what it changed from the stored credit; a refused proposal says what was asked for", async () => {
    const supervisor = await signIn("supervisor", "supervisor");
    const ran = await visit("/approve/P-1", { cookie: supervisor });
    expect(ran.text).toContain("What it changed");
    expect(ran.text).toContain(
      '<td class="mono">0.00 USD</td><td class="mono">18.00 USD</td>',
    );
    expect(ran.text).not.toContain("36.00 USD");
    expect(ran.text).not.toContain("Credited already");
    expect(ran.text).not.toContain("Now, and after it runs");
    const refused = await propose("propose_close", { ticket_id: "T-1030" });
    await decideOnPage(supervisor, refused, "reject", "tone");
    const read = await visit(`/approve/${refused}`, { cookie: supervisor });
    expect(read.text).toContain("What was asked for");
    expect(read.text).not.toContain('<table class="change"');
    expect(read.text).not.toContain("Against the policy");
  });

  it("K2: shows who the customer is and their messages on the ticket, and hides an erased customer's name", async () => {
    const id = await propose("propose_reply", {
      ticket_id: "T-1007",
      body: "Your refund is on its way.",
    });
    const supervisor = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie: supervisor });
    const customer = sectionOf(read.text, "customer");
    expect(customer).toContain("Omar Imbert");
    expect(customer).toContain("C-0061");
    expect(customer).toContain("2026-11-22 08:14 UTC");
    expect(customer).toContain("My grinder arrived broken, order KC-10482.");
    const erased = await visit("/approve/P-7", { cookie: supervisor });
    expect(erased.text).not.toContain("Julian Wakefield");
    expect(sectionOf(erased.text, "customer")).toContain("C-0050");
    expect(sectionOf(erased.text, "customer")).toContain("erased");
  });

  it("K3 and F8: draws a credit against the 50 USD cap with width attributes, says it in words, and names shipping and the order's total", async () => {
    const id = await propose("propose_credit", {
      ticket_id: "T-1001",
      order_id: "KC-10475",
      basis: "lost-parcel",
      amount_cents: 1740,
    });
    const supervisor = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie: supervisor });
    expect(read.text).toMatch(/<svg[^>]*role="img"/);
    expect(read.text).toContain(
      "17.40 USD against the 50.00 USD a supervisor may approve",
    );
    expect(read.text).toMatch(/<rect[^>]*width="[0-9.]+%"/);
    expect(read.text).not.toMatch(/style=/);
    expect(read.text).toContain(
      '<dt>Shipping</dt><dd class="mono">4.90 USD</dd>',
    );
    expect(read.text).toContain(
      '<dt>Order total</dt><dd class="mono">17.40 USD</dd><dt>Credited already</dt>',
    );
    expect(read.text).toContain(
      "the order's total, shipping included, less what was credited already",
    );
    expect(read.text).toMatch(
      /KC-EG-01<\/span>[^<]*<\/th><td>1<\/td><td class="mono">12.50 USD<\/td><td>1<\/td>/,
    );
  });

  it("F3: takes a supervisor's refusal of a proposal above their role", async () => {
    const id = await propose("propose_credit", {
      ticket_id: "T-1013",
      order_id: "KC-10477",
      basis: "items",
      items: [{ sku: "KC-MS-01", quantity: 1 }],
      amount_cents: 5800,
    });
    const supervisor = await signIn("supervisor", "supervisor");
    expect(
      (await decideOnPage(supervisor, id, "reject", "off_policy")).headers.get(
        "location",
      ),
    ).toBe(`/approve/${id}?notice=refused#news`);
    expect(await statusOf(id)).toBe("rejected");
  });

  it("F4: tells a person who clicks twice that it was already decided and that this click signed nothing", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1040" });
    const supervisor = await signIn("supervisor", "supervisor");
    const form = await formFor(supervisor, id);
    await visit(`/approve/${id}`, { cookie: supervisor, form });
    const again = await visit(`/approve/${id}`, { cookie: supervisor, form });
    expect(again.headers.get("location")).toBe(
      `/approve/${id}?notice=already_decided#news`,
    );
    expect(
      (await visit(`/approve/${id}?notice=approved`, { cookie: supervisor }))
        .text,
    ).toContain(
      '<div id="news" class="news news-done" role="status" tabindex="-1" autofocus>',
    );
    const shown = await visit(`/approve/${id}?notice=already_decided`, {
      cookie: supervisor,
    });
    expect(shown.text).toContain(
      `sha256 ${form.hash.slice(0, 4)}…${form.hash.slice(-4)}`,
    );
    expect(shown.text).toContain(
      `${id} was already decided, so this click signed nothing. The decision below stands.`,
    );
    expect(shown.text).not.toContain("Somebody else");
  });

  it("F5: shows a notice only when the record bears it out", async () => {
    const waiting = await propose("propose_close", { ticket_id: "T-1045" });
    const supervisor = await signIn("supervisor", "supervisor");
    const lead = await signIn("lead", "supervisor");
    for (const notice of [
      "approved",
      "refused",
      "already_decided",
      "expired",
      "role",
      "self",
      "cannot_run",
    ]) {
      const read = await visit(`/approve/${waiting}?notice=${notice}`, {
        cookie: supervisor,
      });
      expect(read.text, notice).not.toContain('id="news"');
    }
    await decideOnPage(lead, waiting, "approve");
    expect(
      (
        await visit(`/approve/${waiting}?notice=approved`, {
          cookie: supervisor,
        })
      ).text,
    ).not.toContain('id="news"');
    expect(
      (await visit(`/approve/${waiting}?notice=approved`, { cookie: lead }))
        .text,
    ).toContain('id="news"');
    expect(
      (
        await visit(`/approve/${waiting}?notice=already_decided`, {
          cookie: supervisor,
        })
      ).text,
    ).toContain('id="news"');
    expect(
      (await visit("/sign-in?notice=signed_out", { cookie: supervisor })).text,
    ).not.toContain('id="news"');
    expect((await visit("/sign-in?notice=signed_out")).text).toContain(
      'id="news"',
    );
  });

  it("F7: says when the customer first wrote, in which ticket, and the day of 30; before delivery; or that no message follows the order", async () => {
    const supervisor = await signIn("supervisor", "supervisor");
    const later = await propose("propose_credit", {
      ticket_id: "T-1044",
      order_id: "KC-10515",
      basis: "items",
      items: [{ sku: "KC-PU-01", quantity: 1 }],
      amount_cents: 2100,
      first_ticket_id: "T-1007",
    });
    const noMessage = (await visit(`/approve/${later}`, { cookie: supervisor }))
      .text;
    expect(noMessage).toContain(
      "No customer message in T-1007 follows the order, so the window counts to the records' last day, 2026-12-18: day 17 of 30.",
    );
    expect(noMessage).not.toContain("the first message of the earlier ticket");
    expect(sectionOf(noMessage, "customer")).toContain(
      "What they wrote on T-1007, the earlier ticket this credit names",
    );
    expect(sectionOf(noMessage, "customer")).toContain(
      "My grinder arrived broken, order KC-10482.",
    );
    const counted = await propose("propose_credit", {
      ticket_id: "T-1074",
      order_id: "KC-10454",
      basis: "items",
      items: [{ sku: "KC-GW-01", quantity: 1 }],
      amount_cents: 2200,
      first_ticket_id: "T-1014",
    });
    expect(
      (await visit(`/approve/${counted}`, { cookie: supervisor })).text,
    ).toContain(
      "Delivered 2026-11-05. The customer first wrote after the order in T-1014 on 2026-11-23: day 18 of 30.",
    );
    const early = await propose("propose_credit", {
      ticket_id: "T-1012",
      order_id: "KC-10505",
      basis: "items",
      items: [{ sku: "KC-MT-01", quantity: 1 }],
      amount_cents: 2400,
    });
    const before = (await visit(`/approve/${early}`, { cookie: supervisor }))
      .text;
    expect(before).toContain(
      "The customer first wrote after the order in T-1012 on 2026-11-23, before it was delivered on 2026-11-26.",
    );
    expect(before).not.toMatch(/-\d+ days/);
    const lost = await propose("propose_credit", {
      ticket_id: "T-1013",
      order_id: "KC-10520",
      basis: "lost-parcel",
      amount_cents: 1740,
    });
    const undelivered = (
      await visit(`/approve/${lost}`, { cookie: supervisor })
    ).text;
    expect(undelivered).not.toContain("Window counts from");
    expect(undelivered).not.toContain("First message after the order");
    expect(undelivered).not.toMatch(/shipped none|<dd>none<\/dd><dt>Window/);
    expect(undelivered).toContain("Not delivered");
  });

  it("F11: lists first what ends first, with its time", async () => {
    const supervisor = await signIn("supervisor", "supervisor");
    const list = await visit("/approve", { cookie: supervisor });
    const ids = [
      ...sectionOf(list.text, "group-waiting").matchAll(
        /<span class="mono">P-(\d+)<\/span>/g,
      ),
    ].map((found) => Number(found[1]));
    expect(ids.length).toBeGreaterThan(1);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(sectionOf(list.text, "group-waiting")).toContain(", until ");
  });

  it("F12 and Note 2: lets the reason's error take the focus after a refusal without a reason", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1047" });
    const supervisor = await signIn("supervisor", "supervisor");
    const form = {
      hash:
        fieldIn(
          (await visit(`/approve/${id}`, { cookie: supervisor })).text,
          "reject",
          "hash",
        ) ?? "",
      verdict: "reject",
      token:
        fieldIn(
          (await visit(`/approve/${id}`, { cookie: supervisor })).text,
          "reject",
          "token",
        ) ?? "",
    };
    expect(
      (await visit(`/approve/${id}`, { cookie: supervisor, form })).headers.get(
        "location",
      ),
    ).toBe(`/approve/${id}?notice=reason#reason-error`);
    const read = await visit(`/approve/${id}?notice=reason`, {
      cookie: supervisor,
    });
    expect(read.text).toContain(
      '<p id="reason-error" class="field-error" tabindex="-1">Choose a reason before you refuse.</p>',
    );
    expect(
      (await visit(`/approve/${id}`, { cookie: supervisor })).text,
    ).not.toContain('id="reason-error"');
  });

  it("F13: shows names of people through the same marks as the draft", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1052" });
    await (
      await main.worker.getDurableObjectStorage("SANDBOX", {
        name: "sandbox-agent",
      })
    ).exec(
      "UPDATE proposals SET proposer = ? WHERE id = ?",
      "test\u202eagent\u200b",
      Number(id.slice(2)),
    );
    const supervisor = await signIn("supervisor", "supervisor");
    for (const path of ["/approve", `/approve/${id}`]) {
      const { text } = await visit(path, { cookie: supervisor });
      expect(text, path).toContain(
        'test<span class="char-mark">[U+202E]</span>agent',
      );
      expect(text, path).not.toContain("\u202e");
    }
    expect(
      signedInBlock(
        {
          subject: "a\u202eb",
          role: "supervisor",
          beganAt: "2026-12-27T10:00:00.000Z",
          endsAt: "2026-12-27T10:30:00.000Z",
        },
        "x",
      ),
    ).toContain("[U+202E]");
    const close = (await visit(`/approve/${id}`, { cookie: supervisor })).text;
    expect(close).not.toMatch(
      /cannot be undone on this page\.? <span class="article">KB-10/,
    );
  });

  it("F9 and F10: marks variation selectors, the other format characters and the line separators; the closed sign-in names no plan entry", () => {
    for (const hidden of [
      "\u034f",
      "\ufe0f",
      "\u{e0100}",
      "\ufff9",
      "\u2028",
      "\u2029",
      "\u00ad",
    ]) {
      expect(markedDraft(`a${hidden}b`), hidden).toContain(
        `[U+${(hidden.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}]`,
      );
    }
    expect(markedDraft(`e${"\u0301".repeat(6)}`)).toContain(
      "[2 more combining marks: U+0301 U+0301]",
    );
    const closed = signInPage(null, "/approve", null, null);
    expect(closed).toContain("Signing in is not available on this site yet");
    expect(closed).not.toMatch(/plan entry|test people/);
  });

  it("F2: shows the whole reply: the draft box has no height of its own and hides nothing", () => {
    const css = readFileSync("web/src/styles/approval.css", "utf8");
    const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter((found) =>
      /\.draft-text\b/.test(found[1] ?? ""),
    );
    expect(rules.length).toBeGreaterThan(0);
    for (const [, , body = ""] of rules) {
      expect(body).not.toMatch(/(?:^|[;\s])(?:max-)?height\s*:/);
      expect(body).not.toMatch(
        /overflow(?:-[xy])?\s*:\s*(?:auto|hidden|scroll|clip)/,
      );
    }
  });
});

describe("the closing reading of #11", () => {
  it("P2: shows one's own proposal that can no longer run as what was asked for, and says why", async () => {
    const first = await propose("propose_close", { ticket_id: "T-1066" });
    const supervisor = await signIn("supervisor", "supervisor");
    await decideOnPage(supervisor, first, "approve");
    const second = await propose("propose_close", { ticket_id: "T-1066" });
    await run(first);
    const owner = await signIn("agent-owner", "supervisor");
    const read = await visit(`/approve/${second}`, { cookie: owner });
    expect(read.text).toContain("Your own proposal");
    expect(read.text).toContain("T-1066 is already closed");
    expect(read.text).toContain("What was asked for");
    expect(read.text).not.toContain("<td>open</td>");
    expect(read.text).not.toContain("Now, and after it runs");
    expect(read.text).not.toContain('name="verdict"');
  });

  it("P1: reserves no row for a decision post whose session is made up or ended, and refuses a decision at a full share before it is recorded", async () => {
    const quotas = main.env.QUOTA as unknown as DurableObjectNamespace<Quota>;
    const quota = quotas.get(quotas.idFromName("site"));
    const ledger = async () => (await quota.report(Date.now())).used.rows;
    const other = sandboxOf("sandbox-other-agent");
    await other.reset();
    const proposal = await propose(
      "propose_close",
      { ticket_id: "T-1064" },
      testTokens.otherAgent.token,
    );
    const cookie = await signIn("other-sandbox", "supervisor");
    const opened = await formFor(cookie, proposal);
    await other.travel(30 * 60 * 1000);
    const madeUp = "E".repeat(43);
    const hash = "b".repeat(64);
    const before = await ledger();
    for (let index = 0; index < 10; index += 1) {
      const seen = await visit("/approve/P-1", {
        cookie: madeUpCookie("sandbox-agent", madeUp),
        form: {
          hash,
          verdict: "approve",
          token: formToken(madeUp, decisionPurpose("P-1", hash)),
        },
        headers: { "cf-connecting-ip": "203.0.113.95" },
      });
      expect(seen.headers.get("location")).toBe(
        "/sign-in?return=%2Fapprove%2FP-1&notice=ended",
      );
    }
    expect(
      (
        await visit(`/approve/${proposal}`, { cookie, form: opened })
      ).headers.get("location"),
    ).toBe(`/sign-in?return=%2Fapprove%2F${proposal}&notice=ended`);
    expect((await ledger()) - before).toBe(0);
    await other.travel(-(30 * 60 * 1000));
    await other.reset();
    const tickets: Ticket[] = [];
    const recorded: unknown[] = [];
    const full = handlerFor({
      sessionSecret: pageSecret,
      quota: recordingQuota(tickets, (ticket) =>
        ticket.sandboxRows > 0
          ? { admitted: false, limit: "rows", retryAfterSeconds: 3600 }
          : { admitted: true },
      ),
      sandboxes: {
        idFromName: (name: string) => name,
        get: () => ({
          sessionOf: async () => ({
            subject: "test-person-supervisor",
            role: "supervisor",
            beganAt: new Date().toISOString(),
            endsAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          }),
          recordDecision: async (request: unknown) => {
            recorded.push(request);
            throw new Error("must not be reached");
          },
        }),
      } as unknown as DurableObjectNamespace<never>,
    });
    const id = "F".repeat(43);
    const answer = await full(
      new Request("http://localhost/approve/P-1", {
        method: "POST",
        headers: {
          host: "localhost",
          origin: "http://localhost",
          cookie: sealedCookie("sandbox-agent", id),
          "cf-connecting-ip": "203.0.113.96",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          hash,
          verdict: "approve",
          token: formToken(id, decisionPurpose("P-1", hash)),
        }).toString(),
      }),
    );
    expect(answer.status).toBe(503);
    expect(await answer.text()).toContain("The day's share is used up");
    expect(recorded).toEqual([]);
    expect(tickets.map((ticket) => [ticket.who, ticket.sandboxRows])).toEqual([
      [{ kind: "address", address: "203.0.113.96" }, 0],
      [
        {
          kind: "subject",
          subject: "test-person-supervisor",
          sandbox: "sandbox-agent",
        },
        estimatedRows.auditedCall,
      ],
    ]);
  });
});

describe("the request (the second reading)", () => {
  it("R1 and R2: counts the page and the sign-ins under the address, whatever the cookie says, so a cookie naming the agent never counts against the agent's /mcp", async () => {
    const tickets: Ticket[] = [];
    const counting = handlerFor({
      signIn: testSignIn,
      quota: recordingQuota(tickets),
      sandboxes: {
        idFromName: (name: string) => name,
        get: () => ({
          closeSession: async () => undefined,
          openSession: async () => ({
            subject: "test-person-supervisor",
            role: "supervisor",
            beganAt: new Date().toISOString(),
            endsAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          }),
        }),
      } as unknown as DurableObjectNamespace<never>,
    });
    for (const cookie of [
      oldCookie("sandbox-agent", "test-agent"),
      madeUpCookie("sandbox-agent"),
    ]) {
      for (const [method, path] of [
        ["GET", "/approve/assets/tokens.css"],
        ["POST", "/sign-in"],
      ] as const) {
        await counting(
          new Request(`http://localhost${path}`, {
            method,
            headers: {
              host: "localhost",
              origin: "http://localhost",
              cookie,
              "cf-connecting-ip": "203.0.113.91",
              "content-type": "application/x-www-form-urlencoded",
            },
            ...(method === "POST"
              ? {
                  body: "person=supervisor&role=supervisor&return=%2Fapprove",
                }
              : {}),
          }),
        );
      }
    }
    expect(
      tickets.map((ticket) => [ticket.outcome, ticket.sandboxRows]),
    ).toEqual([
      ["page", 0],
      ["sign_in", estimatedRows.session],
      ["page", 0],
      ["sign_in", estimatedRows.session],
    ]);
    expect(tickets.map((ticket) => ticket.who)).toEqual(
      Array.from({ length: 4 }, () => ({
        kind: "address",
        address: "203.0.113.91",
      })),
    );
    const signIns: number[] = [];
    for (let index = 0; index < 21; index += 1) {
      signIns.push(
        (
          await visit("/sign-in", {
            cookie:
              index % 2 === 0
                ? oldCookie("sandbox-agent", `nobody-${String(index)}`)
                : madeUpCookie(`sandbox-made-up-${String(index)}`),
            form: {
              person: "supervisor",
              role: "supervisor",
              return: "/approve",
            },
            headers: { "cf-connecting-ip": "203.0.113.92" },
          })
        ).status,
      );
    }
    expect(signIns.slice(0, 20).every((status) => status === 303)).toBe(true);
    expect(signIns[20]).toBe(429);
    expect(await mcpStatus(testTokens.agent.token)).toBe(200);
  });

  it("R3: refuses a form from another site before the quota is asked, so it spends none of the person's sign-ins", async () => {
    const address = "203.0.113.93";
    for (let index = 0; index < 20; index += 1) {
      const seen = await visit("/sign-in", {
        form: { person: "supervisor", role: "supervisor", return: "/approve" },
        origin: "https://evil.example",
        headers: {
          "cf-connecting-ip": address,
          "sec-fetch-site": "cross-site",
        },
      });
      expect(seen.status).toBe(403);
    }
    expect(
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
    ).toBe(303);
  });

  it("R6: refuses a token with a letter outside ASCII with 403, and answers a throw with a page and its headers", async () => {
    const cookie = await signIn("supervisor", "supervisor");
    const seen = await visit("/sign-out", {
      cookie,
      form: { token: `\u00e9${"a".repeat(42)}` },
    });
    expect(seen.status).toBe(403);
    expect(securityOf(seen)).toEqual(expectedSecurity);
    const throwing = handlerFor({
      assets: {
        fetch: async () => {
          throw new Error("assets down");
        },
      } as unknown as Fetcher,
    });
    const answer = await throwing(
      new Request("http://localhost/approve/assets/tokens.css", {
        headers: { host: "localhost" },
      }),
    );
    expect(answer.status).toBe(500);
    expect(answer.headers.get("content-security-policy")).toBe(
      expectedSecurity.csp,
    );
  });

  it("R4: after an error whose outcome is unknown, says to open the proposal again instead of saying nothing was signed", async () => {
    const id = "C".repeat(43);
    const hash = "a".repeat(64);
    const failing = handlerFor({
      signIn: testSignIn,
      sessionSecret: pageSecret,
      sandboxes: {
        idFromName: (name: string) => name,
        get: () => ({
          sessionOf: async () => ({
            subject: "test-person-supervisor",
            role: "supervisor",
            beganAt: new Date().toISOString(),
            endsAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
          }),
          recordDecision: async () => {
            throw new Error("lost on the way back");
          },
        }),
      } as unknown as DurableObjectNamespace<never>,
    });
    const answer = await failing(
      new Request("http://localhost/approve/P-1", {
        method: "POST",
        headers: {
          host: "localhost",
          origin: "http://localhost",
          cookie: sealedCookie("sandbox-agent", id),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          hash,
          verdict: "approve",
          token: formToken(id, decisionPurpose("P-1", hash)),
        }).toString(),
      }),
    );
    const text = await answer.text();
    expect(answer.status).toBe(500);
    expect(text).not.toContain("Nothing was signed");
    expect(text).toContain('href="/approve/P-1"');
    expect(text).toContain("whether your decision was recorded");
  });

  it("R8: names the subject in the cookie only under the Worker's seal, so a changed cookie, or one in an older shape, is no session and opens no sandbox", async () => {
    const cookie = await signIn("lead", "admin");
    const parts = (cookie.split("=")[1] ?? "").split(".");
    expect(parts.length).toBe(7);
    expect(parts[5]).toBe(
      Buffer.from("test-person-lead").toString("base64url"),
    );
    const changed = (index: number, to: string) =>
      `${cookieName}=${parts.map((part, at) => (at === index ? to : part)).join(".")}`;
    const unopened = `sandbox-never-${randomBytes(6).toString("hex")}`;
    for (const forged of [
      changed(5, Buffer.from("test-agent").toString("base64url")),
      changed(1, Buffer.from(unopened).toString("base64url")),
      changed(3, (Date.now() + 24 * hour).toString(36)),
      changed(6, "A".repeat(43)),
      `${cookieName}=${["v1", parts[1], parts[2], parts[4]].join(".")}`,
      madeUpCookie(unopened),
    ]) {
      const seen = await visit("/approve", { cookie: forged });
      expect(seen.status, forged).toBe(303);
      expect(seen.headers.get("location")).toBe(
        "/sign-in?return=%2Fapprove&notice=ended",
      );
    }
    expect(await sandboxOf("sandbox-probe").openedNames()).not.toContain(
      unopened,
    );
    expect((await visit("/approve", { cookie })).status).toBe(200);
  });

  it("R9: answers a form of an earlier sign-in with a page that says nothing was signed, and the way back", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1055" });
    const first = await signIn("supervisor", "supervisor");
    const form = await formFor(first, id);
    const second = await signIn("supervisor", "supervisor");
    const seen = await visit(`/approve/${id}`, { cookie: second, form });
    expect(seen.status).toBe(403);
    expect(seen.headers.get("content-type")).toMatch(/^text\/html/);
    expect(seen.text).toContain("Nothing was signed");
    expect(seen.text).toContain("earlier sign-in");
    expect(seen.text).toContain('href="/approve');
    expect(await statusOf(id)).toBe("pending");
  });

  it("R10: gives the cookie the sandbox's own moment, so a session that ended is not called a reset", async () => {
    const other = sandboxOf("sandbox-other-agent");
    await other.reset();
    await other.travel(2000);
    const cookie = await signIn("other-sandbox", "supervisor");
    await other.travel(30 * 60 * 1000);
    const seen = await visit("/approve", { cookie });
    expect(seen.headers.get("location")).toBe(
      "/sign-in?return=%2Fapprove&notice=ended",
    );
    await other.travel(-(30 * 60 * 1000 + 2000));
    await other.reset();
  });

  it("R7: refuses a sign-in or sign-out whose origin is null, of another scheme or port, or same-site, and a sign-out without its token", async () => {
    const plainPages = handlerFor({
      signIn: testSignIn,
      quota: recordingQuota(),
    });
    for (const [label, origin, site] of [
      ["null", "null", null],
      ["another scheme", "https://localhost", null],
      ["another port", "http://localhost:8788", null],
      ["same-site", "http://localhost", "same-site"],
    ] as const) {
      for (const [path, body] of [
        ["/sign-in", "person=supervisor&role=supervisor&return=%2Fapprove"],
        ["/sign-out", `token=${formToken("D".repeat(43), "sign-out")}`],
      ] as const) {
        const answer = await plainPages(
          new Request(`http://localhost${path}`, {
            method: "POST",
            headers: {
              host: "localhost",
              origin,
              cookie: madeUpCookie("sandbox-agent"),
              "content-type": "application/x-www-form-urlencoded",
              ...(site === null ? {} : { "sec-fetch-site": site }),
            },
            body,
          }),
        );
        expect(answer.status, `${path} ${label}`).toBe(403);
      }
    }
    const cookie = await signIn("supervisor", "supervisor");
    const token =
      /action="\/sign-out"><input type="hidden" name="token" value="([^"]+)"/.exec(
        (await visit("/approve", { cookie })).text,
      )?.[1] ?? "";
    expect(
      (
        await visit("/sign-out", {
          cookie,
          form: { token: `${token.slice(1)}A` },
        })
      ).status,
    ).toBe(403);
    expect((await visit("/approve", { cookie })).status).toBe(200);
  });

  it("R7: ends the session the browser had when the person signs in again", async () => {
    const first = await signIn("supervisor", "supervisor");
    const again = await visit("/sign-in", {
      cookie: first,
      form: { person: "lead", role: "supervisor", return: "/approve" },
      headers: { "cf-connecting-ip": nextAddress() },
    });
    expect(again.status).toBe(303);
    expect((await visit("/approve", { cookie: first })).status).toBe(303);
    expect((await visit("/approve", { cookie: cookieOf(again) })).status).toBe(
      200,
    );
  });

  it("R7: ends a session with its sandbox when the sandbox ends first", async () => {
    const other = sandboxOf("sandbox-other-agent");
    await other.reset();
    const first = await signIn("other-sandbox", "supervisor");
    const began = parseInt((first.split("=")[1] ?? "").split(".")[2] ?? "", 36);
    await other.travel(24 * hour - 10 * 60 * 1000);
    const late = await signIn("other-sandbox", "supervisor");
    const list = await visit("/approve", { cookie: late });
    const end = new Date(began + 24 * hour).toISOString();
    expect(list.text).toContain(
      `until ${end.slice(0, 10)} ${end.slice(11, 16)} UTC`,
    );
    await other.travel(-(24 * hour - 10 * 60 * 1000));
    await other.reset();
  });

  it("R7: answers only on its own host names, serves only the listed assets, and takes only one form field of each name in a form post", async () => {
    const foreign = await handlerFor()(
      new Request("http://localhost/approve", {
        headers: { host: "evil.example" },
      }),
    );
    expect(foreign.status).toBe(403);
    expect(foreign.headers.get("content-security-policy")).toBe(
      expectedSecurity.csp,
    );
    expect(foreign.headers.get("x-frame-options")).toBe("DENY");
    for (const path of [
      "/approve/assets/fonts/OFL-AtkinsonHyperlegibleMono.txt",
      "/approve/assets/../tokens.css",
      "/approve/assets/approval.css.map",
    ]) {
      expect((await visit(path)).status, path).toBe(404);
    }
    expect(
      (
        await visit("/sign-in", {
          form: "person=supervisor&role=supervisor",
          headers: {
            "content-type": "text/plain",
            "cf-connecting-ip": nextAddress(),
          },
        })
      ).status,
    ).toBe(415);
    expect(
      (
        await visit("/sign-in", {
          form: "person=supervisor&person=lead&role=supervisor",
          headers: { "cf-connecting-ip": nextAddress() },
        })
      ).status,
    ).toBe(400);
  });

  it("R7: sends no-store on every page and both cross-origin headers on every answer", async () => {
    const cookie = await signIn("supervisor", "supervisor");
    for (const [path, options, stored] of [
      ["/approve", { cookie }, false],
      ["/sign-in", {}, false],
      ["/approve/nothing", {}, false],
      ["/approve", { method: "DELETE" }, false],
      ["/approve/assets/tokens.css", {}, true],
    ] as const) {
      const seen = await visit(path, options);
      expect(seen.headers.get("cross-origin-opener-policy"), path).toBe(
        "same-origin",
      );
      expect(seen.headers.get("cross-origin-resource-policy"), path).toBe(
        "same-origin",
      );
      if (!stored) {
        expect(seen.headers.get("cache-control"), path).toBe("no-store");
      }
    }
  });

  it("V5: reserves the rows of a decision post before the sandbox is asked, so the ledger moves at least as far as the rows written", async () => {
    const id = await propose("propose_close", { ticket_id: "T-1062" });
    const supervisor = await signIn("supervisor", "supervisor");
    const form = await formFor(supervisor, id);
    await visit(`/approve/${id}`, { cookie: supervisor, form });
    const quotas = main.env.QUOTA as unknown as DurableObjectNamespace<Quota>;
    const quota = quotas.get(quotas.idFromName("site"));
    const ledger = async () => (await quota.report(Date.now())).used.rows;
    const written = async () =>
      (await sandboxOf("sandbox-agent").usage()).rowsWritten;
    const [ledgerBefore, writtenBefore] = [await ledger(), await written()];
    for (let index = 0; index < 20; index += 1) {
      await visit(`/approve/${id}`, { cookie: supervisor, form });
    }
    const moved = (await ledger()) - ledgerBefore;
    const wrote = (await written()) - writtenBefore;
    expect(wrote).toBe(20);
    expect(moved).toBeGreaterThanOrEqual(wrote);
  });

  it("Note 1: sends a person whose session ended between reading and deciding to sign in again, back to the same proposal", async () => {
    const other = sandboxOf("sandbox-other-agent");
    await other.reset();
    const id = await propose(
      "propose_close",
      { ticket_id: "T-1064" },
      testTokens.otherAgent.token,
    );
    const cookie = await signIn("other-sandbox", "supervisor");
    const form = await formFor(cookie, id);
    await other.travel(30 * 60 * 1000);
    expect(
      (await visit(`/approve/${id}`, { cookie, form })).headers.get("location"),
    ).toBe(`/sign-in?return=%2Fapprove%2F${id}&notice=ended`);
    await other.travel(-(30 * 60 * 1000));
    await other.reset();
  });
});

describe("the last reading of #11", () => {
  it("1: says on a limit page what is true: nothing signed for a refused post, a decision made before stands on a read, and a minute's limit is not the day's share", async () => {
    const refusing = (limit: "principal_window" | "anonymous_requests") =>
      handlerFor({
        signIn: testSignIn,
        sessionSecret: pageSecret,
        quota: recordingQuota([], () => ({
          admitted: false,
          limit,
          retryAfterSeconds: limit === "principal_window" ? 60 : 3600,
        })),
      });
    const read = await refusing("anonymous_requests")(
      new Request("http://localhost/approve/P-1", {
        headers: {
          host: "localhost",
          cookie: sealedCookie("sandbox-agent", "D".repeat(43)),
        },
      }),
    );
    const readText = await read.text();
    expect(readText).toContain("A decision you made before stands.");
    expect(readText).not.toContain("Nothing was signed");
    expect(readText).toContain("The day's share is used up");
    const stranger = await refusing("anonymous_requests")(
      new Request("http://localhost/approve/P-1", {
        headers: { host: "localhost" },
      }),
    );
    const strangerText = await stranger.text();
    expect(strangerText).not.toContain("A decision you made before stands.");
    expect(strangerText).toContain("Nothing was changed.");
    const post = await refusing("principal_window")(
      new Request("http://localhost/sign-in", {
        method: "POST",
        headers: {
          host: "localhost",
          origin: "http://localhost",
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "person=supervisor&role=supervisor&return=%2Fapprove",
      }),
    );
    const postText = await post.text();
    expect(postText).toContain("Nothing was signed.");
    expect(postText).not.toContain("The day's share is used up");
  });

  it("3 and F6: shows 'You approved' only on an approval that can still run and 'expired' only when nobody decided, and names who signed an approval that expired unused", async () => {
    const other = sandboxOf("sandbox-other-agent");
    await other.reset();
    const token = testTokens.otherAgent.token;
    const first = await propose(
      "propose_close",
      { ticket_id: "T-1064" },
      token,
    );
    const person = await signIn("other-sandbox", "supervisor");
    await decideOnPage(person, first, "approve");
    const second = await propose(
      "propose_close",
      { ticket_id: "T-1064" },
      token,
    );
    await decideOnPage(person, second, "approve");
    await run(first, token);
    const stale = await visit(`/approve/${second}?notice=approved`, {
      cookie: person,
    });
    expect(stale.text).toContain("Approved, can no longer run");
    expect(stale.text).not.toContain('id="news"');
    const third = await propose(
      "propose_close",
      { ticket_id: "T-1097" },
      token,
    );
    await decideOnPage(person, third, "approve");
    await other.travel(61 * 60 * 1000);
    const again = await signIn("other-sandbox", "supervisor");
    const expired = await visit(`/approve/${third}?notice=expired`, {
      cookie: again,
    });
    expect(expired.text).toContain("Expired");
    expect(expired.text).not.toContain('id="news"');
    expect(expired.text).toContain(
      '<p class="slot-name signed">test-person-other, supervisor</p>',
    );
    await other.travel(-(61 * 60 * 1000));
    await other.reset();
  });

  it("6 and the erased name: says that an erased customer's name shows as [erased], and hides it in another customer's message", async () => {
    await sandboxOf("sandbox-agent").eraseCustomer("C-0035");
    const id = await propose("propose_reply", {
      ticket_id: "T-1058",
      body: "Thank you, Lena. We have looked into it.",
    });
    const supervisor = await signIn("supervisor", "supervisor");
    const read = await visit(`/approve/${id}`, { cookie: supervisor });
    const customer = sectionOf(read.text, "customer");
    expect(customer).toContain("Lena Iyer");
    expect(customer).toContain("under the name [erased]");
    expect(customer).not.toContain("Ivy Qureshi");
    expect(customer).toContain("shows as [erased]");
    expect(read.text).toMatch(/<figcaption>[^<]*shows as \[erased\]/);
  });

  it("7 and the second credit: shows each credit that ran on one order its own before and after, also when both ran in the same millisecond", async () => {
    const supervisor = await signIn("supervisor", "supervisor");
    const base = {
      ticket_id: "T-1074",
      order_id: "KC-10454",
      basis: "items",
      first_ticket_id: "T-1014",
    };
    const first = await propose("propose_credit", {
      ...base,
      items: [{ sku: "KC-GW-01", quantity: 1 }],
      amount_cents: 2200,
    });
    const second = await propose("propose_credit", {
      ...base,
      items: [{ sku: "KC-CM-01", quantity: 2 }],
      amount_cents: 1800,
    });
    await decideOnPage(supervisor, first, "approve");
    await decideOnPage(supervisor, second, "approve");
    await run(first);
    await run(second);
    const shows = async (id: string) =>
      (await visit(`/approve/${id}`, { cookie: supervisor })).text;
    expect(await shows(second)).toContain(
      '<td class="mono">22.00 USD</td><td class="mono">40.00 USD</td>',
    );
    const storage = await main.worker.getDurableObjectStorage("SANDBOX", {
      name: "sandbox-agent",
    });
    await storage.exec(
      "UPDATE credits SET credited_at = ? WHERE order_id = ?",
      "2026-12-27T12:00:00.000Z",
      "KC-10454",
    );
    await storage.exec(
      "UPDATE approvals SET executed_at = ? WHERE proposal_id IN (?, ?)",
      "2026-12-27T12:00:00.000Z",
      Number(first.slice(2)),
      Number(second.slice(2)),
    );
    expect(await shows(first)).toContain(
      '<td class="mono">0.00 USD</td><td class="mono">22.00 USD</td>',
    );
    expect(await shows(second)).toContain(
      '<td class="mono">22.00 USD</td><td class="mono">40.00 USD</td>',
    );
  });
});

describe("the sign-in of entry 12b", () => {
  it("reserves no row for a posted sign-in while signing in is closed", async () => {
    const tickets: Ticket[] = [];
    const closed = handlerFor({ signIn: null, quota: recordingQuota(tickets) });
    for (const path of ["/sign-in", "/sign-in/back"]) {
      const answer = await closed(
        new Request(`http://localhost${path}`, {
          method: "POST",
          headers: {
            host: "localhost",
            origin: "http://localhost",
            "content-type": "application/x-www-form-urlencoded",
          },
          body: "person=lead&role=admin&return=%2Fapprove",
        }),
      );
      expect(answer.status, path).toBe(403);
      expect(answer.headers.get("set-cookie")).toBeNull();
    }
    expect(
      tickets.map((ticket) => [ticket.outcome, ticket.sandboxRows]),
    ).toEqual([["page", 0]]);
  });
});

describe("the page's cookie names", () => {
  it("are read only as a browser reads them, so a name that begins with another space is not the session's", () => {
    const read = (cookie: string) =>
      cookiesNamed({ headers: { get: () => cookie } } as unknown as Request);
    expect(read(`${cookieName}=v`)).toEqual(["v"]);
    expect(read(`a=1; ${cookieName}=v`)).toEqual(["v"]);
    expect(read(`a=1;${cookieName}=v`)).toEqual(["v"]);
    for (const space of [
      "\u00a0",
      "\u1680",
      "\u2000",
      "\u2028",
      "\u3000",
      "\ufeff",
    ]) {
      expect(read(`${space}${cookieName}=v`), JSON.stringify(space)).toEqual(
        [],
      );
      expect(
        read(`a=1; ${space}${cookieName}=v`),
        JSON.stringify(space),
      ).toEqual([]);
    }
  });
});

describe("the session cookie's sealed end", () => {
  it("is no session once its 30 minutes are over, though its seal is good, and opens no sandbox", async () => {
    const asked: string[] = [];
    const pages = handlerFor({
      signIn: testSignIn,
      sessionSecret: pageSecret,
      sandboxes: {
        idFromName: (name: string) => name,
        get: (name: string) => ({
          approvalPage: async () => {
            asked.push(name);
            return { session: null, firstChangeAt: null, items: [] };
          },
        }),
      } as unknown as DurableObjectNamespace<never>,
    });
    const cookieMade = (at: number) =>
      sessionCookieFor(
        pageSecret,
        {
          sandbox: "sandbox-sealed",
          began: at,
          id: "S".repeat(43),
          subject: "test-person-supervisor",
        },
        at,
      ).split(";")[0] ?? "";
    const visit = (cookie: string) =>
      pages(
        new Request("http://localhost/approve", {
          headers: { host: "localhost", cookie },
        }),
      );
    await visit(cookieMade(Date.now() - 29 * 60 * 1000));
    expect(asked).toEqual(["sandbox-sealed"]);
    const late = await visit(cookieMade(Date.now() - 31 * 60 * 1000));
    expect(late.status).toBe(303);
    expect(asked).toEqual(["sandbox-sealed"]);
  });
});
