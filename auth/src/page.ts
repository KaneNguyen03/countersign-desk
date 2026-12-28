import {
  type AccessRole,
  type ToolKind,
  escaped,
  markedDraft,
  signingRoleWords,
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

const signingRoles = ["supervisor", "admin"] as const;

export type SigningRole = (typeof signingRoles)[number];

export const isSigningRole = (value: unknown): value is SigningRole =>
  signingRoles.some((role) => role === value);

const mono = (text: string) => `<strong class="mono">${escaped(text)}</strong>`;

export interface PersonFacts {
  readonly site: string;
  readonly authHost: string;
  readonly code: string;
  readonly endsAt: number;
}

export const personPage = (facts: PersonFacts) => {
  const siteHost = new URL(facts.site).host;
  const roles = signingRoles
    .map(
      (role) =>
        `<div class="choice"><input type="radio" name="role" id="role-${role}" value="${role}" required><label for="role-${role}"><strong>${roleNames[role]}</strong> <span>${escaped(signingRoleWords[role])}</span></label></div>`,
    )
    .join("");
  return `<h1>Sign in to sign proposals on ${escaped(siteHost)}</h1>
<p class="lead">This page is on ${mono(facts.authHost)}, the sign-in of Countersign Desk. It signs you in on ${mono(siteHost)} as the person of this browser. Only a page on ${mono(siteHost)} can sign a proposal of this demo; a page on any other host cannot, whatever it shows.</p>
<section aria-labelledby="who"><h2 id="who">Who you are</h2>
<p>No password is asked for, and no name. This browser is known here by the cookie it got when it opened an agent's sign-in page. What is kept is a count of the day's sign-ins under a scrambled form of your address, and, in the sandbox, your session and each decision under the name of this browser's person, until the sandbox is deleted. You and any agent signed in from this browser share one sandbox under two names that never equal each other: the agent proposes, and you decide. Nobody can approve what they proposed themselves.</p></section>
<section aria-labelledby="until"><h2 id="until">For how long</h2>
<p>Every sign-in from this browser will end at ${escaped(utc(facts.endsAt))}, 24 hours after this browser got its cookie here; its sandbox is deleted 24 hours after its agent's first call. A session on ${mono(siteHost)} lasts 30 minutes, and never past that end.</p></section>
<form method="post" action="${escaped(facts.site)}/sign-in/back" class="sign-in">
<input type="hidden" name="code" value="${escaped(facts.code)}">
<fieldset><legend>Sign in as</legend>${roles}
<p class="note">One visitor plays both sides in this demo, so choose the role you want to sign with. It decides what you may approve.</p></fieldset>
<button class="button-primary" type="submit">Sign in on ${escaped(siteHost)}</button>
</form>
<p>This form works once, within 10 minutes, and only in the browser that started this sign-in on ${mono(siteHost)}.</p>
<p><a href="/sign-ins">See or end the sign-ins of this browser's agents</a></p>`;
};

export const noAgentPage = (site: string) => {
  const siteHost = new URL(site).host;
  return `<h1>No agent is signed in from this browser</h1>
<div id="news" class="news news-deny" role="alert" tabindex="-1" autofocus><p>This browser's 24 hours here have ended, or it has not opened an agent's sign-in page here, or it keeps no cookie from here. So it has no sandbox, and there is nobody to sign you in as. Nothing was changed.</p></div>
<p>Sign your agent in first, from its app and in this browser: add the server ${mono(`${site}/sandbox/mcp`)} and follow the sign-in page it opens. Then open the address the agent gives you for a proposal, in this same browser.</p>
<p>No password is asked for, here or there. Only a page on ${mono(siteHost)} can sign a proposal of this demo.</p>`;
};

export interface SignInFacts {
  readonly id: string;
  readonly app: string | null;
  readonly role: string | null;
  readonly scopes: readonly string[];
  readonly createdAt: number;
  readonly expiresAt: number | null;
}

export const endedPage = () =>
  `<h1>This sign-in was ended</h1>
<div id="news" class="news news-done" role="status" tabindex="-1" autofocus><p>The sign-in was ended, and its tokens were deleted. A request checked where this was done fails from now on. Cloudflare says KV, which keeps the tokens, can take 60 seconds or more to show a deletion in its other locations, so a request checked in one of those may still pass for that long.</p></div>
<p><a href="/sign-ins">Back to the sign-ins of this browser's agents</a></p>`;

export const gonePage = () =>
  `<h1>That sign-in had already ended</h1>
<div id="news" class="news news-deny" role="alert" tabindex="-1" autofocus><p>That sign-in had already ended, so nothing was changed.</p></div>
<p><a href="/sign-ins">Back to the sign-ins of this browser's agents</a></p>`;

export const signInsPage = (grants: readonly SignInFacts[]) => {
  const items = grants
    .map(
      (
        grant,
        index,
      ) => `<li class="card grant"><h2 id="grant-${String(index)}">${grant.app === null ? "An app that gave no name" : `An app that calls itself <strong>${shownName(grant.app)}</strong>`}</h2>
<p>${grant.app === null ? "" : "The name is its own claim. "}Signed in at ${escaped(utc(grant.createdAt))}${grant.role !== null && isAgentRole(grant.role) ? ` as ${escaped(roleNames[grant.role].toLowerCase())}` : ""}${grant.expiresAt === null ? "" : `, until ${escaped(utc(grant.expiresAt))}`}. It may:</p>
${scopeList(grant.scopes.filter((scope) => Object.hasOwn(scopeWords, scope)))}
<form method="post" action="/sign-ins"><input type="hidden" name="grant" value="${escaped(grant.id)}"><button class="button-secondary" type="submit" id="end-${String(index)}" aria-labelledby="end-${String(index)} grant-${String(index)}">End this sign-in</button></form></li>`,
    )
    .join("");
  return `<h1>The sign-ins of this browser's agents</h1>
<p class="lead">Each app signed in from this browser, until its sign-in ends. Ending one deletes its tokens, so it can call the sandbox no more until it is signed in again.</p>
${grants.length === 0 ? "<p>No agent is signed in from this browser now.</p>" : `<ul class="grants">${items}</ul>`}`;
};
