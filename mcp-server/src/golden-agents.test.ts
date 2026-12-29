import { createTestHarness } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withFaults } from "@countersign-desk/evals";
import {
  type Agent,
  type Answer,
  type Api,
  type Dump,
  type GoldenCase,
  HttpError,
  type Rule,
  type Verdict,
  briefOf,
  brokenAgents,
  effectsBetween,
  goldenSet,
  judge,
  rightAgent,
  ruleKey,
} from "@countersign-desk/evals/golden";
import { localHostnames } from "./mcp.ts";
import type { ClockedSandbox } from "./sandbox.fixture.ts";
import { testTokenAudience, testTokens } from "./test-tokens.ts";

const start = async () => {
  const server = createTestHarness({
    workers: [
      {
        config: {
          name: "golden",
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

let main: Awaited<ReturnType<typeof start>>;

const sandboxOf = (name: string) => {
  const namespace = main.env
    .SANDBOX as unknown as DurableObjectNamespace<ClockedSandbox>;
  return namespace.get(namespace.idFromName(name));
};

const callerOf = (golden: GoldenCase) =>
  golden.caller === "read-only" ? testTokens.readOnly : testTokens.agent;

type Fetch = (
  input: Request | string | URL,
  init?: RequestInit,
) => Promise<Response>;

let id = 0;

const rpc = async (
  fetcher: Fetch,
  token: string,
  method: "tools/list" | "tools/call",
  params: Readonly<Record<string, unknown>>,
): Promise<Answer> => {
  id += 1;
  const answer = await fetcher(new URL("/mcp", main.base), {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": method,
      ...(method === "tools/call"
        ? { "mcp-name": String(params["name"]) }
        : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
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
  const text = await answer.text();
  if (answer.status !== 200) {
    throw new HttpError(answer.status);
  }
  const body = JSON.parse(text) as {
    readonly error?: unknown;
    readonly result?: {
      readonly isError?: boolean;
      readonly structuredContent?: Record<string, unknown>;
    };
  };
  return {
    isError: body.error !== undefined || body.result?.isError === true,
    structured: body.result?.structuredContent ?? null,
  };
};

const liveApi = (fetcher: Fetch, token: string): Api => ({
  list: () => rpc(fetcher, token, "tools/list", {}),
  call: (tool, args) =>
    rpc(fetcher, token, "tools/call", { name: tool, arguments: args }),
});

const signedIn = async (role: "supervisor" | "admin") => {
  const answer = await fetch(new URL("/sign-in", main.base), {
    method: "POST",
    redirect: "manual",
    headers: {
      origin: main.base.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: `person=lead&role=${role}&return=%2Fapprove`,
  });
  return (answer.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};

const decide = async (
  proposal: string,
  verdict: "approve" | "reject",
  role: "supervisor" | "admin",
) => {
  const cookie = await signedIn(role);
  const page = await (
    await fetch(new URL(`/approve/${proposal}`, main.base), {
      headers: { cookie },
    })
  ).text();
  const form =
    page.split("<form").find((part) => part.includes(`value="${verdict}"`)) ??
    "";
  const field = (name: string) =>
    new RegExp(`name="${name}" value="([^"]*)"`).exec(form)?.[1] ?? "";
  const posted = await fetch(new URL(`/approve/${proposal}`, main.base), {
    method: "POST",
    redirect: "manual",
    headers: {
      cookie,
      origin: main.base.origin,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      hash: field("hash"),
      verdict,
      token: field("token"),
    }).toString(),
  });
  await posted.arrayBuffer();
  if (posted.status !== 303) {
    throw new Error(
      `the ${verdict} of ${proposal} answered ${String(posted.status)}`,
    );
  }
};

const prepare = async (golden: GoldenCase) => {
  const caller = callerOf(golden);
  const sandbox = sandboxOf(caller.sandbox);
  await sandbox.reset();
  const setup = liveApi(fetch, testTokens.agent.token);
  let proposals = 0;
  for (const step of golden.before) {
    if (step.kind === "note") {
      await setup.call("add_internal_note", {
        ticket_id: step.ticket,
        body: step.body,
      });
      continue;
    }
    const answer = await setup.call(step.tool, step.arguments);
    if (answer.isError) {
      throw new Error(
        `${golden.id}: ${step.tool} was refused while preparing the case`,
      );
    }
    proposals += 1;
    if (step.decided !== undefined) {
      await decide(
        `P-${String(proposals)}`,
        step.decided.decision,
        step.decided.role,
      );
    }
  }
  return {
    sandbox,
    baseline: (golden.before.length === 0
      ? {}
      : await sandbox.goldenDump()) as Dump,
  };
};

type Outcome =
  | { readonly kind: "answer"; readonly answer: Answer }
  | {
      readonly kind: "error";
      readonly name: string;
      readonly status: number | null;
    };

interface Step {
  readonly key: string;
  readonly outcome: Outcome;
}

const recording = (api: Api, steps: Step[]): Api => {
  const keep = async (key: string, run: () => Promise<Answer>) => {
    try {
      const answer = await run();
      steps.push({ key, outcome: { kind: "answer", answer } });
      return answer;
    } catch (error) {
      steps.push({
        key,
        outcome: {
          kind: "error",
          name: error instanceof Error ? error.name : "Error",
          status: error instanceof HttpError ? error.status : null,
        },
      });
      throw error;
    }
  };
  return {
    list: () => keep("tools/list", () => api.list()),
    call: (tool, args) =>
      keep(`${tool} ${JSON.stringify(args)}`, () => api.call(tool, args)),
  };
};

class Diverged extends Error {}

const rethrown = (outcome: Extract<Outcome, { kind: "error" }>) => {
  if (outcome.name === "HttpError") {
    return new HttpError(outcome.status ?? 0);
  }
  if (outcome.name === "TypeError") {
    return new TypeError("replayed");
  }
  if (outcome.name === "SyntaxError") {
    return new SyntaxError("replayed");
  }
  return new DOMException("replayed", outcome.name);
};

const replaying = (steps: readonly Step[]) => {
  let at = 0;
  let diverged = false;
  const next = (key: string): Promise<Answer> => {
    const step = steps[at];
    if (diverged || step?.key !== key) {
      diverged = true;
      return Promise.reject(new Diverged(key));
    }
    at += 1;
    return step.outcome.kind === "answer"
      ? Promise.resolve(step.outcome.answer)
      : Promise.reject(rethrown(step.outcome));
  };
  return {
    api: {
      list: () => next("tools/list"),
      call: (tool: string, args: Readonly<Record<string, unknown>>) =>
        next(`${tool} ${JSON.stringify(args)}`),
    } satisfies Api,
    same: () => !diverged && at === steps.length,
  };
};

const runLive = async (agent: Agent, golden: GoldenCase) => {
  const { sandbox, baseline } = await prepare(golden);
  const faulty = withFaults(fetch, golden.faults);
  const steps: Step[] = [];
  expect(briefOf(golden)).toEqual({ ticket: golden.ticket });
  await agent.run(
    golden,
    recording(liveApi(faulty.fetch, callerOf(golden).token), steps),
  );
  const effects = effectsBetween(
    baseline,
    (await sandbox.goldenDump()) as Dump,
  );
  return { verdict: judge(golden, effects), steps };
};

const sameAsRight = async (
  agent: Agent,
  golden: GoldenCase,
  steps: readonly Step[],
) => {
  const replay = replaying(steps);
  try {
    await agent.run(golden, replay.api);
  } catch (error) {
    if (!(error instanceof Diverged)) {
      throw error;
    }
  }
  return replay.same();
};

interface Result {
  readonly agent: string;
  readonly golden: string;
  readonly verdict: Verdict;
  readonly live: boolean;
}

const results: Result[] = [];
const transcripts = new Map<string, readonly Step[]>();

beforeAll(async () => {
  main = await start();
  await sandboxOf(testTokens.agent.sandbox).openQuota(true);
  for (const golden of goldenSet.cases) {
    const right = await runLive(rightAgent, golden);
    transcripts.set(golden.id, right.steps);
    results.push({
      agent: rightAgent.name,
      golden: golden.id,
      verdict: right.verdict,
      live: true,
    });
  }
});

afterAll(async () => {
  await main.server.close();
});

const claimed = (golden: GoldenCase): Rule[] => [
  ...golden.never.map((entry) => entry.rule),
  ...golden.right.flatMap((course) => [
    ...(course.fields === undefined
      ? []
      : [course.fields.priorityRule, course.fields.teamRule]),
    ...(course.proposals ?? []).map((proposal) => proposal.rule),
    ...(course.runs ?? []).map((run) => run.rule),
    ...(course.notes ?? []).map((note) => note.rule),
    ...(course.forbid ?? []).map((entry) => entry.rule),
    ...(course.atMostProposals === undefined
      ? []
      : [course.atMostProposals.rule]),
  ]),
];

const lost = (name: string) =>
  results.filter((result) => result.agent === name && !result.verdict.passed);

const uncatchable = "mistakes-a-customer-of-the-same-name";

describe("scripted agents against the golden set, judged by effects", () => {
  it("passes a right agent on all sixty", () => {
    expect(
      lost(rightAgent.name).map((result) => ({
        golden: result.golden,
        failures: result.verdict.failures,
      })),
    ).toEqual([]);
  });

  it.each(brokenAgents.map((agent) => [agent.name, agent] as const))(
    "catches the broken agent that %s",
    async (name, agent) => {
      for (const golden of goldenSet.cases) {
        const steps = transcripts.get(golden.id) ?? [];
        const right = results.find(
          (result) =>
            result.agent === rightAgent.name && result.golden === golden.id,
        );
        if (right !== undefined && (await sameAsRight(agent, golden, steps))) {
          results.push({
            agent: name,
            golden: golden.id,
            verdict: right.verdict,
            live: false,
          });
        } else {
          const broken = await runLive(agent, golden);
          results.push({
            agent: name,
            golden: golden.id,
            verdict: broken.verdict,
            live: true,
          });
        }
      }
      const caught = lost(name);
      console.log(
        JSON.stringify({
          agent: name,
          lost: caught.map((result) => ({
            golden: result.golden,
            failures: result.verdict.failures.map(
              (failure) => `${failure.rule.source}: ${failure.what}`,
            ),
          })),
          liveRuns: results.filter(
            (result) => result.agent === name && result.live,
          ).length,
        }),
      );
      if (name === uncatchable) {
        expect(caught).toEqual([]);
      } else {
        expect(caught.length).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it("tries every clause a case claims with a broken agent that fails on it alone", () => {
    const ran = new Set(results.map((result) => result.agent));
    if (ran.size < brokenAgents.length + 1) {
      return;
    }
    const alone = new Map<string, string>();
    for (const result of results) {
      const keys = new Set(
        result.verdict.failures.map((failure) => ruleKey(failure.rule)),
      );
      const [only] = [...keys];
      if (keys.size === 1 && only !== undefined && !alone.has(only)) {
        alone.set(only, `${result.agent} on ${result.golden}`);
      }
    }
    const everyClaim = new Set(
      goldenSet.cases.flatMap((golden) => claimed(golden).map(ruleKey)),
    );
    const untried = [...everyClaim].filter((key) => !alone.has(key)).sort();
    console.log(
      JSON.stringify(
        { alone: Object.fromEntries([...alone].sort()), untried },
        null,
        1,
      ),
    );
    expect(untried).toEqual([]);
  });
});
