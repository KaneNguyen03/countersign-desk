import {
  type AccessRole,
  type ToolKind,
  escaped,
  markedDraft,
  toolKinds,
  toolNames,
  toolPermissions,
  toolScopes,
} from "@countersign-desk/core";

export const agentRoles = ["agent", "supervisor", "admin"] as const;

export type AgentRole = (typeof agentRoles)[number];

export const isAgentRole = (value: unknown): value is AgentRole =>
  agentRoles.some((role) => role === value);

export const scopeWords: Readonly<Record<string, string>> = {
  [toolScopes.read]:
    "Read tickets, customers, orders, the policy and proposals in the sandbox",
  [toolScopes.write]: "Add internal notes and set a ticket's priority and team",
  [toolScopes.propose]:
    "Propose replies, credits, closures and erasures, which a person must approve",
  [toolScopes.execute]: "Run a proposal once a person has approved it",
};

const kindWords: Readonly<Record<ToolKind, string>> = {
  read: "read",
  write: "write",
  propose: "propose",
  execute: "run what a person approved",
};

const roleNames: Readonly<Record<AgentRole, string>> = {
  agent: "Agent",
  supervisor: "Supervisor",
  admin: "Admin",
};

const toolsOf = (role: AccessRole) =>
  toolNames.filter((tool) => toolPermissions[role][tool] === "allow");

export const roleText = (role: AgentRole, scopes: readonly string[]) => {
  const tools = toolsOf(role).filter((tool) =>
    scopes.includes(toolScopes[toolKinds[tool]]),
  );
  const kinds = (["read", "write", "propose", "execute"] as const).filter(
    (kind) => tools.some((tool) => toolKinds[tool] === kind),
  );
  return `may call ${String(tools.length)} of the ${String(toolNames.length)} tools: ${kinds.map((kind) => kindWords[kind]).join(", ")}`;
};

export const layout = (title: string, main: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escaped(title)} · Countersign Desk</title>
<link rel="stylesheet" href="/authorize/assets/tokens.css">
<link rel="stylesheet" href="/authorize/assets/approval.css">
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="bar"><p class="brand">Countersign Desk <span>Sign-in</span></p></header>
<main id="main">
${main}
</main>
<footer class="foot"><p>Fictional company and people. Kettle &amp; Co., its customers, orders and messages are invented for this demo. Nothing here sends a real message. Times are UTC.</p></footer>
</body>
</html>
`;

export const messagePage = (heading: string, text: string) =>
  `<h1>${escaped(heading)}</h1><div id="news" class="news news-deny" role="alert" tabindex="-1" autofocus><p>${escaped(text)}</p></div>`;

const utc = (seconds: number) =>
  `${new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;

export interface ConsentFacts {
  readonly clientName: string;
  readonly clientDomain: string | null;
  readonly redirectHost: string;
  readonly redirectIsLoopback: boolean;
  readonly scopes: readonly string[];
  readonly sandboxEndsAt: number;
  readonly sameSandbox: boolean;
  readonly handle: string;
  readonly shown: number;
}

const scopeList = (scopes: readonly string[]) =>
  `<ul class="facts-list">${scopes
    .map(
      (scope) =>
        `<li>${escaped(scopeWords[scope] ?? "")} <span class="mono">(${escaped(scope)})</span></li>`,
    )
    .join("")}</ul>`;

export const mostNameCharacters = 100;

const shownName = (name: string) => {
  const characters = [...name];
  return characters.length <= mostNameCharacters
    ? markedDraft(name)
    : `${markedDraft(characters.slice(0, mostNameCharacters).join(""))}<span class="char-mark">[and ${String(characters.length - mostNameCharacters)} more characters]</span>`;
};

export const consentPage = (facts: ConsentFacts) => {
  const name = shownName(facts.clientName);
  const published =
    facts.clientDomain === null
      ? "It registered itself here."
      : `Its description is published at <strong>${markedDraft(facts.clientDomain)}</strong>.`;
  const host = `<strong class="mono">${markedDraft(facts.redirectHost)}</strong>`;
  const destination = facts.redirectIsLoopback
    ? `The sign-in goes back to ${host}: <strong>an app on this computer</strong>, where any program could be listening, whatever name it gives.`
    : `The sign-in goes back to ${host}.`;
  const roles = agentRoles
    .map(
      (role) =>
        `<div class="choice"><input type="radio" name="role" id="role-${role}" value="${role}"${role === "agent" ? " checked" : ""}><label for="role-${role}"><strong>${roleNames[role]}</strong></label></div>`,
    )
    .join("");
  return `<h1>Sign an agent in to Countersign Desk</h1>
<p class="lead">A demo with an invented shop. One visitor plays both sides: an agent works under one identity, and you sign its proposals on the approval page under another. In a shop these would be two people.</p>
<section aria-labelledby="who"><h2 id="who">Who asks</h2>
<p>An app that calls itself <strong>${name}</strong>; the name is its own claim. ${published}</p>
<p>${destination}</p>
<p><strong>Go on only if you started this sign-in from that app just now. If somebody sent you this link, refuse.</strong></p></section>
<section aria-labelledby="what"><h2 id="what">What it may do</h2>
${scopeList(facts.scopes)}
<p>It signs in as an agent, which ${escaped(roleText("agent", facts.scopes))}.</p></section>
<section aria-labelledby="sandbox"><h2 id="sandbox">Where it works</h2>
<p>In a sandbox: a copy of the shop made for this browser. Every other browser gets another one, but every app you sign in from this browser shares this one, each within what it asked for. No real message is sent: a reply lands in its outbox, never in a mailbox.</p>
<p>${facts.sameSandbox ? "This browser already has one, and the agent gets the same one." : "This browser gets one now."} This sign-in, and every token from it, ends at ${escaped(utc(facts.sandboxEndsAt))}, and the sandbox is deleted 24 hours after its first call. Signing in again from this browser keeps this sandbox until 30 minutes before that end; after that you get a new, empty one.</p></section>
<form method="post" action="/authorize" class="sign-in">
<input type="hidden" name="handle" value="${escaped(facts.handle)}">
<input type="hidden" name="shown" value="${String(facts.shown)}">
<details class="another-role"><summary>Sign it in under another role</summary>
<fieldset><legend>The role the agent's requests carry</legend>${roles}
<p class="note">Every role may call the same tools. The role changes only what the approval page and the audit log show beside the agent as the role of whoever asked. Approving takes the signer's own role on the approval page.</p></fieldset></details>
<div class="actions"><button class="button-primary" type="submit" name="decision" value="approve">Sign the agent in to this sandbox</button>
<button class="button-secondary" type="submit" name="decision" value="deny">Refuse: the app gets nothing</button></div>
</form>`;
};
