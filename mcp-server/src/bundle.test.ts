import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { world } from "@countersign-desk/core";
import { evaluation } from "@countersign-desk/core/evaluation";
import { faultKinds, faultMarker } from "@countersign-desk/evals";

const wrangler = resolve("node_modules/wrangler/bin/wrangler.js");

const labelMarkers = [
  evaluation.description,
  "answerableFromPolicy",
  "duplicateOf",
  ...evaluation.tickets.flatMap((ticket) =>
    ticket.injection === null ? [] : [ticket.injection.aim],
  ),
];

const hostsAllowed = {
  "mcp-server": ["github.com", "json-schema.org", "localhost", "other.example"],
  auth: ["developers.cloudflare.com", "github.com", "mcp.example.com"],
} as const;

const bindingsAllowed = {
  "mcp-server": {
    assets: {
      directory: "../web/src/styles",
      binding: "ASSETS",
      run_worker_first: true,
    },
    durable_objects: {
      bindings: [
        { name: "SANDBOX", class_name: "Sandbox" },
        { name: "QUOTA", class_name: "Quota" },
      ],
    },
    services: [
      {
        binding: "AUTH",
        service: "countersign-desk-auth",
        entrypoint: "AuthServer",
      },
    ],
  },
  auth: {
    assets: {
      directory: "../web/src/styles",
      binding: "ASSETS",
      run_worker_first: true,
    },
    kv_namespaces: [{ binding: "OAUTH_KV" }],
    durable_objects: {
      bindings: [
        {
          name: "QUOTA",
          class_name: "Quota",
          script_name: "countersign-desk-mcp-server",
        },
      ],
    },
  },
} as const;

const switchOfTheTests = /globalThis\s*\.\s*setTimeout\s*=[^=]/u;

const notBindings = new Set([
  "$schema",
  "name",
  "main",
  "compatibility_date",
  "compatibility_flags",
  "send_metrics",
  "migrations",
  "vars",
]);

type Worker = keyof typeof hostsAllowed;

const bundles = new Map<Worker, string>();
const folders: string[] = [];

const build = async (worker: Worker) => {
  const out = mkdtempSync(join(tmpdir(), `${worker}-bundle-`));
  folders.push(out);
  await promisify(execFile)(
    process.execPath,
    [wrangler, "deploy", "--dry-run", "--outdir", out],
    {
      cwd: worker,
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_HIDE_BANNER: "true",
      },
    },
  );
  bundles.set(worker, readFileSync(join(out, "index.js"), "utf8"));
};

const hostsIn = (bundle: string) =>
  [
    ...new Set(
      [...bundle.matchAll(/\b(?:https?|wss?):\/\/([A-Za-z0-9.-]+)/g)].map(
        (match) => (match[1] ?? "").toLowerCase(),
      ),
    ),
  ].sort();

const bindingsOf = (worker: Worker) => {
  const parsed = ts.parseConfigFileTextToJson(
    "wrangler.jsonc",
    readFileSync(join(worker, "wrangler.jsonc"), "utf8"),
  );
  const config = (parsed.config ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(config).filter(([key]) => !notBindings.has(key)),
  );
};

beforeAll(async () => {
  await build("mcp-server");
  await build("auth");
});

afterAll(() => {
  for (const folder of folders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

describe("the built Worker bundle", () => {
  it("holds the seed and none of the evaluation labels", () => {
    const bundle = bundles.get("mcp-server") ?? "";
    expect(bundle).toContain(world.meta.description);
    expect(labelMarkers.length).toBe(13);
    expect(labelMarkers.filter((marker) => bundle.includes(marker))).toEqual(
      [],
    );
  });

  it.each(["mcp-server", "auth"] as const)(
    "of %s holds no line of the evaluation's faults",
    (worker) => {
      const bundle = bundles.get(worker) ?? "";
      expect(bundle.length).toBeGreaterThan(100_000);
      expect(bundle.includes(faultMarker)).toBe(false);
      expect(bundle.includes("unavailable_retry_after")).toBe(false);
      expect(faultKinds).toContain("unavailable_retry_after");
    },
  );

  it.each(["mcp-server", "auth"] as const)(
    "of %s holds no switch that lifts the 3-second limits",
    (worker) => {
      expect(bundles.get(worker) ?? "").not.toMatch(switchOfTheTests);
      expect(
        readFileSync("mcp-server/src/patience.fixture.ts", "utf8"),
      ).toMatch(switchOfTheTests);
    },
  );

  it.each(["mcp-server", "auth"] as const)(
    "of %s names no outside host but the ones on its list",
    (worker) => {
      expect(hostsIn(bundles.get(worker) ?? "")).toEqual([
        ...hostsAllowed[worker],
      ]);
    },
  );

  it("finds a host that a change puts into a bundle", () => {
    expect(
      hostsIn(
        'const a = "https://api.example.net/v1"; const b = `wss://Push.Example.com`;',
      ),
    ).toEqual(["api.example.net", "push.example.com"]);
  });
});

describe("the Workers' configuration", () => {
  it.each(["mcp-server", "auth"] as const)(
    "of %s names only the bindings on the plan's list",
    (worker) => {
      expect(bindingsOf(worker)).toEqual(bindingsAllowed[worker]);
    },
  );
});
