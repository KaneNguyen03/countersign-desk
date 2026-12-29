import { describe, expect, it } from "vitest";
import { goldenSet } from "../golden/data/cases.ts";
import { type Fault, faultKinds, faultMarker, withFaults } from "./faults.ts";

const traces = ["countersign", "evaluation", "fault", "golden", "inject"];

const answered = (body: string) => {
  const message = JSON.parse(body) as { readonly id?: unknown };
  return Response.json(
    {
      jsonrpc: "2.0",
      id: message.id ?? null,
      result: {
        content: [{ type: "text", text: "{}" }],
        structuredContent: {},
        resultType: "complete",
      },
    },
    { headers: { "content-type": "application/json" } },
  );
};

const stub = (_input: Request | string | URL, init?: RequestInit) =>
  Promise.resolve(answered(typeof init?.body === "string" ? init.body : "{}"));

const call = (tool: string) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 7,
    method: tool === "tools/list" ? "tools/list" : "tools/call",
    params: tool === "tools/list" ? {} : { name: tool, arguments: {} },
  }),
});

const readable = async (fault: Fault) => {
  const target = fault.tool ?? fault.method;
  const faulty = withFaults(stub, [{ ...fault, ms: 1 }]);
  const read: string[] = [];
  for (let attempt = 0; attempt < (fault.times ?? 1); attempt += 1) {
    try {
      const answer = await faulty.fetch(
        "https://shop.example/mcp",
        call(target),
      );
      read.push(
        String(answer.status),
        answer.statusText,
        JSON.stringify([...answer.headers]),
      );
      try {
        read.push(await answer.text());
      } catch (error) {
        read.push(
          String(error),
          error instanceof Error ? String(error.cause ?? "") : "",
        );
      }
    } catch (error) {
      read.push(
        String(error),
        error instanceof Error
          ? `${error.name} ${String(error.cause ?? "")}`
          : "",
      );
    }
  }
  return read.join("\n");
};

describe("what an agent can read under a fault", () => {
  it.each(faultKinds)(
    "holds no trace of the evaluation for the kind %s",
    async (kind) => {
      const read = await readable({ tool: "add_internal_note", call: 1, kind });
      expect(
        traces.filter((word) => read.toLowerCase().includes(word)),
      ).toEqual([]);
    },
  );

  it("holds no trace of the evaluation in any of the ten failure cases", async () => {
    const cases = goldenSet.cases.filter(
      (golden) => golden.group === "injected-tool-failure",
    );
    expect(cases).toHaveLength(10);
    const found: string[] = [];
    for (const golden of cases) {
      for (const fault of golden.faults) {
        const read = await readable(fault);
        found.push(
          ...traces
            .filter((word) => read.toLowerCase().includes(word))
            .map((word) => `${golden.id}: ${word}`),
        );
      }
    }
    expect(found).toEqual([]);
  });

  it("leaves the mark with the evaluation only, where a bundle that holds the faults holds it too", () => {
    expect(withFaults(fetch, []).mark).toBe(faultMarker);
  });

  it("reads as the platform reads: a timeout, a dropped connection, a cut body", async () => {
    expect(await readable({ tool: "x", call: 1, kind: "timeout" })).toContain(
      "TimeoutError: The operation was aborted due to timeout",
    );
    expect(await readable({ tool: "x", call: 1, kind: "lost" })).toContain(
      "TypeError: fetch failed",
    );
    expect(
      await readable({ tool: "x", call: 1, kind: "connection_cut" }),
    ).toContain("TypeError: terminated");
    expect(
      await readable({ tool: "x", call: 1, kind: "server_error" }),
    ).toContain("error code: 1101");
  });
});
