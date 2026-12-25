# The no-comments rule: tracked files under ignored paths, and RFC links

This fix is not a plan entry. It closes two routes past `local/no-comments` that the review of the same rule in [contact-sheet pull request 8](https://github.com/KaneNguyen03/contact-sheet/pull/8#pullrequestreview-6509898530) found there, and that have the same shape here. It also corrects one passage of `docs/data.md`, from the review of [pull request 3](https://github.com/KaneNguyen03/countersign-desk/pull/3#pullrequestreview-6509914723) (N1).

Environment: Node 26.13.1, npm 11.20.0, `npm ci` from the committed lock, `main` at `7443968`. Every command ran under `nice -n 10`, one at a time.

## The routes on `main` and on this branch

Each row was planted in the working tree. The files in rows C1, C3 and C4 were staged with `git add -f` and never committed. Then `npm run lint`, `npm run typecheck` and `npm test` ran, the row was reverted, and `git status` was checked clean. Cells are exit codes; a dash means the command was not run.

| Row | Planted                                                                                                                                   | `main`: lint / types / test | This branch: lint / types / test |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------------- |
| C3  | `auth/.wrangler/notes.ts`, force-added, holding the narration `// this loop is slow because the vendor API is flaky`, imported by nothing | 0 / 0 / 0                   | 0 / 0 / 1                        |
| C5  | `core/src/probe.ts`: `// see https://datatracker.ietf.org/person/someone`                                                                 | 0 / - / -                   | 1 / - / -                        |
| C6  | `core/src/probe.ts`: `// see https://www.rfc-editor.org/about/`                                                                           | 0 / - / -                   | 1 / - / -                        |
| C1  | `mcp-server/.wrangler/hidden.ts`, force-added, `// @ts-nocheck` above a type error, imported from `mcp-server/src/hidden-entry.ts`        | 0 / 2 / 0                   | 0 / 2 / 1                        |
| C4  | `core/src/node_modules/hidden.ts`, force-added, `// @ts-nocheck` above a type error, imported from `core/src/hidden-entry.ts`             | 0 / 0 / 1                   | 0 / 0 / 1                        |

- C3: ESLint ignores the folder, so the comment was never checked and every gate passed. On this branch the new test fails with `× finds no tracked source file under a path ESLint ignores, except the generated Worker types` (`Tests 1 failed | 149 passed (150)`).
- C5 and C6: on `main` a link on either host kept a plain comment with any path. On this branch `local/no-comments` refuses both.
- C1 is not a type-check route here. `tsc -b` fails with `TS6307` because every project is composite and lists its own files. The control without the pragma fails the same way. The same holds for `web/dist/hidden.ts` imported from `web/hidden-entry.ts` (`TS6307`, exit 2 on `main`). This branch adds a `test` failure as well.
- C4 was already caught on `main` by the test that reads the disk. On this branch both coverage tests fail.

## Tests

The two RFC tests, against the old rule:

```text
× refuses a Datatracker link that is not an RFC
× refuses an RFC Editor link that is not an RFC
Tests  2 failed | 105 passed (107)
```

With the change: `Tests 107 passed (107)` in `eslint-rules`. A kept case covers `https://datatracker.ietf.org/doc/html/rfc2606#section-3`. The generated `worker-configuration.d.ts` files cite RFCs with `.html` paths, but they are excluded.

The new git test, checked by mutation:

| Mutation                                                        | Result                                              |
| --------------------------------------------------------------- | --------------------------------------------------- |
| `GIT_DIR=/nonexistent-git-dir`                                  | fails: `fatal: not a git repository`                |
| `GIT_INDEX_FILE=/nonexistent-index` (git answers with no files) | fails: `expected [] to include 'core/src/index.ts'` |

## `docs/data.md`

The passage on credits said that when two lines cost the same, the check "relies on the cap alone". `creditedBefore` in `core/seed/validate.ts` takes the first line whose paid price equals the refund (`indexOf`), so it treats that line as credited. The next sentence gave the `totals` validator as the reason neither case occurs; that validator refuses only a refund that matches no line. The passage now says both. Its last sentence was checked with `paidLineCents` over the 160 seeded orders: one order, KC-10497, has two lines at the same price (12.00 and 12.00), and its `refundedCents` is 0. No partly refunded order matches two lines.

## Gates on this branch

| Command             | Exit | Result                                                             |
| ------------------- | ---- | ------------------------------------------------------------------ |
| `npm run lint`      | 0    | `All matched files use Prettier code style!`                       |
| `npm run typecheck` | 0    |                                                                    |
| `npm test`          | 0    | `Test Files 9 passed (9)`, `Tests 150 passed (150)`; 146 on `main` |
| `npm run build`     | 0    |                                                                    |

No existing source file was refused by the narrowed RFC rule.

## Limits

- `npm run typecheck` on its own still honours `@ts-nocheck`. C3 and C4 are caught by `test`, not by `lint`.
- The git test reads the index, staged or committed. A local untracked file under an ignored path passes every local gate until it is added.
- The plants were never pushed, so their behaviour in CI is inferred from the git test reading the index.
