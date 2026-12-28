import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import {
  Browser,
  type Workers,
  formValue,
  issuer,
  mcp,
  signIn,
  startWorkers,
  testSecret,
} from "./harness.ts";
import { identityCookieOf, identityFrom, principalsOf } from "./identity.ts";

export const site = "http://localhost:8787";
export const form = "application/x-www-form-urlencoded";
export const sessionSecret = randomBytes(32).toString("base64url");

let started: Workers | null = null;

const current = (): Workers => {
  if (started === null) {
    throw new Error("start the person's Workers first");
  }
  return started;
};

export const startPersonWorkers = async (
  vars: Readonly<Record<string, string>> = {},
) => {
  started = await startWorkers({
    TEST_TOKENS: "",
    SESSION_SECRET: sessionSecret,
    ...vars,
  });
  return started;
};

export interface Proposal {
  readonly id: string;
  readonly status: string;
  readonly approval_url: string;
}

export const call = async (
  token: string,
  name: string,
  args: Record<string, unknown>,
) => {
  const answer = await mcp(current(), token, "tools/call", {
    name,
    arguments: args,
  });
  return (await answer.json()) as {
    readonly result?: {
      readonly structuredContent?: { readonly proposal?: Proposal };
    };
  };
};

export const pathOf = (address: string) =>
  `${new URL(address).pathname}${new URL(address).search}`;

export const agentProposes = async (
  browser: Browser,
  tool = "propose_close",
  args: Record<string, unknown> = { ticket_id: "T-1002" },
) => {
  const agent = await signIn(current(), browser);
  const proposal = (await call(agent.access_token, tool, args)).result
    ?.structuredContent?.proposal;
  expect(proposal?.status).toBe("pending");
  return {
    agent,
    proposal: proposal as Proposal,
    path: pathOf(proposal?.approval_url ?? site),
  };
};

export const start = (browser: Browser, back = "/approve") =>
  browser.fetch(`${site}/sign-in`, {
    method: "POST",
    headers: { origin: site, "content-type": form },
    body: new URLSearchParams({ return: back }).toString(),
  });

export const codeFor = async (browser: Browser, address: string) => {
  const page = await browser.fetch(address);
  const text = await page.text();
  return { page, text, code: formValue(text, "code") };
};

export const back = (
  browser: Browser,
  code: string,
  role = "supervisor",
  origin = issuer,
) =>
  browser.fetch(`${site}/sign-in/back`, {
    method: "POST",
    headers: { origin, "content-type": form },
    body: new URLSearchParams({ code, role }).toString(),
  });

export const personSignsIn = async (
  browser: Browser,
  path = "/approve",
  role = "supervisor",
) => {
  const started = await start(browser, path);
  expect(started.status).toBe(303);
  const person = await codeFor(browser, started.headers.get("location") ?? "");
  const posted = await back(browser, person.code, role);
  return { started, ...person, posted };
};

export const decide = async (
  browser: Browser,
  path: string,
  verdict: "approve" | "reject" = "approve",
) => {
  const page = await (await browser.fetch(`${site}${path}`)).text();
  const part =
    page
      .split("<form")
      .find((piece) => piece.includes(`name="verdict" value="${verdict}"`)) ??
    "";
  return browser.fetch(`${site}${path}`, {
    method: "POST",
    headers: { origin: site, "content-type": form },
    body: new URLSearchParams({
      hash: formValue(part, "hash"),
      verdict,
      token: formValue(part, "token"),
    }).toString(),
  });
};

export const browserIsSignedIn = (browser: Browser) =>
  /(^|; )__Host-countersign=/.test(browser.cookie());

export const principalsOfBrowser = async (browser: Browser) => {
  const identity = await identityFrom(
    testSecret,
    identityCookieOf(
      new Request(site, { headers: { cookie: browser.cookie() } }),
    ),
    Math.floor(Date.now() / 1000),
  );
  expect(identity).not.toBeNull();
  return principalsOf(testSecret, identity ?? { id: "", createdAt: 0 });
};

export const mcpServer = async () =>
  (await current()
    .server.getWorker("countersign-desk-mcp-server")
    .getEnv()) as {
    readonly SANDBOX: DurableObjectNamespace;
    readonly QUOTA: DurableObjectNamespace;
  };

export const sandboxNamed = async (name: string) => {
  const env = await mcpServer();
  return env.SANDBOX.get(env.SANDBOX.idFromName(name)) as unknown as {
    auditLog(): Promise<{
      readonly entries: readonly {
        readonly tool: string;
        readonly principal: string;
        readonly role: string;
      }[];
    }>;
    openedNames(): Promise<string[]>;
  };
};

export const quota = async () => {
  const env = await mcpServer();
  return env.QUOTA.get(env.QUOTA.idFromName("site")) as unknown as {
    report(at: number): Promise<{
      readonly used: Readonly<Record<string, number>>;
      readonly rowsWrittenByQuota: number;
    }>;
    spend(at: number, target: string, units: number): Promise<void>;
  };
};
