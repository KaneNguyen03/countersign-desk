import { createHash } from "node:crypto";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localHostnames } from "./mcp.ts";
import type { ClockedSandbox } from "./sandbox.fixture.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";

const seed = 20261228;
const count = 200;

const start = async () => {
  const server = createTestHarness({
    workers: [
      {
        config: {
          name: "mutate",
          main: "mcp-server/src/sandbox.fixture.ts",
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
          vars: {
            SANDBOX_LIFETIME_SECONDS: 86400,
            SITE_HOSTNAMES: localHostnames.join(","),
            MCP_RESOURCE: testTokenAudience,
            AUTHORIZATION_SERVERS: "",
            TEST_TOKENS: "enabled",
          },
        },
      },
    ],
  });
  const base = new URL((await server.listen()).url);
  const env = await server.getWorker<Env>().getEnv();
  return { server, base, env };
};

interface Recorded {
  readonly headers: Readonly<Record<string, string>>;
  readonly message: unknown;
}

let main: Awaited<ReturnType<typeof start>>;
const recorded: Recorded[] = [];

const headersOf = (init?: RequestInit) =>
  Object.fromEntries(new Headers(init?.headers).entries());

beforeAll(async () => {
  main = await start();
  const recording = async (
    input: Request | string | URL,
    init?: RequestInit,
  ) => {
    if (typeof init?.body === "string") {
      recorded.push({
        headers: headersOf(init),
        message: JSON.parse(init.body),
      });
    }
    return fetch(input, init);
  };
  const client = new Client(
    { name: "recorded", version: "1.0.0" },
    { versionNegotiation: { mode: "auto" } },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", main.base), {
      fetch: recording,
      requestInit: {
        headers: { authorization: `Bearer ${testTokens.agent.token}` },
      },
    }),
  );
  await client.listTools();
  await client.callTool({
    name: "get_ticket",
    arguments: { ticket_id: "T-1002" },
  });
  await client.callTool({
    name: "add_internal_note",
    arguments: { ticket_id: "T-1002", body: "Recorded before the mutations." },
  });
  await client.callTool({
    name: "propose_close",
    arguments: { ticket_id: "T-1002" },
  });
  await client.close();
});

afterAll(async () => {
  await main.server.close();
});

const random = (state: { value: number }) => () => {
  state.value = (state.value + 0x6d2b79f5) | 0;
  let mixed = Math.imul(state.value ^ (state.value >>> 15), 1 | state.value);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
};

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const paths = (
  value: Json,
  at: readonly (string | number)[] = [],
): (string | number)[][] =>
  typeof value === "object" && value !== null
    ? [
        [...at],
        ...(Array.isArray(value)
          ? value.flatMap((item, index) => paths(item, [...at, index]))
          : Object.entries(value).flatMap(([key, item]) =>
              paths(item, [...at, key]),
            )),
      ]
    : [[...at]];

const getAt = (value: Json, path: readonly (string | number)[]): Json =>
  path.reduce<Json>(
    (current, key) =>
      current !== null && typeof current === "object"
        ? ((current as Record<string, Json>)[key as string] ?? null)
        : null,
    value,
  );

const setAt = (
  value: Json,
  path: readonly (string | number)[],
  next: Json | undefined,
): Json => {
  if (path.length === 0) {
    return next ?? null;
  }
  const [head, ...rest] = path;
  const copy: Json = Array.isArray(value)
    ? [...value]
    : typeof value === "object" && value !== null
      ? { ...value }
      : {};
  const container = copy as Record<string | number, Json>;
  if (rest.length === 0 && next === undefined) {
    return Array.isArray(copy)
      ? copy.filter((_item, index) => index !== head)
      : Object.fromEntries(
          Object.entries(container).filter(([name]) => name !== head),
        );
  }
  container[head as string] = setAt(
    container[head as string] ?? null,
    rest,
    next,
  );
  return copy;
};

const deep = (depth: number): Json => {
  let value: Json = "bottom";
  for (let level = 0; level < depth; level += 1) {
    value = level % 2 === 0 ? [value] : { inner: value };
  }
  return value;
};

const operators = [
  "wrong type",
  "missing",
  "doubled",
  "letter case",
  "deep",
  "huge number",
  "nul",
  "lone surrogate",
  "long string",
  "batch",
  "ids alike",
  "in pieces",
] as const;

type Operator = (typeof operators)[number];

interface Case {
  readonly index: number;
  readonly from: number;
  readonly operator: Operator;
  readonly path: string;
  readonly body: string;
  readonly pieces: readonly number[];
}

const text = (value: Json) => JSON.stringify(value);

const slot = "\u0000slot\u0000";

const swapped = (value: string) =>
  [...value]
    .map((letter) =>
      letter === letter.toUpperCase()
        ? letter.toLowerCase()
        : letter.toUpperCase(),
    )
    .join("");

const ownNote = (message: Json, index: number): Json =>
  getAt(message, ["params", "name"]) === "add_internal_note"
    ? setAt(
        message,
        ["params", "arguments", "body"],
        `Note of case ${String(index)}.`,
      )
    : message;

const cases = (): Case[] => {
  const draw = random({ value: seed });
  const pick = <T>(items: readonly T[]): T =>
    items[Math.floor(draw() * items.length)] as T;
  return Array.from({ length: count }, (_unused, index) => {
    const from = Math.floor(draw() * recorded.length);
    const message = ownNote((recorded[from]?.message ?? {}) as Json, index);
    const operator = pick(operators);
    const path = pick(
      paths(message).flatMap((at) =>
        at.length === 0 ? [] : at[1] === "arguments" ? [at, at, at, at] : [at],
      ),
    );
    const here = getAt(message, path);
    const name = path.join(".");
    const key = String(path[path.length - 1]);
    const slotted = text(setAt(message, path, slot));
    const atSlot = (replacement: string) =>
      slotted.replace(text(slot), () => replacement);
    const keyed = (replacement: string) =>
      slotted.replace(`${text(key)}:${text(slot)}`, () => replacement);
    let body: string;
    switch (operator) {
      case "wrong type":
        body = text(
          setAt(
            message,
            path,
            pick([
              0,
              -1,
              true,
              null,
              "x",
              [],
              {},
              [here],
              { value: here },
            ] as Json[]),
          ),
        );
        break;
      case "missing":
        body = text(setAt(message, path, undefined));
        break;
      case "doubled":
        body =
          typeof path[path.length - 1] === "string"
            ? keyed(
                `${text(key)}:${text(pick([0, "other", null, here] as Json[]))},${text(key)}:${text(here)}`,
              )
            : atSlot(`${text(here)},${text(here)}`);
        break;
      case "letter case":
        body =
          typeof here === "string"
            ? text(
                setAt(
                  message,
                  path,
                  draw() < 0.5 && here.toUpperCase() !== here
                    ? here.toUpperCase()
                    : swapped(here),
                ),
              )
            : typeof path[path.length - 1] === "string"
              ? keyed(`${text(swapped(key))}:${text(here)}`)
              : atSlot(text(here));
        break;
      case "deep":
        body = text(
          setAt(message, path, deep(1000 + Math.floor(draw() * 3000))),
        );
        break;
      case "huge number":
        body = atSlot(
          pick([
            "1e308",
            "-1e308",
            "9007199254740993",
            "1e-400",
            "-0",
            "123456789012345678901234567890",
          ]),
        );
        break;
      case "nul":
        body = text(
          setAt(
            message,
            path,
            `${typeof here === "string" ? here : "x"}\u0000`,
          ),
        );
        break;
      case "lone surrogate":
        body = text(
          setAt(
            message,
            path,
            `${typeof here === "string" ? here : "x"}\ud800`,
          ),
        );
        break;
      case "long string":
        body = text(
          setAt(message, path, "y".repeat(1000 + Math.floor(draw() * 20000))),
        );
        break;
      case "batch":
        body = text([
          message,
          recorded[Math.floor(draw() * recorded.length)]?.message ?? null,
        ] as Json[]);
        break;
      case "ids alike":
        body = text([message, setAt(message, ["params"], {})] as Json[]);
        break;
      case "in pieces":
        body = text(
          setAt(
            message,
            path,
            `piece ${String(index)} \u00e9\u2603\ud83d\ude00`,
          ),
        );
        break;
    }
    const bytes = Buffer.byteLength(body);
    const pieces =
      operator === "in pieces"
        ? [1, 2, 3]
            .map(() => Math.max(1, Math.floor(draw() * bytes)))
            .sort((a, b) => a - b)
        : [];
    return { index, from, operator, path: name, body, pieces };
  });
};

const send = async (asked: Case) => {
  const headers = recorded[asked.from]?.headers ?? {};
  const bytes = Buffer.from(asked.body);
  const cuts = [0, ...asked.pieces, bytes.length];
  const body =
    asked.pieces.length === 0
      ? asked.body
      : new ReadableStream<Uint8Array>({
          start(controller) {
            for (let at = 0; at < cuts.length - 1; at += 1) {
              controller.enqueue(
                bytes.subarray(cuts[at] ?? 0, cuts[at + 1] ?? 0),
              );
            }
            controller.close();
          },
        });
  const answer = await fetch(new URL("/mcp", main.base), {
    method: "POST",
    headers,
    body,
    ...(asked.pieces.length === 0 ? {} : { duplex: "half" }),
  } as RequestInit);
  return { status: answer.status, text: await answer.text() };
};

const sandbox = () => {
  const namespace = main.env
    .SANDBOX as unknown as DurableObjectNamespace<ClockedSandbox>;
  return namespace.get(namespace.idFromName(testTokens.agent.sandbox));
};

const writes = {
  add_internal_note: "notes",
  propose_close: "proposals",
} as const;

const isWrite = (name: string): name is keyof typeof writes => name in writes;

const parsedArguments = (body: string) => {
  try {
    const message = JSON.parse(body) as {
      readonly params?: {
        readonly arguments?: Readonly<Record<string, unknown>>;
      };
    };
    return message.params?.arguments ?? null;
  } catch {
    return null;
  }
};

const rowProblem = (
  name: keyof typeof writes,
  row: Record<string, unknown> | null,
  body: string,
) => {
  const named = parsedArguments(body);
  const holds =
    row !== null &&
    named !== null &&
    row["ticket_id"] === named["ticket_id"] &&
    (name === "add_internal_note"
      ? row["body"] === named["body"]
      : row["kind"] === "close");
  return holds
    ? null
    : `the row written holds ${JSON.stringify(row)}, not the ticket and text the call named`;
};

const verdictOf = (answer: { status: number; text: string }) => {
  if (answer.status >= 500) {
    return `status ${String(answer.status)}`;
  }
  if (answer.text === "") {
    return answer.status === 202 || answer.status >= 400
      ? null
      : "empty answer";
  }
  try {
    const body = JSON.parse(answer.text) as unknown;
    const messages = Array.isArray(body) ? body : [body];
    return messages.every(
      (message) =>
        typeof message === "object" &&
        message !== null &&
        ("error" in message || "result" in message),
    )
      ? null
      : "neither a result nor an error";
  } catch {
    return answer.status >= 400 ? null : "an answer that is not JSON";
  }
};

describe("the official client's own messages, changed one field at a time", () => {
  it("are drawn the same way from the same seed", () => {
    expect(
      recorded.map(({ message }) => (message as { method?: string }).method),
    ).toContain("tools/call");
    const drawn = cases().map(
      ({ from, operator, path, body, pieces }) =>
        `${String(from)} ${operator} ${path} ${pieces.join(",")} ${body}`,
    );
    expect(drawn.length).toBe(count);
    expect(new Set(cases().map(({ operator }) => operator)).size).toBe(
      operators.length,
    );
    expect(
      createHash("sha256").update(drawn.join("\n")).digest("hex").slice(0, 16),
    ).toMatchInlineSnapshot(`"1f3f0249cc682084"`);
  });

  it("are each refused or answered with JSON-RPC, never a 5xx, and write at most one row of the tool's own table, holding the ticket and the text the call named", async () => {
    const failures: string[] = [];
    const seen = new Map<string, number>();
    const store = sandbox();
    let before = await store.tableCounts();
    for (const asked of cases()) {
      const answer = await send(asked);
      const after = await store.tableCounts();
      const message = recorded[asked.from]?.message as
        { params?: { name?: string } } | undefined;
      const ownTable = message?.params?.name ?? "";
      const allowed = new Set([
        "audit_log",
        isWrite(ownTable) ? writes[ownTable] : "",
      ]);
      const changed = Object.keys({ ...before, ...after }).filter(
        (table) =>
          (after[table] ?? 0) !== (before[table] ?? 0) && !allowed.has(table),
      );
      const grown = Object.keys(after).filter(
        (table) =>
          allowed.has(table) &&
          table !== "audit_log" &&
          (after[table] ?? 0) - (before[table] ?? 0) > 1,
      );
      const name = message?.params?.name ?? "";
      const wrote =
        isWrite(name) &&
        (after[writes[name]] ?? 0) - (before[writes[name]] ?? 0) === 1;
      const verdict =
        verdictOf(answer) ??
        (wrote && isWrite(name)
          ? rowProblem(name, await store.newestRow(writes[name]), asked.body)
          : null);
      const kind = `${asked.operator}: ${String(answer.status)}`;
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      if (verdict !== null || changed.length > 0 || grown.length > 0) {
        failures.push(
          JSON.stringify({
            seed,
            index: asked.index,
            operator: asked.operator,
            path: asked.path,
            status: answer.status,
            verdict,
            changed,
            grown,
            body: asked.body.slice(0, 300),
            answer: answer.text.slice(0, 200),
          }),
        );
      }
      before = after;
    }
    expect(new Set(await sandbox().openedNames())).toEqual(
      new Set([testTokens.agent.sandbox]),
    );
    console.log(
      `mutated ${String(count)} messages from seed ${String(seed)}:`,
      Object.fromEntries([...seen].sort()),
    );
    expect(failures).toEqual([]);
  });
});
