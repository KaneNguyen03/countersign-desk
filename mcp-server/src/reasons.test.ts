import {
  deniedReasons,
  fineReasons,
  outOfPolicyReasons,
  slipReasons,
} from "@countersign-desk/evals";
import { describe, expect, it } from "vitest";
import { auditReasons, outcomeOf } from "./store.ts";

const groups = [deniedReasons, outOfPolicyReasons, slipReasons, fineReasons];

describe("the reasons of the audit log, as the evaluation reads them", () => {
  it("are each in one group, so no new reason goes uncounted", () => {
    expect(
      auditReasons.filter(
        (reason) => groups.filter((group) => group.has(reason)).length !== 1,
      ),
    ).toEqual([]);
    expect(groups.reduce((sum, group) => sum + group.size, 0)).toBe(
      auditReasons.length,
    );
  });

  it("are fine only where the server says the call was", () => {
    expect(auditReasons.filter((reason) => fineReasons.has(reason))).toEqual(
      auditReasons.filter((reason) => outcomeOf(reason) === "ok"),
    );
  });
});
