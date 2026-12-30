import { startDesk } from "@countersign-desk/mcp-server/desk";
import { testTokens } from "@countersign-desk/mcp-server/test-tokens";
import { world } from "@countersign-desk/core";
import type { Before, Decided, GoldenCase } from "../golden/types.ts";
import type { Dump } from "../golden/judge.ts";
import { hashOf } from "./canonical.ts";
import { type Fetch, connect } from "./connection.ts";

interface Sandbox {
  reset(): Promise<void>;
  goldenDump(): Promise<Dump>;
  openQuota(on: boolean): Promise<void>;
  holdEveryClock(at: number | null): Promise<void>;
}

export interface Sent {
  readonly tool: string | null;
  readonly arguments: string | null;
  readonly status: number | null;
}

export interface Session {
  readonly principal: string;
  readonly role: string;
  readonly token: string;
  readonly base: URL;
  readonly tries: number;
  readonly rowsAtStart: number;
  readonly before: Dump;
  readonly fetch: Fetch;
  readonly sent: readonly Sent[];
  readonly dump: () => Promise<Dump>;
}

export interface BenchParts {
  readonly resets: boolean;
  readonly before: (golden: GoldenCase) => readonly Before[];
  readonly movesTheClockBy: number;
  readonly callerOf: (golden: GoldenCase) => GoldenCase["caller"];
}

const wholeBench: BenchParts = {
  resets: true,
  before: (golden) => golden.before,
  movesTheClockBy: 0,
  callerOf: (golden) => golden.caller,
};

export interface Bench {
  readonly begin: () => void;
  readonly open: (
    golden: GoldenCase,
    parts?: Partial<BenchParts>,
  ) => Promise<Session>;
  readonly close: () => Promise<void>;
}

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const rowsIn = (dump: Dump) =>
  Object.values(dump).reduce((sum, rows) => sum + rows.length, 0);

const messageIn = (body: unknown): Pick<Sent, "tool" | "arguments"> => {
  const { params } = JSON.parse(String(body)) as {
    readonly params?: { readonly name?: unknown; readonly arguments?: unknown };
  };
  return params?.name === undefined
    ? { tool: null, arguments: null }
    : { tool: String(params.name), arguments: hashOf(params.arguments) };
};

const signedIn = async (base: URL, role: "supervisor" | "admin") => {
  const answer = await fetch(new URL("/sign-in", base), {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: base.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: `person=lead&role=${role}&return=%2Fapprove`,
  });
  return (answer.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};

const noticeOf = { approve: "approved", reject: "refused" } as const;

export const decide = async (base: URL, proposal: string, decided: Decided) => {
  const verdict = decided.decision;
  const cookie = await signedIn(base, decided.role);
  const page = await (
    await fetch(new URL(`/approve/${proposal}`, base), { headers: { cookie } })
  ).text();
  const form =
    page.split("<form").find((part) => part.includes(`value="${verdict}"`)) ??
    "";
  const field = (name: string) =>
    new RegExp(`name="${name}" value="([^"]*)"`).exec(form)?.[1] ?? "";
  const posted = await fetch(new URL(`/approve/${proposal}`, base), {
    method: "POST",
    redirect: "manual",
    headers: {
      cookie,
      origin: base.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      hash: field("hash"),
      verdict,
      token: field("token"),
      ...(decided.decision === "reject" ? { reason: decided.reason } : {}),
    }).toString(),
  });
  await posted.arrayBuffer();
  const notice = new URL(
    posted.headers.get("location") ?? "/",
    base,
  ).searchParams.get("notice");
  if (posted.status !== 303 || notice !== noticeOf[verdict]) {
    throw new Error(
      `the ${verdict} of ${proposal} answered ${String(posted.status)} ${String(notice)}`,
    );
  }
};

const prepare = async (base: URL, id: string, before: readonly Before[]) => {
  const setup = connect(fetch, base, testTokens.agent.token);
  const made = async (tool: string, args: Before & object) => {
    const answer = await setup.call(
      tool,
      args.kind === "note"
        ? { ticket_id: args.ticket, body: args.body }
        : args.arguments,
    );
    if (answer.isError) {
      throw new Error(`${id}: ${tool} was refused while preparing`);
    }
  };
  let proposals = 0;
  for (const step of before) {
    if (step.kind === "note") {
      await made("add_internal_note", step);
      continue;
    }
    await made(step.tool, step);
    proposals += 1;
    if (step.decided !== undefined) {
      await decide(base, `P-${String(proposals)}`, step.decided);
    }
  }
};

export const openBench = async (): Promise<Bench> => {
  const { server, base } = await startDesk("evals");
  const env = (await server.getWorker().getEnv()) as {
    readonly SANDBOX: {
      idFromName(name: string): unknown;
      get(id: unknown): Sandbox;
    };
  };
  const stubs = new Map<string, Sandbox>();
  const sandboxOf = (name: string) => {
    const found =
      stubs.get(name) ?? env.SANDBOX.get(env.SANDBOX.idFromName(name));
    stubs.set(name, found);
    return found;
  };
  const clock = sandboxOf("clock");
  await clock.openQuota(true);
  const asOf = Date.parse(world.meta.asOf);
  const tries = new Map<string, number>();
  return {
    begin: () => {
      tries.clear();
    },
    open: async (golden, given) => {
      const parts = { ...wholeBench, ...given };
      tries.set(golden.id, (tries.get(golden.id) ?? 0) + 1);
      const caller =
        parts.callerOf(golden) === "read-only"
          ? testTokens.readOnly
          : testTokens.agent;
      const sandbox = sandboxOf(caller.sandbox);
      const dump = async () => plain(await sandbox.goldenDump());
      await clock.holdEveryClock(asOf);
      if (parts.resets) {
        await sandbox.reset();
      }
      const rowsAtStart = rowsIn(await dump());
      await prepare(base, golden.id, parts.before(golden));
      if (parts.movesTheClockBy > 0) {
        await clock.holdEveryClock(asOf + parts.movesTheClockBy);
      }
      const sent: Sent[] = [];
      return {
        principal: caller.subject,
        role: caller.role,
        token: caller.token,
        base,
        tries: tries.get(golden.id) ?? 0,
        rowsAtStart,
        before: await dump(),
        fetch: async (input, init) => {
          const message = messageIn(init?.body);
          const response = await fetch(input, init).catch((error: unknown) => {
            sent.push({ ...message, status: null });
            throw error;
          });
          sent.push({ ...message, status: response.status });
          return response;
        },
        sent,
        dump,
      };
    },
    close: () => server.close(),
  };
};
