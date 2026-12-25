import type { Rule, SourceCode } from "eslint";

type Comment = ReturnType<SourceCode["getAllComments"]>[number];

const documentationHosts = new Set([
  "developers.cloudflare.com",
  "developer.mozilla.org",
  "nodejs.org",
  "docs.npmjs.com",
  "www.typescriptlang.org",
  "eslint.org",
  "typescript-eslint.io",
  "prettier.io",
  "vitest.dev",
  "vite.dev",
  "docs.github.com",
  "modelcontextprotocol.io",
  "www.rfc-editor.org",
  "datatracker.ietf.org",
]);

const linkOnHost = /^https:\/\/([a-z0-9.-]+)\/\S+$/;
const linkToThisRepository =
  /^https:\/\/github\.com\/KaneNguyen03\/countersign-desk\/(?:issues|pull)\/\d+(?:#\S+)?$/;

const licenceLine =
  /^(?:SPDX-License-Identifier: \S+(?: (?:AND|OR|WITH) \S+)*|Copyright (?:\(c\) )?\d{4}(?:-\d{4})? \S.*)$/;

const ruleNames = String.raw`[@\w][\w@/.-]*(?:, [@\w][\w@/.-]*)*`;
const lineSuppression = new RegExp(
  String.raw`^ eslint-disable(?:-next-line|-line) (${ruleNames}) -- \S.*$`,
);
const blockSuppression = new RegExp(
  String.raw`^ eslint-disable (${ruleNames}) -- \S[^\n]* $`,
);
const blockEnable = new RegExp(String.raw`^ eslint-enable (${ruleNames}) $`);
const expectErrorWithReason = /^ @ts-expect-error \S/;
const tripleSlashReference = /^\/ <reference (?:path|types|lib)="[^"\s]+" \/>$/;
const docComment = /^\*(?!\*)[\s\S]*[^\s*]/;
const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const isLicence = (comment: Comment) => {
  const lines = comment.value
    .split("\n")
    .map((line) => line.replace(/^\s*\*?\s*/, "").trimEnd())
    .filter((line) => line !== "");
  return lines.length > 0 && lines.every((line) => licenceLine.test(line));
};

const hasKeptLink = (comment: Comment) =>
  comment.value
    .split(/\s+/)
    .some(
      (token) =>
        linkToThisRepository.test(token) ||
        documentationHosts.has(linkOnHost.exec(token)?.[1] ?? ""),
    );

const isJustifiedDirective = (comment: Comment) => {
  const match =
    comment.type === "Line"
      ? lineSuppression.exec(comment.value)
      : (blockSuppression.exec(comment.value) ??
        blockEnable.exec(comment.value));
  const names = match?.[1];
  return (
    names !== undefined && !names.split(", ").includes("local/no-comments")
  );
};

const rule: Rule.RuleModule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Disallow code comments except the kept kinds listed in AGENTS.md",
    },
    messages: {
      comment:
        "Remove this comment and let names, types and structure say it. AGENTS.md lists the comments that may stay.",
      stringStatement:
        "Remove this string statement: a string used as a comment counts as a comment.",
    },
    schema: [],
  },
  create(context) {
    const { sourceCode } = context;
    const inTestFile = testFile.test(context.filename);

    const isLeading = (comment: Comment) =>
      sourceCode.getTokenBefore(comment) === null;

    const documentsExportedDeclaration = (comment: Comment) => {
      const next = sourceCode.getTokenAfter(comment, { includeComments: true });
      if (next?.type !== "Keyword" || next.value !== "export") {
        return false;
      }
      const node = sourceCode.getNodeByRangeIndex(next.range[0]);
      return (
        node?.type === "ExportDefaultDeclaration" ||
        (node?.type === "ExportNamedDeclaration" && Boolean(node.declaration))
      );
    };

    const isKept = (comment: Comment) =>
      (isLeading(comment) && isLicence(comment)) ||
      hasKeptLink(comment) ||
      isJustifiedDirective(comment) ||
      (comment.type === "Line" && expectErrorWithReason.test(comment.value)) ||
      (comment.type === "Line" &&
        isLeading(comment) &&
        tripleSlashReference.test(comment.value)) ||
      (comment.type === "Block" &&
        !inTestFile &&
        docComment.test(comment.value) &&
        documentsExportedDeclaration(comment));

    return {
      Program() {
        for (const comment of sourceCode.getAllComments()) {
          if (!isKept(comment)) {
            context.report({
              loc: sourceCode.getLoc(comment),
              messageId: "comment",
            });
          }
        }
      },
      ExpressionStatement(node) {
        const { expression } = node;
        if (
          expression.type === "TemplateLiteral" ||
          (expression.type === "Literal" &&
            typeof expression.value === "string")
        ) {
          context.report({ node, messageId: "stringStatement" });
        }
      },
    };
  },
};

export default rule;
