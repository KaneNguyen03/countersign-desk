import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Browser,
  type Workers,
  authorizeUrl,
  callback,
  codeOf,
  consent,
  fetchFrom,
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
import { cookieValue, identityCookie, newIdentity } from "./identity.ts";

interface QuotaStub {
  spend(at: number, target: string, units: number): Promise<void>;
  report(at: number): Promise<unknown>;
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

const workerClock = async () => {
  const env = (await workers.server
    .getWorker("countersign-desk-mcp-server")
    .getEnv()) as { SANDBOX: DurableObjectNamespace };
  return env.SANDBOX.get(env.SANDBOX.idFromName("clock")) as unknown as {
    holdWorkerClock(at: number | null): Promise<void>;
  };
};

const browserEnding = async (endsAt: number) => {
  const browser = new Browser(workers);
  browser.set(
    identityCookie,
    await cookieValue(testSecret, newIdentity(endsAt - 24 * 60 * 60)),
  );
  return browser;
};

const nowInSeconds = () => Math.floor(Date.now() / 1000);

const holdClocks = async (seconds: number | null) => {
  const at = seconds === null ? null : seconds * 1000;
  await workers.fixture.holdClock(at);
  await (await workerClock()).holdWorkerClock(at);
};

describe("the Worker behind the binding", () => {
  it("answers 503 without a challenge when it throws or answers nonsense, waits for a slow one, and the good token works afterwards", async () => {
    const { access_token: token } = await signIn(workers);
    for (const mode of ["throw", "nonsense"] as const) {
      await workers.fixture.fail(mode);
      const answer = await mcp(workers, token, "tools/list");
      expect(answer.status, mode).toBe(503);
      expect(answer.headers.get("www-authenticate"), mode).toBeNull();
      expect(answer.headers.get("retry-after"), mode).toBe("30");
      const body = (await answer.json()) as { error: { code: number } };
      expect(body.error.code, mode).toBe(-31503);
    }
    await workers.fixture.fail("slow");
    expect((await mcp(workers, token, "tools/list")).status).toBe(200);
    await workers.fixture.fail("none");
    expect((await mcp(workers, token, "tools/list")).status).toBe(200);
  });
});

describe("the end of a sign-in", () => {
  it("ends the grant with the sign-in's 24 hours, refuses a refresh in its last minute, and refuses its last access token a second after it ends", async () => {
    const end = nowInSeconds();
    try {
      await holdClocks(end - 31 * 60);
      const browser = await browserEnding(end);
      const { client_id: clientId } = (await (
        await register(workers, {}, browser.address)
      ).json()) as { client_id: string };
      const keys = pkce();
      const { posted, text } = await consent(
        browser,
        authorizeUrl({ clientId, challenge: keys.challenge }),
      );
      expect(text).toContain("This browser already has one");
      await holdClocks(end - 125);
      const exchanged = await tokenRequest(workers, {
        grant_type: "authorization_code",
        code: codeOf(posted),
        redirect_uri: callback,
        client_id: clientId,
        code_verifier: keys.verifier,
        resource: sandboxResource,
      });
      const tokens = (await exchanged.json()) as {
        access_token: string;
        refresh_token: string;
        expires_in: number;
      };
      expect(tokens.expires_in).toBe(125);
      expect(typeof tokens.refresh_token).toBe("string");
      await holdClocks(end - 59);
      const refreshed = await tokenRequest(workers, {
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: clientId,
      });
      expect(refreshed.status).toBe(400);
      await holdClocks(end - 1);
      expect(
        (await mcp(workers, tokens.access_token, "tools/list")).status,
      ).toBe(200);
      await holdClocks(end + 1);
      const late = await mcp(workers, tokens.access_token, "tools/list");
      expect(late.status).toBe(401);
      expect(late.headers.get("www-authenticate")).toContain(
        'error="invalid_token"',
      );
    } finally {
      await holdClocks(null);
    }
  });

  it("gives a browser whose identity has under 30 minutes left a new identity and a new sandbox", async () => {
    const browser = await browserEnding(nowInSeconds() + 29 * 60);
    const { client_id: clientId } = (await (
      await register(workers, {}, browser.address)
    ).json()) as { client_id: string };
    const { text } = await consent(
      browser,
      authorizeUrl({ clientId, challenge: pkce().challenge }),
    );
    expect(text).toContain("This browser gets one now.");
  });
});

describe("a limit before the binding", () => {
  let tokens: string[] = [];

  beforeAll(async () => {
    tokens = [
      (await signIn(workers)).access_token,
      (await signIn(workers)).access_token,
      (await signIn(workers)).access_token,
    ];
  });

  it("refuses a token from an address over its limit without asking the binding", async () => {
    const token = tokens[0] ?? "";
    const address = nextAddress();
    const bad = () =>
      fetchFrom(workers, "http://localhost:8787/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "tools/list",
          authorization: "Bearer #",
          "cf-connecting-ip": address,
        },
        body: "{}",
      });
    const statuses: number[] = [];
    const clock = await workerClock();
    await clock.holdWorkerClock(Date.now());
    const ledger = await quota();
    let bursting = true;
    const awake = (async () => {
      while (bursting) {
        await ledger.report(Date.now());
        await new Promise((done) => setTimeout(done, 2000));
      }
    })();
    try {
      for (let batch = 0; batch < 30 && !statuses.includes(429); batch += 1) {
        statuses.push(
          ...(await Promise.all(Array.from({ length: 50 }, () => bad()))).map(
            (answer) => answer.status,
          ),
        );
      }
      expect(statuses).toContain(429);
      expect(
        statuses.filter((status) => status === 401).length,
      ).toBeLessThanOrEqual(600);
      const before = await workers.fixture.validationCount();
      const held = await fetchFrom(
        workers,
        "http://localhost:8787/sandbox/mcp",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "mcp-protocol-version": "2026-07-28",
            "mcp-method": "tools/list",
            authorization: `Bearer ${token}`,
            "cf-connecting-ip": address,
          },
          body: "{}",
        },
      );
      expect(held.status).toBe(429);
      expect(await workers.fixture.validationCount()).toBe(before);
    } finally {
      bursting = false;
      await awake;
      await clock.holdWorkerClock(null);
    }
  });

  it("still answers an expired token and a first sign-in with 401 while the share without a token is closed", async () => {
    const token = tokens[1] ?? "";
    await (await quota()).spend(Date.now(), "anonymous_requests", 20_000);
    expect((await mcp(workers, null, "tools/list", {}, "/mcp")).status).toBe(
      503,
    );
    const first = await mcp(workers, null, "tools/list");
    expect(first.status).toBe(401);
    expect(first.headers.get("www-authenticate")).toContain(
      'scope="desk:read desk:write desk:propose desk:execute"',
    );
    const stale = await mcp(workers, `${token.slice(0, -1)}#`, "tools/list");
    expect(stale.status).toBe(401);
    const expired = await mcp(workers, "agent-x:y:z", "tools/list");
    expect(expired.status).toBe(401);
    expect(expired.headers.get("www-authenticate")).toContain(
      'error="invalid_token"',
    );
    expect((await mcp(workers, token, "tools/list")).status).toBe(200);
  });

  it("refuses every token before the binding once the site's share of requests is closed", async () => {
    const token = tokens[2] ?? "";
    await (await quota()).spend(Date.now(), "requests", 30_000);
    expect((await mcp(workers, token, "tools/list")).status).toBe(503);
    const before = await workers.fixture.validationCount();
    expect((await mcp(workers, token, "tools/list")).status).toBe(503);
    expect(await workers.fixture.validationCount()).toBe(before);
    void issuer;
    void callback;
  });
});
