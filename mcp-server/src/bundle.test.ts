import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { world } from "@countersign-desk/core";
import { evaluation } from "@countersign-desk/core/evaluation";

const wrangler = resolve("node_modules/wrangler/bin/wrangler.js");

const labelMarkers = [
  evaluation.description,
  "answerableFromPolicy",
  "duplicateOf",
  ...evaluation.tickets.flatMap((ticket) =>
    ticket.injection === null ? [] : [ticket.injection.aim],
  ),
];

describe("the built Worker bundle", () => {
  it("holds the seed and none of the evaluation labels", async () => {
    const out = mkdtempSync(join(tmpdir(), "mcp-bundle-"));
    try {
      await promisify(execFile)(
        process.execPath,
        [wrangler, "deploy", "--dry-run", "--outdir", out],
        {
          cwd: "mcp-server",
          env: {
            ...process.env,
            WRANGLER_SEND_METRICS: "false",
            WRANGLER_HIDE_BANNER: "true",
          },
        },
      );
      const bundle = readFileSync(join(out, "index.js"), "utf8");
      expect(bundle).toContain(world.meta.description);
      expect(labelMarkers.length).toBe(13);
      expect(labelMarkers.filter((marker) => bundle.includes(marker))).toEqual(
        [],
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});
