import { describe, expect, it } from "vitest";
import {
  bindingVerifier,
  eitherVerifier,
  longestTokenSeconds,
} from "./verifier.ts";

const now = 1_800_000_000_000;
const record = (fields: Record<string, unknown> = {}) => ({
  userId: `agent-${"a".repeat(43)}`,
  props: { role: "agent", sandbox: `sandbox-${"b".repeat(43)}` },
  scope: ["desk:read"],
  audience: "https://desk.example.com/sandbox/mcp",
  expiresAt: now / 1000 + 3600,
  clientId: "client",
  ...fields,
});

const verifierOf = (answer: unknown) =>
  bindingVerifier({ validateToken: async () => answer }, () => now);

describe("the verifier over the binding", () => {
  it("maps the provider's record to the claims callerOf checks, in seconds", async () => {
    expect(await verifierOf(record())("r", "t")).toEqual({
      subject: `agent-${"a".repeat(43)}`,
      role: "agent",
      scopes: ["desk:read"],
      sandbox: `sandbox-${"b".repeat(43)}`,
      audience: "https://desk.example.com/sandbox/mcp",
      expiresAt: now / 1000 + 3600,
    });
    expect(await verifierOf(null)("r", "t")).toBeNull();
  });

  it("throws, for a 503, on an expiry in milliseconds or past the longest sign-in, and on any record that is not a token's", async () => {
    for (const answer of [
      record({ expiresAt: now + 3_600_000 }),
      record({ expiresAt: now / 1000 + longestTokenSeconds + 1 }),
      record({ expiresAt: "soon" }),
      record({ expiresAt: Number.NaN }),
      record({ props: null }),
      "nonsense",
      42,
    ]) {
      await expect(
        verifierOf(answer)("r", "t"),
        JSON.stringify(answer),
      ).rejects.toThrow("not a token's record");
    }
  });

  it("asks the second verifier only when the first knows no such token", async () => {
    const asked: string[] = [];
    const first = async (_resource: string, token: string) => {
      asked.push(`first ${token}`);
      return token === "static" ? record() : null;
    };
    const second = async (_resource: string, token: string) => {
      asked.push(`second ${token}`);
      return null;
    };
    const both = eitherVerifier(first as never, second);
    await both("r", "static");
    await both("r", "other");
    expect(asked).toEqual(["first static", "first other", "second other"]);
  });
});
