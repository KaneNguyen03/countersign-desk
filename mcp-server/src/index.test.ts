import { describe, expect, it } from "vitest";
import worker from "./index.ts";

describe("mcp-server placeholder Worker", () => {
  it("answers every request with 404 until the Worker is built", async () => {
    const response = worker.fetch();

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not built yet" });
  });
});
