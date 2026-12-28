import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  Browser,
  type Workers,
  authorizeUrl,
  callback,
  nextAddress,
  pkce,
  register,
  startWorkers,
} from "./harness.ts";

let workers: Workers;
let documents = 0;

beforeAll(async () => {
  workers = await startWorkers();
});

afterAll(async () => {
  await workers.server.close();
});

const documentOf = (url: string, fields: Record<string, unknown> = {}) =>
  JSON.stringify({
    client_id: url,
    client_name: "Document client",
    redirect_uris: [callback],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    ...fields,
  });

const served = async (
  body: (url: string) => string,
  extra: {
    status?: number;
    headers?: Record<string, string>;
    never?: boolean;
  } = {},
  url = `https://app.example/oauth/${String((documents += 1))}.json`,
) => {
  await workers.fixture.serve(url, {
    status: extra.status ?? 200,
    body: body(url),
    headers: { "cache-control": "no-store", ...extra.headers },
    ...(extra.never === true ? { never: true } : {}),
  });
  return url;
};

const open = async (clientId: string, browser = new Browser(workers)) => {
  const answer = await browser.fetch(
    authorizeUrl({ clientId, challenge: pkce().challenge }),
  );
  return { status: answer.status, text: await answer.text() };
};

const padded = (url: string, size: number) => {
  const bare = documentOf(url, { padding: "" });
  return documentOf(url, { padding: "x".repeat(size - bare.length) });
};

describe("the client's document", () => {
  it("reads a document of 5 KB, seen for the first time, with one write for its page and none for the document, and refuses one byte more", async () => {
    const limit = await served((url) => padded(url, 5 * 1024));
    const over = await served((url) => padded(url, 5 * 1024 + 1));
    const before = await workers.fixture.kvCounts();
    expect((await open(limit)).status).toBe(200);
    expect((await workers.fixture.kvCounts()).put - before.put).toBe(1);
    const refused = await open(over);
    expect(refused.status).toBe(400);
    expect(refused.text).toContain("This app could not be read");
  });

  it("refuses a document that never answers, redirects, names another client, or lives where nothing answers", async () => {
    const silent = await served((url) => documentOf(url), { never: true });
    const moved = await served(() => "", {
      status: 302,
      headers: { location: "https://app.example/elsewhere.json" },
    });
    const someone = await served(() =>
      documentOf("https://other.example/oauth/client.json"),
    );
    for (const clientId of [
      silent,
      moved,
      someone,
      "https://127.0.0.1:8788/oauth/client.json",
      "https://localhost:8787/oauth/client.json",
    ]) {
      const refused = await open(clientId);
      expect(refused.status, clientId).toBe(400);
      expect(refused.text, clientId).toContain("This app could not be read");
    }
  }, 60_000);

  it("fetches a private address here, where only Cloudflare's edge would block it", async () => {
    const privateUrl = await served(
      (url) => documentOf(url),
      {},
      "https://10.0.0.1/oauth/client.json",
    );
    const answer = await open(privateUrl);
    expect(answer.status).toBe(200);
    expect(await workers.fixture.fetchedUrls()).toContain(privateUrl);
  });

  it("shows a name of the client's own as its claim, escaped and with hidden characters marked", async () => {
    for (const [name, shows] of [
      [
        "Countersign Desk",
        "An app that calls itself <strong>Countersign Desk</strong>",
      ],
      [
        "<b>Bold</b> & <script>x</script>",
        "&lt;b&gt;Bold&lt;/b&gt; &amp; &lt;script&gt;",
      ],
      ["\u202Eksed ngisretnuoC", "[U+202E]</span>ksed ngisretnuoC"],
    ] as const) {
      const clientId = await served((url) =>
        documentOf(url, { client_name: name }),
      );
      const answer = await open(clientId);
      expect(answer.status, name.slice(0, 20)).toBe(200);
      expect(answer.text, name.slice(0, 20)).toContain(shows);
      expect(answer.text).not.toContain("<script>x");
    }
    const long = await served((url) =>
      documentOf(url, { client_name: "N".repeat(10_000) }),
    );
    expect((await open(long)).status).toBe(400);
    const registered = (await (
      await register(workers, { client_name: "N".repeat(10_000) })
    ).json()) as { client_id: string };
    const page = await open(registered.client_id);
    expect(page.status).toBe(200);
    expect(page.text).toContain(
      `${"N".repeat(100)}<span class="char-mark">[and 9900 more characters]</span>`,
    );
    expect(page.text).not.toContain("N".repeat(101));
  });

  it("caps one address at 15 sign-in pages a day, whatever documents it names, and writes nothing for an unreadable one", async () => {
    const before = await workers.fixture.kvCounts();
    const fetchedBefore = (await workers.fixture.fetchedUrls()).length;
    const browser = new Browser(workers);
    const statuses: number[] = [];
    for (let index = 0; index < 20; index += 1) {
      statuses.push(
        (await open(`https://flood.example/${String(index)}.json`, browser))
          .status,
      );
    }
    expect(statuses.slice(0, 15).every((status) => status === 400)).toBe(true);
    expect(statuses.slice(15).every((status) => status === 429)).toBe(true);
    const after = await workers.fixture.kvCounts();
    expect(after.put - before.put).toBe(0);
    expect((await workers.fixture.fetchedUrls()).length - fetchedBefore).toBe(
      15,
    );
  });

  it("fetches a readable document twice for each of 15 pages from one address, and no more", async () => {
    const readable = await served((url) => documentOf(url));
    const fetchedBefore = (await workers.fixture.fetchedUrls()).length;
    const browser = new Browser(workers);
    const statuses: number[] = [];
    for (let index = 0; index < 20; index += 1) {
      statuses.push((await open(readable, browser)).status);
    }
    expect(statuses.filter((status) => status === 200)).toHaveLength(15);
    expect(statuses.filter((status) => status === 429)).toHaveLength(5);
    expect((await workers.fixture.fetchedUrls()).length - fetchedBefore).toBe(
      30,
    );
  });
});

describe("registration", () => {
  it("registers 6 a day from one address, 50 a day in all (one was made above), and writes nothing for a refused one", async () => {
    const before = await workers.fixture.kvCounts();
    const one = nextAddress();
    const fromOne: number[] = [];
    for (let index = 0; index < 8; index += 1) {
      fromOne.push((await register(workers, {}, one)).status);
    }
    expect(fromOne).toEqual([201, 201, 201, 201, 201, 201, 429, 429]);
    const fromMany = await Promise.all(
      Array.from({ length: 60 }, () => register(workers)),
    );
    const created = fromMany.filter((answer) => answer.status === 201).length;
    expect(created).toBe(43);
    expect(fromMany.filter((answer) => answer.status === 503).length).toBe(17);
    const after = await workers.fixture.kvCounts();
    expect(after.put - before.put).toBe(49);
  });
});
