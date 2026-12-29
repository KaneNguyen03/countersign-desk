import type { Rule } from "eslint";
import type * as ESTree from "estree";

const outsideGlobals = new Set([
  "fetch",
  "WebSocket",
  "EventSource",
  "XMLHttpRequest",
  "caches",
  "navigator",
  "require",
  "process",
]);

const globalObjects = new Set(["globalThis", "self", "window", "global"]);

const outsideModules = new Set([
  "cloudflare:sockets",
  "cloudflare:email",
  "node:http",
  "node:https",
  "node:http2",
  "node:net",
  "node:tls",
  "node:dgram",
  "node:module",
  "http",
  "https",
  "http2",
  "net",
  "tls",
  "dgram",
  "module",
]);

const nameOf = (node: ESTree.Node | null | undefined): string | null =>
  node?.type === "Identifier"
    ? node.name
    : node?.type === "Literal" && typeof node.value === "string"
      ? node.value
      : node?.type === "TemplateLiteral" && node.expressions.length === 0
        ? (node.quasis[0]?.value.cooked ?? null)
        : null;

const keyOf = (node: ESTree.MemberExpression | ESTree.Property) =>
  node.computed
    ? nameOf(node.type === "MemberExpression" ? node.property : node.key)
    : node.type === "MemberExpression"
      ? nameOf(node.property)
      : nameOf(node.key);

const isLiteralText = (node: ESTree.Node) =>
  (node.type === "Literal" && typeof node.value === "string") ||
  (node.type === "TemplateLiteral" && node.expressions.length === 0);

const rule: Rule.RuleModule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Nothing leaves the Worker but through the bindings the plan names, and every import is a literal one.",
    },
    schema: [
      {
        type: "object",
        properties: {
          receivers: { type: "array", items: { type: "string" } },
          unlinted: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      global:
        "`{{name}}` reaches outside the Worker; only the bindings the plan names may.",
      member:
        "`{{object}}.{{name}}` reaches outside the Worker; only the bindings the plan names may.",
      receiver:
        "`{{receiver}}.fetch` is not a binding on this workspace's list.",
      module: "`{{name}}` reaches outside the Worker.",
      dynamic:
        "An import whose name is not a literal cannot be checked; write the name out.",
      unlinted:
        "`{{name}}` is a test or fixture file, which this rule does not read; a source file may not import it.",
    },
  },
  create(context) {
    const options = (context.options[0] ?? {}) as {
      readonly receivers?: readonly string[];
      readonly unlinted?: readonly string[];
    };
    const receivers = new Set(options.receivers ?? []);
    const unlinted = (options.unlinted ?? []).map(
      (pattern) => new RegExp(pattern, "u"),
    );
    const source = context.sourceCode;
    const isGlobalObject = (node: ESTree.Node) =>
      node.type === "Identifier" && globalObjects.has(node.name);
    const checkModule = (node: ESTree.Node, name: string | null) => {
      if (name === null) {
        return;
      }
      if (outsideModules.has(name)) {
        context.report({ node, messageId: "module", data: { name } });
      } else if (unlinted.some((pattern) => pattern.test(name))) {
        context.report({ node, messageId: "unlinted", data: { name } });
      }
    };
    return {
      "Program:exit"(program) {
        for (const reference of source.getScope(program).through) {
          const name = reference.identifier.name;
          if (outsideGlobals.has(name)) {
            context.report({
              node: reference.identifier,
              messageId: "global",
              data: { name },
            });
          }
        }
      },
      MemberExpression(node) {
        const name = keyOf(node);
        if (name === null) {
          return;
        }
        if (isGlobalObject(node.object) && outsideGlobals.has(name)) {
          context.report({
            node,
            messageId: "member",
            data: { object: source.getText(node.object), name },
          });
          return;
        }
        if (
          name === "fetch" &&
          !isGlobalObject(node.object) &&
          node.parent.type === "CallExpression" &&
          node.parent.callee === node &&
          !receivers.has(source.getText(node.object))
        ) {
          context.report({
            node,
            messageId: "receiver",
            data: { receiver: source.getText(node.object) },
          });
        }
      },
      VariableDeclarator(node) {
        if (
          node.id.type !== "ObjectPattern" ||
          node.init === null ||
          node.init === undefined ||
          !isGlobalObject(node.init)
        ) {
          return;
        }
        for (const property of node.id.properties) {
          const name = property.type === "Property" ? keyOf(property) : null;
          if (name !== null && outsideGlobals.has(name)) {
            context.report({
              node: property,
              messageId: "member",
              data: { object: source.getText(node.init), name },
            });
          }
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          callee.object.type === "Identifier" &&
          callee.object.name === "Reflect" &&
          node.arguments.some(
            (argument, index) =>
              index > 0 &&
              node.arguments[0] !== undefined &&
              isGlobalObject(node.arguments[0]) &&
              outsideGlobals.has(nameOf(argument as ESTree.Node) ?? ""),
          )
        ) {
          context.report({
            node,
            messageId: "member",
            data: { object: "Reflect", name: "a global's fetch" },
          });
        }
      },
      ImportExpression(node) {
        if (!isLiteralText(node.source)) {
          context.report({ node, messageId: "dynamic" });
          return;
        }
        checkModule(node, nameOf(node.source));
      },
      ImportDeclaration(node) {
        checkModule(node, nameOf(node.source));
      },
      ExportAllDeclaration(node) {
        checkModule(node, nameOf(node.source));
      },
      ExportNamedDeclaration(node) {
        checkModule(node, nameOf(node.source ?? null));
      },
    };
  },
};

export default rule;
