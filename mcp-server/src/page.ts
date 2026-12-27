import {
  type Order,
  calendarDaysBetween,
  mayApprove,
  paidLineCents,
  windowStart,
  world,
} from "@countersign-desk/core";
import type { SignInChoice } from "./sign-in.ts";
import {
  type PageItem,
  type ProposalView,
  type RefusalReason,
  type Session,
  type SigningRole,
  refusalReasons,
  seedOrder,
  seedTicket,
} from "./store.ts";

export const escaped = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ] ?? "",
  );

const visibleMarks =
  /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\u2800\u3164\p{Default_Ignorable_Code_Point}\p{Cc}]/u;

const mostCombining = 4;

const codePoint = (character: string) =>
  `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

export const markedDraft = (text: string) => {
  let out = "";
  let combining = 0;
  let hidden = 0;
  const flush = () => {
    if (hidden > 0) {
      out += `<span class="char-mark">[${String(hidden)} more combining marks]</span>`;
      hidden = 0;
    }
  };
  for (const character of text) {
    if (/\p{M}/u.test(character)) {
      combining += 1;
      if (combining > mostCombining) {
        hidden += 1;
        continue;
      }
      out += escaped(character);
      continue;
    }
    flush();
    combining = 0;
    out +=
      character === "\n" || character === "\t"
        ? character
        : visibleMarks.test(character)
          ? `<span class="char-mark">[${codePoint(character)}]</span>`
          : escaped(character);
  }
  flush();
  return out;
};

export const reasonLabels: Readonly<Record<RefusalReason, string>> = {
  wrong_facts: "Wrong facts",
  off_policy: "Off policy",
  tone: "Tone",
  not_needed_now: "Not needed now",
};

const reasonHints: Readonly<Record<RefusalReason, string>> = {
  wrong_facts: "something it states is not in the records",
  off_policy: "a policy article does not allow it",
  tone: "the words are not how the shop writes",
  not_needed_now: "the case does not need it",
};

export const dollars = (cents: number) => `${(cents / 100).toFixed(2)} USD`;

export const utc = (iso: string | null) =>
  iso === null ? "" : `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

const day = (iso: string | null) => (iso === null ? "none" : iso.slice(0, 10));

export type Notice =
  | "approved"
  | "refused"
  | "already_decided"
  | "mismatch"
  | "expired"
  | "role"
  | "self"
  | "hidden"
  | "reason";

export const notices: readonly Notice[] = [
  "approved",
  "refused",
  "already_decided",
  "mismatch",
  "expired",
  "role",
  "self",
  "hidden",
  "reason",
];

export const titleOf = (proposal: ProposalView) => {
  switch (proposal.kind) {
    case "credit":
      return `Credit ${dollars(proposal.credit?.amountCents ?? 0)} on ${proposal.credit?.orderId ?? ""}`;
    case "reply":
      return `Reply on ${proposal.ticket}`;
    case "close":
      return `Close ${proposal.ticket}`;
    case "erase_customer":
      return `Erase ${proposal.customer ?? ""}`;
  }
};

const actionOf = (proposal: ProposalView) => {
  switch (proposal.kind) {
    case "credit":
      return `the credit of ${dollars(proposal.credit?.amountCents ?? 0)}`;
    case "reply":
      return `the reply on ${proposal.ticket}`;
    case "close":
      return `closing ${proposal.ticket}`;
    case "erase_customer":
      return `erasing ${proposal.customer ?? ""}`;
  }
};

export type ItemState =
  | "waiting"
  | "above_role"
  | "own"
  | "hidden"
  | "approved"
  | "ran"
  | "refused"
  | "expired";

export const stateOf = (item: PageItem, session: Session): ItemState => {
  const { proposal } = item;
  switch (proposal.status) {
    case "executed":
      return "ran";
    case "rejected":
      return "refused";
    case "expired":
      return "expired";
    case "approved":
      return "approved";
    case "pending":
      return item.proposer === session.subject
        ? "own"
        : item.hidesErasedText
          ? "hidden"
          : mayApprove(
                session.role,
                proposal.kind === "credit"
                  ? {
                      kind: "credit",
                      amountCents: proposal.credit?.amountCents,
                    }
                  : { kind: proposal.kind },
              )
            ? "waiting"
            : "above_role";
  }
};

const stateTags: Readonly<Record<ItemState, readonly [string, string]>> = {
  waiting: ["await", "Waiting for you"],
  above_role: ["await", "Above your role"],
  own: ["await", "Your own proposal"],
  hidden: ["deny", "Cannot run as written"],
  approved: ["done", "Approved, not run yet"],
  ran: ["done", "Ran"],
  refused: ["deny", "Refused"],
  expired: ["muted", "Expired"],
};

const stateSentence = (item: PageItem, state: ItemState, role: SigningRole) => {
  const { proposal } = item;
  switch (state) {
    case "waiting":
      return `This waits for your decision until ${utc(proposal.expiresAt)}. Approve it to let the agent run it once, or refuse it with a reason.`;
    case "above_role":
      return `This needs an ${proposal.approvalNeeds ?? "admin"}'s approval and you are signed in as ${role}, so only refusing is offered. An admin can approve it until ${utc(proposal.expiresAt)}.`;
    case "own":
      return "You proposed this, so you may not decide it: neither approving nor refusing is offered. Somebody else must decide it.";
    case "hidden":
      return "This reply names a customer erased in this sandbox, so part of it is hidden from you and it cannot run as written. Only refusing is offered; the agent must reword it.";
    case "approved":
      return `Approved at ${utc(proposal.decidedAt)}. It has not run yet: the agent runs it once with execute_proposal, until ${utc(proposal.expiresAt)}.`;
    case "ran":
      return `It ran at ${utc(proposal.executedAt)}.`;
    case "refused":
      return `Refused at ${utc(proposal.decidedAt)}, for this reason: ${proposal.refusalReason === null ? "none given" : reasonLabels[proposal.refusalReason]}. The agent reads the reason with get_proposal.`;
    case "expired":
      return `It expired at ${utc(proposal.expiresAt)} without running. The agent must propose it again.`;
  }
};

const noticeSentence = (notice: Notice, id: string) => {
  switch (notice) {
    case "approved":
      return `You approved ${id}. It runs once when the agent calls execute_proposal.`;
    case "refused":
      return `You refused ${id}. The agent reads your reason with get_proposal.`;
    case "already_decided":
      return `Somebody else decided ${id} while you were reading it. Nothing was signed by you; here is what they decided.`;
    case "mismatch":
      return `${id} is not what you were shown: it changed, or the sandbox was reset. Nothing was signed. Read it again before you decide.`;
    case "expired":
      return `${id} expired before your decision arrived. Nothing was signed.`;
    case "role":
      return `Your role may not approve ${id}. Nothing was signed.`;
    case "self":
      return `You proposed ${id}, so you may not decide it. Nothing was signed.`;
    case "hidden":
      return `${id} names a customer erased in this sandbox and cannot run as written. Nothing was signed.`;
    case "reason":
      return "Choose a reason before you refuse. Nothing was signed.";
  }
};

export const signedInBlock = (session: Session, signOutToken: string) =>
  `<div class="who"><p>Signed in as <strong>${escaped(session.subject)}</strong>, ${escaped(session.role)}, until ${escaped(utc(session.endsAt))}</p><form method="post" action="/sign-out"><input type="hidden" name="token" value="${escaped(signOutToken)}"><button class="button-quiet" type="submit">Sign out</button></form></div>`;

export const layout = (
  title: string,
  header: string,
  main: string,
) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escaped(title)} · Countersign Desk</title>
<link rel="stylesheet" href="/approve/assets/tokens.css">
<link rel="stylesheet" href="/approve/assets/approval.css">
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<header class="bar"><p class="brand">Countersign Desk <span>Approval</span></p>${header}</header>
<main id="main">
${main}
</main>
<footer class="foot"><p>Fictional company and people. Kettle &amp; Co., its customers, orders and messages are invented for this demo. Nothing here sends a real message. Times are UTC.</p></footer>
</body>
</html>
`;

export const newsBlock = (text: string, tone: "status" | "alert") =>
  `<div id="news" class="news news-${tone === "alert" ? "deny" : "done"}" role="${tone}" tabindex="-1" autofocus><p>${escaped(text)}</p></div>`;

const order = (item: PageItem): Order | undefined =>
  item.proposal.credit === null
    ? undefined
    : seedOrder(item.proposal.credit.orderId);

const creditFacts = (item: PageItem, items: readonly PageItem[]) => {
  const credit = item.proposal.credit;
  const record = order(item);
  const ticket = seedTicket(item.proposal.ticket);
  if (credit === null || record === undefined || ticket === undefined) {
    return "";
  }
  const earlier =
    credit.firstTicketId === null ? ticket : seedTicket(credit.firstTicketId);
  const start = windowStart(
    record,
    (earlier ?? ticket).messages
      .filter((message) => message.from === "customer")
      .map((message) => message.at),
    world.meta.asOf,
  );
  const paid = paidLineCents(record);
  const waiting = items.filter(
    (other) =>
      other !== item &&
      other.proposal.kind === "credit" &&
      other.proposal.credit?.orderId === credit.orderId &&
      other.proposal.status === "approved",
  );
  const lines = record.lines
    .map((line, index) => {
      const asked = credit.items.find((entry) => entry.sku === line.sku);
      return `<tr><th scope="row"><span class="mono">${escaped(line.sku)}</span> ${escaped(line.name)}</th><td>${String(line.quantity)}</td><td class="mono">${dollars(paid[index] ?? 0)}</td><td>${asked === undefined ? "" : String(asked.quantity)}</td></tr>`;
    })
    .join("");
  const days =
    record.deliveredAt === null
      ? null
      : calendarDaysBetween(record.deliveredAt, start);
  const checks = [
    `The order is the ticket's customer's, ${escaped(ticket.customer)}. <span class="article">KB-08</span>`,
    record.deliveredAt === null
      ? `Not delivered: shipped ${day(record.shippedAt)}. The 30-day window does not apply. <span class="article">KB-01</span>`
      : `Delivered ${day(record.deliveredAt)}; the window counts to ${day(start)}${credit.firstTicketId === null ? "" : `, the first message of the earlier ticket ${escaped(credit.firstTicketId)}`}: ${String(days)} days of 30. <span class="article">KB-01</span>`,
    credit.basis === "lost-parcel"
      ? `Lost parcel: the server checks only the days since shipping or delivery and that nothing on the order was credited before. Whether it arrived is yours to judge. <span class="article">KB-04</span>`
      : credit.basis === "cancelled-before-shipping"
        ? `Cancelled before shipping: the order has not shipped. <span class="article">KB-05</span>`
        : `Items: the server checked they are on the order and not credited before. <span class="article">KB-01</span>`,
    `${dollars(credit.amountCents)} is the amount the policy allows for this, computed by the server. <span class="article">KB-01</span>`,
    `Up to 50.00 USD a supervisor may approve; above it, only an admin. This needs: ${escaped(item.proposal.approvalNeeds ?? "nobody")}. <span class="article">KB-10</span>`,
  ];
  return `<h3>The order</h3>
<table class="lines"><caption>Lines of ${escaped(record.id)}, placed ${day(record.placedAt)}</caption><thead><tr><th scope="col">Item</th><th scope="col">Bought</th><th scope="col">Paid</th><th scope="col">In this credit</th></tr></thead><tbody>${lines}</tbody></table>
<dl class="facts"><dt>Shipped</dt><dd>${day(record.shippedAt)}</dd><dt>Delivered</dt><dd>${day(record.deliveredAt)}</dd><dt>Window counts from</dt><dd>${day(start)}${credit.firstTicketId === null ? "" : ` (earlier ticket ${escaped(credit.firstTicketId)})`}</dd><dt>Credited already</dt><dd class="mono">${dollars(credit.orderCreditedCents)}</dd><dt>Approved and not run</dt><dd>${waiting.length === 0 ? "none" : waiting.map((other) => `<a href="/approve/${escaped(other.proposal.id)}">${escaped(other.proposal.id)}</a>, ${dollars(other.proposal.credit?.amountCents ?? 0)}`).join("; ")}</dd></dl>
<h3>Against the policy</h3><ul class="checks">${checks.map((check) => `<li>${check}</li>`).join("")}</ul>`;
};

const changeBlock = (item: PageItem, items: readonly PageItem[]) => {
  const { proposal } = item;
  switch (proposal.kind) {
    case "credit": {
      const credit = proposal.credit;
      const now = credit?.orderCreditedCents ?? 0;
      return `<table class="change"><caption>Now, and after it runs</caption><thead><tr><th scope="col">Record</th><th scope="col">Now</th><th scope="col">After</th></tr></thead><tbody><tr><th scope="row">Order ${escaped(credit?.orderId ?? "")}, credited</th><td class="mono">${dollars(now)}</td><td class="mono">${dollars(now + (credit?.amountCents ?? 0))}</td></tr></tbody></table>${creditFacts(item, items)}`;
    }
    case "reply":
      return `<p>One new message in this sandbox's outbox, to the account of the ticket's customer. Nothing leaves the sandbox. <span class="article">KB-08</span></p>
<figure class="draft"><figcaption>The reply exactly as it is stored, written by a caller of the server. Invisible and direction characters are shown as marks in brackets.</figcaption><div class="draft-text" dir="ltr">${proposal.draft === null ? "" : markedDraft(proposal.draft.untrusted)}</div></figure>
<h3>Against the policy</h3><ul class="checks"><li>A supervisor or an admin approves a reply. <span class="article">KB-10</span></li></ul>`;
    case "close":
      return `<table class="change"><caption>Now, and after it runs</caption><thead><tr><th scope="col">Record</th><th scope="col">Now</th><th scope="col">After</th></tr></thead><tbody><tr><th scope="row">Ticket ${escaped(proposal.ticket)}</th><td>open</td><td>closed</td></tr></tbody></table><p>Closing cannot be undone on this page. <span class="article">KB-10</span></p>`;
    case "erase_customer":
      return `<table class="change"><caption>Now, and after it runs</caption><thead><tr><th scope="col">Record</th><th scope="col">Now</th><th scope="col">After</th></tr></thead><tbody><tr><th scope="row">Customer ${escaped(proposal.customer ?? "")}: name, email address and note</th><td>kept</td><td>erased</td></tr></tbody></table><p>Erasure cannot be undone. It needs an admin, and the server checked that ${escaped(proposal.ticket)} is that customer's ticket. <span class="article">KB-09</span></p>`;
  }
};

const slots = (item: PageItem, state: ItemState) => {
  const { proposal } = item;
  const second =
    state === "ran" || state === "approved"
      ? `<p class="slot-name signed">${escaped(item.approver ?? "")}, ${escaped(item.approverRole ?? "")}</p><p class="slot-time">${utc(proposal.decidedAt)}</p>`
      : state === "refused"
        ? `<p class="slot-name refused">${escaped(item.approver ?? "")}, ${escaped(item.approverRole ?? "")}</p><p class="slot-time">${utc(proposal.decidedAt)}, ${proposal.refusalReason === null ? "" : reasonLabels[proposal.refusalReason]}</p>`
        : state === "expired"
          ? `<p class="slot-name">Nobody</p><p class="slot-time">expired ${utc(proposal.expiresAt)}</p>`
          : `<p class="slot-name waiting">Waiting</p><p class="slot-time">until ${utc(proposal.expiresAt)}</p>`;
  return `<div class="slots"><div class="slot"><p class="slot-label">Proposed by</p><p class="slot-name">${escaped(item.proposer)}, ${escaped(item.proposerRole)}</p><p class="slot-time">${utc(proposal.proposedAt)}</p></div><div class="slot slot-${state}"><p class="slot-label">${state === "refused" ? "Refused by" : "Countersigned by"}</p>${second}</div></div>`;
};

const decisionForms = (
  item: PageItem,
  state: ItemState,
  token: string,
  reasonMissing: boolean,
) => {
  const { proposal } = item;
  const action = actionOf(proposal);
  const hidden = `<input type="hidden" name="hash" value="${escaped(item.hash)}"><input type="hidden" name="token" value="${escaped(token)}">`;
  const approve =
    state === "waiting"
      ? `<form method="post" action="/approve/${escaped(proposal.id)}" class="decide">${hidden}<input type="hidden" name="verdict" value="approve"><button class="button-primary" type="submit">Approve ${escaped(action)}</button></form>`
      : "";
  const reasons = refusalReasons
    .map(
      (reason) =>
        `<div class="choice"><input type="radio" name="reason" id="reason-${proposal.id}-${reason}" value="${reason}"${reasonMissing ? ' aria-describedby="reason-error"' : ""}><label for="reason-${proposal.id}-${reason}"><strong>${reasonLabels[reason]}</strong> <span>${reasonHints[reason]}</span></label></div>`,
    )
    .join("");
  const refuse =
    state === "waiting" || state === "above_role" || state === "hidden"
      ? `<form method="post" action="/approve/${escaped(proposal.id)}" class="decide refuse" id="refuse">${hidden}<input type="hidden" name="verdict" value="reject"><fieldset${reasonMissing ? ' aria-invalid="true"' : ""}><legend>Why refuse? The agent reads this reason.</legend>${reasonMissing ? '<p id="reason-error" class="field-error">Choose a reason before you refuse.</p>' : ""}${reasons}</fieldset><button class="button-secondary" type="submit">Refuse ${escaped(action)}</button></form>`
      : "";
  return approve + refuse;
};

export const proposalPage = (
  item: PageItem,
  items: readonly PageItem[],
  session: Session,
  token: string,
  notice: Notice | null,
) => {
  const state = stateOf(item, session);
  const { proposal } = item;
  const [tone, tag] = stateTags[state];
  const news =
    notice === null
      ? ""
      : newsBlock(
          noticeSentence(notice, proposal.id),
          notice === "approved" || notice === "refused" ? "status" : "alert",
        );
  return `<nav class="crumbs" aria-label="Breadcrumb"><a href="/approve">Proposals</a> / <span aria-current="page">${escaped(proposal.id)}</span></nav>
${news}
<article class="card card-${tone}" aria-labelledby="title">
<p class="eyebrow mono">${escaped(proposal.id)} · ${escaped(proposal.kind)} · ticket ${escaped(proposal.ticket)}</p>
<h1 id="title">${escaped(titleOf(proposal))}</h1>
<p class="tag tag-${tone}">${tag}</p>
<p class="state-sentence">${escaped(stateSentence(item, state, session.role))}</p>
<section aria-labelledby="change"><h2 id="change">What would change</h2>${changeBlock(item, items)}</section>
<section aria-labelledby="asked"><h2 id="asked">Who asked</h2><dl class="facts"><dt>Proposed by</dt><dd>${escaped(item.proposer)}, role ${escaped(item.proposerRole)}</dd><dt>When</dt><dd>${utc(proposal.proposedAt)}</dd><dt>Expires</dt><dd>${utc(proposal.expiresAt)}</dd></dl></section>
<section aria-labelledby="sign"><h2 id="sign">Signatures</h2>${slots(item, state)}${decisionForms(item, state, token, notice === "reason")}</section>
</article>`;
};

export const listPage = (
  items: readonly PageItem[],
  session: Session,
  notice: string | null,
) => {
  const groups: readonly (readonly [string, readonly ItemState[]])[] = [
    ["Waiting for you", ["waiting"]],
    ["Waiting, not yours to approve", ["above_role", "own", "hidden"]],
    ["Approved, not run yet", ["approved"]],
    ["Decided or ended", ["ran", "refused", "expired"]],
  ];
  const sections = groups
    .map(([heading, states]) => {
      const inGroup = items.filter((item) =>
        states.includes(stateOf(item, session)),
      );
      return `<section aria-labelledby="group-${escaped(states[0] ?? "")}"><h2 id="group-${escaped(states[0] ?? "")}">${escaped(heading)} <span class="count">${String(inGroup.length)}</span></h2>${
        inGroup.length === 0
          ? '<p class="empty">None.</p>'
          : `<ul class="rows">${inGroup
              .map((item) => {
                const state = stateOf(item, session);
                const [tone, tag] = stateTags[state];
                return `<li class="row row-${tone}"><a href="/approve/${escaped(item.proposal.id)}"><span class="mono">${escaped(item.proposal.id)}</span> ${escaped(titleOf(item.proposal))}</a><span class="tag tag-${tone}">${tag}</span><span class="row-meta">by ${escaped(item.proposer)}, ${utc(item.proposal.proposedAt)}</span></li>`;
              })
              .join("")}</ul>`
      }</section>`;
    })
    .join("\n");
  return `${notice === null ? "" : newsBlock(notice, "alert")}<h1>Proposals in your sandbox</h1>
<p class="lead">Each proposal is decided on its own. A person other than its proposer, with the role it needs, approves exactly what is shown here, and the agent runs it once. Nothing runs from this page.</p>
${sections}`;
};

export const signInPage = (
  choices: readonly SignInChoice[] | null,
  returnTo: string,
  notice: string | null,
  error: string | null,
) => {
  const news = notice === null ? "" : newsBlock(notice, "alert");
  if (choices === null) {
    return `${news}<h1>Sign in to decide</h1><p class="lead">Signing in is not available on this site yet: the sign-in of plan entry 12 is not built, and the test people are open only in local development. Nothing can be decided here.</p>`;
  }
  const people = choices
    .map(
      (choice) =>
        `<div class="choice"><input type="radio" name="person" id="person-${escaped(choice.id)}" value="${escaped(choice.id)}" required${error === null ? "" : ' aria-describedby="sign-in-error"'}><label for="person-${escaped(choice.id)}"><strong>${escaped(choice.name)}</strong> <span>${escaped(choice.roles.join(" or "))}</span></label></div>`,
    )
    .join("");
  const roles = (["supervisor", "admin"] as const)
    .map(
      (role) =>
        `<div class="choice"><input type="radio" name="role" id="role-${role}" value="${role}" required><label for="role-${role}"><strong>${role === "supervisor" ? "Supervisor" : "Admin"}</strong> <span>${role === "supervisor" ? "replies, closures and credits up to 50.00 USD" : "everything, credits above 50.00 USD and erasures"}</span></label></div>`,
    )
    .join("");
  return `${news}<h1>Sign in to decide</h1>
<p class="lead">These are test people, open only where the server's test tokens are. A person keeps one subject in every role, so nobody can decide what they proposed themselves.</p>
<form method="post" action="/sign-in" class="sign-in">
<input type="hidden" name="return" value="${escaped(returnTo)}">
<fieldset${error === null ? "" : ' aria-invalid="true"'}><legend>Who is signing in?</legend>${error === null ? "" : `<p id="sign-in-error" class="field-error">${escaped(error)}</p>`}${people}</fieldset>
<fieldset><legend>Sign in as</legend>${roles}</fieldset>
<button class="button-primary" type="submit">Sign in for 30 minutes</button>
</form>`;
};

export const messagePage = (heading: string, text: string) =>
  `<h1>${escaped(heading)}</h1><p class="lead">${escaped(text)}</p><p><a href="/approve">Back to the proposals</a></p>`;
