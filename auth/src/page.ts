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
    "read tickets, customers, orders, the policy and proposals in the sandbox",
  [toolScopes.write]: "add internal notes and set a ticket's priority and team",
  [toolScopes.propose]:
    "propose replies, credits, closures and erasures, which a person must approve",
  [toolScopes.execute]: "run a proposal once a person has approved it",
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

export const roleText = (role: AgentRole) => {
  const tools = toolsOf(role);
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

export const messagePage = (heading: string, text: string, tone = "alert") =>
  `<div id="news" class="news news-${tone === "alert" ? "deny" : "done"}" role="${tone === "alert" ? "alert" : "status"}" tabindex="-1" autofocus><p>${escaped(heading)}</p></div><h1>${escaped(heading)}</h1><p class="lead">${escaped(text)}</p>`;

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
        `<li><span class="mono">${escaped(scope)}</span>: ${escaped(scopeWords[scope] ?? "")}</li>`,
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
  const who =
    facts.clientDomain === null
      ? `It registered itself here, so nothing checks that name.`
      : `Its description is published at <strong>${markedDraft(facts.clientDomain)}</strong>, a host the app's makers control; the name is still their own claim.`;
  const destination = facts.redirectIsLoopback
    ? `<p>The sign-in goes back to <strong class="mono">${markedDraft(facts.redirectHost)}</strong>: <strong>an app on this computer</strong>. Any program on this computer could be listening there, whatever name it gives, so go on only if you started this sign-in from that app just now.</p>`
    : `<p>The sign-in goes back to <strong class="mono">${markedDraft(facts.redirectHost)}</strong>. Go on only if that is the app you are signing in.</p>`;
  const roles = agentRoles
    .map(
      (role) =>
        `<div class="choice"><input type="radio" name="role" id="role-${role}" value="${role}"${role === "agent" ? " checked" : ""}><label for="role-${role}"><strong>${roleNames[role]}</strong> <span>${escaped(roleText(role))}</span></label></div>`,
    )
    .join("");
  return `<h1>Sign an agent in to Countersign Desk</h1>
<p class="lead">This is a demo with an invented shop, Kettle &amp; Co. One visitor plays both sides here: an agent asks under one identity, and you sign its proposals on the approval page under another. In a shop these would be two people.</p>
<section aria-labelledby="who"><h2 id="who">Who asks</h2>
<p>An app that calls itself <strong>${name}</strong>. ${who}</p>
${destination}</section>
<section aria-labelledby="what"><h2 id="what">What it asks for</h2>
${scopeList(facts.scopes)}</section>
<section aria-labelledby="sandbox"><h2 id="sandbox">Where it works</h2>
<p>In a sandbox: a private copy of the shop made for this browser. Its changes are its own, nobody else sees them, and nothing leaves it: a reply lands in its outbox, never in a mailbox. A sandbox is deleted with everything in it 24 hours after its first call. ${facts.sameSandbox ? "This browser already has one, and the agent gets the same one." : "This browser gets one now."} This sign-in, and every token from it, ends at ${escaped(utc(facts.sandboxEndsAt))}; signing in again from this browser before then keeps the same sandbox.</p></section>
<form method="post" action="/authorize" class="sign-in">
<input type="hidden" name="handle" value="${escaped(facts.handle)}">
<input type="hidden" name="shown" value="${String(facts.shown)}">
<fieldset><legend>The role the agent gets</legend>${roles}
<p class="note">The policy table gives each role its tools. Whoever signs on the approval page needs their own role there: a supervisor approves up to 50.00 USD, an admin everything, and nobody approves what they proposed.</p></fieldset>
<div class="actions"><button class="button-primary" type="submit" name="decision" value="approve">Sign the agent in to this sandbox</button>
<button class="button-quiet" type="submit" name="decision" value="deny">Refuse: the app gets nothing</button></div>
</form>`;
};
