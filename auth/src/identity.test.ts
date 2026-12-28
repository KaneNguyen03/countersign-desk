import { describe, expect, it } from "vitest";
import {
  cookieValue,
  identityCookieOf,
  identityFrom,
  identityLifetimeSeconds,
  newIdentity,
  principalsOf,
} from "./identity.ts";
import { authConfigOf, grantedScopes, servable } from "./config.ts";

const secret = "s".repeat(32);
const now = 1_800_000_000;

describe("an identity", () => {
  it("is checked without a lookup, and a changed letter, another secret or its 24 hours' end refuses it", async () => {
    const identity = newIdentity(now);
    const value = await cookieValue(secret, identity);
    expect(await identityFrom(secret, value, now)).toEqual(identity);
    const changed = `${value.slice(0, 3)}${value[3] === "A" ? "B" : "A"}${value.slice(4)}`;
    expect(await identityFrom(secret, changed, now)).toBeNull();
    expect(await identityFrom("t".repeat(32), value, now)).toBeNull();
    expect(
      await identityFrom(secret, value, now + identityLifetimeSeconds - 1),
    ).toEqual(identity);
    expect(
      await identityFrom(secret, value, now + identityLifetimeSeconds),
    ).toBeNull();
    expect(await identityFrom(secret, value, now - 61)).toBeNull();
    expect(await identityFrom(secret, null, now)).toBeNull();
    expect(await identityFrom(secret, `${value}.x`, now)).toBeNull();
  });

  it("gives one sandbox and two principals that never equal each other and say nothing of each other", async () => {
    const one = await principalsOf(secret, newIdentity(now));
    const again = await principalsOf(secret, newIdentity(now));
    expect(one.agent).toMatch(/^agent-[A-Za-z0-9_-]{43}$/);
    expect(one.person).toMatch(/^person-[A-Za-z0-9_-]{43}$/);
    expect(one.sandbox).toMatch(/^sandbox-[A-Za-z0-9_-]{43}$/);
    expect(one.sandbox.length).toBeLessThanOrEqual(64);
    expect(new Set([one.agent, one.person, one.sandbox]).size).toBe(3);
    const tail = (name: string) => name.slice(name.indexOf("-") + 1);
    expect(
      new Set([tail(one.agent), tail(one.person), tail(one.sandbox)]).size,
    ).toBe(3);
    expect(again.agent).not.toBe(one.agent);
    expect(one.endsAt).toBe(now + identityLifetimeSeconds);
  });

  it("refuses at the source a principal mcp-server would refuse", () => {
    const good = {
      agent: `agent-${"a".repeat(43)}`,
      person: `person-${"b".repeat(43)}`,
      sandbox: `sandbox-${"c".repeat(43)}`,
      endsAt: now,
    };
    expect(servable(good)).toBe(true);
    for (const agent of [
      "agent-",
      `agent-${"a".repeat(42)}\uD800`,
      `agent-${"a".repeat(42)}@`,
      "x".repeat(201),
    ]) {
      expect(servable({ ...good, agent }), agent).toBe(false);
    }
    expect(servable({ ...good, sandbox: `sandbox-${"c".repeat(43)}.` })).toBe(
      false,
    );
  });
});

describe("the configuration", () => {
  const env = {
    OAUTH_KV: {} as KVNamespace,
    AUTH_ISSUER: "https://auth.desk.example",
    MCP_RESOURCE: "https://desk.example/mcp",
    IDENTITY_SECRET: secret,
  };

  it("opens nothing without an issuer, a resource or a secret of 32 characters, or with http off this computer", () => {
    expect(authConfigOf(env)).toEqual({
      issuer: "https://auth.desk.example",
      hostname: "auth.desk.example",
      resources: [
        "https://desk.example/mcp",
        "https://desk.example/sandbox/mcp",
      ],
      site: "https://desk.example",
      secret,
    });
    for (const changed of [
      { AUTH_ISSUER: "" },
      { MCP_RESOURCE: "" },
      { IDENTITY_SECRET: "short" },
      { AUTH_ISSUER: "http://auth.desk.example" },
      { MCP_RESOURCE: "http://desk.example/mcp" },
      { AUTH_ISSUER: "https://auth.desk.example/path" },
      { MCP_RESOURCE: "https://desk.example/mcp#x" },
    ]) {
      expect(
        authConfigOf({ ...env, ...changed }),
        JSON.stringify(changed),
      ).toBeNull();
    }
    expect(
      authConfigOf({
        OAUTH_KV: env.OAUTH_KV,
        AUTH_ISSUER: env.AUTH_ISSUER,
        MCP_RESOURCE: env.MCP_RESOURCE,
      }),
    ).toBeNull();
  });

  it("grants only scopes this server has, and reading when the app asked for none", () => {
    expect(
      grantedScopes(["desk:write", "desk:admin", "offline_access"]),
    ).toEqual(["desk:write"]);
    expect(grantedScopes([])).toEqual(["desk:read"]);
  });
});

describe("the identity cookie's name", () => {
  it("is read only as a browser reads it, so a name that begins with another space is not this cookie", () => {
    const read = (cookie: string) =>
      identityCookieOf({
        headers: { get: () => cookie },
      } as unknown as Request);
    expect(read("__Host-countersign-identity=v")).toBe("v");
    expect(read("a=1; __Host-countersign-identity=v")).toBe("v");
    expect(read("a=1;__Host-countersign-identity=v")).toBe("v");
    for (const space of [
      "\u00a0",
      "\u1680",
      "\u2000",
      "\u2028",
      "\u3000",
      "\ufeff",
    ]) {
      expect(
        read(`${space}__Host-countersign-identity=v`),
        JSON.stringify(space),
      ).toBeNull();
      expect(
        read(`a=1; ${space}__Host-countersign-identity=v`),
        JSON.stringify(space),
      ).toBeNull();
    }
  });
});
