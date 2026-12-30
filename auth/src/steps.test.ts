import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Browser,
  type Workers,
  authorizeUrl,
  callback,
  fetchFrom,
  formValue,
  issuer,
  mcp,
  nextAddress,
  pkce,
  register,
  sandboxResource,
  signIn,
  startWorkers,
  testSecret,
  tokenRequest,
} from "./harness.ts";
import { identityFrom, principalsOf } from "./identity.ts";

interface QuotaStub {
  spend(at: number, target: string, units: number): Promise<void>;
  report(at: number): Promise<{ used: Record<string, number> }>;
  hold(key: string, at: number): Promise<boolean>;
  release(key: string): Promise<void>;
}

let workers: Workers;

beforeAll(async () => {
  workers = await startWorkers();
});

afterAll(async () => {
  await workers.server.close();
});

const quota = async () => {
  const env = (await workers.server
    .getWorker("countersign-desk-mcp-server")
    .getEnv()) as { QUOTA: DurableObjectNamespace };
  return env.QUOTA.get(env.QUOTA.idFromName("site")) as unknown as QuotaStub;
};

const fillTo = async (cap: string, leaving: number, total: number) => {
  const used = (await (await quota()).report(Date.now())).used[cap] ?? 0;
  const spend = total - leaving - used;
  if (spend > 0) {
    await (await quota()).spend(Date.now(), cap, spend);
  }
};

const signedClient = async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const url = `https://signed.example/oauth/${randomUUID()}.json`;
  await workers.fixture.serve(url, {
    status: 200,
    headers: { "cache-control": "no-store" },
    body: JSON.stringify({
      client_id: url,
      client_name: "Signed client",
      redirect_uris: [callback],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "private_key_jwt",
      token_endpoint_auth_signing_alg: "ES256",
      jwks: {
        keys: [
          {
            ...publicKey.export({ format: "jwk" }),
            kid: "k1",
            alg: "ES256",
            use: "sig",
          },
        ],
      },
    }),
  });
  const part = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const assertion = () => {
    const now = Math.floor(Date.now() / 1000);
    const body = `${part({ alg: "ES256", kid: "k1", typ: "JWT" })}.${part({
      iss: url,
      sub: url,
      aud: issuer,
      iat: now,
      exp: now + 300,
      jti: randomUUID(),
    })}`;
    return `${body}.${sign("sha256", Buffer.from(body), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url")}`;
  };
  return { url, assertion };
};

const statusesOf = async (answers: Promise<Response>[]) =>
  (await Promise.all(answers)).map((answer) => answer.status);

describe("every request to the token address is a counted step", () => {
  it("counts a grant type it does not know, signed by a client of its own, so one address writes 20 replay marks and fetches 20 documents at most", async () => {
    const { url, assertion } = await signedClient();
    const address = nextAddress();
    const before = await workers.fixture.kvCounts();
    const fetched = (await workers.fixture.fetchedUrls()).length;
    const statuses: number[] = [];
    for (let index = 0; index < 30; index += 1) {
      statuses.push(
        (
          await tokenRequest(
            workers,
            {
              grant_type: "urn:example:anything",
              client_id: url,
              client_assertion_type:
                "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
              client_assertion: assertion(),
            },
            address,
          )
        ).status,
      );
    }
    const after = await workers.fixture.kvCounts();
    expect(statuses.filter((status) => status === 429).length).toBe(10);
    expect(after.put - before.put).toBeLessThanOrEqual(20);
    expect(
      (await workers.fixture.fetchedUrls()).length - fetched,
    ).toBeLessThanOrEqual(20);
  });

  it("counts a revocation with an empty grant type, 10 a day from one address", async () => {
    const address = nextAddress();
    const statuses: number[] = [];
    for (let index = 0; index < 12; index += 1) {
      statuses.push(
        (
          await tokenRequest(
            workers,
            { grant_type: "", token: `x${String(index)}`, client_id: "x" },
            address,
          )
        ).status,
      );
    }
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it("counts 20 codes or refreshes and 10 revocations a day from one address", async () => {
    const address = nextAddress();
    const tokens: number[] = [];
    for (let index = 0; index < 21; index += 1) {
      tokens.push(
        (
          await tokenRequest(
            workers,
            {
              grant_type: "refresh_token",
              refresh_token: `made:up:${String(index)}`,
              client_id: "x",
            },
            address,
          )
        ).status,
      );
    }
    expect(tokens.slice(0, 20).every((status) => status === 401)).toBe(true);
    expect(tokens[20]).toBe(429);
    const other = nextAddress();
    const revocations: number[] = [];
    for (let index = 0; index < 11; index += 1) {
      revocations.push(
        (
          await tokenRequest(
            workers,
            { token: `made:up:${String(index)}`, client_id: "x" },
            other,
          )
        ).status,
      );
    }
    expect(revocations[10]).toBe(429);
  });

  it("answers a refresh token in use by another request with 503 to try again, never invalid_grant, and lets it through once it is free", async () => {
    const tokens = await signIn(workers);
    const key = createHash("sha256")
      .update(`refresh_token|${tokens.refresh_token}`)
      .digest("hex");
    const stub = await quota();
    expect(await stub.hold(key, Date.now())).toBe(true);
    const refresh = () =>
      tokenRequest(workers, {
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: tokens.clientId,
      });
    const busy = await refresh();
    const text = await busy.text();
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("1");
    expect(text).toContain("temporarily_unavailable");
    await stub.release(key);
    expect((await refresh()).status).toBe(200);
  });

  it("refuses with 503 and writes nothing when the quota object or the hold fails", async () => {
    const tokens = await signIn(workers);
    for (const mode of ["quota-throws", "hold-throws"] as const) {
      await workers.fixture.fail(mode);
      const before = await workers.fixture.kvCounts();
      const refresh = await tokenRequest(workers, {
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: tokens.clientId,
      });
      const registration = await register(workers);
      await workers.fixture.fail("none");
      expect(refresh.status, mode).toBe(503);
      expect(mode === "quota-throws" ? registration.status : 201, mode).toBe(
        mode === "quota-throws" ? 503 : 201,
      );
      const after = await workers.fixture.kvCounts();
      expect(after.put - before.put, mode).toBe(
        mode === "quota-throws" ? 0 : 1,
      );
    }
  });

  it("refuses a body over 16 KiB, declared or sent in parts, before it is counted", async () => {
    const big = `grant_type=refresh_token&refresh_token=${"a".repeat(17 * 1024)}`;
    const declared = await fetchFrom(workers, `${issuer}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: big,
    });
    expect(declared.status).toBe(413);
    const parts = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < 64; index += 1) {
          controller.enqueue(new Uint8Array(1024).fill(97));
        }
        controller.close();
      },
    });
    const send = workers.server.fetch as unknown as (
      url: string,
      init: unknown,
    ) => Promise<Response>;
    const streamed = await send(`${issuer}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: parts,
      duplex: "half",
    });
    expect(streamed.status).toBe(413);
  });
});

describe("the consent form", () => {
  const opened = async () => {
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const answer = await browser.fetch(
      authorizeUrl({ clientId, challenge: pkce().challenge }),
    );
    return { browser, answer, page: await answer.text(), clientId };
  };

  const post = (
    browser: Browser,
    fields: Record<string, string>,
    headers: Record<string, string> = { origin: issuer },
    body?: string,
  ) =>
    browser.fetch(`${issuer}/authorize`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...headers,
      },
      body: body ?? new URLSearchParams(fields).toString(),
    });

  it("sets the identity cookie exactly so, and takes no decision missing or odd, no role named twice, no foreign Origin and no cross-site fetch", async () => {
    const { browser, answer, page } = await opened();
    const cookie = answer.headers
      .getSetCookie()
      .find((line) => line.startsWith("__Host-countersign-identity="));
    expect(cookie).toMatch(
      /^__Host-countersign-identity=[A-Za-z0-9_-]{22}\.[1-9]\d{9}\.[A-Za-z0-9_-]{43}; Max-Age=\d+; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
    );
    const fields = {
      handle: formValue(page, "handle"),
      shown: formValue(page, "shown"),
    };
    for (const decision of [null, "maybe"]) {
      const odd = await post(browser, {
        ...fields,
        ...(decision === null ? {} : { decision }),
      });
      expect(odd.status, String(decision)).toBe(400);
    }
    const twice = await post(
      browser,
      {},
      { origin: issuer },
      `${new URLSearchParams({ ...fields, decision: "approve" }).toString()}&role=agent&role=admin`,
    );
    expect(twice.status).toBe(400);
    const foreign = await post(
      browser,
      { ...fields, decision: "approve" },
      { origin: "https://evil.example", "sec-fetch-site": "same-origin" },
    );
    expect(foreign.status).toBe(403);
    const crossSite = await post(
      browser,
      { ...fields, decision: "approve" },
      { origin: issuer, "sec-fetch-site": "cross-site" },
    );
    expect(crossSite.status).toBe(403);
    const signed = await post(browser, { ...fields, decision: "approve" });
    expect(signed.status).toBe(303);
  });

  it("treats two identity cookies as none, and gives the browser a new identity", async () => {
    const first = await opened();
    const second = await opened();
    const value = (browser: Browser) =>
      /__Host-countersign-identity=([^;]+)/.exec(browser.cookie())?.[1] ?? "";
    const both = new Browser(workers);
    const page = await (
      await both.fetch(
        authorizeUrl({ clientId: first.clientId, challenge: pkce().challenge }),
        {
          headers: {
            cookie: `__Host-countersign-identity=${value(first.browser)}; __Host-countersign-identity=${value(second.browser)}`,
          },
        },
      )
    ).text();
    expect(page).toContain("This browser gets one now.");
  });

  it("answers a prefetch or a prerender of the sign-in address with 403 before it is counted", async () => {
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const url = authorizeUrl({ clientId, challenge: pkce().challenge });
    for (const purpose of [
      { "sec-purpose": "prefetch" },
      { "sec-purpose": "prefetch;prerender" },
      { purpose: "prefetch" },
    ]) {
      for (let index = 0; index < 5; index += 1) {
        const answer = await browser.fetch(url, {
          headers: {
            "sec-fetch-dest": "document",
            "sec-fetch-site": "cross-site",
            ...purpose,
          },
        });
        expect(answer.status, JSON.stringify(purpose)).toBe(403);
      }
    }
    const page = await browser.fetch(url, {
      headers: { "sec-fetch-dest": "document", "sec-fetch-site": "none" },
    });
    expect(page.status).toBe(200);
  });

  it("refuses the older Purpose header in any letter case, and a prefetch that names no destination, before either is counted", async () => {
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const url = authorizeUrl({ clientId, challenge: pkce().challenge });
    for (const purpose of [
      { purpose: "Prefetch" },
      { purpose: "PREFETCH" },
      { purpose: "prefetch" },
      { "sec-purpose": "prefetch" },
    ]) {
      for (let index = 0; index < 4; index += 1) {
        const answer = await browser.fetch(url, { headers: purpose });
        expect(answer.status, JSON.stringify(purpose)).toBe(403);
      }
    }
    const page = await browser.fetch(url);
    expect(page.status).toBe(200);
  });

  it("says, when a request for this browser's agent is in hand, that one is being answered, and signs in once it is free", async () => {
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const page = await (
      await browser.fetch(
        authorizeUrl({ clientId, challenge: pkce().challenge }),
      )
    ).text();
    const cookie =
      /__Host-countersign-identity=([^;]+)/.exec(browser.cookie())?.[1] ?? "";
    const identity = await identityFrom(
      testSecret,
      cookie,
      Math.floor(Date.now() / 1000),
    );
    expect(identity).not.toBeNull();
    const { agent } = await principalsOf(
      testSecret,
      identity ?? { id: "", createdAt: 0 },
    );
    const key = createHash("sha256").update(`agent|${agent}`).digest("hex");
    const stub = await quota();
    expect(await stub.hold(key, Date.now())).toBe(true);
    const answer = () =>
      browser.fetch(`${issuer}/authorize`, {
        method: "POST",
        headers: {
          origin: issuer,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          handle: formValue(page, "handle"),
          shown: formValue(page, "shown"),
          decision: "approve",
        }).toString(),
      });
    const busy = await answer();
    const text = await busy.text();
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("1");
    expect(text).toContain(
      "<h1>Another request for this browser&#39;s agent is being answered</h1>",
    );
    await stub.release(key);
    expect((await answer()).status).toBe(303);
  });

  it("answers a picture, a frame or a script of the sign-in address with 403 before it is counted", async () => {
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const url = authorizeUrl({ clientId, challenge: pkce().challenge });
    for (const destination of ["image", "iframe", "script", "style", "empty"]) {
      for (let index = 0; index < 4; index += 1) {
        const answer = await browser.fetch(url, {
          headers: {
            "sec-fetch-dest": destination,
            "sec-fetch-site": "cross-site",
          },
        });
        expect(answer.status, destination).toBe(403);
      }
    }
    const page = await browser.fetch(url, {
      headers: { "sec-fetch-dest": "document", "sec-fetch-site": "none" },
    });
    expect(page.status).toBe(200);
  });

  it("says plainly that every app of this browser shares the sandbox, what an app that asked to read may do, and its heading once", async () => {
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const page = await (
      await browser.fetch(
        authorizeUrl({
          clientId,
          challenge: pkce().challenge,
          scope: "desk:read",
        }),
      )
    ).text();
    expect(page).toContain(
      "Every other browser gets another one, but every app you sign in from this browser shares this one, each within what it asked for.",
    );
    expect(page).not.toContain("nobody else sees them");
    expect(page).toContain("may call 6 of the 13 tools: read.");
    expect(page).toContain(
      "Go on only if you started this sign-in from that app just now. If somebody sent you this link, refuse.",
    );
    expect(page).toContain(
      "Signing in again from this browser keeps this sandbox until 30 minutes before that end; after that you get a new, empty one.",
    );
    expect(page).toContain("<summary>Sign it in under another role</summary>");
    expect(page).not.toContain("a host the app's makers control");
    const unknown = await (
      await new Browser(workers).fetch(
        authorizeUrl({ clientId: "no-such-app", challenge: pkce().challenge }),
      )
    ).text();
    expect(unknown).toContain("This site does not know this app");
    expect(unknown.split("This site does not know this app").length).toBe(2);
  });
});

describe("the way back to an address off this computer", () => {
  it("shows a page instead of sending a refused link to a registered https address, and still sends it back to this computer", async () => {
    const browser = new Browser(workers);
    const { client_id: hosted } = (await (
      await register(
        workers,
        { redirect_uris: ["https://app.example/callback"] },
        browser.address,
      )
    ).json()) as { client_id: string };
    const away = await browser.fetch(
      authorizeUrl({
        clientId: hosted,
        challenge: pkce().challenge,
        redirectUri: "https://app.example/callback",
        resource: null,
      }),
    );
    expect(away.status).toBe(400);
    expect(away.headers.get("location")).toBeNull();
    const { client_id: local } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const home = await browser.fetch(
      authorizeUrl({
        clientId: local,
        challenge: pkce().challenge,
        method: null,
      }),
    );
    expect(home.status).toBe(303);
    expect(home.headers.get("location")).toMatch(/^http:\/\/localhost:33418\//);
  });
});

describe("mcp-server and a token", () => {
  it("names the sandbox address's metadata in a 403 there, and answers a token too long for a key with a counted 401", async () => {
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const keys = pkce();
    const page = await (
      await browser.fetch(
        authorizeUrl({
          clientId,
          challenge: keys.challenge,
          scope: "desk:read",
        }),
      )
    ).text();
    const posted = await browser.fetch(`${issuer}/authorize`, {
      method: "POST",
      headers: {
        origin: issuer,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        handle: formValue(page, "handle"),
        shown: formValue(page, "shown"),
        decision: "approve",
      }).toString(),
    });
    const code =
      new URL(posted.headers.get("location") ?? "").searchParams.get("code") ??
      "";
    const { access_token: token } = (await (
      await tokenRequest(workers, {
        grant_type: "authorization_code",
        code,
        redirect_uri: callback,
        client_id: clientId,
        code_verifier: keys.verifier,
        resource: sandboxResource,
      })
    ).json()) as { access_token: string };
    const write = await mcp(workers, token, "tools/call", {
      name: "add_internal_note",
      arguments: { ticket_id: "T-1001", body: "x" },
    });
    expect(write.status).toBe(403);
    expect(write.headers.get("www-authenticate")).toContain(
      'resource_metadata="http://localhost:8787/.well-known/oauth-protected-resource/sandbox/mcp"',
    );
    const before = (await (await quota()).report(Date.now())).used["requests"];
    const long = await mcp(workers, `${"a".repeat(500)}:b:c`, "tools/list");
    expect(long.status).toBe(401);
    expect((await (await quota()).report(Date.now())).used["requests"]).toBe(
      (before ?? 0) + 1,
    );
  });

  it("answers a client id too long for a key without an exception", async () => {
    const answer = await new Browser(workers).fetch(
      authorizeUrl({
        clientId: "c".repeat(600),
        challenge: pkce().challenge,
      }),
    );
    expect([400, 503]).toContain(answer.status);
    expect(await answer.text()).toMatch(
      /Nothing was given to the app|Open the page again to see what was done/,
    );
  });
});

describe("the limits themselves", () => {
  it("answers only on its own host name", async () => {
    const answer = (await workers.server
      .getWorker("countersign-desk-auth")
      .fetch("http://elsewhere.example/authorize")) as unknown as Response;
    expect(answer.status).toBe(403);
  });

  it("signs in 3 agents a day from one address, then says so in its own words", async () => {
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const statuses: number[] = [];
    let last = "";
    for (let index = 0; index < 4; index += 1) {
      const page = await (
        await browser.fetch(
          authorizeUrl({ clientId, challenge: pkce().challenge }),
        )
      ).text();
      const answer = await browser.fetch(`${issuer}/authorize`, {
        method: "POST",
        headers: {
          origin: issuer,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          handle: formValue(page, "handle"),
          shown: formValue(page, "shown"),
          decision: "approve",
        }).toString(),
      });
      statuses.push(answer.status);
      last = await answer.text();
    }
    expect(statuses).toEqual([303, 303, 303, 429]);
    expect(last).toContain("One address may sign in 3 agents a day");
  });

  it("tells an address over its minute to wait a minute", async () => {
    const address = nextAddress();
    let last = "";
    await workers.fixture.holdClock(Date.now());
    for (
      let batch = 0;
      batch < 13 && !last.includes("Try again in a minute");
      batch += 1
    ) {
      const answers = await Promise.all(
        Array.from({ length: 50 }, async () => {
          const answer = await fetchFrom(
            workers,
            `${issuer}/authorize?x=${randomUUID()}`,
            { headers: { "cf-connecting-ip": address } },
          );
          return { status: answer.status, text: await answer.text() };
        }),
      );
      for (const answer of answers) {
        if (answer.status === 429) {
          last = answer.text;
        }
      }
    }
    await workers.fixture.holdClock(null);
    expect(last).toContain("Try again in a minute.");
    expect(last).not.toContain("00:00 UTC");
  });

  it("shows 100 sign-in pages a day in all, codes and refreshes 100, revocations 30, each refusal in words true at that moment", async () => {
    await fillTo("oauth_consents", 1, 100);
    const browser = new Browser(workers);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const pages = await statusesOf(
      [0, 1].map(() =>
        new Browser(workers).fetch(
          authorizeUrl({ clientId, challenge: pkce().challenge }),
        ),
      ),
    );
    expect(pages.sort()).toEqual([200, 503]);
    await fillTo("oauth_tokens", 1, 100);
    const tokens = await statusesOf(
      [0, 1].map(() =>
        tokenRequest(workers, {
          grant_type: "refresh_token",
          refresh_token: "made:up:x",
          client_id: "x",
        }),
      ),
    );
    expect(tokens.sort()).toEqual([401, 503]);
    await fillTo("oauth_revocations", 1, 30);
    const revocations = await statusesOf(
      [0, 1].map(() =>
        tokenRequest(workers, { token: "made:up:x", client_id: "x" }),
      ),
    );
    expect(revocations.filter((status) => status === 503)).toHaveLength(1);
    expect(revocations).not.toContain(429);
    await (await quota()).spend(Date.now(), "anonymous_requests", 20_000);
    const closed = await (
      await new Browser(workers).fetch(
        authorizeUrl({ clientId, challenge: pkce().challenge }),
      )
    ).text();
    expect(closed).toContain("Today&#39;s share is used up");
    expect(closed).not.toContain("still works");
  });
  it("holds at most 1,000 keys, refusing the next with an error, and lets a hold go after 30 seconds", async () => {
    const stub = await quota();
    const at = Date.now();
    expect(await stub.hold("expires", at)).toBe(true);
    expect(await stub.hold("expires", at + 29_000)).toBe(false);
    expect(await stub.hold("expires", at + 30_001)).toBe(true);
    const taken = await Promise.all(
      Array.from({ length: 999 }, (_unused, index) =>
        stub.hold(`full-${String(index)}`, at + 30_001),
      ),
    );
    expect(taken.every((held) => held)).toBe(true);
    await expect(stub.hold("one-more", at + 30_001)).rejects.toThrow();
  });
});
