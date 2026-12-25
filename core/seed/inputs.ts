import ts from "typescript";
import type { SeedInput } from "./assemble.ts";
import { authorship } from "./authored/authorship.ts";
import { catalogue } from "./authored/catalogue.ts";
import { customerNotes } from "./authored/customer-notes.ts";
import { firstNames, surnames } from "./authored/names.ts";
import { tickets } from "./authored/tickets.ts";

const articleDirectory = "core/seed/authored/articles";
const nameCheckDirectory = "core/seed/name-check";

export const publicFigureListNames = [
  "us-congress.txt",
  "widely-known.txt",
  "web-search.txt",
];

const read = (path: string) => {
  const text = ts.sys.readFile(path);
  if (text === undefined) {
    throw new Error(`Cannot read ${path}; run from the repository root`);
  }
  return text;
};

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export const readSeedInput = (): SeedInput => ({
  authorship,
  catalogue,
  firstNames,
  surnames,
  publicFigureLists: publicFigureListNames.map((name) => ({
    name,
    text: read(`${nameCheckDirectory}/${name}`),
  })),
  articles: ts.sys
    .readDirectory(articleDirectory, [".md"])
    .map((path) => ({ name: baseName(path), text: read(path) })),
  customerNotes,
  tickets,
});
