import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { identityCookie } from "./identity.ts";
import {
  Browser,
  type Workers,
  authorizeUrl,
  callback,
  codeOf,
  consent,
  fetchFrom,
  formValue,
  issuer,
  nextAddress,
  mcp,
  pkce,
  register,
  resource,
  sandboxResource,
  signIn,
  startWorkers,
  tokenRequest,
} from "./harness.ts";

let workers: Workers;

beforeAll(async () => {
  workers = await startWorkers();
});

afterAll(async () => {
  await workers.server.close();
});

describe("the writes of a sign-in", () => {
  it("counts the KV operations of each step", async () => {
    const steps: Record<string, unknown> = {};
    let before = await workers.fixture.kvCounts();
    const delta = async (name: string) => {
      const now = await workers.fixture.kvCounts();
      steps[name] = {
        put: now.put - before.put,
        delete: now.delete - before.delete,
        list: now.list - before.list,
        get: now.get - before.get,
      };
      before = now;
    };
    const metadata = await workers.server.fetch(
      `${issuer}/.well-known/oauth-authorization-server`,
    );
    expect(metadata.status).toBe(200);
    await delta("metadata");
    const registered = await register(workers);
    expect(registered.status).toBe(201);
    const { client_id: clientId } = (await registered.json()) as {
      client_id: string;
    };
    await delta("registration");
    const browser = new Browser(workers);
    const { verifier, challenge } = pkce();
    const url = authorizeUrl({ clientId, challenge });
    const page = await browser.fetch(url);
    const text = await page.text();
    expect(page.status, text).toBe(200);
    await delta("consent page");
    const posted = await browser.fetch(`${issuer}/authorize`, {
      method: "POST",
      headers: {
        origin: issuer,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        handle: /name="handle" value="([^"]*)"/.exec(text)?.[1] ?? "",
        shown: /name="shown" value="([^"]*)"/.exec(text)?.[1] ?? "",
        decision: "approve",
        role: "agent",
      }).toString(),
    });
    expect(posted.status).toBe(303);
    await delta("consent given");
    const exchanged = await tokenRequest(workers, {
      grant_type: "authorization_code",
      code: codeOf(posted),
      redirect_uri: callback,
      client_id: clientId,
      code_verifier: verifier,
      resource: sandboxResource,
    });
    const tokens = (await exchanged.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(exchanged.status, JSON.stringify(tokens)).toBe(200);
    await delta("code exchanged");
    const listed = await mcp(workers, tokens.access_token, "tools/list");
    expect(listed.status, await listed.clone().text()).toBe(200);
    await delta("token checked");
    const refreshed = await tokenRequest(workers, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: clientId,
    });
    expect(refreshed.status).toBe(200);
    await delta("refresh");
    const revoked = await tokenRequest(workers, {
      token: tokens.refresh_token,
      token_type_hint: "refresh_token",
      client_id: clientId,
    });
    expect(revoked.status).toBe(200);
    await delta("revocation");
    expect(steps).toEqual({
      metadata: { put: 0, delete: 0, list: 0, get: 0 },
      registration: { put: 1, delete: 0, list: 0, get: 0 },
      "consent page": { put: 1, delete: 0, list: 0, get: 2 },
      "consent given": { put: 1, delete: 1, list: 1, get: 2 },
      "code exchanged": { put: 2, delete: 0, list: 0, get: 2 },
      "token checked": { put: 0, delete: 0, list: 0, get: 1 },
      refresh: { put: 2, delete: 0, list: 0, get: 2 },
      revocation: { put: 0, delete: 3, list: 1, get: 2 },
    });
  });
});

const newClient = async (body: Record<string, unknown> = {}) => {
  const answer = await register(workers, body);
  const text = await answer.text();
  return {
    status: answer.status,
    text,
    clientId: (JSON.parse(text) as { client_id?: string }).client_id ?? "",
  };
};

const pageOf = async (url: string, browser = new Browser(workers)) => {
  const answer = await browser.fetch(url);
  return { status: answer.status, text: await answer.text(), answer, browser };
};

describe("the way back", () => {
  it("refuses a return address the client did not register, and never redirects there", async () => {
    const { clientId } = await newClient();
    const { challenge } = pkce();
    for (const redirectUri of [
      "http://localhost:33418/other",
      "http://localhost:33418/Callback",
      "http://user@localhost:33418/callback",
      "http://localhost:33418/callback#x",
      "http://localhost:33418/%2Fcallback",
      "http://localhost:33418/callback/..%2Fother",
      "http://evil.example/callback",
      "javascript:alert(1)",
      "data:text/html,hi",
    ]) {
      const { status, text, answer } = await pageOf(
        authorizeUrl({ clientId, challenge, redirectUri }),
      );
      expect(answer.headers.get("location"), redirectUri).toBeNull();
      expect(status, redirectUri).toBe(400);
      expect(text, redirectUri).toContain("Nothing was given to the app.");
    }
    const twice = new URL(authorizeUrl({ clientId, challenge }));
    twice.searchParams.append("redirect_uri", "http://evil.example/callback");
    const doubled = await pageOf(twice.href);
    expect(doubled.answer.headers.get("location")).toBeNull();
    expect(doubled.status).toBe(400);
  });

  it("accepts another port on this computer, as RFC 8252 asks for a loopback address", async () => {
    const { clientId } = await newClient();
    const { challenge } = pkce();
    const { status, text } = await pageOf(
      authorizeUrl({
        clientId,
        challenge,
        redirectUri: "http://localhost:40000/callback",
      }),
    );
    expect(status).toBe(200);
    expect(text).toContain("localhost");
  });

  it("refuses to register a return address off this computer over http, or with javascript: or data:", async () => {
    for (const redirect of [
      "http://evil.example/callback",
      "javascript:alert(1)",
      "data:text/html,hi",
      "https://evil.example/callback#frag",
    ]) {
      const answer = await newClient({ redirect_uris: [redirect] });
      expect(answer.status, redirect).toBe(400);
    }
  });
});

describe("the exchange", () => {
  const started = async (method: string | null = "S256", scope?: string) => {
    const { clientId } = await newClient();
    const keys = pkce();
    const browser = new Browser(workers);
    const { posted, page } = await consent(
      browser,
      authorizeUrl({
        clientId,
        challenge: keys.challenge,
        method,
        ...(scope === undefined ? {} : { scope }),
      }),
    );
    return { clientId, keys, posted, page, code: codeOf(posted) };
  };

  const exchange = (
    clientId: string,
    code: string,
    verifier: string,
    extra: Record<string, string> = {},
  ) =>
    tokenRequest(workers, {
      grant_type: "authorization_code",
      code,
      redirect_uri: callback,
      client_id: clientId,
      code_verifier: verifier,
      resource: sandboxResource,
      ...extra,
    });

  it("refuses an authorization without PKCE or with plain, before any page", async () => {
    for (const method of [null, "plain"]) {
      const { clientId } = await newClient();
      const { challenge } = pkce();
      const { status, answer } = await pageOf(
        authorizeUrl({ clientId, challenge, method }),
      );
      expect(status, String(method)).toBe(303);
      const back = new URL(answer.headers.get("location") ?? "");
      expect(back.searchParams.get("error"), String(method)).toBe(
        "invalid_request",
      );
      expect(back.searchParams.get("code"), String(method)).toBeNull();
    }
  });

  it("refuses a wrong verifier, another client, another resource, and a code used twice or twice at once", async () => {
    const wrong = await started();
    expect(
      (await exchange(wrong.clientId, wrong.code, pkce().verifier)).status,
    ).toBe(400);
    expect(
      (await exchange(wrong.clientId, wrong.code, wrong.keys.verifier)).status,
    ).toBe(200);
    const other = await started();
    const thief = await newClient();
    expect(
      (await exchange(thief.clientId, other.code, other.keys.verifier)).status,
    ).toBe(400);
    const target = await started();
    const elsewhere = await exchange(
      target.clientId,
      target.code,
      target.keys.verifier,
      { resource: "https://other.example/mcp" },
    );
    expect(elsewhere.status).toBe(400);
    expect(((await elsewhere.json()) as { error: string }).error).toBe(
      "invalid_target",
    );
    const open = await started();
    expect(
      (
        await exchange(open.clientId, open.code, open.keys.verifier, {
          resource,
        })
      ).status,
    ).toBe(400);
    const none = await started();
    const inherited = await tokenRequest(workers, {
      grant_type: "authorization_code",
      code: none.code,
      redirect_uri: callback,
      client_id: none.clientId,
      code_verifier: none.keys.verifier,
    });
    expect(inherited.status).toBe(200);
    const twice = await started();
    const first = await exchange(
      twice.clientId,
      twice.code,
      twice.keys.verifier,
    );
    expect(first.status).toBe(200);
    const token = ((await first.json()) as { access_token: string })
      .access_token;
    expect(
      (await exchange(twice.clientId, twice.code, twice.keys.verifier)).status,
    ).toBe(400);
    expect((await mcp(workers, token, "tools/list")).status).toBe(401);
    const races = await Promise.all([
      started(),
      started(),
      started(),
      started(),
    ]);
    const won = await Promise.all(
      races.map(
        async (race) =>
          (
            await Promise.all(
              Array.from({ length: 8 }, () =>
                exchange(race.clientId, race.code, race.keys.verifier),
              ),
            )
          ).filter((answer) => answer.status === 200).length,
      ),
    );
    expect(won).toEqual([1, 1, 1, 1]);
  });

  it("rotates a refresh token, refuses it after revocation, and never widens the scope", async () => {
    const narrow = await started("S256", "desk:read");
    const tokens = (await (
      await exchange(narrow.clientId, narrow.code, narrow.keys.verifier)
    ).json()) as { access_token: string; refresh_token: string; scope: string };
    expect(tokens.scope).toBe("desk:read");
    const wider = await tokenRequest(workers, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: narrow.clientId,
      scope: "desk:read desk:write",
    });
    expect(wider.status).toBe(200);
    const narrowed = (await wider.json()) as { scope: string };
    expect(narrowed.scope).toBe("desk:read");
    const fresh = await tokenRequest(workers, {
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: narrow.clientId,
    });
    expect(fresh.status).toBe(200);
    const rotated = (await fresh.json()) as { refresh_token: string };
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token);
    const revoked = await tokenRequest(workers, {
      token: rotated.refresh_token,
      token_type_hint: "refresh_token",
      client_id: narrow.clientId,
    });
    expect(revoked.status).toBe(200);
    for (const old of [tokens.refresh_token, rotated.refresh_token]) {
      const again = await tokenRequest(workers, {
        grant_type: "refresh_token",
        refresh_token: old,
        client_id: narrow.clientId,
      });
      expect(again.status).toBe(400);
    }
    expect((await mcp(workers, tokens.access_token, "tools/list")).status).toBe(
      401,
    );
  });
});

describe("the consent page", () => {
  it("cannot be framed, takes no form from another site, another browser or a choice it did not offer, and answers five posts at once only once", async () => {
    const { clientId } = await newClient();
    const { challenge } = pkce();
    const url = authorizeUrl({ clientId, challenge });
    const victim = new Browser(workers);
    const shown = await pageOf(url, victim);
    expect(shown.status).toBe(200);
    expect(shown.answer.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(shown.answer.headers.get("x-frame-options")).toBe("DENY");
    expect(shown.answer.headers.get("referrer-policy")).toBe("same-origin");
    expect(shown.answer.headers.get("content-security-policy")).toContain(
      "form-action 'self' http://localhost:33418",
    );
    expect(shown.text).not.toContain("<script");
    const fields = {
      handle: formValue(shown.text, "handle"),
      shown: formValue(shown.text, "shown"),
      decision: "approve",
      role: "agent",
    };
    const post = (
      browser: Browser,
      body: Record<string, string>,
      origin = issuer,
    ) =>
      browser.fetch(`${issuer}/authorize`, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/x-www-form-urlencoded",
          ...(origin === issuer ? {} : { "sec-fetch-site": "cross-site" }),
        },
        body: new URLSearchParams(body).toString(),
      });
    const foreign = await post(victim, fields, "https://evil.example");
    expect(foreign.status).toBe(403);
    expect(await foreign.text()).toContain("This form was refused");
    const attacker = new Browser(workers);
    const stolen = await post(attacker, fields);
    expect(stolen.status).toBe(409);
    expect(stolen.headers.get("location")).toBeNull();
    for (const extra of [
      { role: "owner" },
      { scope: "desk:admin" },
      { role: "admin", extra: "1" },
    ]) {
      const odd = await post(victim, { ...fields, ...extra });
      expect(odd.status, JSON.stringify(extra)).toBe(400);
      expect(await odd.text()).toContain(
        "held a choice this page did not offer",
      );
    }
    const many = await Promise.all(
      Array.from(
        { length: 5 },
        async () => (await post(victim, fields)).status,
      ),
    );
    expect(
      many.filter((status) => status === 303),
      String(many),
    ).toHaveLength(1);
    expect(many.filter((status) => status === 409)).toHaveLength(4);
    const again = await post(victim, fields);
    expect(again.status).toBe(409);
    expect(await again.text()).toContain("This page was already answered");
  });

  it("gives an attacker's page nothing when a victim finishes it, and the reverse", async () => {
    const { clientId } = await newClient();
    const attacker = new Browser(workers);
    const started = await pageOf(
      authorizeUrl({ clientId, challenge: pkce().challenge }),
      attacker,
    );
    const victim = new Browser(workers);
    await pageOf(`${issuer}/authorize/assets/tokens.css`, victim);
    const finished = await victim.fetch(`${issuer}/authorize`, {
      method: "POST",
      headers: {
        origin: issuer,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        handle: formValue(started.text, "handle"),
        shown: formValue(started.text, "shown"),
        decision: "approve",
        role: "admin",
      }).toString(),
    });
    expect(finished.status).toBe(409);
    const own = await pageOf(
      authorizeUrl({ clientId, challenge: pkce().challenge }),
      victim,
    );
    const hijacked = await attacker.fetch(`${issuer}/authorize`, {
      method: "POST",
      headers: {
        origin: issuer,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        handle: formValue(own.text, "handle"),
        shown: formValue(own.text, "shown"),
        decision: "approve",
        role: "admin",
      }).toString(),
    });
    expect(hijacked.status).toBe(409);
  });

  it("says it expired after ten minutes, and refuses with the client told when the person refuses", async () => {
    const { clientId } = await newClient();
    const browser = new Browser(workers);
    const shown = await pageOf(
      authorizeUrl({ clientId, challenge: pkce().challenge }),
      browser,
    );
    const late = await browser.fetch(`${issuer}/authorize`, {
      method: "POST",
      headers: {
        origin: issuer,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        handle: "made-up",
        shown: String(Number(formValue(shown.text, "shown")) - 601),
        decision: "approve",
        role: "agent",
      }).toString(),
    });
    expect(late.status).toBe(410);
    expect(await late.text()).toContain("This sign-in page has expired");
    const { posted } = await consent(
      new Browser(workers),
      authorizeUrl({ clientId, challenge: pkce().challenge }),
      "deny",
    );
    const back = new URL(posted.headers.get("location") ?? "");
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("iss")).toBe(issuer);
    expect(back.searchParams.get("code")).toBeNull();
  });

  it("keeps one sandbox and one subject for a browser that signs in again, and gives another browser others", async () => {
    const first = await signIn(workers);
    const second = await signIn(workers, first.browser);
    const third = await signIn(workers);
    const subject = (token: string) => token.split(":")[0];
    expect(subject(first.access_token)).toBe(subject(second.access_token));
    expect(subject(first.access_token)).not.toBe(subject(third.access_token));
    expect(subject(first.access_token)).toMatch(/^agent-[A-Za-z0-9_-]{43}$/);
    const noted = await mcp(workers, first.access_token, "tools/call", {
      name: "add_internal_note",
      arguments: { ticket_id: "T-1001", body: "Seen by the first sign-in." },
    });
    expect(noted.status).toBe(200);
    const read = async (token: string) =>
      JSON.stringify(
        await (
          await mcp(workers, token, "tools/call", {
            name: "get_ticket",
            arguments: { ticket_id: "T-1001" },
          })
        ).json(),
      );
    expect(await read(second.access_token)).toContain(
      "Seen by the first sign-in.",
    );
    expect(await read(third.access_token)).not.toContain(
      "Seen by the first sign-in.",
    );
  });
});

describe("the token at mcp-server", () => {
  it("refuses a token for the other address, changed by one character, in the address, or at the approval page", async () => {
    const { access_token: token } = await signIn(workers);
    expect((await mcp(workers, token, "tools/list")).status).toBe(200);
    expect((await mcp(workers, token, "tools/list", {}, "/mcp")).status).toBe(
      401,
    );
    const last = token.at(-1) === "a" ? "b" : "a";
    expect(
      (await mcp(workers, `${token.slice(0, -1)}${last}`, "tools/list")).status,
    ).toBe(401);
    const inAddress = await fetchFrom(
      workers,
      `http://localhost:8787/sandbox/mcp?access_token=${encodeURIComponent(token)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "tools/list",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      },
    );
    expect(inAddress.status).toBe(400);
    const page = await fetchFrom(workers, "http://localhost:8787/approve", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(page.status).toBe(403);
  });

  it("challenges every request without a token at the sandbox address with all four scopes, and serves its metadata and a preflight", async () => {
    const bare = await mcp(workers, null, "tools/list");
    expect(bare.status).toBe(401);
    const challenge = bare.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain(
      'scope="desk:read desk:write desk:propose desk:execute"',
    );
    expect(challenge).toContain(
      'resource_metadata="http://localhost:8787/.well-known/oauth-protected-resource/sandbox/mcp"',
    );
    const described = await fetchFrom(
      workers,
      "http://localhost:8787/.well-known/oauth-protected-resource/sandbox/mcp",
    );
    expect(await described.json()).toEqual({
      resource: sandboxResource,
      authorization_servers: [issuer],
      scopes_supported: [
        "desk:read",
        "desk:write",
        "desk:propose",
        "desk:execute",
      ],
      bearer_methods_supported: ["header"],
      resource_name: "Countersign Desk, your own sandbox",
    });
    for (const path of [
      "/.well-known/oauth-protected-resource/sandbox/mcp",
      "/.well-known/oauth-protected-resource/mcp",
    ]) {
      const preflight = await fetchFrom(
        workers,
        `http://localhost:8787${path}`,
        {
          method: "OPTIONS",
          headers: {
            origin: "http://localhost:3000",
            "access-control-request-method": "GET",
            "access-control-request-headers": "mcp-protocol-version",
          },
        },
      );
      expect(preflight.status, path).toBe(204);
      expect(preflight.headers.get("allow"), path).toBe("GET, HEAD, OPTIONS");
      expect(
        preflight.headers.get("access-control-allow-headers"),
        path,
      ).toContain("MCP-Protocol-Version");
    }
    expect((await mcp(workers, null, "tools/list", {}, "/mcp")).status).toBe(
      200,
    );
    void identityCookie;
    void nextAddress;
  });
});
