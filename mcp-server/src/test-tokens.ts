import { toolScopes } from "@countersign-desk/core";
import type { TokenVerifier, VerifiedToken } from "./caller.ts";

export const testTokenAudience = "http://localhost:8787/mcp";

const allScopes = Object.values(toolScopes);
const inTheYear2100 = 4102444800;

export const testTokens = Object.freeze({
  agent: {
    token: "cd-test-agent-7c1f",
    subject: "test-agent",
    role: "agent",
    scopes: allScopes,
    sandbox: "sandbox-agent",
    audience: testTokenAudience,
    expiresAt: inTheYear2100,
  },
  agentAgain: {
    token: "cd-test-agent-again-4d2b",
    subject: "test-agent",
    role: "agent",
    scopes: allScopes,
    sandbox: "sandbox-agent-again",
    audience: testTokenAudience,
    expiresAt: inTheYear2100,
  },
  otherAgent: {
    token: "cd-test-other-agent-2e9a",
    subject: "test-other-agent",
    role: "agent",
    scopes: allScopes,
    sandbox: "sandbox-other-agent",
    audience: testTokenAudience,
    expiresAt: inTheYear2100,
  },
  supervisor: {
    token: "cd-test-supervisor-91d4",
    subject: "test-supervisor",
    role: "supervisor",
    scopes: allScopes,
    sandbox: "sandbox-supervisor",
    audience: testTokenAudience,
    expiresAt: inTheYear2100,
  },
  admin: {
    token: "cd-test-admin-58b0",
    subject: "test-admin",
    role: "admin",
    scopes: allScopes,
    sandbox: "sandbox-admin",
    audience: testTokenAudience,
    expiresAt: inTheYear2100,
  },
  readOnly: {
    token: "cd-test-read-only-3a6e",
    subject: "test-read-only",
    role: "agent",
    scopes: [toolScopes.read],
    sandbox: "sandbox-read-only",
    audience: testTokenAudience,
    expiresAt: inTheYear2100,
  },
  noScope: {
    token: "cd-test-no-scope-c25d",
    subject: "test-no-scope",
    role: "agent",
    scopes: [],
    sandbox: "sandbox-no-scope",
    audience: testTokenAudience,
    expiresAt: inTheYear2100,
  },
  expired: {
    token: "cd-test-expired-0f83",
    subject: "test-expired",
    role: "agent",
    scopes: allScopes,
    sandbox: "sandbox-expired",
    audience: testTokenAudience,
    expiresAt: 1767225600,
  },
  otherAudience: {
    token: "cd-test-other-audience-6b17",
    subject: "test-other-audience",
    role: "admin",
    scopes: allScopes,
    sandbox: "sandbox-other-audience",
    audience: "https://other.example/mcp",
    expiresAt: inTheYear2100,
  },
} satisfies Readonly<
  Record<string, VerifiedToken & { readonly token: string }>
>);

const digestOf = async (text: string) =>
  new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );

const sameDigest = (a: Uint8Array, b: Uint8Array) => {
  let difference = a.length ^ b.length;
  for (let index = 0; index < a.length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
};

let digests: Promise<{ digest: Uint8Array; claims: VerifiedToken }[]> | null =
  null;

const knownDigests = () =>
  (digests ??= Promise.all(
    Object.values(testTokens).map(async ({ token, ...claims }) => ({
      digest: await digestOf(token),
      claims,
    })),
  ));

export const staticTestTokens: TokenVerifier = async (_resource, token) => {
  const presented = await digestOf(token);
  let found: VerifiedToken | null = null;
  for (const { digest, claims } of await knownDigests()) {
    if (sameDigest(presented, digest)) {
      found = claims;
    }
  }
  return found;
};
