import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Browser,
  type Workers,
  formValue,
  issuer,
  mcp,
  signIn,
  testSecret,
  tokenRequest,
} from "./harness.ts";
import { cookieValue, identityCookie, newIdentity } from "./identity.ts";
import {
  agentProposes,
  back,
  browserIsSignedIn,
  codeFor,
  decide,
  form,
  personSignsIn,
  quota,
  sandboxNamed,
  site,
  start,
  startPersonWorkers,
} from "./person-harness.ts";

let workers: Workers;

beforeAll(async () => {
  workers = await startPersonWorkers();
});

afterAll(async () => {
  await workers.server.close();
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
    for (const purpose of [
      { "sec-purpose": "prefetch" },
      { "sec-purpose": "prefetch;prerender" },
      { purpose: "Prefetch" },
    ]) {
      const answer = await browser.fetch(`${site}${path}`, {
        headers: { "sec-fetch-dest": "document", ...purpose },
      });
      expect(answer.status, JSON.stringify(purpose)).toBe(403);
    }
    expect(await pages()).toBe(before);
    const page = await browser.fetch(`${site}${path}`, {
      headers: { "sec-fetch-dest": "document" },
    });
    expect(page.status).toBe(200);
    expect(await pages()).toBe(before + 1);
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

describe("the endings of one address", () => {
  it("counts each ending of a sign-in and refuses the eleventh from one address", async () => {
    const owner = new Browser(workers);
    await agentProposes(owner, "propose_close", { ticket_id: "T-1022" });
    for (let index = 0; index < 10; index += 1) {
      const elsewhere = new Browser(workers);
      elsewhere.set(
        "__Host-countersign-identity",
        /__Host-countersign-identity=([^;]+)/.exec(owner.cookie())?.[1] ?? "",
      );
      await signIn(workers, elsewhere);
    }
    const grants = [
      ...(await (await owner.fetch(`${issuer}/sign-ins`)).text()).matchAll(
        /name="grant" value="([^"]+)"/g,
      ),
    ].map((match) => match[1] ?? "");
    expect(grants.length).toBe(11);
    const ledger = await quota();
    const endings = async () =>
      (await ledger.report(Date.now())).used["oauth_endings"] ?? 0;
    const before = await endings();
    const answers: number[] = [];
    for (const grant of grants) {
      answers.push(
        (
          await owner.fetch(`${issuer}/sign-ins`, {
            method: "POST",
            headers: { origin: issuer, "content-type": form },
            body: new URLSearchParams({ grant }).toString(),
          })
        ).status,
      );
    }
    expect(answers).toEqual([...Array<number>(10).fill(200), 429]);
    expect(await endings()).toBe(before + 10);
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
