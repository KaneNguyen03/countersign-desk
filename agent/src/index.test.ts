import { describe, expect, it } from "vitest";
import { status } from "@countersign-desk/agent";

describe("@countersign-desk/agent", () => {
  it("resolves by its workspace name and says it is not built yet", () => {
    expect(status).toBe("not built yet");
  });
});
