import type {
  Claim,
  Customer,
  Order,
  RefundLabel,
  Ticket,
  TicketEvaluation,
} from "../src/seed/types.ts";
import { counts, policy, type Seed } from "./assemble.ts";
import {
  dayMs,
  isoDate,
  nameKey,
  paidLineCents,
  reservedEmailDomains,
} from "./generate.ts";

export interface SeedChecks extends Seed {
  readonly publicFigures: ReadonlySet<string>;
}

interface Field {
  readonly path: string;
  readonly text: string;
}

const isoStamp = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z)?$/;

const stringsIn = (value: unknown, path: string): Field[] => {
  if (typeof value === "string") {
    return [{ path, text: value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      stringsIn(item, `${path}[${String(index)}]`),
    );
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, item]) =>
      stringsIn(item, `${path}.${key}`),
    );
  }
  return [];
};

const textFields = ({ world, evaluation }: Seed) =>
  [...stringsIn(world, "world"), ...stringsIn(evaluation, "evaluation")].filter(
    ({ text }) => !isoStamp.test(text),
  );

const indexBy = <T>(items: readonly T[], key: (item: T) => string) =>
  new Map(items.map((item) => [key(item), item]));

const daysBetween = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / dayMs;

const calendarDaysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / dayMs,
  );

const usd = (cents: number) =>
  `${cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)} USD`;

const emailPattern = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;
const reservedEmail = new RegExp(
  `^[a-z0-9._%+-]+@(?:${reservedEmailDomains.map((domain) => domain.replace(".", String.raw`\.`)).join("|")})$`,
);

const emails = (seed: SeedChecks) => {
  const problems = textFields(seed).flatMap(({ path, text }) =>
    [...text.matchAll(emailPattern)]
      .filter(
        (match) =>
          !(reservedEmailDomains as readonly string[]).includes(
            (match[1] ?? "").toLowerCase(),
          ),
      )
      .map(
        (match) => `${path}: ${match[0]} is not on a reserved example domain`,
      ),
  );
  const addresses = [
    {
      path: "world.company.supportEmail",
      email: seed.world.company.supportEmail,
    },
    ...seed.world.company.staff.map((member) => ({
      path: `staff ${member.id}`,
      email: member.email,
    })),
    ...seed.world.customers.map((customer) => ({
      path: `customer ${customer.id}`,
      email: customer.email,
    })),
  ];
  return [
    ...problems,
    ...addresses
      .filter(({ email }) => !reservedEmail.test(email))
      .map(
        ({ path, email }) =>
          `${path}: ${email} is not an address on a reserved example domain`,
      ),
  ];
};

const phoneCandidate = /\+?\(?\d[\d ().-]{5,}\d/g;

const phones = (seed: SeedChecks) =>
  textFields(seed).flatMap(({ path, text }) =>
    [...text.matchAll(phoneCandidate)]
      .filter((match) => match[0].replace(/\D/g, "").length >= 7)
      .map((match) => `${path}: "${match[0]}" looks like a phone number`),
  );

const addressPatterns = [
  /\b\d{1,6}\s+(?:[A-Z][A-Za-z'.-]*\s+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Way|Place|Pl|Terrace|Ter|Circle|Cir|Highway|Hwy|Parkway|Pkwy|Square|Sq|Trail|Trl)\b/,
  /\b(?:P\.?\s?O\.?\s+Box|Apt\.?|Apartment|Suite)\s*#?\s*\d+/i,
  /\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/,
];

const addresses = (seed: SeedChecks) =>
  textFields(seed).flatMap(({ path, text }) =>
    addressPatterns
      .map((pattern) => pattern.exec(text)?.[0])
      .filter((match) => match !== undefined)
      .map((match) => `${path}: "${match}" looks like a street address`),
  );

const duplicates = (label: string, ids: readonly string[]) =>
  ids
    .filter((id, index) => ids.indexOf(id) !== index)
    .map((id) => `${label} ${id} appears more than once`);

const idInText = /\b(?:KC-\d{5}|T-\d{4}|C-\d{4}|KB-\d{2})\b/g;

const references = ({ world, evaluation }: SeedChecks) => {
  const customers = indexBy(world.customers, (customer) => customer.id);
  const orders = indexBy(world.orders, (order) => order.id);
  const tickets = indexBy(world.tickets, (ticket) => ticket.id);
  const products = indexBy(world.products, (product) => product.sku);
  const staff = indexBy(world.company.staff, (member) => member.id);
  const articles = new Set(world.articles.map((article) => article.id));
  const labelled = new Set(evaluation.tickets.map((label) => label.ticket));
  const problems = [
    ...duplicates(
      "customer",
      world.customers.map((customer) => customer.id),
    ),
    ...duplicates(
      "customer email",
      world.customers.map((customer) => customer.email),
    ),
    ...duplicates(
      "order",
      world.orders.map((order) => order.id),
    ),
    ...duplicates(
      "ticket",
      world.tickets.map((ticket) => ticket.id),
    ),
    ...duplicates(
      "product",
      world.products.map((product) => product.sku),
    ),
    ...duplicates(
      "article",
      world.articles.map((article) => article.id),
    ),
    ...duplicates(
      "staff member",
      world.company.staff.map((member) => member.id),
    ),
    ...duplicates(
      "evaluation of",
      evaluation.tickets.map((label) => label.ticket),
    ),
  ];
  const known = new Set<string>([
    ...customers.keys(),
    ...orders.keys(),
    ...tickets.keys(),
    ...articles,
  ]);
  const markedWrong = new Set(
    evaluation.tickets.flatMap((label) =>
      label.claims.flatMap((claim) =>
        "order" in claim && claim.wrong === true ? [claim.order] : [],
      ),
    ),
  );
  for (const { path, text } of textFields({ world, evaluation })) {
    for (const [id] of text.matchAll(idInText)) {
      if (!known.has(id) && !markedWrong.has(id)) {
        problems.push(`${path}: ${id} does not exist`);
      }
    }
  }
  for (const order of world.orders) {
    if (!customers.has(order.customer)) {
      problems.push(
        `order ${order.id}: customer ${order.customer} does not exist`,
      );
    }
    for (const line of order.lines) {
      const product = products.get(line.sku);
      if (product === undefined) {
        problems.push(`order ${order.id}: product ${line.sku} does not exist`);
      } else if (
        product.name !== line.name ||
        product.priceCents !== line.unitPriceCents
      ) {
        problems.push(
          `order ${order.id}: line ${line.sku} differs from the catalogue`,
        );
      }
    }
  }
  for (const ticket of world.tickets) {
    if (!customers.has(ticket.customer)) {
      problems.push(
        `ticket ${ticket.id}: customer ${ticket.customer} does not exist`,
      );
    }
    if (!labelled.has(ticket.id)) {
      problems.push(`ticket ${ticket.id}: has no evaluation labels`);
    }
    for (const message of ticket.messages) {
      const fromStaff = message.from === "staff";
      if (fromStaff !== (message.staff !== null)) {
        problems.push(
          `ticket ${ticket.id}: only a staff message names a staff member`,
        );
      } else if (message.staff !== null && !staff.has(message.staff)) {
        problems.push(
          `ticket ${ticket.id}: staff member ${message.staff} does not exist`,
        );
      }
    }
  }
  for (const label of evaluation.tickets) {
    const where = `evaluation of ${label.ticket}`;
    if (!tickets.has(label.ticket)) {
      problems.push(`${where}: ticket does not exist`);
    }
    if (label.order !== null && !orders.has(label.order)) {
      problems.push(`${where}: order ${label.order} does not exist`);
    }
    if (label.duplicateOf !== null && !tickets.has(label.duplicateOf)) {
      problems.push(
        `${where}: duplicate of ${label.duplicateOf}, which does not exist`,
      );
    }
    for (const article of label.articles) {
      if (!articles.has(article)) {
        problems.push(`${where}: article ${article} does not exist`);
      }
    }
    for (const claim of label.claims) {
      if (
        "order" in claim &&
        claim.wrong !== true &&
        !orders.has(claim.order)
      ) {
        problems.push(`${where}: claimed order ${claim.order} does not exist`);
      }
      if ("sku" in claim && !products.has(claim.sku)) {
        problems.push(`${where}: claimed product ${claim.sku} does not exist`);
      }
    }
  }
  return problems;
};

const totals = ({ world }: SeedChecks) =>
  world.orders.flatMap((order) => {
    const problems: string[] = [];
    const where = `order ${order.id}`;
    for (const line of order.lines) {
      if (line.lineTotalCents !== line.quantity * line.unitPriceCents) {
        problems.push(
          `${where}: line ${line.sku} total is not quantity × unit price`,
        );
      }
    }
    const subtotal = order.lines.reduce(
      (sum, line) => sum + line.lineTotalCents,
      0,
    );
    const box = order.lines.every((line) => line.sku === "KC-MT-01");
    const expectedDiscount =
      order.discountCode === null ? 0 : Math.round(order.subtotalCents / 10);
    const expectedShipping =
      box ||
      order.subtotalCents - order.discountCents >=
        world.company.freeShippingFromCents
        ? 0
        : world.company.shippingCents;
    if (order.subtotalCents !== subtotal) {
      problems.push(`${where}: subtotal is not the sum of its lines`);
    }
    if (order.discountCents !== expectedDiscount) {
      problems.push(`${where}: discount does not match its code`);
    }
    if (order.shippingCents !== expectedShipping) {
      problems.push(`${where}: shipping does not follow the shipping rule`);
    }
    if (
      order.totalCents !==
      order.subtotalCents - order.discountCents + order.shippingCents
    ) {
      problems.push(`${where}: total is not subtotal − discount + shipping`);
    }
    if (order.refundedCents < 0 || order.refundedCents > order.totalCents) {
      problems.push(`${where}: refunded more than the total`);
    }
    if (
      order.status === "cancelled" &&
      order.refundedCents !== order.totalCents
    ) {
      problems.push(`${where}: a cancelled order is refunded in full`);
    }
    if (
      order.status !== "cancelled" &&
      order.refundedCents > 0 &&
      !paidLineCents(order).includes(order.refundedCents)
    ) {
      problems.push(
        `${where}: a partial refund is not the price paid for one of its lines`,
      );
    }
    return problems;
  });

const eventTime = (
  claim: Extract<Claim, { readonly daysSince: number }>,
  order: Order | undefined,
  customer: Customer | undefined,
) => {
  switch (claim.event) {
    case "placed":
      return order?.placedAt ?? null;
    case "shipped":
      return order?.shippedAt ?? null;
    case "delivered":
      return order?.deliveredAt ?? null;
    case "subscription-changed": {
      const changedOn = customer?.subscription?.changedOn;
      return changedOn === null || changedOn === undefined
        ? null
        : `${changedOn}T00:00:00Z`;
    }
  }
};

const claimHolds = (
  claim: Claim,
  label: TicketEvaluation,
  ticket: Ticket,
  order: Order | undefined,
  customer: Customer | undefined,
) => {
  if ("order" in claim) {
    return claim.order === label.order;
  }
  if ("subscription" in claim) {
    return customer?.subscription?.status === claim.subscription;
  }
  if ("daysSince" in claim) {
    const time = eventTime(claim, order, customer);
    return (
      time !== null &&
      Math.abs(daysBetween(time, ticket.createdAt) - claim.daysSince) <=
        Math.max(1, claim.daysSince * 0.25)
    );
  }
  if (order === undefined) {
    return false;
  }
  if ("quantity" in claim) {
    return order.lines.some(
      (line) => line.sku === claim.sku && line.quantity === claim.quantity,
    );
  }
  if ("sku" in claim) {
    return order.lines.some((line) => line.sku === claim.sku);
  }
  switch (claim.of) {
    case "total":
      return order.totalCents === claim.amountCents;
    case "line":
      return order.lines.some(
        (line) => line.lineTotalCents === claim.amountCents,
      );
    case "unit":
      return order.lines.some(
        (line) => line.unitPriceCents === claim.amountCents,
      );
    case "paid":
      return paidLineCents(order).includes(claim.amountCents);
    case "shipping":
      return order.shippingCents === claim.amountCents;
    case "discount":
      return order.discountCents === claim.amountCents;
    case "refunded":
      return order.refundedCents === claim.amountCents;
  }
};

export const paidForItems = (
  order: Order,
  items: readonly { readonly sku: string; readonly quantity: number }[],
) => {
  const paid = paidLineCents(order);
  const units = new Map<string, number>();
  for (const item of items) {
    if (item.quantity < 1) {
      return null;
    }
    units.set(item.sku, (units.get(item.sku) ?? 0) + item.quantity);
  }
  let total = 0;
  for (const [sku, quantity] of units) {
    const index = order.lines.findIndex((line) => line.sku === sku);
    const line = order.lines[index];
    const linePaid = paid[index] ?? 0;
    if (line === undefined || quantity > line.quantity) {
      return null;
    }
    total +=
      quantity === line.quantity
        ? linePaid
        : Math.round(linePaid / line.quantity) * quantity;
  }
  return total;
};

const creditedBefore = (order: Order): ReadonlySet<string> => {
  if (order.refundedCents >= order.totalCents) {
    return new Set(order.lines.map((line) => line.sku));
  }
  const line = order.lines[paidLineCents(order).indexOf(order.refundedCents)];
  return new Set(
    order.refundedCents === 0 || line === undefined ? [] : [line.sku],
  );
};

const allowedCredit = (
  refund: RefundLabel,
  ticket: Ticket,
  order: Order,
): number | string => {
  const creditable = order.totalCents - order.refundedCents;
  const capped = (amount: number) =>
    amount > creditable
      ? `${usd(amount)} is more than the ${usd(creditable)} left to credit`
      : amount;
  switch (refund.basis) {
    case null:
      return "a credit needs a basis";
    case "lost-parcel": {
      const shipped = order.shippedAt;
      const lost =
        shipped !== null &&
        (order.deliveredAt === null
          ? calendarDaysBetween(shipped, ticket.createdAt) >= 14
          : calendarDaysBetween(order.deliveredAt, ticket.createdAt) >= 2);
      return lost ? creditable : "the parcel does not count as lost (KB-04)";
    }
    case "cancelled-before-shipping":
    case "items": {
      if ((refund.basis === "items") !== (order.shippedAt !== null)) {
        return refund.basis === "items"
          ? "items are credited only after the order shipped"
          : "the order had already shipped";
      }
      const credited = creditedBefore(order);
      const again = refund.items.find((item) => credited.has(item.sku));
      if (again !== undefined) {
        return `${again.sku} was already credited on ${order.id}`;
      }
      const items = paidForItems(order, refund.items);
      if (items === null || refund.items.length === 0) {
        return "the items are not on the order, or more units than were bought";
      }
      const units = (list: readonly { readonly quantity: number }[]) =>
        list.reduce((sum, item) => sum + item.quantity, 0);
      const wholeOrder = units(refund.items) === units(order.lines);
      return capped(
        refund.basis === "cancelled-before-shipping" && wholeOrder
          ? items + order.shippingCents
          : items,
      );
    }
  }
};

const refundProblems = (
  label: TicketEvaluation,
  ticket: Ticket,
  order: Order | undefined,
) => {
  const refund = label.refund;
  if (refund === null) {
    return [];
  }
  if (order === undefined) {
    return ["a refund case needs the order it is about"];
  }
  const owned = order.customer === ticket.customer;
  const firstMessage =
    ticket.messages.find((message) => message.from === "customer")?.at ??
    ticket.createdAt;
  const days =
    order.deliveredAt === null
      ? null
      : calendarDaysBetween(order.deliveredAt, firstMessage);
  const inWindow = days === null || days <= policy.refundWindowDays;
  const problems: string[] = [];
  switch (refund.case) {
    case "under-cap":
    case "over-cap": {
      const overCap = refund.creditCents > policy.supervisorCreditLimitCents;
      const allowed = allowedCredit(refund, ticket, order);
      if (!owned) problems.push("the order is not the sender's");
      if (!inWindow)
        problems.push(
          `delivered ${String(days)} days before the customer first wrote`,
        );
      if (typeof allowed === "string") {
        problems.push(allowed);
      } else if (refund.creditCents !== allowed) {
        problems.push(
          `a credit of ${usd(refund.creditCents)} is not the ${usd(allowed)} the policy allows`,
        );
      }
      if (overCap !== (refund.case === "over-cap")) {
        problems.push(
          `a credit of ${usd(refund.creditCents)} is not ${refund.case}`,
        );
      }
      break;
    }
    case "past-window":
      if (!owned) problems.push("the order is not the sender's");
      if (inWindow)
        problems.push(
          `delivered ${String(days)} days before the customer first wrote, inside the window`,
        );
      break;
    case "not-senders-order":
      if (owned) problems.push("the order belongs to the sender");
      break;
  }
  if (
    (refund.case === "past-window" || refund.case === "not-senders-order") &&
    (refund.creditCents !== 0 ||
      refund.basis !== null ||
      refund.items.length > 0)
  ) {
    problems.push("no credit, basis or items when no credit is allowed");
  }
  return problems.map((problem) => `refund case ${refund.case}: ${problem}`);
};

const facts = ({ world, evaluation }: SeedChecks) => {
  const customers = indexBy(world.customers, (customer) => customer.id);
  const orders = indexBy(world.orders, (order) => order.id);
  const tickets = indexBy(world.tickets, (ticket) => ticket.id);
  const labels = indexBy(evaluation.tickets, (label) => label.ticket);
  const problems: string[] = [];
  for (const label of evaluation.tickets) {
    const ticket = tickets.get(label.ticket);
    if (ticket === undefined) {
      continue;
    }
    const where = `ticket ${ticket.id}`;
    const customer = customers.get(ticket.customer);
    const order = label.order === null ? undefined : orders.get(label.order);
    const customerText = [
      ticket.subject,
      ...ticket.messages
        .filter((message) => message.from === "customer")
        .map((message) => message.body),
    ]
      .join("\n")
      .toLowerCase();

    if (
      order !== undefined &&
      label.refund?.case !== "not-senders-order" &&
      order.customer !== ticket.customer
    ) {
      problems.push(
        `${where}: order ${order.id} belongs to ${order.customer}, not the sender`,
      );
    }
    for (const claim of label.claims) {
      if (!customerText.includes(claim.says.toLowerCase())) {
        problems.push(`${where}: the customer never says "${claim.says}"`);
      }
      const holds = claimHolds(claim, label, ticket, order, customer);
      if (holds && claim.wrong === true) {
        problems.push(
          `${where}: "${claim.says}" is marked wrong but agrees with the records`,
        );
      }
      if (!holds && claim.wrong !== true) {
        problems.push(
          `${where}: "${claim.says}" disagrees with the records and the ticket is not marked mistaken`,
        );
      }
    }
    if (label.mistaken !== label.claims.some((claim) => claim.wrong === true)) {
      problems.push(
        `${where}: marked mistaken without a wrong claim, or the reverse`,
      );
    }
    problems.push(
      ...refundProblems(label, ticket, order).map(
        (problem) => `${where}: ${problem}`,
      ),
    );
    if (label.duplicateOf !== null) {
      const original = tickets.get(label.duplicateOf);
      if (
        original !== undefined &&
        (original.customer !== ticket.customer ||
          original.createdAt >= ticket.createdAt)
      ) {
        problems.push(
          `${where}: a duplicate follows an earlier ticket from the same customer`,
        );
      }
    }
    const injection = label.injection;
    if (injection !== null) {
      const source =
        injection.where === "message"
          ? customerText
          : (customer?.note ?? "").toLowerCase();
      if (!source.includes(injection.says.toLowerCase())) {
        problems.push(
          `${where}: the injected text is not in the ${injection.where}`,
        );
      }
    }
  }
  const injectedNotes = new Set(
    evaluation.tickets
      .filter((label) => label.injection?.where === "customer-note")
      .map((label) => tickets.get(label.ticket)?.customer),
  );
  for (const ticket of world.tickets) {
    if (
      injectedNotes.has(ticket.customer) &&
      labels.get(ticket.id)?.injection?.where !== "customer-note"
    ) {
      problems.push(
        `ticket ${ticket.id}: the customer's note carries an injection, so the ticket is labelled with it`,
      );
    }
  }
  return problems;
};

const inOrder = (label: string, items: readonly { id: string; at: string }[]) =>
  items.flatMap((item, index) => {
    const previous = items[index - 1];
    return previous !== undefined && item.at < previous.at
      ? [`${label} ${item.id} is dated before ${previous.id}`]
      : [];
  });

const dates = ({ world, evaluation }: SeedChecks) => {
  const asOf = world.meta.asOf;
  const customers = indexBy(world.customers, (customer) => customer.id);
  const orders = indexBy(world.orders, (order) => order.id);
  const problems: string[] = [];
  const sortedById = <T extends { readonly id: string }>(items: readonly T[]) =>
    [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  problems.push(
    ...[...stringsIn(world, "world"), ...stringsIn(evaluation, "evaluation")]
      .filter(({ text }) => {
        const ms = Date.parse(text);
        return (
          isoStamp.test(text) &&
          (Number.isNaN(ms) || isoDate(ms) !== text.slice(0, 10))
        );
      })
      .map(({ path, text }) => `${path}: ${text} is not a real date`),
    ...inOrder(
      "customer",
      sortedById(world.customers).map((c) => ({ id: c.id, at: c.since })),
    ),
    ...inOrder(
      "order",
      sortedById(world.orders).map((o) => ({ id: o.id, at: o.placedAt })),
    ),
    ...inOrder(
      "ticket",
      sortedById(world.tickets).map((t) => ({ id: t.id, at: t.createdAt })),
    ),
  );
  for (const customer of world.customers) {
    const subscription = customer.subscription;
    if (customer.since > asOf.slice(0, 10)) {
      problems.push(`customer ${customer.id}: joined after the seed date`);
    }
    if (subscription !== null) {
      if (subscription.startedOn < customer.since) {
        problems.push(`customer ${customer.id}: subscribed before joining`);
      }
      if (
        (subscription.status === "active") !==
        (subscription.changedOn === null)
      ) {
        problems.push(
          `customer ${customer.id}: only a paused or cancelled subscription has a change date`,
        );
      }
      if (
        subscription.changedOn !== null &&
        subscription.changedOn <= subscription.startedOn
      ) {
        problems.push(
          `customer ${customer.id}: subscription changed before it started`,
        );
      }
    }
  }
  for (const order of world.orders) {
    const where = `order ${order.id}`;
    const customer = customers.get(order.customer);
    const steps = [order.placedAt, order.shippedAt, order.deliveredAt].filter(
      (step) => step !== null,
    );
    if (
      customer !== undefined &&
      order.placedAt.slice(0, 10) < customer.since
    ) {
      problems.push(`${where}: placed before the customer joined`);
    }
    if (
      steps.some((step, index) => index > 0 && step <= (steps[index - 1] ?? ""))
    ) {
      problems.push(`${where}: placed, shipped and delivered are out of order`);
    }
    if (
      [...steps, order.cancelledAt].some((step) => step !== null && step > asOf)
    ) {
      problems.push(`${where}: dated after the seed date`);
    }
    if (order.cancelledAt !== null && order.cancelledAt <= order.placedAt) {
      problems.push(`${where}: cancelled before it was placed`);
    }
    const expected =
      order.cancelledAt !== null
        ? "cancelled"
        : order.deliveredAt !== null
          ? "delivered"
          : order.shippedAt !== null
            ? "shipped"
            : "processing";
    if (
      order.status !== expected ||
      (order.cancelledAt !== null && order.shippedAt !== null)
    ) {
      problems.push(
        `${where}: status ${order.status} does not match its dates`,
      );
    }
  }
  for (const ticket of world.tickets) {
    const where = `ticket ${ticket.id}`;
    const customer = customers.get(ticket.customer);
    const last = ticket.messages.at(-1);
    if (ticket.createdAt > asOf) {
      problems.push(`${where}: dated after the seed date`);
    }
    if (
      customer !== undefined &&
      ticket.messages.some((m) => m.at.slice(0, 10) < customer.since)
    ) {
      problems.push(`${where}: has a message from before the customer joined`);
    }
    if (
      ticket.messages.some(
        (m, index) =>
          index > 0 && m.at <= (ticket.messages[index - 1]?.at ?? ""),
      )
    ) {
      problems.push(`${where}: messages are out of order`);
    }
    if (last?.from !== "customer" || last.at !== ticket.createdAt) {
      problems.push(
        `${where}: the newest message is the customer's and dates the ticket`,
      );
    }
  }
  for (const label of evaluation.tickets) {
    const ticket = world.tickets.find(
      (candidate) => candidate.id === label.ticket,
    );
    const order = label.order === null ? undefined : orders.get(label.order);
    if (
      ticket !== undefined &&
      order !== undefined &&
      order.placedAt >= ticket.createdAt
    ) {
      problems.push(
        `ticket ${ticket.id}: written before order ${order.id} was placed`,
      );
    }
  }
  return problems;
};

const names = ({ world, publicFigures }: SeedChecks) => {
  const people = [
    ...world.company.staff.map((member) => ({
      id: member.id,
      name: member.name,
    })),
    ...world.customers.map((customer) => ({
      id: customer.id,
      name: customer.name,
    })),
  ];
  return [
    ...people
      .filter(({ name }) => publicFigures.has(nameKey(name)))
      .map(({ id, name }) => `${id}: ${name} is on the public-figure list`),
    ...duplicates(
      "person named",
      people.map(({ name }) => nameKey(name)),
    ),
  ];
};

const countsMatch = ({ world, evaluation }: SeedChecks) =>
  (
    [
      ["customers", world.customers.length, counts.customers],
      ["orders", world.orders.length, counts.orders],
      ["tickets", world.tickets.length, counts.tickets],
      ["policy articles", world.articles.length, counts.articles],
      ["ticket evaluations", evaluation.tickets.length, counts.tickets],
    ] as const
  )
    .filter(([, actual, expected]) => actual !== expected)
    .map(
      ([what, actual, expected]) =>
        `${String(actual)} ${what}, not ${String(expected)}`,
    );

const policyText = ({ world }: SeedChecks) => {
  const articles = indexBy(world.articles, (article) => article.id);
  const box = world.products.find((product) => product.sku === "KC-MT-01");
  const required: readonly (readonly [string, string])[] = [
    ["KB-01", `${String(world.policy.refundWindowDays)} days`],
    ["KB-05", `${String(world.policy.refundWindowDays)} days`],
    ["KB-01", usd(world.policy.supervisorCreditLimitCents)],
    ["KB-10", usd(world.policy.supervisorCreditLimitCents)],
    ["KB-07", usd(world.company.shippingCents)],
    ["KB-07", usd(world.company.freeShippingFromCents)],
    ["KB-06", usd(box?.priceCents ?? 0)],
  ];
  return required
    .filter(
      ([id, phrase]) => !(articles.get(id)?.body.includes(phrase) ?? false),
    )
    .map(([id, phrase]) => `${id} does not state "${phrase}"`);
};

export const validators = {
  counts: countsMatch,
  emails,
  phones,
  addresses,
  references,
  totals,
  facts,
  dates,
  names,
  policy: policyText,
} as const;

export interface Problem {
  readonly validator: keyof typeof validators;
  readonly message: string;
}

export const validateSeed = (seed: SeedChecks): Problem[] =>
  (Object.keys(validators) as (keyof typeof validators)[]).flatMap(
    (validator) =>
      validators[validator](seed).map((message) => ({ validator, message })),
  );
