import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { recordingsFolder, recordingsIn } from "./recordings.ts";

const folders: string[] = [];

const folderWith = (index: unknown, ...recorded: readonly string[]) => {
  const folder = mkdtempSync(join(tmpdir(), "recordings-"));
  folders.push(folder);
  if (index !== undefined) {
    writeFileSync(join(folder, "index.json"), JSON.stringify(index));
  }
  for (const name of recorded) {
    mkdirSync(join(folder, name));
  }
  return folder;
};

afterEach(() => {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true });
  }
});

const glm = {
  model: "@cf/zai-org/glm-4.7-flash",
  folder: "glm",
  temperature: 0,
  seed: 7,
};

describe("the index of the recordings", () => {
  it("names none today, and no folder stands beside it", () => {
    expect(recordingsIn(recordingsFolder)).toEqual([]);
  });

  it("gives what it names, whether or not the folder is there, so a lost one is played and fails", () => {
    expect(recordingsIn(folderWith([glm], "glm"))).toEqual([glm]);
    expect(recordingsIn(folderWith([glm]))).toEqual([glm]);
  });

  it("stops the run at a folder it does not name, and where there is no index", () => {
    expect(() => recordingsIn(folderWith([], "glm"))).toThrow(
      "does not name what is recorded in glm",
    );
    expect(() => recordingsIn(folderWith(undefined))).toThrow();
  });
});
