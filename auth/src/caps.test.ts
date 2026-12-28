import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Browser,
  type Workers,
  authorizeUrl,
  formValue,
  issuer,
  pkce,
  register,
  startWorkers,
} from "./harness.ts";

let workers: Workers;

beforeAll(async () => {
  workers = await startWorkers();
});

afterAll(async () => {
  await workers.server.close();
});

const opened = async () => {
  const browser = new Browser(workers);
  const { client_id: clientId } = (await (
    await register(workers, {}, browser.address)
  ).json()) as { client_id: string };
  const page = await (
    await browser.fetch(authorizeUrl({ clientId, challenge: pkce().challenge }))
  ).text();
  return { browser, page };
};

const approve = async ({
  browser,
  page,
}: Awaited<ReturnType<typeof opened>>) => {
  const answer = await browser.fetch(`${issuer}/authorize`, {
    method: "POST",
    headers: {
      origin: issuer,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      handle: formValue(page, "handle"),
      shown: formValue(page, "shown"),
      decision: "approve",
      role: "agent",
    }).toString(),
  });
  return { status: answer.status, text: await answer.text() };
};

describe("the cap of 30 grants a day", () => {
  it("gives exactly 30 of 35 approvals sent at once, refuses the others with the page that says so, and writes nothing for them", async () => {
    const pages = [];
    for (let index = 0; index < 35; index += 1) {
      pages.push(await opened());
    }
    const before = await workers.fixture.kvCounts();
    const answers = await Promise.all(pages.map((page) => approve(page)));
    const after = await workers.fixture.kvCounts();
    expect(answers.filter((answer) => answer.status === 303)).toHaveLength(30);
    const refused = answers.filter((answer) => answer.status === 503);
    expect(refused).toHaveLength(5);
    for (const answer of refused) {
      expect(answer.text).toContain("Today&#39;s sign-ins are used up");
    }
    expect(after.put - before.put).toBe(30);
    expect(after.delete - before.delete).toBe(30);
    const late = await opened();
    const thirtyFirst = await approve(late);
    expect(thirtyFirst.status).toBe(503);
    expect(thirtyFirst.text).toContain(
      "Countersign Desk signs in at most 30 agents a day",
    );
    expect((await workers.fixture.kvCounts()).put - after.put).toBe(2);
  });
});
