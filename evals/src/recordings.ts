import { existsSync, readFileSync, readdirSync } from "node:fs";
import { recorded } from "./contestants.ts";
import type { Contestant } from "./runner.ts";

export interface Recording {
  readonly model: string;
  readonly folder: string;
  readonly temperature: number | null;
  readonly seed: number | null;
}

export const recordingsFolder = "evals/recordings";

export const recordingsIn = (folder: string): readonly Recording[] => {
  const named = JSON.parse(
    readFileSync(`${folder}/index.json`, "utf8"),
  ) as readonly Recording[];
  const strays = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => !named.some((entry) => entry.folder === name));
  if (strays.length > 0) {
    throw new Error(
      `${folder}/index.json does not name what is recorded in ${strays.join(", ")}`,
    );
  }
  return named;
};

export const playerOf = (folder: string, recording: Recording): Contestant =>
  recorded(recording, (id) => {
    const path = `${folder}/${recording.folder}/${id}.json`;
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  });
