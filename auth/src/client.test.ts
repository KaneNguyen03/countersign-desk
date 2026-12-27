import {
  Client,
  type OAuthClientProvider,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Browser,
  type Workers,
  callback,
  formValue,
  issuer,
  sandboxResource,
  startWorkers,
  testSecret,
} from "./harness.ts";
import {
  cookieValue,
  identityCookie,
  newIdentity,
  principalsOf,
} from "./identity.ts";

const documentUrl = "https://client.example/oauth/client.json";

type Stored = Parameters<OAuthClientProvider["saveTokens"]>[0];
type Info = Parameters<
  NonNullable<OAuthClientProvider["saveClientInformation"]>
>[0];

class TestProvider implements OAuthClientProvider {
  authorization: URL | null = null;
  private info: Info | undefined;
  private stored: Stored | undefined;
  private verifier = "";
  clientMetadataUrl?: string;

  constructor(document: boolean) {
    if (document) {
      this.clientMetadataUrl = documentUrl;
    }
  }

  get redirectUrl() {
    return callback;
  }

  get clientMetadata() {
    return {
      client_name: "Official client",
      redirect_uris: [callback],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  clientInformation() {
    return this.info;
  }

  saveClientInformation(info: Info) {
    this.info = info;
  }

  tokens() {
    return this.stored;
  }

  saveTokens(tokens: Stored) {
    this.stored = tokens;
  }

  redirectToAuthorization(url: URL) {
    this.authorization = url;
  }

  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }

  codeVerifier() {
    return this.verifier;
  }
}

const identity = newIdentity(Math.floor(Date.now() / 1000));
const principals = await principalsOf(testSecret, identity);
let workers: Workers;

beforeAll(async () => {
  workers = await startWorkers(
    { PERSON_SANDBOX: principals.sandbox },
    "mcp-server/src/person.fixture.ts",
  );
  await workers.fixture.serve(documentUrl, {
    status: 200,
    headers: { "cache-control": "no-store" },
    body: JSON.stringify({
      client_id: documentUrl,
      client_name: "Official client",
      redirect_uris: [callback],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
});

afterAll(async () => {
  await workers.server.close();
});

const through = ((input: string | URL | Request, init?: RequestInit) =>
  workers.server.fetch(
    input instanceof Request ? input.url : String(input),
    init as never,
  )) as unknown as typeof fetch;

const connected = async (provider: TestProvider) => {
  const client = new Client(
    { name: "official", version: "2.6.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(sandboxResource), {
      authProvider: provider,
      fetch: through,
    }),
  );
  return client;
};

const signTheCredit = async (address: string) => {
  const person = new Browser(workers);
  const signedIn = await person.fetch("http://localhost:8787/sign-in", {
    method: "POST",
    headers: {
      origin: "http://localhost:8787",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      person: "lead",
      role: "supervisor",
      return: "/approve",
    }).toString(),
  });
  expect(signedIn.status).toBe(303);
  const path = `${new URL(address).pathname}${new URL(address).search}`;
  const page = await (
    await person.fetch(`http://localhost:8787${path}`)
  ).text();
  const form =
    page
      .split("<form")
      .find((part) => part.includes('name="verdict" value="approve"')) ?? "";
  const decided = await person.fetch(`http://localhost:8787${path}`, {
    method: "POST",
    headers: {
      origin: "http://localhost:8787",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      hash: formValue(form, "hash"),
      verdict: "approve",
      token: formValue(form, "token"),
    }).toString(),
  });
  expect(decided.headers.get("location")).toContain("notice=approved");
};

describe("the official client signs in and runs a credit", () => {
  for (const [document, credit] of [
    [
      true,
      {
        ticket_id: "T-1007",
        order_id: "KC-10482",
        basis: "items",
        items: [{ sku: "KC-GR-02", quantity: 1 }],
        amount_cents: 1800,
      },
    ],
    [
      false,
      {
        ticket_id: "T-1015",
        order_id: "KC-10480",
        basis: "items",
        items: [{ sku: "KC-EG-01", quantity: 1 }],
        amount_cents: 1250,
      },
    ],
  ] as const) {
    it(`goes from nothing to a credit run after a signature, with ${document ? "a client ID metadata document" : "dynamic registration"}`, async () => {
      const provider = new TestProvider(document);
      await expect(connected(provider)).rejects.toThrow(UnauthorizedError);
      const authorization = provider.authorization;
      expect(authorization?.origin).toBe(issuer);
      expect(authorization?.searchParams.get("resource")).toBe(sandboxResource);
      expect(authorization?.searchParams.get("code_challenge_method")).toBe(
        "S256",
      );
      expect(authorization?.searchParams.get("scope")).toBe(
        "desk:read desk:write desk:propose desk:execute",
      );
      expect(authorization?.searchParams.get("client_id")).toEqual(
        document ? documentUrl : expect.stringMatching(/^[A-Za-z0-9_-]+$/),
      );
      const browser = new Browser(workers);
      browser.set(identityCookie, await cookieValue(testSecret, identity));
      const page = await browser.fetch(authorization?.href ?? "");
      const text = await page.text();
      expect(page.status, text).toBe(200);
      expect(text).toContain("Official client");
      expect(text).toContain("an app on this computer");
      expect(text).toContain('<strong class="mono">localhost:33418</strong>');
      const posted = await browser.fetch(`${issuer}/authorize`, {
        method: "POST",
        headers: {
          origin: issuer,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          handle: formValue(text, "handle"),
          shown: formValue(text, "shown"),
          decision: "approve",
          role: "agent",
        }).toString(),
      });
      expect(posted.status).toBe(303);
      const back = new URL(posted.headers.get("location") ?? "");
      expect(`${back.origin}${back.pathname}`).toBe(callback);
      expect(back.searchParams.get("iss")).toBe(issuer);
      const transport = new StreamableHTTPClientTransport(
        new URL(sandboxResource),
        { authProvider: provider, fetch: through },
      );
      await transport.finishAuth(back.searchParams);
      const client = await connected(provider);
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toContain(
        "execute_proposal",
      );
      const proposed = await client.callTool({
        name: "propose_credit",
        arguments: credit,
      });
      const proposal = (
        proposed.structuredContent as {
          readonly proposal: {
            readonly id: string;
            readonly approval_url: string;
          };
        }
      ).proposal;
      await signTheCredit(proposal.approval_url);
      const ran = await client.callTool({
        name: "execute_proposal",
        arguments: { proposal_id: proposal.id },
      });
      expect(
        (ran.structuredContent as { readonly status: string }).status,
      ).toBe("executed");
      await client.close();
    });
  }
});
