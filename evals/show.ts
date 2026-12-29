import { readResult, write } from "./src/files.ts";
import { asPage } from "./src/page.ts";
import { headline } from "./src/words.ts";

const [
  from = "evals/out/result.json",
  to = from.replace(/(?:\.json)?$/u, ".html"),
] = process.argv.slice(2);
const { file, card } = readResult(from);
write(to, asPage(card, file));
console.log(headline(card, file));
console.log(`\nWritten to ${to}`);
