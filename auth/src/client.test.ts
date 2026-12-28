import { randomBytes } from "node:crypto";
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
  mcp,
  sandboxResource,
  signIn,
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

const replyBody = "Your credit is on its way to your account.";

const identity = newIdentity(Math.floor(Date.now() / 1000));
const principals = await principalsOf(testSecret, identity);
let workers: Workers;

beforeAll(async () => {
  workers = await startWorkers({
    TEST_TOKENS: "",
    SESSION_SECRET: randomBytes(32).toString("base64url"),
  });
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

const site = "http://localhost:8787";
const form = "application/x-www-form-urlencoded";

const personSignsIn = async (browser: Browser, address: string) => {
  const path = `${new URL(address).pathname}${new URL(address).search}`;
  const opened = await browser.fetch(`${site}${path}`);
  if (opened.status === 200) {
    return path;
  }
  expect(opened.status).toBe(303);
  const back = new URL(opened.headers.get("location") ?? "", site);
  expect(back.pathname).toBe("/sign-in");
  const words = await (await browser.fetch(back.href)).text();
  expect(words).toContain("No password is asked for");
  const started = await browser.fetch(`${site}/sign-in`, {
    method: "POST",
    headers: { origin: site, "content-type": form },
    body: new URLSearchParams({
      return: back.searchParams.get("return") ?? "",
    }).toString(),
  });
  const person = await (
    await browser.fetch(started.headers.get("location") ?? "")
  ).text();
  const signedIn = await browser.fetch(`${site}/sign-in/back`, {
    method: "POST",
    headers: { origin: issuer, "content-type": form },
    body: new URLSearchParams({
      code: formValue(person, "code"),
      role: "supervisor",
    }).toString(),
  });
  expect(signedIn.status).toBe(303);
  expect(signedIn.headers.get("location")).toBe(path);
  return path;
};

const sign = async (browser: Browser, address: string) => {
  const path = await personSignsIn(browser, address);
  const page = await (await browser.fetch(`${site}${path}`)).text();
  const part =
    page
      .split("<form")
      .find((piece) => piece.includes('name="verdict" value="approve"')) ?? "";
  const decided = await browser.fetch(`${site}${path}`, {
    method: "POST",
    headers: { origin: site, "content-type": form },
    body: new URLSearchParams({
      hash: formValue(part, "hash"),
      verdict: "approve",
      token: formValue(part, "token"),
    }).toString(),
  });
  expect(decided.headers.get("location")).toContain("notice=approved");
};

const outboxOf = async (sandbox: string) => {
  const env = (await workers.server
    .getWorker("countersign-desk-mcp-server")
    .getEnv()) as { readonly SANDBOX: DurableObjectNamespace };
  return (
    env.SANDBOX.get(env.SANDBOX.idFromName(sandbox)) as unknown as {
      outbox(): Promise<readonly { readonly body: unknown }[]>;
    }
  ).outbox();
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
      const replied = await client.callTool({
        name: "propose_reply",
        arguments: { ticket_id: credit.ticket_id, body: replyBody },
      });
      const reply = (
        replied.structuredContent as {
          readonly proposal: {
            readonly id: string;
            readonly approval_url: string;
          };
        }
      ).proposal;
      await sign(browser, proposal.approval_url);
      await sign(browser, reply.approval_url);
      for (const id of [proposal.id, reply.id]) {
        const ran = await client.callTool({
          name: "execute_proposal",
          arguments: { proposal_id: id },
        });
        expect(
          (ran.structuredContent as { readonly status: string }).status,
        ).toBe("executed");
      }
      expect(JSON.stringify(await outboxOf(principals.sandbox))).toContain(
        replyBody,
      );
      const stranger = new Browser(workers);
      const agent = await signIn(workers, stranger);
      await mcp(workers, agent.access_token, "tools/call", {
        name: "get_ticket",
        arguments: { ticket_id: credit.ticket_id },
      });
      const second = await personSignsIn(stranger, reply.approval_url);
      const refused = await stranger.fetch(`${site}${second}`);
      const refusedText = await refused.text();
      expect(refused.status).toBe(404);
      expect(refusedText).toContain("This address is for another proposal");
      expect(refusedText).not.toContain(replyBody);
      expect(refusedText).not.toContain('name="verdict"');
      await client.close();
    });
  }
});
