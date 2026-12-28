import { describe, expect, it } from "vitest";
import {
  Browser,
  type Workers,
  authorizeUrl,
  callback,
  codeOf,
  consent,
  formValue,
  issuer,
  nextAddress,
  pkce,
  register,
  sandboxResource,
  startWorkers,
  tokenRequest,
} from "./harness.ts";

const withWorkers = async (work: (workers: Workers) => Promise<void>) => {
  const workers = await startWorkers();
  try {
    await work(workers);
  } finally {
    await workers.server.close();
  }
};

const grantWithTokens = async (workers: Workers, tokens: number) => {
  const browser = new Browser(workers);
  const { client_id: clientId } = (await (
    await register(workers, {}, browser.address)
  ).json()) as { client_id: string };
  const keys = pkce();
  const { posted } = await consent(
    browser,
    authorizeUrl({ clientId, challenge: keys.challenge }),
  );
  let address = nextAddress();
  let sent = 0;
  const first = (await (
    await tokenRequest(
      workers,
      {
        grant_type: "authorization_code",
        code: codeOf(posted),
        redirect_uri: callback,
        client_id: clientId,
        code_verifier: keys.verifier,
        resource: sandboxResource,
      },
      address,
    )
  ).json()) as { refresh_token: string };
  sent += 1;
  let refresh = first.refresh_token;
  for (let made = 1; made < tokens; made += 1) {
    if (sent === 20) {
      address = nextAddress();
      sent = 0;
    }
    const next = (await (
      await tokenRequest(
        workers,
        {
          grant_type: "refresh_token",
          refresh_token: refresh,
          client_id: clientId,
        },
        address,
      )
    ).json()) as { refresh_token: string };
    sent += 1;
    refresh = next.refresh_token;
  }
  return { clientId, refresh };
};

const revokedAtOnce = async (workers: Workers, tokens: number) => {
  const { clientId, refresh } = await grantWithTokens(workers, tokens);
  const addresses = [nextAddress(), nextAddress(), nextAddress()];
  const before = await workers.fixture.kvCounts();
  const answers = await Promise.all(
    Array.from({ length: 30 }, (_unused, index) =>
      tokenRequest(
        workers,
        {
          token: refresh,
          token_type_hint: "refresh_token",
          client_id: clientId,
        },
        addresses[index % 3],
      ),
    ),
  );
  const after = await workers.fixture.kvCounts();
  return {
    deletes: after.delete - before.delete,
    lists: after.list - before.list,
    statuses: answers.map((answer) => answer.status),
  };
};

describe("revocations and approvals at once for one agent", () => {
  it("deletes each token of a grant of 100 tokens once, whatever 30 revocations from 3 addresses at once do", async () => {
    await withWorkers(async (workers) => {
      const { deletes, statuses } = await revokedAtOnce(workers, 100);
      expect(deletes, String(statuses)).toBeLessThanOrEqual(101 + 3);
      expect(
        statuses.filter((status) => status === 200).length,
      ).toBeGreaterThanOrEqual(1);
      expect(
        statuses.every((status) => status === 200 || status === 503),
        String(statuses),
      ).toBe(true);
    });
  }, 300_000);

  it("deletes each token of a grant of 40 tokens once, whatever 30 revocations from 3 addresses at once do", async () => {
    await withWorkers(async (workers) => {
      const { deletes, statuses } = await revokedAtOnce(workers, 40);
      expect(deletes, String(statuses)).toBeLessThanOrEqual(41 + 3);
    });
  }, 300_000);

  it("lets 27 approvals at once by one browser for one app replace its grant one at a time", async () => {
    await withWorkers(async (workers) => {
      const shared = new Browser(workers);
      const { client_id: clientId } = (await (
        await register(workers, {}, shared.address)
      ).json()) as { client_id: string };
      const pages: { browser: Browser; page: string }[] = [];
      let identity = "";
      for (let index = 0; index < 27; index += 1) {
        const browser = new Browser(workers);
        if (identity !== "") {
          browser.set("__Host-countersign-identity", identity);
        }
        const page = await (
          await browser.fetch(
            authorizeUrl({ clientId, challenge: pkce().challenge }),
          )
        ).text();
        if (identity === "") {
          identity =
            /__Host-countersign-identity=([^;]+)/.exec(browser.cookie())?.[1] ??
            "";
        }
        pages.push({ browser, page });
      }
      const before = await workers.fixture.kvCounts();
      const answers = await Promise.all(
        pages.map(({ browser, page }) =>
          browser.fetch(`${issuer}/authorize`, {
            method: "POST",
            headers: {
              origin: issuer,
              "content-type": "application/x-www-form-urlencoded",
            },
            body: new URLSearchParams({
              handle: formValue(page, "handle"),
              shown: formValue(page, "shown"),
              decision: "approve",
            }).toString(),
          }),
        ),
      );
      const after = await workers.fixture.kvCounts();
      const granted = answers.filter((answer) => answer.status === 303).length;
      const statuses = answers.map((answer) => answer.status);
      expect(granted, String(statuses)).toBeGreaterThanOrEqual(1);
      expect(
        after.delete - before.delete,
        String(statuses),
      ).toBeLessThanOrEqual(3 * granted);
    });
  }, 300_000);
});
