import { describe, expect, it } from "vitest";
import { world } from "@countersign-desk/core";
import { evaluation } from "@countersign-desk/core/evaluation";

describe("@countersign-desk/core", () => {
  it("exports the seeded world by its workspace name", () => {
    expect(world.company.name).toBe("Kettle & Co.");
    expect(world.customers).toHaveLength(80);
    expect(world.orders).toHaveLength(160);
    expect(world.tickets).toHaveLength(120);
    expect(world.articles).toHaveLength(12);
  });

  it("keeps the evaluation labels behind their own entry point", () => {
    expect(evaluation.tickets).toHaveLength(120);
    expect(Object.keys(world)).not.toContain("evaluation");
  });
});
