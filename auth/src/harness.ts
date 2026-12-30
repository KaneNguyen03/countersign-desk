import { createHash, randomBytes } from "node:crypto";
import { createTestHarness } from "wrangler";
import type { AuthServer, KvCounts, ServedDocument } from "./auth.fixture.ts";

export const issuer = "http://127.0.0.1:8788";
export const resource = "http://localhost:8787/mcp";
export const sandboxResource = "http://localhost:8787/sandbox/mcp";
export const callback = "http://localhost:33418/callback";
export const testSecret = randomBytes(32).toString("base64url");

export interface Fixture {
  kvCounts(): Promise<KvCounts>;
  validationCount(): Promise<number>;
  releaseCount(): Promise<{ started: number; finished: number }>;
  fetchedUrls(): Promise<string[]>;
  serve(url: string, document: ServedDocument | null): Promise<void>;
  travel(ms: number): Promise<void>;
  holdClock(at: number | null): Promise<void>;
  fail(
    mode:
      | "none"
      | "throw"
      | "nonsense"
      | "slow"
      | "hangs"
      | "release-hangs"
      | "quota-throws"
      | "hold-throws",
  ): Promise<void>;
}

export const startWorkers = async (
  vars: Readonly<Record<string, string>> = {},
  main = "mcp-server/src/sandbox.fixture.ts",
) => {
  const server = createTestHarness({
    workers: [
      {
        config: {
          name: "countersign-desk-mcp-server",
          main,
          compatibility_date: "2026-12-17",
          compatibility_flags: ["nodejs_compat"],
          assets: {
            directory: "web/src/styles",
            binding: "ASSETS",
            run_worker_first: true,
          },
          durable_objects: {
            bindings: [
              { name: "SANDBOX", class_name: "ClockedSandbox" },
              { name: "QUOTA", class_name: "Quota" },
            ],
          },
          migrations: [
            { tag: "v1", new_sqlite_classes: ["ClockedSandbox"] },
            { tag: "v2", new_sqlite_classes: ["Quota"] },
          ],
          services: [
            {
              binding: "AUTH",
              service: "countersign-desk-auth",
              entrypoint: "AuthServer",
            },
          ],
          vars: {
            SANDBOX_LIFETIME_SECONDS: 86400,
            SITE_HOSTNAMES: "localhost",
            MCP_RESOURCE: resource,
            AUTHORIZATION_SERVERS: issuer,
            TEST_TOKENS: "enabled",
            ...vars,
          },
        },
      },
      {
        config: {
          name: "countersign-desk-auth",
          main: "auth/src/auth.fixture.ts",
          compatibility_date: "2026-12-17",
          compatibility_flags: ["global_fetch_strictly_public"],
          routes: ["127.0.0.1/*"],
          assets: {
            directory: "web/src/styles",
            binding: "ASSETS",
            run_worker_first: true,
          },
          kv_namespaces: [{ binding: "OAUTH_KV", id: "oauth-kv" }],
          durable_objects: {
            bindings: [
              {
                name: "QUOTA",
                class_name: "Quota",
                script_name: "countersign-desk-mcp-server",
              },
            ],
          },
          vars: {
            AUTH_ISSUER: issuer,
            MCP_RESOURCE: resource,
            IDENTITY_SECRET: testSecret,
          },
        },
      },
    ],
  });
  await server.listen();
  const fixture = (await server
    .getWorker("countersign-desk-auth")
    .getExport()) as unknown as Fixture & AuthServer;
  return { server, fixture };
};

export type Workers = Awaited<ReturnType<typeof startWorkers>>;

export const fetchFrom = async (
  workers: Workers,
  url: string,
  init: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  } = {},
) =>
  (await workers.server.fetch(url, {
    ...init,
    headers: { ...init.headers },
    redirect: "manual",
  })) as unknown as Response;

let addresses = 0;

export const nextAddress = () => {
  addresses += 1;
  return `198.18.${String(Math.floor(addresses / 250))}.${String((addresses % 250) + 1)}`;
};

export const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
};

export class Browser {
  private readonly jar = new Map<string, string>();
  private readonly workers: Workers;
  readonly address: string;

  constructor(workers: Workers, address = nextAddress()) {
    this.workers = workers;
    this.address = address;
  }

  cookie(): string {
    return [...this.jar].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  set(name: string, value: string): void {
    this.jar.set(name, value);
  }

  forget(name: string): void {
    this.jar.delete(name);
  }

  async fetch(
    url: string,
    init: {
      readonly method?: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly body?: string;
    } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "cf-connecting-ip": this.address,
      ...init.headers,
    };
    if (this.jar.size > 0 && headers["cookie"] === undefined) {
      headers["cookie"] = this.cookie();
    }
    const response = (await this.workers.server.fetch(url, {
      ...init,
      headers,
      redirect: "manual",
    })) as unknown as Response;
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      if (/Max-Age=0/i.test(line)) {
        this.jar.delete(name);
      } else {
        this.jar.set(name, value);
      }
    }
    return response;
  }
}

export const formValue = (page: string, field: string) =>
  new RegExp(`name="${field}" value="([^"]*)"`).exec(page)?.[1] ?? "";

export const authorizeUrl = (options: {
  readonly clientId: string;
  readonly challenge: string;
  readonly redirectUri?: string;
  readonly scope?: string;
  readonly resource?: string | null;
  readonly method?: string | null;
  readonly state?: string;
}) => {
  const url = new URL("/authorize", issuer);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri ?? callback);
  if (options.method !== null) {
    url.searchParams.set("code_challenge", options.challenge);
    url.searchParams.set("code_challenge_method", options.method ?? "S256");
  }
  url.searchParams.set("state", options.state ?? "state-1");
  url.searchParams.set(
    "scope",
    options.scope ?? "desk:read desk:write desk:propose desk:execute",
  );
  if (options.resource !== null) {
    url.searchParams.set("resource", options.resource ?? sandboxResource);
  }
  return url.href;
};

export const register = async (
  workers: Workers,
  body: Record<string, unknown> = {},
  address = nextAddress(),
) =>
  fetchFrom(workers, `${issuer}/oauth/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": address,
    },
    body: JSON.stringify({
      client_name: "Test client",
      redirect_uris: [callback],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      ...body,
    }),
  });

export const tokenRequest = (
  workers: Workers,
  fields: Record<string, string>,
  address = nextAddress(),
) =>
  fetchFrom(workers, `${issuer}/oauth/token`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "cf-connecting-ip": address,
    },
    body: new URLSearchParams(fields).toString(),
  });

export const consent = async (
  browser: Browser,
  url: string,
  decision: "approve" | "deny" = "approve",
  extra: Record<string, string> = {},
) => {
  const page = await browser.fetch(url);
  const text = await page.text();
  const posted = await browser.fetch(`${issuer}/authorize`, {
    method: "POST",
    headers: {
      origin: issuer,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      handle: formValue(text, "handle"),
      shown: formValue(text, "shown"),
      decision,
      role: "agent",
      ...extra,
    }).toString(),
  });
  return { page, text, posted };
};

export const codeOf = (posted: Response) =>
  new URL(posted.headers.get("location") ?? "about:blank").searchParams.get(
    "code",
  ) ?? "";

export const mcp = (
  workers: Workers,
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
  path = "/sandbox/mcp",
) =>
  fetchFrom(workers, `http://localhost:8787${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": method,
      ...(method === "tools/call"
        ? { "mcp-name": String(params["name"] ?? "") }
        : {}),
      ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });

export const signIn = async (
  workers: Workers,
  browser: Browser = new Browser(workers),
) => {
  const registered = (await (await register(workers)).json()) as {
    client_id: string;
  };
  const { verifier, challenge } = pkce();
  const { posted } = await consent(
    browser,
    authorizeUrl({ clientId: registered.client_id, challenge }),
  );
  const tokens = (await (
    await tokenRequest(workers, {
      grant_type: "authorization_code",
      code: codeOf(posted),
      redirect_uri: callback,
      client_id: registered.client_id,
      code_verifier: verifier,
      resource: sandboxResource,
    })
  ).json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    scope: string;
  };
  return { clientId: registered.client_id, browser, ...tokens };
};
