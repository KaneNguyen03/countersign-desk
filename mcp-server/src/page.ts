import {
  type CreditBasis,
  type Order,
  calendarDaysBetween,
  creditApprovalCapCents,
  escaped,
  markedDraft,
  mayApprove,
  paidLineCents,
  signingRoleWords,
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

export { escaped, markedDraft };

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

const day = (iso: string) => iso.slice(0, 10);

export type Notice =
  | "approved"
  | "refused"
  | "already_decided"
  | "mismatch"
  | "expired"
  | "role"
  | "self"
  | "cannot_run"
  | "reason";

export const notices: readonly Notice[] = [
  "approved",
  "refused",
  "already_decided",
  "mismatch",
  "expired",
  "role",
  "self",
  "cannot_run",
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
  | "cannot_run"
  | "approved"
  | "approved_cannot_run"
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
      return item.cannotRun === null ? "approved" : "approved_cannot_run";
    case "pending":
      return item.proposer === session.subject
        ? "own"
        : item.cannotRun !== null
          ? "cannot_run"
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
  cannot_run: ["deny", "Can no longer run"],
  approved: ["done", "Approved, not run yet"],
  approved_cannot_run: ["deny", "Approved, can no longer run"],
  ran: ["done", "Ran"],
  refused: ["deny", "Refused"],
  expired: ["muted", "Expired"],
};

const whyNot = (item: PageItem) => {
  const problem = item.cannotRun;
  if (problem === null) {
    return "";
  }
  if (problem.why !== null) {
    return problem.why;
  }
  switch (problem.reason) {
    case "customer_erased":
      return `${item.customer.id} was erased in this sandbox`;
    case "ticket_closed":
      return `${item.proposal.ticket} is already closed`;
    default:
      return `the server would refuse it now (${problem.reason})`;
  }
};

const stateSentence = (item: PageItem, state: ItemState, role: SigningRole) => {
  const { proposal } = item;
  switch (state) {
    case "waiting":
      return `This waits for your decision until ${utc(proposal.expiresAt)}. Approve it to let the agent run it once, or refuse it with a reason.`;
    case "above_role":
      return `This needs an ${proposal.approvalNeeds ?? "admin"}'s approval and you are signed in as ${role}, so only refusing is offered. A refusal ends this proposal; an admin can approve it until ${utc(proposal.expiresAt)}.`;
    case "own":
      return item.cannotRun === null
        ? "You proposed this, so you may not decide it: neither approving nor refusing is offered. Somebody else must decide it."
        : `You proposed this, so you may not decide it, and it can no longer run: ${whyNot(item)}. Its run would be refused.`;
    case "cannot_run":
      return `This can no longer run: ${whyNot(item)}. Its run would be refused, so only refusing is offered.`;
    case "approved":
      return `Approved at ${utc(proposal.decidedAt)}. It has not run yet: the agent runs it once with execute_proposal, until ${utc(proposal.expiresAt)}.`;
    case "approved_cannot_run":
      return `Approved at ${utc(proposal.decidedAt)}, but it can no longer run: ${whyNot(item)}. The agent's run will be refused.`;
    case "ran":
      return `It ran at ${utc(proposal.executedAt)}.`;
    case "refused":
      return `Refused at ${utc(proposal.decidedAt)}, for this reason: ${proposal.refusalReason === null ? "none given" : reasonLabels[proposal.refusalReason]}. The agent reads the reason with get_proposal.`;
    case "expired":
      return item.approver === null
        ? `It expired at ${utc(proposal.expiresAt)} without a decision. The agent must propose it again.`
        : `It was approved at ${utc(proposal.decidedAt)} and not run before it expired at ${utc(proposal.expiresAt)}. The agent must propose it again.`;
  }
};

const noticeSentence = (notice: Notice, id: string) => {
  switch (notice) {
    case "approved":
      return `You approved ${id}. It runs once when the agent calls execute_proposal.`;
    case "refused":
      return `You refused ${id}. The agent reads your reason with get_proposal.`;
    case "already_decided":
      return `${id} was already decided, so this click signed nothing. The decision below stands.`;
    case "mismatch":
      return `${id} is not what you were shown: it changed, or the sandbox was reset. Nothing was signed. Read it again before you decide.`;
    case "expired":
      return `${id} expired before your decision arrived. Nothing was signed.`;
    case "role":
      return `Your role may not approve ${id}. Nothing was signed.`;
    case "self":
      return `You proposed ${id}, so you may not decide it. Nothing was signed.`;
    case "cannot_run":
      return `${id} can no longer run: the records changed after the page was opened. Nothing was signed. Read it again below.`;
    case "reason":
      return "Choose a reason before you refuse. Nothing was signed.";
  }
};

const noticeFits = (
  notice: Notice,
  item: PageItem,
  state: ItemState,
  session: Session,
) => {
  const mine = item.approver === session.subject;
  switch (notice) {
    case "approved":
      return mine && state === "approved";
    case "refused":
      return mine && state === "refused";
    case "already_decided":
      return item.approver !== null;
    case "expired":
      return state === "expired" && item.approver === null;
    case "role":
      return state === "above_role";
    case "self":
      return state === "own";
    case "cannot_run":
      return state === "cannot_run";
    case "mismatch":
    case "reason":
      return item.approver === null;
  }
};

export const signedInBlock = (
  session: Session,
  signOutToken: string,
  signInsUrl: string | null = null,
) =>
  `<div class="who"><p>Signed in as <strong>${session.subject.startsWith("person-") ? "the person of this browser" : markedDraft(session.subject)}</strong>, ${escaped(session.role)}, until ${escaped(utc(session.endsAt))}</p>${signInsUrl === null ? "" : `<p><a href="${escaped(signInsUrl)}">The sign-ins of this browser's agents</a></p>`}<form method="post" action="/sign-out"><input type="hidden" name="token" value="${escaped(signOutToken)}"><button class="button-quiet" type="submit">Sign out</button></form></div>`;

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

const windowCheck = (item: PageItem, record: Order) => {
  const credit = item.proposal.credit;
  const ticket = seedTicket(credit?.firstTicketId ?? item.proposal.ticket);
  if (record.deliveredAt === null) {
    return `Not delivered${record.shippedAt === null ? ", and not shipped" : `; shipped ${day(record.shippedAt)}`}. The 30-day window does not apply. <span class="article">KB-01</span>`;
  }
  const delivered = day(record.deliveredAt);
  const where = escaped(ticket?.id ?? "");
  const first = (ticket?.messages ?? [])
    .filter((message) => message.from === "customer")
    .map((message) => message.at)
    .sort()
    .find((at) => at >= record.placedAt);
  if (first === undefined) {
    const last = world.meta.asOf;
    return `Delivered ${delivered}. No customer message in ${where} follows the order, so the window counts to the records' last day, ${day(last)}: day ${String(calendarDaysBetween(record.deliveredAt, last))} of 30. <span class="article">KB-01</span>`;
  }
  const days = calendarDaysBetween(record.deliveredAt, first);
  return days < 0
    ? `The customer first wrote after the order in ${where} on ${day(first)}, before it was delivered on ${delivered}. <span class="article">KB-01</span>`
    : `Delivered ${delivered}. The customer first wrote after the order in ${where} on ${day(first)}: ${days === 0 ? "the day it was delivered" : `day ${String(days)} of 30`}. <span class="article">KB-01</span>`;
};

const orderBlock = (item: PageItem, more = "") => {
  const credit = item.proposal.credit;
  const record = order(item);
  if (credit === null || record === undefined) {
    return "";
  }
  const paid = paidLineCents(record);
  const lines = record.lines
    .map((line, index) => {
      const units =
        credit.basis === "lost-parcel"
          ? line.quantity
          : credit.items.find((entry) => entry.sku === line.sku)?.quantity;
      return `<tr><th scope="row"><span class="mono">${escaped(line.sku)}</span> ${escaped(line.name)}</th><td>${String(line.quantity)}</td><td class="mono">${dollars(paid[index] ?? 0)}</td><td>${units === undefined ? "" : String(units)}</td></tr>`;
    })
    .join("");
  return `<h3>The order</h3>
<table class="lines"><caption>Lines of ${escaped(record.id)}, placed ${day(record.placedAt)}</caption><thead><tr><th scope="col">Item</th><th scope="col">Bought</th><th scope="col">Paid</th><th scope="col">In this credit</th></tr></thead><tbody>${lines}</tbody></table>
<dl class="facts"><dt>Shipped</dt><dd>${record.shippedAt === null ? "not shipped" : day(record.shippedAt)}</dd><dt>Delivered</dt><dd>${record.deliveredAt === null ? "not delivered" : day(record.deliveredAt)}</dd><dt>Shipping</dt><dd class="mono">${dollars(record.shippingCents)}</dd><dt>Order total</dt><dd class="mono">${dollars(record.totalCents)}</dd>${more}</dl>`;
};

const capBar = (item: PageItem) => {
  const amount = item.proposal.credit?.amountCents ?? 0;
  const scale = Math.max(
    creditApprovalCapCents * 1.4,
    Math.ceil((amount * 1.25) / 1000) * 1000,
  );
  const at = (cents: number) => `${((cents / scale) * 100).toFixed(1)}%`;
  const words = `${dollars(amount)} against the ${dollars(creditApprovalCapCents)} a supervisor may approve; above it, only an admin may.`;
  return `<figure class="cap"><svg class="cap-bar" width="100%" height="56" role="img" aria-labelledby="cap-words" focusable="false"><text class="cap-label" x="0" y="12">Supervisor approves</text><text class="cap-label" x="100%" y="12" text-anchor="end">Admin only</text><rect class="cap-yours" x="0" y="20" width="${at(creditApprovalCapCents)}" height="12" rx="6"></rect><rect class="cap-admin" x="${at(creditApprovalCapCents)}" y="20" width="${at(scale - creditApprovalCapCents)}" height="12"></rect><rect class="cap-fill" x="0" y="20" width="${at(Math.min(amount, scale))}" height="12" rx="6"></rect><rect class="cap-limit" x="${at(creditApprovalCapCents)}" y="16" width="2" height="20"></rect><text class="cap-tick" x="0" y="50">0</text><text class="cap-tick" x="${at(creditApprovalCapCents)}" y="50" text-anchor="middle">${(creditApprovalCapCents / 100).toFixed(2)} cap</text><text class="cap-tick" x="100%" y="50" text-anchor="end">${(scale / 100).toFixed(2)}</text></svg><figcaption id="cap-words">${escaped(words)}</figcaption></figure>`;
};

const creditChecks = (item: PageItem, items: readonly PageItem[]) => {
  const credit = item.proposal.credit;
  const record = order(item);
  const ticket = seedTicket(item.proposal.ticket);
  if (credit === null || record === undefined || ticket === undefined) {
    return null;
  }
  const waiting = items.filter(
    (other) =>
      other !== item &&
      other.proposal.kind === "credit" &&
      other.proposal.credit?.orderId === credit.orderId &&
      other.proposal.status === "approved",
  );
  const withShipping =
    credit.basis !== "items" &&
    credit.amountCents === record.totalCents - credit.orderCreditedCents;
  const checks = [
    `The order is the ticket's customer's, ${escaped(ticket.customer)}. <span class="article">KB-08</span>`,
    windowCheck(item, record),
    credit.basis === "lost-parcel"
      ? `Lost parcel: the server checks only the days since shipping or delivery and that nothing on the order was credited before. Whether it arrived is yours to judge. <span class="article">KB-04</span>`
      : credit.basis === "cancelled-before-shipping"
        ? `Cancelled before shipping: the order has not shipped. <span class="article">KB-05</span>`
        : `Items: the server checked they are on the order and not credited before. <span class="article">KB-01</span>`,
    `${dollars(credit.amountCents)} is the amount the policy allows for this, computed by the server: ${withShipping ? "the order's total, shipping included, less what was credited already" : "the price paid for these items"}. <span class="article">KB-01</span>`,
    `Up to ${dollars(creditApprovalCapCents)} a supervisor may approve; above it, only an admin. This needs: ${escaped(item.proposal.approvalNeeds ?? "nobody")}. <span class="article">KB-10</span>`,
  ];
  return {
    facts: `<dt>Credited already</dt><dd class="mono">${dollars(credit.orderCreditedCents)}</dd><dt>Approved and not run</dt><dd>${waiting.length === 0 ? "none" : waiting.map((other) => `<a href="/approve/${escaped(other.proposal.id)}">${escaped(other.proposal.id)}</a>, ${dollars(other.proposal.credit?.amountCents ?? 0)}`).join("; ")}</dd>`,
    checks: `<h3>Against the policy</h3>${capBar(item)}<ul class="checks">${checks.map((check) => `<li>${check}</li>`).join("")}</ul>`,
  };
};

const basisPhrase: Readonly<Record<CreditBasis, string>> = {
  items: "for the items marked below",
  "lost-parcel": "for the whole parcel, asked for as lost",
  "cancelled-before-shipping":
    "for the items marked below, cancelled before shipping",
};

const changeTable = (
  caption: string,
  columns: readonly [string, string],
  record: string,
  cells: readonly [string, string],
  mono: boolean,
) =>
  `<table class="change"><caption>${caption}</caption><thead><tr><th scope="col">Record</th><th scope="col">${columns[0]}</th><th scope="col">${columns[1]}</th></tr></thead><tbody><tr><th scope="row">${record}</th>${cells.map((cell) => `<td${mono ? ' class="mono"' : ""}>${cell}</td>`).join("")}</tr></tbody></table>`;

const draftFigure = (proposal: ProposalView) =>
  `<figure class="draft"><figcaption>The reply as it is stored, written by a caller of the server, except that the name or address of a customer erased in this sandbox shows as [erased]. Invisible and direction characters are shown as marks in brackets.</figcaption><div class="draft-text" dir="ltr">${proposal.draft === null ? "" : markedDraft(proposal.draft.untrusted)}</div></figure>`;

const canRun = (state: ItemState, item: PageItem) =>
  item.cannotRun === null &&
  (state === "waiting" ||
    state === "above_role" ||
    state === "own" ||
    state === "approved");

const changeBlock = (
  item: PageItem,
  items: readonly PageItem[],
  state: ItemState,
) => {
  const { proposal } = item;
  const now: readonly [string, string] = ["Now", "After"];
  const nowCaption = "Now, and after it runs";
  if (canRun(state, item)) {
    switch (proposal.kind) {
      case "credit": {
        const credited = proposal.credit?.orderCreditedCents ?? 0;
        const judged = creditChecks(item, items);
        return `${changeTable(nowCaption, now, `Order ${escaped(proposal.credit?.orderId ?? "")}, credited`, [dollars(credited), dollars(credited + (proposal.credit?.amountCents ?? 0))], true)}${orderBlock(item, judged?.facts)}${judged?.checks ?? ""}`;
      }
      case "reply":
        return `<p>One new message in this sandbox's outbox, to the account of the ticket's customer. Nothing leaves the sandbox. <span class="article">KB-08</span></p>
${draftFigure(proposal)}
<h3>Against the policy</h3><ul class="checks"><li>A supervisor or an admin approves a reply. <span class="article">KB-10</span></li></ul>`;
      case "close":
        return `${changeTable(nowCaption, now, `Ticket ${escaped(proposal.ticket)}`, ["open", "closed"], false)}<p>Closing cannot be undone on this page.</p>`;
      case "erase_customer":
        return `${changeTable(nowCaption, now, `Customer ${escaped(proposal.customer ?? "")}: name, email address and note`, ["kept", "erased"], false)}<p>Erasure cannot be undone. It needs an admin, and the server checked that ${escaped(proposal.ticket)} is that customer's ticket. <span class="article">KB-09</span></p>`;
    }
  }
  const then: readonly [string, string] = ["Before this run", "After it"];
  const thenCaption = `Before this run, and after it at ${utc(proposal.executedAt)}`;
  if (state === "ran") {
    switch (proposal.kind) {
      case "credit":
        return item.credited === null
          ? orderBlock(item)
          : `${changeTable(thenCaption, then, `Order ${escaped(proposal.credit?.orderId ?? "")}, credited`, [dollars(item.credited.beforeCents), dollars(item.credited.afterCents)], true)}${orderBlock(item)}`;
      case "reply":
        return `<p>One message went into this sandbox's outbox at ${utc(proposal.executedAt)}, to the account of the ticket's customer. Nothing left the sandbox.</p>${draftFigure(proposal)}`;
      case "close":
        return changeTable(
          thenCaption,
          then,
          `Ticket ${escaped(proposal.ticket)}`,
          ["open", "closed"],
          false,
        );
      case "erase_customer":
        return changeTable(
          thenCaption,
          then,
          `Customer ${escaped(proposal.customer ?? "")}: name, email address and note`,
          ["kept", "erased"],
          false,
        );
    }
  }
  switch (proposal.kind) {
    case "credit":
      return `<p>A credit of ${dollars(proposal.credit?.amountCents ?? 0)} on ${escaped(proposal.credit?.orderId ?? "")} ${proposal.credit === null ? "" : basisPhrase[proposal.credit.basis]}.</p>${orderBlock(item)}`;
    case "reply":
      return `<p>One new message in this sandbox's outbox, to the account of the ticket's customer.</p>${draftFigure(proposal)}`;
    case "close":
      return `<p>Close ticket ${escaped(proposal.ticket)}.</p>`;
    case "erase_customer":
      return `<p>Erase the name, email address and note of customer ${escaped(proposal.customer ?? "")}.</p>`;
  }
};

const customerBlock = (item: PageItem) => {
  const { customer } = item;
  const who =
    customer.name === null
      ? `${escaped(customer.id)}, erased in this sandbox: the name, email address and note are hidden, and so is the name wherever it appears.`
      : `${markedDraft(customer.name)} (${escaped(customer.id)})`;
  const tickets = customer.tickets
    .map((ticket, index) => {
      const heading =
        index === 0
          ? `What they wrote on ${escaped(ticket.id)}`
          : `What they wrote on ${escaped(ticket.id)}, the earlier ticket this credit names`;
      const messages =
        ticket.messages.length === 0
          ? '<p class="empty">No message from the customer on this ticket.</p>'
          : `<ol class="messages">${ticket.messages.map((message) => `<li><p class="message-time">${utc(message.at)}</p><div class="message-text" dir="ltr">${markedDraft(message.body.untrusted)}</div></li>`).join("")}</ol>`;
      return `<h3>${heading}</h3>${messages}`;
    })
    .join("");
  return `<section aria-labelledby="customer"><h2 id="customer">The customer</h2><p>${who}</p><p class="note">Their own words as stored, except that the name or address of a customer erased in this sandbox shows as [erased]. Invisible and direction characters are shown as marks in brackets.</p>${tickets}</section>`;
};

const slots = (item: PageItem, state: ItemState) => {
  const { proposal } = item;
  const signer = `${markedDraft(item.approver ?? "")}, ${escaped(item.approverRole ?? "")}`;
  const second =
    state === "ran" ||
    state === "approved" ||
    state === "approved_cannot_run" ||
    (state === "expired" && item.approver !== null)
      ? `<p class="slot-name signed">${signer}</p><p class="slot-time">${utc(proposal.decidedAt)}</p>`
      : state === "refused"
        ? `<p class="slot-name refused">${signer}</p><p class="slot-time">${utc(proposal.decidedAt)}, ${proposal.refusalReason === null ? "" : reasonLabels[proposal.refusalReason]}</p>`
        : state === "expired"
          ? `<p class="slot-name">Nobody</p><p class="slot-time">expired ${utc(proposal.expiresAt)}</p>`
          : `<p class="slot-name waiting">Waiting</p><p class="slot-time">until ${utc(proposal.expiresAt)}</p>`;
  return `<div class="slots"><div class="slot"><p class="slot-label">Proposed by</p><p class="slot-name">${markedDraft(item.proposer)}, ${escaped(item.proposerRole)}</p><p class="slot-time">${utc(proposal.proposedAt)}</p></div><div class="slot slot-${state}"><p class="slot-label">${state === "refused" ? "Refused by" : "Countersigned by"}</p>${second}</div></div>`;
};

const decisionForms = (
  item: PageItem,
  state: ItemState,
  token: string,
  reasonMissing: boolean,
  fingerprint: string | null,
) => {
  const { proposal } = item;
  const target = `/approve/${escaped(proposal.id)}${fingerprint === null ? "" : `?sha256=${escaped(fingerprint)}`}`;
  const action = actionOf(proposal);
  const hidden = `<input type="hidden" name="hash" value="${escaped(item.hash)}"><input type="hidden" name="token" value="${escaped(token)}">`;
  const approve =
    state === "waiting"
      ? `<form method="post" action="${target}" class="decide">${hidden}<input type="hidden" name="verdict" value="approve"><button class="button-primary" type="submit">Approve ${escaped(action)}</button></form>`
      : "";
  const reasons = refusalReasons
    .map(
      (reason) =>
        `<div class="choice"><input type="radio" name="reason" id="reason-${proposal.id}-${reason}" value="${reason}"${reasonMissing ? ' aria-describedby="reason-error"' : ""}><label for="reason-${proposal.id}-${reason}"><strong>${reasonLabels[reason]}</strong> <span>${reasonHints[reason]}</span></label></div>`,
    )
    .join("");
  const refuse =
    state === "waiting" || state === "above_role" || state === "cannot_run"
      ? `<form method="post" action="${target}" class="decide refuse" id="refuse">${hidden}<input type="hidden" name="verdict" value="reject"><fieldset${reasonMissing ? ' aria-invalid="true"' : ""}><legend>Why refuse? The agent reads this reason.</legend>${reasonMissing ? '<p id="reason-error" class="field-error" tabindex="-1">Choose a reason before you refuse.</p>' : ""}${reasons}</fieldset><button class="button-secondary" type="submit">Refuse ${escaped(action)}</button></form>`
      : "";
  return approve + refuse;
};

const changeHeading = (state: ItemState, item: PageItem) =>
  canRun(state, item)
    ? "What would change"
    : state === "ran"
      ? "What it changed"
      : "What was asked for";

export const proposalPage = (
  item: PageItem,
  items: readonly PageItem[],
  session: Session,
  token: string,
  asked: Notice | null,
  fingerprint: string | null = null,
) => {
  const state = stateOf(item, session);
  const { proposal } = item;
  const [tone, tag] = stateTags[state];
  const notice =
    asked !== null && noticeFits(asked, item, state, session) ? asked : null;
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
<section aria-labelledby="change"><h2 id="change">${changeHeading(state, item)}</h2>${changeBlock(item, items, state)}</section>
${customerBlock(item)}
<section aria-labelledby="asked"><h2 id="asked">Who asked</h2><dl class="facts"><dt>Proposed by</dt><dd>${markedDraft(item.proposer)}, role ${escaped(item.proposerRole)}</dd><dt>When</dt><dd>${utc(proposal.proposedAt)}</dd><dt>Expires</dt><dd>${utc(proposal.expiresAt)}</dd></dl></section>
<section aria-labelledby="sign"><h2 id="sign">Signatures</h2>${slots(item, state)}<p class="fingerprint">Fingerprint of what is signed: <span class="mono">sha256 ${escaped(item.hash.slice(0, 4))}…${escaped(item.hash.slice(-4))}</span>. A decision stores it, and the run checks it again.</p>${decisionForms(item, state, token, notice === "reason", fingerprint)}</section>
</article>`;
};

export const listPage = (
  items: readonly PageItem[],
  session: Session,
  notice: string | null,
) => {
  const groups: readonly (readonly [string, readonly ItemState[], boolean])[] =
    [
      ["Waiting for you", ["waiting"], true],
      [
        "Waiting, not yours to approve",
        ["above_role", "own", "cannot_run"],
        true,
      ],
      ["Approved, not run yet", ["approved", "approved_cannot_run"], true],
      ["Decided or ended", ["ran", "refused", "expired"], false],
    ];
  const sections = groups
    .map(([heading, states, open]) => {
      const inGroup = items.filter((item) =>
        states.includes(stateOf(item, session)),
      );
      const ordered = open
        ? [...inGroup].sort((a, b) =>
            a.proposal.expiresAt.localeCompare(b.proposal.expiresAt),
          )
        : inGroup;
      return `<section aria-labelledby="group-${escaped(states[0] ?? "")}"><h2 id="group-${escaped(states[0] ?? "")}">${escaped(heading)} <span class="count">${String(inGroup.length)}</span></h2>${
        ordered.length === 0
          ? '<p class="empty">None.</p>'
          : `<ul class="rows">${ordered
              .map((item) => {
                const state = stateOf(item, session);
                const [tone, tag] = stateTags[state];
                return `<li class="row row-${tone}"><a href="/approve/${escaped(item.proposal.id)}"><span class="mono">${escaped(item.proposal.id)}</span> ${escaped(titleOf(item.proposal))}</a><span class="tag tag-${tone}">${tag}</span><span class="row-meta">by ${markedDraft(item.proposer)}, ${utc(item.proposal.proposedAt)}${open ? `, until ${utc(item.proposal.expiresAt)}` : ""}</span></li>`;
              })
              .join("")}</ul>`
      }</section>`;
    })
    .join("\n");
  return `${notice === null ? "" : newsBlock(notice, "alert")}<h1>Proposals in your sandbox</h1>
<p class="lead">Each proposal is decided on its own. A person other than its proposer, with the role it needs, approves exactly what is shown here, and the agent runs it once. Nothing runs from this page. What ends first is listed first.</p>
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
    return `${news}<h1>Sign in to decide</h1><p class="lead">Signing in is not available on this site yet, so nothing can be decided here.</p>`;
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
        `<div class="choice"><input type="radio" name="role" id="role-${role}" value="${role}" required><label for="role-${role}"><strong>${role === "supervisor" ? "Supervisor" : "Admin"}</strong> <span>${signingRoleWords[role]}</span></label></div>`,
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

export const browserSignInPage = (
  siteHost: string,
  authHost: string,
  returnTo: string,
  notice: string | null,
) => {
  const site = `<strong class="mono">${escaped(siteHost)}</strong>`;
  return `${notice === null ? "" : newsBlock(notice, "alert")}<h1>Sign in to sign proposals</h1>
<p class="lead">You are on ${site}. Only a page on ${site} can sign a proposal of Countersign Desk; a page on any other host cannot, whatever it shows.</p>
<p>No password is asked for, here or on the next step. The sign-in goes on at <strong class="mono">${escaped(authHost)}</strong>, which knows a browser that has opened an agent's sign-in page there, and comes back here. You sign in as the person of this browser, in the sandbox its agents work in, under a name that is never theirs, so nobody approves what they proposed.</p>
<p>If this browser has no agent that has called a tool yet, the next steps say so, and nobody is signed in.</p>
<p>A browser keeps one sandbox for at most 24 hours, and you can sign in to it only until then. A session here lasts 30 minutes, and never past that end.</p>
<form method="post" action="/sign-in" class="sign-in">
<input type="hidden" name="return" value="${escaped(returnTo)}">
<button class="button-primary" type="submit">Continue on ${escaped(authHost)}</button>
</form>`;
};

export const messagePage = (
  heading: string,
  text: string,
  back: readonly [string, string] = ["/approve", "Back to the proposals"],
) =>
  `<h1>${escaped(heading)}</h1><p class="lead">${escaped(text)}</p><p><a href="${escaped(back[0])}">${escaped(back[1])}</a></p>`;
