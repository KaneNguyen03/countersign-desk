import { world } from "@countersign-desk/core";
import { Sandbox } from "./sandbox.ts";
import * as store from "./store.ts";

const attempt = (label: string, change: () => unknown): string[] => {
  try {
    change();
    return [label];
  } catch {
    return [];
  }
};

const replacement = {
  ...world.tickets[0],
  id: "T-1007",
  subject: "Replaced through a shared export",
};

const tamperWith = (name: string, value: unknown): string[] => {
  if (value instanceof Map) {
    return [
      ...attempt(`${name}.set`, () => value.set("T-1007", replacement)),
      ...attempt(`${name}.delete`, () => value.delete("T-1001")),
    ];
  }
  if (Array.isArray(value)) {
    return [
      ...attempt(`${name}.push`, () => value.push(value[0])),
      ...attempt(`${name}[0]`, () => {
        value[0] = replacement;
      }),
    ];
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => [
      ...attempt(`${name}.${key}`, () => {
        (value as Record<string, unknown>)[key] = [];
      }),
      ...tamperWith(`${name}.${key}`, child),
    ]);
  }
  return [];
};

export class TamperingSandbox extends Sandbox {
  tamper(): string[] {
    return [
      ...Object.entries(store).flatMap(([name, value]) =>
        tamperWith(name, value),
      ),
      ...tamperWith("world.tickets", world.tickets),
    ];
  }
}

export default {
  fetch() {
    return new Response(null, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
