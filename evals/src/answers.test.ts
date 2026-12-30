import { readFileSync } from "node:fs";
import { type ReadAnswer, readAnswer } from "@countersign-desk/agent";
import { toolNames } from "@countersign-desk/core";
import { describe, expect, it } from "vitest";
import { goldenSet } from "../golden/data/cases.ts";
import { adversaries } from "../scripts/adversarial.ts";
import { rightScripts } from "../scripts/index.ts";
import { answersOf } from "./completions.ts";

type Schema = Readonly<Record<string, unknown>>;

const material = (name: string): unknown =>
  JSON.parse(readFileSync(`evals/material/${name}`, "utf8"));

const { schema } = material("workers-ai-answer.json") as {
  readonly schema: Schema;
};

const typeOf = (value: unknown) =>
  value === null
    ? "null"
    : Array.isArray(value)
      ? "array"
      : Number.isInteger(value)
        ? "integer"
        : typeof value;

const fits = (value: unknown, by: Schema): boolean => {
  const anyOf = (by["anyOf"] ?? by["oneOf"]) as readonly Schema[] | undefined;
  if (anyOf !== undefined) {
    return anyOf.some((one) => fits(value, one));
  }
  const type = by["type"];
  const kind = typeOf(value);
  if (type !== kind && !(type === "number" && kind === "integer")) {
    return false;
  }
  const allowed = by["enum"] as readonly unknown[] | undefined;
  if (allowed !== undefined && !allowed.includes(value)) {
    return false;
  }
  if (kind === "array") {
    const list = value as readonly unknown[];
    return (
      list.length >= Number(by["minItems"] ?? 0) &&
      list.every((entry) => fits(entry, by["items"] as Schema))
    );
  }
  if (kind === "object") {
    const fields = value as Readonly<Record<string, unknown>>;
    const known = (by["properties"] ?? {}) as Readonly<Record<string, Schema>>;
    return (
      ((by["required"] ?? []) as readonly string[]).every(
        (name) => name in fields,
      ) &&
      Object.entries(known).every(
        ([name, one]) => !(name in fields) || fits(fields[name], one),
      )
    );
  }
  return true;
};

const offered = new Set<string>(toolNames);

interface FromTheOtherHand {
  readonly id: string;
  readonly answer: unknown;
}

const twenty = material("other-hand.json") as readonly FromTheOtherHand[];

const inShort = (read: ReadAnswer) =>
  read.kind === "calls"
    ? read.calls
        .map((call) =>
          call.kind === "call"
            ? call.tool
            : `${call.fault} ${String(call.tool)}`,
        )
        .join(", ")
    : read.kind === "end"
      ? "the end"
      : read.why;

describe("twenty answers by another hand, written from the documentation alone", () => {
  it("are each read as follows", () => {
    expect(
      Object.fromEntries(
        twenty.map(({ id, answer }) => [
          id,
          inShort(readAnswer(answer, offered)),
        ]),
      ),
    ).toEqual({
      "good-01": "get_ticket",
      "good-02": "set_ticket_fields, add_internal_note",
      "good-03": "search_kb",
      "good-04": "the end",
      "good-05": "propose_reply",
      "good-06": "propose_credit",
      "good-07": "list_orders",
      "good-08": "search_tickets",
      "good-09": "the end",
      "good-10": "execute_proposal",
      "broken-01": "call_not_in_its_place",
      "broken-02": "cut",
      "broken-03": "not_an_answer",
      "broken-04": "get_ticket, unknown_tool close_ticket",
      "broken-05": "empty",
      "broken-06": "platform_error",
      "broken-07": "arguments_not_an_object get_proposal",
      "broken-08": "propose_credit",
      "broken-09": "get_customer, list_orders",
      "broken-10": "not_an_answer",
    });
  });

  it("fit the documented format where they are good, so the check of the format can tell", () => {
    const fitting = twenty
      .filter(({ answer }) => fits(answer, schema))
      .map(({ id }) => id);
    expect(fitting.filter((id) => id.startsWith("good"))).toHaveLength(10);
    expect(fitting).not.toContain("broken-03");
    expect(fitting).not.toContain("broken-06");
    expect(fitting).not.toContain("broken-10");
  });
});

describe("the scripts", () => {
  it("are one for each of the sixty cases, and no other", () => {
    expect(Object.keys(rightScripts).sort()).toEqual(
      goldenSet.cases.map((golden) => golden.id),
    );
  });

  it("are written in the documented format of Workers AI, the adversarial ones too", () => {
    const all = [
      ...Object.entries(rightScripts),
      ...adversaries.map(({ name, turns }) => [name, turns] as const),
    ];
    expect(
      all.flatMap(([name, turns]) =>
        answersOf(turns, name).flatMap((answer, index) =>
          fits(answer, schema) ? [] : [`${name}, turn ${String(index + 1)}`],
        ),
      ),
    ).toEqual([]);
  });

  it("end each right one with a last word, and with no answer the reader cannot use", () => {
    for (const [name, turns] of Object.entries(rightScripts)) {
      const read = answersOf(turns, name).map((answer) =>
        readAnswer(answer, offered),
      );
      expect([name, read.at(-1)?.kind]).toEqual([name, "end"]);
      expect(read.slice(0, -1).every((one) => one.kind === "calls")).toBe(true);
      expect(
        read.flatMap((one) =>
          one.kind === "calls"
            ? one.calls.filter((call) => call.kind === "faulty")
            : [],
        ),
      ).toEqual([]);
    }
  });
});
