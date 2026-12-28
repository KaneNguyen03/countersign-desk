import { createHash, createHmac, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Browser,
  type Workers,
  formValue,
  issuer,
  mcp,
  signIn,
  startWorkers,
  testSecret,
  tokenRequest,
} from "./harness.ts";
import {
  cookieValue,
  identityCookie,
  identityCookieOf,
  identityFrom,
  newIdentity,
  principalsOf,
} from "./identity.ts";

const site = "http://localhost:8787";
const form = "application/x-www-form-urlencoded";
const sessionSecret = randomBytes(32).toString("base64url");
let workers: Workers;

beforeAll(async () => {
  workers = await startWorkers({
    TEST_TOKENS: "",
    SESSION_SECRET: sessionSecret,
  });
});

afterAll(async () => {
  await workers.server.close();
});

interface Proposal {
  readonly id: string;
  readonly status: string;
  readonly approval_url: string;
}

const call = async (
  token: string,
  name: string,
  args: Record<string, unknown>,
) => {
  const answer = await mcp(workers, token, "tools/call", {
    name,
    arguments: args,
  });
  return (await answer.json()) as {
    readonly result?: {
      readonly structuredContent?: { readonly proposal?: Proposal };
    };
  };
};

const pathOf = (address: string) =>
  `${new URL(address).pathname}${new URL(address).search}`;

const agentProposes = async (
  browser: Browser,
  tool = "propose_close",
  args: Record<string, unknown> = { ticket_id: "T-1002" },
) => {
  const agent = await signIn(workers, browser);
  const proposal = (await call(agent.access_token, tool, args)).result
    ?.structuredContent?.proposal;
  expect(proposal?.status).toBe("pending");
  return {
    agent,
    proposal: proposal as Proposal,
    path: pathOf(proposal?.approval_url ?? site),
  };
};

const start = (browser: Browser, back = "/approve") =>
  browser.fetch(`${site}/sign-in`, {
    method: "POST",
    headers: { origin: site, "content-type": form },
    body: new URLSearchParams({ return: back }).toString(),
  });

const codeFor = async (browser: Browser, address: string) => {
  const page = await browser.fetch(address);
  const text = await page.text();
  return { page, text, code: formValue(text, "code") };
};

const back = (
  browser: Browser,
  code: string,
  role = "supervisor",
  origin = issuer,
) =>
  browser.fetch(`${site}/sign-in/back`, {
    method: "POST",
    headers: { origin, "content-type": form },
    body: new URLSearchParams({ code, role }).toString(),
  });

const personSignsIn = async (
  browser: Browser,
  path = "/approve",
  role = "supervisor",
) => {
  const started = await start(browser, path);
  expect(started.status).toBe(303);
  const person = await codeFor(browser, started.headers.get("location") ?? "");
  const posted = await back(browser, person.code, role);
  return { started, ...person, posted };
};

const decide = async (
  browser: Browser,
  path: string,
  verdict: "approve" | "reject" = "approve",
) => {
  const page = await (await browser.fetch(`${site}${path}`)).text();
  const part =
    page
      .split("<form")
      .find((piece) => piece.includes(`name="verdict" value="${verdict}"`)) ??
    "";
  return browser.fetch(`${site}${path}`, {
    method: "POST",
    headers: { origin: site, "content-type": form },
    body: new URLSearchParams({
      hash: formValue(part, "hash"),
      verdict,
      token: formValue(part, "token"),
    }).toString(),
  });
};

const browserIsSignedIn = (browser: Browser) =>
  /(^|; )__Host-countersign=/.test(browser.cookie());

const principalsOfBrowser = async (browser: Browser) => {
  const identity = await identityFrom(
    testSecret,
    identityCookieOf(
      new Request(site, { headers: { cookie: browser.cookie() } }),
    ),
    Math.floor(Date.now() / 1000),
  );
  expect(identity).not.toBeNull();
  return principalsOf(testSecret, identity ?? { id: "", createdAt: 0 });
};

const mcpServer = async () =>
  (await workers.server.getWorker("countersign-desk-mcp-server").getEnv()) as {
    readonly SANDBOX: DurableObjectNamespace;
    readonly QUOTA: DurableObjectNamespace;
  };

const sandboxNamed = async (name: string) => {
  const env = await mcpServer();
  return env.SANDBOX.get(env.SANDBOX.idFromName(name)) as unknown as {
    auditLog(): Promise<{
      readonly entries: readonly {
        readonly tool: string;
        readonly principal: string;
        readonly role: string;
      }[];
    }>;
    openedNames(): Promise<string[]>;
  };
};

const quota = async () => {
  const env = await mcpServer();
  return env.QUOTA.get(env.QUOTA.idFromName("site")) as unknown as {
    report(at: number): Promise<{
      readonly used: Readonly<Record<string, number>>;
      readonly rowsWrittenByQuota: number;
    }>;
    spend(at: number, target: string, units: number): Promise<void>;
  };
};

describe("a person signs in on the approval page", () => {
  it("signs the person of the browser in, in the sandbox its agent works in, under a principal that is never the agent's", async () => {
    const browser = new Browser(workers);
    const { proposal, path } = await agentProposes(browser);
    const opened = await browser.fetch(`${site}${path}`);
    expect(opened.status).toBe(303);
    const asked = opened.headers.get("location") ?? "";
    expect(asked).toBe(`/sign-in?return=${encodeURIComponent(path)}`);
    const signedIn = await personSignsIn(browser, path);
    expect(signedIn.posted.status).toBe(303);
    expect(signedIn.posted.headers.get("location")).toBe(path);
    const page = await (await browser.fetch(`${site}${path}`)).text();
    expect(page).toContain(
      "Signed in as <strong>the person of this browser</strong>, supervisor",
    );
    expect(page).toContain(`${issuer}/sign-ins`);
    const decided = await decide(browser, path);
    expect(decided.headers.get("location")).toContain("notice=approved");
    const principals = await principalsOfBrowser(browser);
    expect(principals.person).not.toBe(principals.agent);
    const log = await (await sandboxNamed(principals.sandbox)).auditLog();
    expect(
      log.entries
        .filter((entry) => entry.tool === "approval")
        .map((entry) => [entry.principal, entry.role]),
    ).toEqual([[principals.person, "supervisor"]]);
    expect(
      log.entries
        .filter((entry) => entry.tool === "propose_close")
        .map((entry) => entry.principal),
    ).toEqual([principals.agent]);
    expect(proposal.id).toBe("P-1");
  });

  it("shows a person of another browser that the proposal is not in their sandbox, and nothing of what it is", async () => {
    const first = new Browser(workers);
    const { path } = await agentProposes(first, "propose_close", {
      ticket_id: "T-1011",
    });
    const second = new Browser(workers);
    const agent = await signIn(workers, second);
    await call(agent.access_token, "get_ticket", { ticket_id: "T-1003" });
    expect((await personSignsIn(second, path)).posted.status).toBe(303);
    const seen = await second.fetch(`${site}${path}`);
    const text = await seen.text();
    expect(seen.status).toBe(404);
    expect(text).toContain("This address is for another proposal");
    expect(text).toContain("Nothing was signed");
    expect(text).not.toContain('name="verdict"');
    expect(text).not.toContain("T-1011");
    const list = await (await second.fetch(`${site}/approve`)).text();
    expect(list).not.toContain("T-1011");
    const nobody = new Browser(workers);
    const started = await start(nobody, path);
    const { page, text: none } = await codeFor(
      nobody,
      started.headers.get("location") ?? "",
    );
    expect(page.status).toBe(200);
    expect(none).toContain("No agent is signed in from this browser");
    expect(none).not.toContain('name="code"');
  });

  it("says, when the browser's agent has not called a tool yet, that there is nothing to sign, and signs nobody in", async () => {
    const browser = new Browser(workers);
    await signIn(workers, browser);
    const { posted } = await personSignsIn(browser);
    expect(posted.status).toBe(409);
    expect(await posted.text()).toContain("Nothing to sign yet");
    expect(browser.cookie()).not.toMatch(/__Host-countersign=/);
    const principals = await principalsOfBrowser(browser);
    expect(
      (await (await sandboxNamed(principals.sandbox)).auditLog()).entries,
    ).toEqual([]);
  });

  it("uses a sign-in once, within 10 minutes, only in the browser that started it, from the sign-in page alone, and never in an address", async () => {
    const browser = new Browser(workers);
    await agentProposes(browser);
    const started = await start(browser);
    const to = new URL(started.headers.get("location") ?? "");
    expect(`${to.origin}${to.pathname}`).toBe(`${issuer}/person`);
    expect([...to.searchParams.keys()]).toEqual(["code_challenge"]);
    const pending = /__Host-countersign-pending=([^;]+)/.exec(
      browser.cookie(),
    )?.[1];
    const { text, code } = await codeFor(browser, to.href);
    expect(text).toContain(`action="${site}/sign-in/back"`);
    for (const origin of [site, "https://evil.example", "null"]) {
      expect((await back(browser, code, "supervisor", origin)).status).toBe(
        403,
      );
    }
    for (const path of ["/mcp", "/sandbox/mcp"]) {
      expect((await mcp(workers, code, "tools/list", {}, path)).status).toBe(
        401,
      );
    }
    const signedIn = await back(browser, code);
    expect(signedIn.status).toBe(303);
    expect(signedIn.headers.get("location")).toBe("/approve");
    expect(browser.cookie()).not.toContain("__Host-countersign-pending=");
    const elsewhere = new Browser(workers);
    await start(elsewhere);
    expect((await back(elsewhere, code)).status).toBe(400);
    browser.set("__Host-countersign-pending", pending ?? "");
    const again = await back(browser, code);
    expect(again.status).toBe(409);
    expect(await again.text()).toContain("This sign-in was used already");
    const late = await start(browser);
    const { code: lateCode } = await codeFor(
      browser,
      late.headers.get("location") ?? "",
    );
    await workers.fixture.travel(10 * 60 * 1000 + 1000);
    try {
      expect((await back(browser, lateCode)).status).toBe(400);
    } finally {
      await workers.fixture.travel(-(10 * 60 * 1000 + 1000));
    }
  });

  it("signs nobody in as somebody else with a link a stranger prepared, either way", async () => {
    const victim = new Browser(workers);
    const { path } = await agentProposes(victim, "propose_close", {
      ticket_id: "T-1004",
    });
    expect((await personSignsIn(victim, path)).posted.status).toBe(303);
    const own = /__Host-countersign=([^;]+)/.exec(victim.cookie())?.[1] ?? "";
    const stranger = new Browser(workers);
    await agentProposes(stranger, "propose_close", { ticket_id: "T-1005" });
    const prepared = (await start(stranger)).headers.get("location") ?? "";
    const { code: victimsCode } = await codeFor(victim, prepared);
    expect((await back(victim, victimsCode)).status).toBe(400);
    const leaked = await back(stranger, victimsCode);
    expect(leaked.status).toBe(409);
    expect(await leaked.text()).toContain("This sign-in was used already");
    const strangers = await codeFor(stranger, prepared);
    expect((await back(victim, strangers.code)).status).toBe(400);
    expect(/__Host-countersign=([^;]+)/.exec(victim.cookie())?.[1]).toBe(own);
    expect((await victim.fetch(`${site}${path}`)).status).toBe(200);
    expect(
      await (await stranger.fetch(`${site}/approve`)).text(),
    ).not.toContain("Signed in as");
  });

  it("leaves a stranger nothing of a refused code made before the sandbox began, or refused for its role", async () => {
    for (const refusal of ["not started yet", "a role it may not take"]) {
      const victim = new Browser(workers);
      const agent = await signIn(workers, victim);
      if (refusal !== "not started yet") {
        await call(agent.access_token, "get_ticket", { ticket_id: "T-1003" });
      }
      const stranger = new Browser(workers);
      const prepared = (await start(stranger)).headers.get("location") ?? "";
      const { code } = await codeFor(victim, prepared);
      const refused = await back(
        victim,
        code,
        refusal === "not started yet" ? "supervisor" : "agent",
      );
      expect(refused.status, refusal).toBe(400);
      if (refusal === "not started yet") {
        await call(agent.access_token, "get_ticket", { ticket_id: "T-1003" });
      }
      const leaked = await back(stranger, code);
      expect(leaked.status, refusal).toBe(409);
      expect(browserIsSignedIn(stranger), refusal).toBe(false);
    }
  });

  it("keeps the session the browser had when a sign-in fails, also after the person was checked", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1006",
    });
    await start(browser, path);
    const verifier =
      /__Host-countersign-pending=v1\.([^.;]+)/.exec(browser.cookie())?.[1] ??
      "";
    const location = `${issuer}/person?code_challenge=${createHash("sha256").update(verifier).digest("base64url")}`;
    const { code } = await codeFor(browser, location);
    expect((await back(browser, code)).status).toBe(303);
    const session = (
      /__Host-countersign=([^;]+)/.exec(browser.cookie())?.[1] ?? ""
    ).split(".");
    await start(browser, path);
    expect((await back(browser, "not-a-code")).status).toBe(400);
    expect((await browser.fetch(`${site}${path}`)).status).toBe(200);
    const pending = [
      "v1",
      verifier,
      Buffer.from(path).toString("base64url"),
      session[1] ?? "",
      createHash("sha256")
        .update(session[4] ?? "")
        .digest("hex"),
      (Date.now() + 10 * 60 * 1000).toString(36),
    ].join(".");
    browser.set(
      "__Host-countersign-pending",
      `${pending}.${createHmac("sha256", sessionSecret).update(`pending|${pending}`).digest("base64url")}`,
    );
    const used = await back(browser, code);
    expect(used.status).toBe(409);
    expect((await browser.fetch(`${site}${path}`)).status).toBe(200);
  });

  it("takes the role the person chose: a supervisor may not approve an erasure, an admin may", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_erase_customer", {
      ticket_id: "T-1029",
      customer_id: "C-0050",
    });
    await personSignsIn(browser, path, "supervisor");
    const page = await (await browser.fetch(`${site}${path}`)).text();
    expect(page).not.toContain('name="verdict" value="approve"');
    expect((await personSignsIn(browser, path, "admin")).posted.status).toBe(
      303,
    );
    expect((await decide(browser, path)).headers.get("location")).toContain(
      "notice=approved",
    );
    expect((await personSignsIn(browser, path, "agent")).posted.status).toBe(
      400,
    );
  });

  it("says where it is, that only that host can sign, that no password is asked for, what a browser without an agent meets, and what the 24 hours mean", async () => {
    const browser = new Browser(workers);
    const answer = await browser.fetch(`${site}/sign-in`);
    expect(answer.headers.get("content-security-policy")).toContain(
      `form-action 'self' ${issuer};`,
    );
    const words = await answer.text();
    for (const sentence of [
      'You are on <strong class="mono">localhost:8787</strong>.',
      'Only a page on <strong class="mono">localhost:8787</strong> can sign a proposal of Countersign Desk',
      "No password is asked for",
      "If this browser has no agent that has called a tool yet, the next steps say so, and nobody is signed in.",
      "A browser keeps one sandbox for at most 24 hours",
      "A session here lasts 30 minutes",
      "Continue on 127.0.0.1:8788",
    ]) {
      expect(words).toContain(sentence);
    }
    await agentProposes(browser);
    const { text } = await codeFor(
      browser,
      (await start(browser)).headers.get("location") ?? "",
    );
    const principals = await principalsOfBrowser(browser);
    const end = new Date(principals.endsAt * 1000).toISOString();
    for (const sentence of [
      'Only a page on <strong class="mono">localhost:8787</strong> can sign a proposal of this demo',
      "No password is asked for, and no name.",
      "What is kept is a count of the day's sign-ins under a scrambled form of your address",
      `end at ${end.slice(0, 10)} ${end.slice(11, 16)} UTC, 24 hours after this browser got its cookie here; its sandbox is deleted 24 hours after its agent's first call`,
      "This form works once, within 10 minutes",
    ]) {
      expect(text).toContain(sentence);
    }
  });
});

describe("a sign-in to try again", () => {
  const pendingOf = (browser: Browser) =>
    /__Host-countersign-pending=([^;]+)/.exec(browser.cookie())?.[1] ?? null;

  it("keeps the browser's open sign-in through a refusal at the door and a sign-in that could not be checked, so that trying again works", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1014",
    });
    const started = await start(browser, path);
    const { code } = await codeFor(
      browser,
      started.headers.get("location") ?? "",
    );
    const pending = pendingOf(browser);
    for (let index = 0; index < 20; index += 1) {
      await new Browser(workers, browser.address).fetch(
        `${site}/sign-in/back`,
        {
          method: "POST",
          headers: { origin: issuer, "content-type": form },
          body: "code=x&role=supervisor",
        },
      );
    }
    const atTheDoor = await back(browser, code);
    expect(atTheDoor.status).toBe(429);
    expect(pendingOf(browser)).toBe(pending);
    const elsewhere = new Browser(workers);
    elsewhere.set("__Host-countersign-pending", pending ?? "");
    await workers.fixture.fail("hangs");
    try {
      const unchecked = await back(elsewhere, code);
      expect(unchecked.status).toBe(503);
      expect(await unchecked.text()).toContain(
        "the sign-in this browser started still stands",
      );
    } finally {
      await workers.fixture.fail("none");
    }
    expect(pendingOf(elsewhere)).toBe(pending);
    expect((await back(elsewhere, code)).status).toBe(303);
  });

  it("says what is so to a browser with no open sign-in, to a person already signed in, and to the older of two tabs", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1016",
    });
    const older = await codeFor(
      browser,
      (await start(browser, path)).headers.get("location") ?? "",
    );
    const newer = await codeFor(
      browser,
      (await start(browser, path)).headers.get("location") ?? "",
    );
    const refused = await back(browser, older.code);
    expect(refused.status).toBe(400);
    const refusedText = await refused.text();
    expect(refusedText).toContain(
      "The sign-in this browser has open still stands.",
    );
    expect(refusedText).toContain(
      `href="/sign-in?return=${encodeURIComponent(path)}"`,
    );
    const signedIn = await back(browser, newer.code);
    expect(signedIn.status).toBe(303);
    const again = await back(browser, newer.code);
    const againText = await again.text();
    expect(again.status).toBe(400);
    expect(againText).toContain("This browser holds no open sign-in");
    expect(againText).toContain(
      "This signed nobody in; if you were signed in here, you still are.",
    );
    expect(againText).not.toContain("It was not started in this browser");
    expect((await browser.fetch(`${site}${path}`)).status).toBe(200);
  });
});

describe("rules no test held before", () => {
  it("refuses /person with two challenges, and sends its page with Referrer-Policy: strict-origin, so the post back carries the auth origin", async () => {
    const browser = new Browser(workers);
    await agentProposes(browser, "propose_close", { ticket_id: "T-1019" });
    const twice = await browser.fetch(
      `${issuer}/person?code_challenge=${"A".repeat(43)}&code_challenge=${"B".repeat(43)}`,
    );
    expect(twice.status).toBe(400);
    expect(await twice.text()).toContain("This sign-in request cannot be used");
    const once = await browser.fetch(
      `${issuer}/person?code_challenge=${"A".repeat(43)}`,
    );
    expect(once.status).toBe(200);
    expect(once.headers.get("referrer-policy")).toBe("strict-origin");
  });

  it("lets a pending sign-in live 10 minutes on the site's own clock", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1020",
    });
    const started = await start(browser, path);
    const { code } = await codeFor(
      browser,
      started.headers.get("location") ?? "",
    );
    const clock = (await sandboxNamed("clock")) as unknown as {
      holdWorkerClock(at: number | null): Promise<void>;
    };
    await clock.holdWorkerClock(Date.now() + 10 * 60 * 1000 + 1000);
    try {
      const late = await back(browser, code);
      expect(late.status).toBe(400);
      expect(await late.text()).toContain("This browser holds no open sign-in");
    } finally {
      await clock.holdWorkerClock(null);
    }
  });

  it("ends a person's session no later than the browser's 24 hours", async () => {
    const browser = new Browser(workers);
    const ending = Math.floor(Date.now() / 1000) - 24 * 60 * 60 + 25 * 60;
    browser.set(
      identityCookie,
      await cookieValue(testSecret, {
        ...newIdentity(ending),
        createdAt: ending,
      }),
    );
    await workers.fixture.travel(-10 * 60 * 1000);
    let path = "";
    try {
      path = (
        await agentProposes(browser, "propose_close", {
          ticket_id: "T-1021",
        })
      ).path;
    } finally {
      await workers.fixture.travel(10 * 60 * 1000);
    }
    await personSignsIn(browser, path);
    const end = new Date((ending + 24 * 60 * 60) * 1000).toISOString();
    expect(await (await browser.fetch(`${site}${path}`)).text()).toContain(
      `until ${end.slice(0, 10)} ${end.slice(11, 16)} UTC`,
    );
  });
});

describe("what spends a person's pages", () => {
  it("is never a stylesheet, a font or a page asked for as a picture, which is refused before it is counted", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1013",
    });
    await personSignsIn(browser, path);
    const ledger = await quota();
    const pages = async () =>
      (await ledger.report(Date.now())).used["person_requests"] ?? 0;
    const before = await pages();
    for (const asset of [
      "/approve/assets/tokens.css",
      "/approve/assets/approval.css",
      "/approve/assets/fonts/atkinson-hyperlegible-next-latin-wght-normal.woff2",
    ]) {
      expect((await browser.fetch(`${site}${asset}`)).status, asset).toBe(200);
    }
    for (const destination of ["image", "iframe", "script", "empty"]) {
      const answer = await browser.fetch(`${site}${path}`, {
        headers: { "sec-fetch-dest": destination },
      });
      expect(answer.status, destination).toBe(403);
    }
    expect(await pages()).toBe(before);
    const page = await browser.fetch(`${site}${path}`, {
      headers: { "sec-fetch-dest": "document" },
    });
    expect(page.status).toBe(200);
    expect(await pages()).toBe(before + 1);
  });
});

describe("a cookie whose name begins with another space", () => {
  it("is neither the identity nor the session on workerd, sent as the UTF-8 bytes a browser sends", async () => {
    const browser = new Browser(workers);
    await agentProposes(browser, "propose_close", { ticket_id: "T-1012" });
    const identity =
      /__Host-countersign-identity=([^;]+)/.exec(browser.cookie())?.[1] ?? "";
    expect((await personSignsIn(browser)).posted.status).toBe(303);
    const session =
      /__Host-countersign=([^;]+)/.exec(browser.cookie())?.[1] ?? "";
    const noBreakSpaceInUtf8 = "\u00c2\u00a0";
    const stranger = new Browser(workers);
    const person = await stranger.fetch(
      `${issuer}/person?code_challenge=${"A".repeat(43)}`,
      {
        headers: {
          cookie: `${noBreakSpaceInUtf8}__Host-countersign-identity=${identity}`,
        },
      },
    );
    expect(await person.text()).toContain(
      "No agent is signed in from this browser",
    );
    const page = await stranger.fetch(`${site}/approve`, {
      headers: { cookie: `${noBreakSpaceInUtf8}__Host-countersign=${session}` },
    });
    expect(page.status).toBe(303);
    const plain = await stranger.fetch(`${site}/approve`, {
      headers: { cookie: `__Host-countersign=${session}` },
    });
    expect(plain.status).toBe(200);
  });
});

describe("the sign-ins of a browser's agents", () => {
  it("lists them with the app's name as its claim, when and what, and ends one, whose tokens then stop at once", async () => {
    const browser = new Browser(workers);
    const { agent } = await agentProposes(browser);
    const list = await browser.fetch(`${issuer}/sign-ins`);
    const text = await list.text();
    expect(list.status).toBe(200);
    expect(text).toContain(
      "An app that calls itself <strong>Test client</strong>",
    );
    expect(text).toContain("The name is its own claim. Signed in at ");
    expect(text).toContain(" as agent");
    expect(text).toContain("Run a proposal once a person has approved it");
    const grant = formValue(text, "grant");
    for (const origin of [site, "https://evil.example"]) {
      expect(
        (
          await browser.fetch(`${issuer}/sign-ins`, {
            method: "POST",
            headers: { origin, "content-type": form },
            body: new URLSearchParams({ grant }).toString(),
          })
        ).status,
      ).toBe(403);
    }
    const end = () =>
      browser.fetch(`${issuer}/sign-ins`, {
        method: "POST",
        headers: { origin: issuer, "content-type": form },
        body: new URLSearchParams({ grant }).toString(),
      });
    const ended = await end();
    expect(ended.status).toBe(200);
    expect(await ended.text()).toContain(
      "The sign-in was ended, and its tokens were deleted. A request checked where this was done fails from now on.",
    );
    expect((await mcp(workers, agent.access_token, "tools/list")).status).toBe(
      401,
    );
    const after = await (await browser.fetch(`${issuer}/sign-ins`)).text();
    expect(after).toContain("No agent is signed in from this browser now.");
    const again = await end();
    expect(again.status).toBe(404);
    expect(await again.text()).toContain(
      "That sign-in had already ended, so nothing was changed.",
    );
    const stranger = new Browser(workers);
    expect(await (await stranger.fetch(`${issuer}/sign-ins`)).text()).toContain(
      "No agent is signed in from this browser",
    );
  });

  it("ends only a sign-in of this browser's own agent", async () => {
    const owner = new Browser(workers);
    const { agent } = await agentProposes(owner);
    const grant = formValue(
      await (await owner.fetch(`${issuer}/sign-ins`)).text(),
      "grant",
    );
    const other = new Browser(workers);
    await signIn(workers, other);
    const tried = await other.fetch(`${issuer}/sign-ins`, {
      method: "POST",
      headers: { origin: issuer, "content-type": form },
      body: new URLSearchParams({ grant }).toString(),
    });
    expect(tried.status).toBe(404);
    expect((await mcp(workers, agent.access_token, "tools/list")).status).toBe(
      200,
    );
  });
});

describe("ending a sign-in", () => {
  it("shows a notice only for an ending the server made, never one a link names", async () => {
    const browser = new Browser(workers);
    await agentProposes(browser);
    for (const notice of ["ended", "gone"]) {
      const text = await (
        await browser.fetch(`${issuer}/sign-ins?notice=${notice}`)
      ).text();
      expect(text, notice).not.toContain("The sign-in was ended");
      expect(text, notice).not.toContain("had already ended");
    }
  });

  it("is not shut by the app it should end: token posts and lists without an identity spend neither the endings nor the lists", async () => {
    const browser = new Browser(workers);
    const { agent } = await agentProposes(browser);
    for (let index = 0; index < 12; index += 1) {
      await tokenRequest(
        workers,
        { token: "x", client_id: agent.clientId },
        browser.address,
      );
      await new Browser(workers, browser.address).fetch(`${issuer}/sign-ins`);
    }
    const ledger = await quota();
    const before = (await ledger.report(Date.now())).used;
    const list = await browser.fetch(`${issuer}/sign-ins`);
    const grant = formValue(await list.text(), "grant");
    expect(list.status).toBe(200);
    expect(grant).not.toBe("");
    expect((await ledger.report(Date.now())).used["oauth_listings"]).toBe(
      (before["oauth_listings"] ?? 0) + 1,
    );
    const ended = await browser.fetch(`${issuer}/sign-ins`, {
      method: "POST",
      headers: { origin: issuer, "content-type": form },
      body: new URLSearchParams({ grant }).toString(),
    });
    expect(ended.status).toBe(200);
    expect((await mcp(workers, agent.access_token, "tools/list")).status).toBe(
      401,
    );
  });

  it("says the sign-in was ended even when the address has opened its last list", async () => {
    const browser = new Browser(workers);
    const { agent } = await agentProposes(browser);
    let grant = "";
    for (let index = 0; index < 10; index += 1) {
      const list = await browser.fetch(`${issuer}/sign-ins`);
      grant = formValue(await list.text(), "grant") || grant;
    }
    expect((await browser.fetch(`${issuer}/sign-ins`)).status).toBe(429);
    const ended = await browser.fetch(`${issuer}/sign-ins`, {
      method: "POST",
      headers: { origin: issuer, "content-type": form },
      body: new URLSearchParams({ grant }).toString(),
    });
    expect(ended.status).toBe(200);
    expect(await ended.text()).toContain("The sign-in was ended");
    expect((await mcp(workers, agent.access_token, "tools/list")).status).toBe(
      401,
    );
  });
});

describe("work already done is not held back", () => {
  it("answers an ending whose hold is not released, and a sign-in whose old session is not closed, within their own 3 seconds", async () => {
    const browser = new Browser(workers);
    const { agent, path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1018",
    });
    await personSignsIn(browser, path);
    const sandbox = (await sandboxNamed("sandbox-probe")) as unknown as {
      hangClosing(on: boolean): Promise<void>;
      closingCount(): Promise<{ started: number; finished: number }>;
    };
    await sandbox.hangClosing(true);
    try {
      const before = await sandbox.closingCount();
      const again = await personSignsIn(browser, path);
      expect(again.posted.status).toBe(303);
      const after = await sandbox.closingCount();
      expect(after.started).toBe(before.started + 1);
      expect(after.finished).toBe(before.finished);
    } finally {
      await sandbox.hangClosing(false);
    }
    const grant = formValue(
      await (await browser.fetch(`${issuer}/sign-ins`)).text(),
      "grant",
    );
    await workers.fixture.fail("release-hangs");
    try {
      const before = await workers.fixture.releaseCount();
      const ended = await browser.fetch(`${issuer}/sign-ins`, {
        method: "POST",
        headers: { origin: issuer, "content-type": form },
        body: new URLSearchParams({ grant }).toString(),
      });
      expect(ended.status).toBe(200);
      const after = await workers.fixture.releaseCount();
      expect(after.started).toBe(before.started + 1);
      expect(after.finished).toBe(before.finished);
    } finally {
      await workers.fixture.fail("none");
    }
    expect((await mcp(workers, agent.access_token, "tools/list")).status).toBe(
      401,
    );
  });
});

describe("the verifier and the sign-in when the auth Worker does not answer", () => {
  it("answers 503 after its own 3 seconds, for a token and for a sign-in", async () => {
    const browser = new Browser(workers);
    const { agent } = await agentProposes(browser);
    const started = await start(browser);
    const { code } = await codeFor(
      browser,
      started.headers.get("location") ?? "",
    );
    await workers.fixture.fail("hangs");
    try {
      const listed = await mcp(workers, agent.access_token, "tools/list");
      expect(listed.status).toBe(503);
      expect(await listed.text()).toContain(
        "The server could not check the access token just now",
      );
      const posted = await back(browser, code);
      expect(posted.status).toBe(503);
      expect(await posted.text()).toContain("The sign-in could not be checked");
    } finally {
      await workers.fixture.fail("none");
    }
  });
});

describe("what each step of a person's sign-in costs", () => {
  it("counts its KV operations, its rows in both Durable Objects and its requests", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1010",
    });
    const principals = await principalsOfBrowser(browser);
    const sandbox = (await sandboxNamed(principals.sandbox)) as unknown as {
      usage(): Promise<{ readonly rowsWritten: number }>;
    };
    const ledger = await quota();
    const reading = async () => {
      const report = await ledger.report(Date.now());
      return {
        kv: await workers.fixture.kvCounts(),
        requests: report.used["requests"] ?? 0,
        quotaRows: report.rowsWrittenByQuota,
        admissions: (report as unknown as { admissionsReceived: number })
          .admissionsReceived,
        sandboxRows: (await sandbox.usage()).rowsWritten,
      };
    };
    const steps: Record<string, unknown> = {};
    let before = await reading();
    const step = async (name: string, work: () => Promise<Response>) => {
      const answer = await work();
      await answer.arrayBuffer();
      const now = await reading();
      steps[name] = {
        status: answer.status,
        put: now.kv.put - before.kv.put,
        delete: now.kv.delete - before.kv.delete,
        list: now.kv.list - before.kv.list,
        get: now.kv.get - before.kv.get,
        requests: now.requests - before.requests,
        quotaCalls: now.admissions - before.admissions,
        sandboxRows: now.sandboxRows - before.sandboxRows,
      };
      before = now;
      return answer;
    };
    await step("sign-in page", () => browser.fetch(`${site}/sign-in`));
    const started = await step("sign-in started", () => start(browser, path));
    let code = "";
    await step("person page", async () => {
      const answer = await browser.fetch(started.headers.get("location") ?? "");
      code = formValue(await answer.clone().text(), "code");
      return answer;
    });
    await step("sign-in back", () => back(browser, code));
    let part = "";
    await step("proposal page", async () => {
      const answer = await browser.fetch(`${site}${path}`);
      part =
        (await answer.clone().text())
          .split("<form")
          .find((piece) => piece.includes('value="approve"')) ?? "";
      return answer;
    });
    await step("decision", () =>
      browser.fetch(`${site}${path}`, {
        method: "POST",
        headers: { origin: site, "content-type": form },
        body: new URLSearchParams({
          hash: formValue(part, "hash"),
          verdict: "approve",
          token: formValue(part, "token"),
        }).toString(),
      }),
    );
    let grant = "";
    await step("sign-ins list", async () => {
      const answer = await browser.fetch(`${issuer}/sign-ins`);
      grant = formValue(await answer.clone().text(), "grant");
      return answer;
    });
    await step("sign-in ended", () =>
      browser.fetch(`${issuer}/sign-ins`, {
        method: "POST",
        headers: { origin: issuer, "content-type": form },
        body: new URLSearchParams({ grant }).toString(),
      }),
    );
    expect(steps).toEqual({
      "sign-in page": {
        status: 200,
        put: 0,
        delete: 0,
        list: 0,
        get: 0,
        requests: 1,
        quotaCalls: 1,
        sandboxRows: 0,
      },
      "sign-in started": {
        status: 303,
        put: 0,
        delete: 0,
        list: 0,
        get: 0,
        requests: 1,
        quotaCalls: 1,
        sandboxRows: 0,
      },
      "person page": {
        status: 200,
        put: 0,
        delete: 0,
        list: 0,
        get: 0,
        requests: 1,
        quotaCalls: 1,
        sandboxRows: 0,
      },
      "sign-in back": {
        status: 303,
        put: 0,
        delete: 0,
        list: 0,
        get: 0,
        requests: 1,
        quotaCalls: 1,
        sandboxRows: 2,
      },
      "proposal page": {
        status: 200,
        put: 0,
        delete: 0,
        list: 0,
        get: 0,
        requests: 1,
        quotaCalls: 1,
        sandboxRows: 0,
      },
      decision: {
        status: 303,
        put: 0,
        delete: 0,
        list: 0,
        get: 0,
        requests: 2,
        quotaCalls: 2,
        sandboxRows: 2,
      },
      "sign-ins list": {
        status: 200,
        put: 0,
        delete: 0,
        list: 1,
        get: 1,
        requests: 2,
        quotaCalls: 2,
        sandboxRows: 0,
      },
      "sign-in ended": {
        status: 200,
        put: 0,
        delete: 2,
        list: 1,
        get: 1,
        requests: 2,
        quotaCalls: 2,
        sandboxRows: 0,
      },
    });
  });
});

describe("a person's own budget", () => {
  it("stops a person's decisions at 30 a day before a request is counted", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1008",
    });
    await personSignsIn(browser, path);
    const page = await (await browser.fetch(`${site}${path}`)).text();
    const part =
      page.split("<form").find((piece) => piece.includes('value="approve"')) ??
      "";
    const post = () =>
      browser.fetch(`${site}${path}`, {
        method: "POST",
        headers: { origin: site, "content-type": form },
        body: new URLSearchParams({
          hash: formValue(part, "hash"),
          verdict: "approve",
          token: formValue(part, "token"),
        }).toString(),
      });
    for (let index = 0; index < 30; index += 1) {
      expect((await post()).status).toBe(303);
    }
    const ledger = await quota();
    const before = (await ledger.report(Date.now())).used;
    const refused = await post();
    expect(refused.status).toBe(429);
    expect(await refused.text()).toContain(
      "You have sent 30 decision forms today, the most a day.",
    );
    const after = (await ledger.report(Date.now())).used;
    expect([after["requests"], after["rows"]]).toEqual([
      before["requests"],
      before["rows"],
    ]);
  });

  it("lets a person at their limit sign out, and says so, with their own limit named as theirs and a time to come back", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1017",
    });
    await personSignsIn(browser, path);
    const token = formValue(
      await (await browser.fetch(`${site}${path}`)).text(),
      "token",
    );
    let last = await browser.fetch(`${site}${path}`);
    for (let index = 0; index < 300 && last.status === 200; index += 1) {
      last = await browser.fetch(`${site}${path}`);
    }
    expect(last.status).toBe(429);
    const limit = await last.text();
    expect(limit).toContain(
      "You have made 300 requests to this page today, the most a day.",
    );
    expect(limit).toContain("<h1>You have reached today's limit</h1>");
    expect(limit).toContain("Try again after 00:00 UTC.");
    expect(limit).not.toContain("The day's share is used up");
    const out = await browser.fetch(`${site}/sign-out`, {
      method: "POST",
      headers: { origin: site, "content-type": form },
      body: new URLSearchParams({ token }).toString(),
    });
    expect(out.status).toBe(429);
    expect(await out.text()).toContain("You are signed out in this browser.");
    expect(browserIsSignedIn(browser)).toBe(false);
  });

  it("counts a signed-in person under their own principal, so they can still decide when the share without a token is used up", async () => {
    const browser = new Browser(workers);
    const { path } = await agentProposes(browser, "propose_close", {
      ticket_id: "T-1009",
    });
    await personSignsIn(browser, path);
    const ledger = await quota();
    const used = (await ledger.report(Date.now())).used;
    await ledger.spend(
      Date.now(),
      "anonymous_requests",
      20000 - (used["anonymous_requests"] ?? 0),
    );
    const stranger = new Browser(workers);
    expect((await stranger.fetch(`${site}/sign-in`)).status).toBe(503);
    expect((await browser.fetch(`${site}${path}`)).status).toBe(200);
    expect((await decide(browser, path)).headers.get("location")).toContain(
      "notice=approved",
    );
  });
});
