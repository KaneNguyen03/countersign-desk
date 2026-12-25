import { build } from "vite";
import { describe, expect, it } from "vitest";

describe("web placeholder", () => {
  it("builds a page that says nothing is built yet", async () => {
    const result = await build({
      root: "web",
      configFile: false,
      logLevel: "silent",
      build: { write: false },
    });
    const page =
      "output" in result
        ? result.output.find((file) => file.fileName === "index.html")
        : undefined;
    const html = page?.type === "asset" ? String(page.source) : "";

    expect(html).toContain("<title>Countersign Desk</title>");
    expect(html).toContain("Nothing is built yet.");
  });
});
