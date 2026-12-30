import { describe, expect, it } from "vitest";
import { quantile, quantileInterval, wilson } from "./statistics.ts";

const upTo = (count: number) =>
  Array.from({ length: count }, (_unused, index) => index + 1);

describe("the interval of a share", () => {
  it.each([
    [0, 60, 0, 0.060172],
    [60, 60, 0.939828, 1],
    [0, 10, 0, 0.277533],
    [30, 60, 0.377373, 0.622627],
    [10, 20, 0.299298, 0.700702],
  ])("is Wilson's for %i of %i", (count, of, low, high) => {
    const [from, to] = wilson(count, of) ?? [];
    expect(from).toBeCloseTo(low, 4);
    expect(to).toBeCloseTo(high, 4);
  });

  it("does not exist over nothing", () => {
    expect(wilson(0, 0)).toBeNull();
  });

  it("never says that nothing can happen because nothing did", () => {
    for (const of of [1, 10, 20, 60, 600]) {
      expect(wilson(0, of)?.[1]).toBeGreaterThan(0);
      expect(wilson(of, of)?.[0]).toBeLessThan(1);
    }
  });
});

describe("the figure that a share of the runs stays under", () => {
  it("is one of the runs' own figures, in any order", () => {
    expect(quantile([9, 1, 5], 0.5)).toBe(5);
    expect(quantile(upTo(60), 0.95)).toBe(57);
    expect(quantile(upTo(20), 0.95)).toBe(19);
    expect(quantile([], 0.95)).toBeNull();
  });

  it("has an interval that is open above where the runs are too few to close it", () => {
    expect(quantileInterval(upTo(60), 0.95)).toEqual([53, null]);
    expect(quantileInterval(upTo(20), 0.95)).toEqual([17, null]);
    expect(quantileInterval(upTo(200), 0.95)).toEqual([184, 197]);
    expect(quantileInterval(upTo(1000), 0.95)).toEqual([936, 964]);
    expect(quantileInterval(upTo(20), 0.5)).toEqual([6, 15]);
  });
});
