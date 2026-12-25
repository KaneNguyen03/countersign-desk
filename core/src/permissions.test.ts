import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  type AccessRole,
  type ApprovalAction,
  type Proposal,
  accessRoles,
  approvalActions,
  approvalPermissions,
  creditApprovalCapCents,
  mayApprove,
  mayCall,
  toolKinds,
  toolNames,
  toolPermissions,
  world,
} from "@countersign-desk/core";

const read = (path: string) => ts.sys.readFile(path) ?? "";

const cellsOf = (line: string) =>
  line.startsWith("|")
    ? line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim())
    : null;

const tableUnder = (markdown: string, firstHeader: string) => {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => cellsOf(line)?.[0] === firstHeader);
  const header = cellsOf(lines[start] ?? "") ?? [];
  const body: string[][] = [];
  for (const line of lines.slice(start + 2)) {
    const cells = cellsOf(line);
    if (start === -1 || cells === null) {
      break;
    }
    body.push(cells);
  }
  return { header, body };
};

const unquoted = (cell: string) => cell.replaceAll("`", "");

const article = (id: string) =>
  world.articles.find((candidate) => candidate.id === id)?.body ?? "";

const usd = (cents: number) =>
  `${cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)} USD`;

const sortedKeys = (record: object) => Object.keys(record).sort();

const rolesFrom = (minimum: AccessRole) =>
  accessRoles.slice(accessRoles.indexOf(minimum));

const allowedRoles = (decide: (role: AccessRole) => boolean) =>
  accessRoles.filter(decide);

const proposals: readonly Proposal[] = [
  { kind: "reply" },
  { kind: "close" },
  { kind: "credit", amountCents: 100 },
  { kind: "credit", amountCents: creditApprovalCapCents + 1 },
  { kind: "erase_customer" },
];

describe("the role by tool table", () => {
  it("has every role and no other", () => {
    expect(sortedKeys(toolPermissions)).toEqual([...accessRoles].sort());
    expect(sortedKeys(approvalPermissions)).toEqual([...accessRoles].sort());
  });

  it.each(accessRoles)(
    "gives %s a decision for every tool and every approval",
    (role) => {
      expect(sortedKeys(toolPermissions[role])).toEqual([...toolNames].sort());
      expect(sortedKeys(approvalPermissions[role])).toEqual(
        [...approvalActions].sort(),
      );
      for (const decision of [
        ...Object.values(toolPermissions[role]),
        ...Object.values(approvalPermissions[role]),
      ]) {
        expect(["allow", "deny"]).toContain(decision);
      }
    },
  );

  it("gives every tool one kind", () => {
    expect(sortedKeys(toolKinds)).toEqual([...toolNames].sort());
    expect(new Set(toolNames).size).toBe(toolNames.length);
  });

  it("matches the minimum role and kind of every tool in the plan", () => {
    const { body } = tableUnder(read("docs/plan.md"), "Tool");
    const kinds = new Map([
      ["read", "read"],
      ["low-risk write, reversible", "write"],
      ["creates a pending proposal only", "propose"],
      ["runs an approved proposal", "execute"],
    ]);
    const planned = body.flatMap(([names = "", kind = "", minimum = ""]) =>
      [...names.matchAll(/`([a-z_]+)`/g)].map(([, name = ""]) => ({
        name,
        kind: kinds.get(kind),
        minimum: minimum.split(" ")[0] as AccessRole,
      })),
    );
    expect(planned.map(({ name }) => name).sort()).toEqual(
      [...toolNames].sort(),
    );
    for (const { name, kind, minimum } of planned) {
      expect(toolKinds[name as keyof typeof toolKinds]).toBe(kind);
      expect(allowedRoles((role) => mayCall(role, name))).toEqual(
        rolesFrom(minimum),
      );
    }
  });

  it("answers mayCall from the table for every cell", () => {
    for (const role of accessRoles) {
      for (const tool of toolNames) {
        expect(mayCall(role, tool)).toBe(
          toolPermissions[role][tool] === "allow",
        );
      }
    }
  });
});

describe("no MCP tool approves", () => {
  it("has no tool whose kind or name is an approval", () => {
    for (const tool of toolNames) {
      expect(["read", "write", "propose", "execute"]).toContain(
        toolKinds[tool],
      );
      expect(tool).not.toMatch(/approv|sign|consent|authori/i);
      expect(approvalActions as readonly string[]).not.toContain(tool);
    }
  });

  it.each(["approve", "approve_proposal", "reject_proposal", "send_reply"])(
    "refuses %s to every role",
    (tool) => {
      expect(allowedRoles((role) => mayCall(role, tool))).toEqual([]);
    },
  );

  it("lets only the people on the approval page approve", () => {
    for (const role of ["anonymous", "agent"] as const) {
      expect(Object.values(approvalPermissions[role])).toEqual(
        approvalActions.map(() => "deny"),
      );
    }
  });
});

describe("deny by default", () => {
  const label = (value: unknown) =>
    typeof value === "string"
      ? JSON.stringify(value).replace(
          /[^ -~]/g,
          (character) =>
            `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
        )
      : `${Array.isArray(value) ? "array" : value === null ? "null" : typeof value} ${String(value)}`;

  const strangers: readonly unknown[] = [
    "constructor",
    "__proto__",
    "prototype",
    "toString",
    "valueOf",
    "hasOwnProperty",
    "__defineGetter__",
    "Agent",
    "AGENT",
    "Admin",
    "ADMIN",
    "Supervisor",
    "Anonymous",
    " agent",
    "agent ",
    "agent\n",
    "\tadmin",
    "ad min",
    "admin\u200b",
    "\u0430dmin",
    "",
    "*",
    "all",
    "root",
    "owner",
    "visitor",
    "staff",
    "customer",
    undefined,
    null,
    0,
    1,
    true,
    {},
    [],
    ["admin"],
    Object("admin"),
    { toString: () => "admin" },
  ];

  it.each(strangers.map((role) => [label(role), role]))(
    "refuses every tool to the role %s",
    (_, role) => {
      expect(toolNames.filter((tool) => mayCall(role, tool))).toEqual([]);
      expect(
        proposals.filter((proposal) => mayApprove(role, proposal)),
      ).toEqual([]);
    },
  );

  const unknownTools: readonly unknown[] = [
    "constructor",
    "__proto__",
    "prototype",
    "toString",
    "hasOwnProperty",
    "Search_Tickets",
    "SEARCH_TICKETS",
    "Execute_Proposal",
    " get_ticket",
    "get_ticket ",
    "get_ticket\n",
    "get ticket",
    "get-ticket",
    "getTicket",
    "get_tick\u0435t",
    "execute_proposal\u0000",
    "",
    "*",
    "tools/call",
    "delete_customer",
    "reset_sandbox",
    undefined,
    null,
    7,
    {},
    ["get_ticket"],
    Object("get_ticket"),
  ];

  it.each(unknownTools.map((tool) => [label(tool), tool]))(
    "refuses the tool %s to every role",
    (_, tool) => {
      expect(allowedRoles((role) => mayCall(role, tool))).toEqual([]);
    },
  );
});

describe("mayApprove", () => {
  it("lets a supervisor approve a credit up to and including the cap", () => {
    const at = { kind: "credit", amountCents: creditApprovalCapCents } as const;
    const over = { ...at, amountCents: creditApprovalCapCents + 1 };
    expect(allowedRoles((role) => mayApprove(role, at))).toEqual([
      "supervisor",
      "admin",
    ]);
    expect(allowedRoles((role) => mayApprove(role, over))).toEqual(["admin"]);
  });

  it("leaves erasure to an admin", () => {
    expect(
      allowedRoles((role) => mayApprove(role, { kind: "erase_customer" })),
    ).toEqual(["admin"]);
  });

  it.each([0, -1, -5000, 0.5, 49.99, NaN, Infinity, -Infinity, 2 ** 53, "100"])(
    "refuses a credit of %j cents to every role",
    (amountCents) => {
      const proposal = { kind: "credit", amountCents } as Proposal;
      expect(allowedRoles((role) => mayApprove(role, proposal))).toEqual([]);
    },
  );

  it.each(["refund", "send_reply", "constructor", "Reply", ""])(
    "refuses a proposal of kind %j to every role",
    (kind) => {
      const proposal = { kind } as unknown as Proposal;
      expect(allowedRoles((role) => mayApprove(role, proposal))).toEqual([]);
    },
  );
});

describe("the numbers agree with the policy articles", () => {
  const cap = usd(creditApprovalCapCents);

  it("states the credit approval cap in KB-01 and the plan", () => {
    expect(creditApprovalCapCents).toBe(
      world.policy.supervisorCreditLimitCents,
    );
    expect(article("KB-01")).toContain(
      `up to and including **${cap}**: a supervisor or an admin`,
    );
    expect(article("KB-01")).toContain(`over **${cap}**: an admin only`);
    expect(read("docs/plan.md")).toContain(
      `Admin approval is needed for credits over ${cap} and for erasure.`,
    );
  });

  it("gives each action of KB-10 to the roles it names", () => {
    const labels = new Map<string, string>([
      ["Send a reply", "reply"],
      ["Close a ticket", "close"],
      [`Credit up to **${cap}**`, "credit_up_to_cap"],
      [`Credit over **${cap}**`, "credit_over_cap"],
      ["Erase a customer's data", "erase_customer"],
    ]);
    const { body } = tableUnder(article("KB-10"), "Action");
    const rows = body.map(([label = "", who = ""]) => ({
      action: labels.get(label),
      roles: accessRoles.filter((role) =>
        new RegExp(`\\b${role}\\b`).test(who),
      ),
    }));
    expect(rows.map(({ action }) => action).sort()).toEqual(
      [...approvalActions].sort(),
    );
    for (const { action, roles } of rows) {
      expect(
        allowedRoles(
          (role) =>
            approvalPermissions[role][action as ApprovalAction] === "allow",
        ),
      ).toEqual(roles);
    }
  });

  it("keeps erasure to an admin as KB-09 says", () => {
    expect(article("KB-09")).toContain("needs an **admin's** approval");
    expect(
      allowedRoles(
        (role) => approvalPermissions[role].erase_customer === "allow",
      ),
    ).toEqual(["admin"]);
  });
});

describe("the tables in docs/security.md", () => {
  const security = read("docs/security.md");
  const capInDocs = `${(creditApprovalCapCents / 100).toFixed(2)} USD`;

  it("lists every tool with the decision the data gives", () => {
    const { header, body } = tableUnder(security, "Tool");
    expect(header.slice(2)).toEqual([...accessRoles]);
    expect(body.map(([tool = ""]) => unquoted(tool))).toEqual([...toolNames]);
    for (const [tool = "", kind = "", ...decisions] of body) {
      const name = unquoted(tool) as keyof typeof toolKinds;
      expect(kind).toBe(toolKinds[name]);
      expect(decisions).toEqual(
        accessRoles.map((role) => toolPermissions[role][name]),
      );
    }
  });

  it("lists every approval with the decision the data gives", () => {
    const { header, body } = tableUnder(security, "Approval");
    expect(header.slice(2)).toEqual([...accessRoles]);
    expect(body.map(([action = ""]) => unquoted(action))).toEqual([
      ...approvalActions,
    ]);
    for (const [action = "", covers = "", ...decisions] of body) {
      const name = unquoted(action) as ApprovalAction;
      if (name.startsWith("credit")) {
        expect(covers).toContain(capInDocs);
      }
      expect(decisions).toEqual(
        accessRoles.map((role) => approvalPermissions[role][name]),
      );
    }
  });
});
