import { describe, expect, it } from "vitest";
import {
  type Caller,
  type Refusal,
  type TokenVerifier,
  anonymous,
  callerOf,
  maxTokenLength,
  notValidHere,
  permissionFor,
} from "./caller.ts";
import {
  staticTestTokens,
  testTokenAudience,
  testTokens,
} from "./test-tokens.ts";

const now = Date.UTC(2026, 11, 26);

const requestWith = (
  headers: Record<string, string>,
  url = "http://localhost/mcp",
) => new Request(url, { method: "POST", headers });

const callerFor = (
  headers: Record<string, string>,
  options: {
    readonly verify?: TokenVerifier | null;
    readonly resource?: string | null;
    readonly at?: number;
    readonly url?: string;
  } = {},
) =>
  callerOf(
    requestWith(headers, options.url),
    options.verify === undefined ? staticTestTokens : options.verify,
    options.resource === undefined ? testTokenAudience : options.resource,
    options.at ?? now,
  );

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe("a request without credentials", () => {
  it("is the anonymous caller", async () => {
    expect(await callerFor({})).toBe(anonymous);
  });
});

describe("a valid bearer token", () => {
  it("gives its subject, role, scopes, sandbox and expiry, and nothing from the request", async () => {
    expect(
      await callerFor(
        { ...bearer(testTokens.admin.token), "x-role": "agent" },
        { url: "http://localhost/mcp?sandbox=test-agent&role=agent" },
      ),
    ).toEqual({
      kind: "signed-in",
      role: "admin",
      subject: "test-admin",
      scopes: testTokens.admin.scopes,
      sandbox: "test-admin",
      expiresAt: testTokens.admin.expiresAt,
    });
  });

  it("is accepted with the scheme in any letter case and more than one space, as RFC 7235 and RFC 6750 allow", async () => {
    for (const header of [
      `bearer ${testTokens.agent.token}`,
      `BEARER ${testTokens.agent.token}`,
      `BeArEr    ${testTokens.agent.token}`,
    ]) {
      expect(await callerFor({ authorization: header })).toMatchObject({
        kind: "signed-in",
        subject: "test-agent",
      });
    }
  });
});

describe("anything else in the Authorization header is refused, never anonymous", () => {
  const cases: readonly [string, string, Partial<Refusal>][] = [
    [
      "two Authorization headers, which arrive joined by a comma",
      `Bearer ${testTokens.agent.token}, Bearer ${testTokens.admin.token}`,
      { status: 400, error: "invalid_request" },
    ],
    ["another scheme", "Basic dXNlcjpwYXNz", { status: 401, error: null }],
    [
      "a tab after the scheme",
      `Bearer\t${testTokens.agent.token}`,
      { status: 401, error: null },
    ],
    ["the scheme alone", "Bearer", { status: 401, error: "invalid_token" }],
    ["an empty token", "Bearer ", { status: 401, error: "invalid_token" }],
    [
      "a token with a space inside",
      "Bearer cd-test agent",
      { status: 401, error: "invalid_token" },
    ],
    [
      "a token with a control character",
      `Bearer cd-test-agent\u0001-7c1f`,
      { status: 401, error: "invalid_token" },
    ],
    [
      "a token longer than 4,096 characters",
      `Bearer ${"a".repeat(maxTokenLength + 1)}`,
      { status: 401, error: "invalid_token" },
    ],
    [
      "an unknown token",
      "Bearer cd-test-nobody-0000",
      { status: 401, error: "invalid_token" },
    ],
    [
      "an expired token",
      `Bearer ${testTokens.expired.token}`,
      { status: 401, error: "invalid_token" },
    ],
    [
      "a token for another audience",
      `Bearer ${testTokens.otherAudience.token}`,
      { status: 401, error: "invalid_token" },
    ],
  ];

  it.each(cases)("%s", async (_label, header, expected) => {
    const refusal = (await callerFor({ authorization: header })) as Refusal;
    expect(refusal).toMatchObject(expected);
    expect(refusal.description).not.toContain("cd-test");
    expect(refusal.description).not.toContain("aaaa");
  });

  it("gives the same answer for an unknown, an expired and another audience's token, so none tells whether a token once existed", async () => {
    const answers = await Promise.all(
      [
        "cd-test-nobody-0000",
        testTokens.expired.token,
        testTokens.otherAudience.token,
      ].map((token) => callerFor(bearer(token))),
    );
    for (const answer of answers) {
      expect(answer).toBe(notValidHere);
    }
  });

  it("refuses a token in the query, alone or with a header", async () => {
    for (const headers of [{}, bearer(testTokens.agent.token)]) {
      expect(
        await callerFor(headers, {
          url: `http://localhost/mcp?access_token=${testTokens.agent.token}`,
        }),
      ).toMatchObject({ status: 400, error: "invalid_request" });
    }
  });

  it("refuses every token when no verifier or no resource is configured", async () => {
    expect(
      await callerFor(bearer(testTokens.agent.token), { verify: null }),
    ).toBe(notValidHere);
    expect(
      await callerFor(bearer(testTokens.agent.token), { resource: null }),
    ).toBe(notValidHere);
  });
});

describe("what a verifier returns", () => {
  const verifierOf =
    (claims: Record<string, unknown>): TokenVerifier =>
    async () => ({
      subject: "someone",
      role: "agent",
      scopes: ["desk:read"],
      sandbox: "somewhere",
      audience: testTokenAudience,
      expiresAt: now / 1000 + 60,
      ...claims,
    });

  it.each([
    ["the anonymous role", { role: "anonymous" }],
    ["a role the table does not know", { role: "root" }],
    ["no subject", { subject: "" }],
    ["a sandbox that is not a plain name", { sandbox: "../other" }],
    ["scopes that are not a list of strings", { scopes: "desk:read" }],
    ["no expiry", { expiresAt: undefined }],
    ["an expiry that is not a number", { expiresAt: "2100-01-01" }],
  ])("is refused when it holds %s", async (_label, claims) => {
    expect(
      await callerFor(bearer("any-token"), { verify: verifierOf(claims) }),
    ).toBe(notValidHere);
  });

  it("is refused from the expiry on: the clock is read once, when the request arrives", async () => {
    const expiresAt = now / 1000 + 60;
    const verify = verifierOf({ expiresAt });
    expect(
      await callerFor(bearer("any-token"), {
        verify,
        at: expiresAt * 1000 - 1,
      }),
    ).toMatchObject({ kind: "signed-in" });
    expect(
      await callerFor(bearer("any-token"), { verify, at: expiresAt * 1000 }),
    ).toBe(notValidHere);
  });
});

describe("the static test tokens", () => {
  it("compare a digest of every known token with no early exit", async () => {
    expect(await staticTestTokens(testTokenAudience, "cd-test-nobody")).toBe(
      null,
    );
    expect(
      await staticTestTokens(testTokenAudience, testTokens.supervisor.token),
    ).toMatchObject({ subject: "test-supervisor", role: "supervisor" });
  });
});

describe("permission to call a tool", () => {
  const agent = {
    kind: "signed-in",
    role: "agent",
    subject: "a",
    scopes: ["desk:read", "desk:write", "desk:propose", "desk:execute"],
    sandbox: "a",
    expiresAt: 0,
  } as const satisfies Caller;

  it("is asked of the table: the role first, then the scope", () => {
    expect(permissionFor(anonymous, "get_ticket")).toBeNull();
    expect(permissionFor(anonymous, "add_internal_note")).toMatchObject({
      status: 401,
      error: null,
      scope: "desk:write",
    });
    expect(permissionFor(agent, "add_internal_note")).toBeNull();
    expect(
      permissionFor({ ...agent, scopes: ["desk:read"] }, "execute_proposal"),
    ).toMatchObject({
      status: 403,
      error: "insufficient_scope",
      scope: "desk:execute",
    });
    expect(permissionFor({ ...agent, scopes: [] }, "get_ticket")).toMatchObject(
      { status: 403, error: "insufficient_scope", scope: "desk:read" },
    );
  });

  it("is not the gate's to give for a name outside the table", () => {
    for (const name of ["Get_Ticket", "constructor", "__proto__", 7, null]) {
      expect(permissionFor(anonymous, name)).toBeNull();
    }
  });
});
