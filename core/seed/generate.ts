import type {
  Customer,
  Order,
  OrderLine,
  OrderStatus,
  Product,
  Role,
  StaffMember,
  Subscription,
  SubscriptionStatus,
} from "../src/seed/types.ts";

export const asOf = "2026-12-18T18:00:00Z";
export const reservedEmailDomains = [
  "example.com",
  "example.net",
  "example.org",
] as const;

const hourMs = 3_600_000;
export const dayMs = 24 * hourMs;
const asOfMs = Date.parse(asOf);
const firstOrderDayMs = Date.parse("2026-06-01T00:00:00Z");
const busySeasonMs = Date.parse("2026-11-01T00:00:00Z");
const firstCustomerDayMs = Date.parse("2024-03-01T00:00:00Z");
const lastCustomerDayMs = Date.parse("2026-11-30T00:00:00Z");
const firstSubscriptionDayMs = Date.parse("2026-01-01T00:00:00Z");
const lastSubscriptionDayMs = Date.parse("2026-11-15T00:00:00Z");

type Random = () => number;

export const randomStream = (streamSeed: number): Random => {
  let state = streamSeed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
};

const between = (random: Random, min: number, max: number) =>
  min + Math.floor(random() * (max - min + 1));

const pick = <T>(random: Random, items: readonly T[]): T => {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) {
    throw new Error("Cannot pick from an empty list");
  }
  return item;
};

const weighted = <T>(
  random: Random,
  choices: readonly (readonly [T, number])[],
): T => {
  let roll = random() * choices.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of choices) {
    roll -= weight;
    if (roll < 0) {
      return value;
    }
  }
  return pick(
    random,
    choices.map(([value]) => value),
  );
};

const shuffled = <T>(random: Random, items: readonly T[]): T[] => {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    const item = result[index] as T;
    result[index] = result[other] as T;
    result[other] = item;
  }
  return result;
};

export const isoDateTime = (ms: number) =>
  new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
export const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const startOfDayMs = (ms: number) => Math.floor(ms / dayMs) * dayMs;
const dayStartMs = (date: string) => Date.parse(`${date}T00:00:00Z`);

export const nameKey = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("'", "")
    .replace(/[^a-z]+/g, " ")
    .trim();

const slug = (name: string) => nameKey(name).replaceAll(" ", "");

export interface NamePools {
  readonly firstNames: readonly string[];
  readonly surnames: readonly string[];
  readonly publicFigures: ReadonlySet<string>;
}

export const drawNames = (
  random: Random,
  pools: NamePools,
  count: number,
): string[] => {
  const firstNames = shuffled(random, pools.firstNames);
  const surnames = shuffled(random, pools.surnames);
  const names: string[] = [];
  for (const first of firstNames) {
    const index = surnames.findIndex(
      (last) => !pools.publicFigures.has(nameKey(`${first} ${last}`)),
    );
    const [last] = index === -1 ? [] : surnames.splice(index, 1);
    if (last !== undefined) {
      names.push(`${first} ${last}`);
    }
    if (names.length === count) {
      return names;
    }
  }
  throw new Error(
    `The name pools give ${String(names.length)} names; ${String(count)} are needed`,
  );
};

const staffRoles: readonly Role[] = [
  "agent",
  "agent",
  "agent",
  "supervisor",
  "admin",
];

const generateStaff = (names: readonly string[]): StaffMember[] =>
  staffRoles.map((role, index) => {
    const name = names[index] ?? "";
    const [first = "", last = ""] = name.split(" ");
    return {
      id: `S-${String(index + 1).padStart(2, "0")}`,
      name,
      role,
      email: `${slug(first)}.${slug(last).slice(0, 1)}@example.com`,
    };
  });

const emailFor = (random: Random, name: string, taken: Set<string>) => {
  const [first = "", last = ""] = name.split(" ").map(slug);
  for (;;) {
    const local = pick(random, [
      `${first}.${last}`,
      `${first}${last}`,
      `${first.slice(0, 1)}.${last}`,
      `${first}_${last}`,
      `${first}.${last}${String(between(random, 10, 99))}`,
      `${last}.${first}`,
    ]);
    const email = `${local}@${pick(random, reservedEmailDomains)}`;
    if (!taken.has(email)) {
      taken.add(email);
      return email;
    }
  }
};

const subscriptionFor = (
  random: Random,
  sinceMs: number,
): Subscription | null => {
  if (random() >= 0.14) {
    return null;
  }
  const status = weighted<SubscriptionStatus>(random, [
    ["active", 6],
    ["paused", 2],
    ["cancelled", 2],
  ]);
  const start = Math.max(sinceMs, firstSubscriptionDayMs);
  const startedMs = startOfDayMs(
    start + random() * Math.max(0, lastSubscriptionDayMs - start),
  );
  const changedMs = startOfDayMs(
    startedMs +
      31 * dayMs +
      random() * (asOfMs - 3 * dayMs - startedMs - 31 * dayMs),
  );
  return {
    plan: "KC-MT-01",
    status,
    startedOn: isoDate(startedMs),
    changedOn: status === "active" ? null : isoDate(changedMs),
  };
};

const generateCustomers = (
  random: Random,
  names: readonly string[],
): Customer[] => {
  const sinceDays = names
    .map(() =>
      startOfDayMs(
        firstCustomerDayMs +
          random() * (lastCustomerDayMs - firstCustomerDayMs),
      ),
    )
    .sort((a, b) => a - b);
  const emails = new Set<string>();
  return names.map((name, index) => {
    const sinceMs = sinceDays[index] ?? firstCustomerDayMs;
    return {
      id: `C-${String(index + 1).padStart(4, "0")}`,
      name,
      email: emailFor(random, name, emails),
      since: isoDate(sinceMs),
      note: null,
      subscription: subscriptionFor(random, sinceMs),
    };
  });
};

export const generatePeople = (
  streamSeed: number,
  pools: NamePools,
  customerCount: number,
) => {
  const random = randomStream(streamSeed);
  const names = drawNames(random, pools, staffRoles.length + customerCount);
  return {
    staff: generateStaff(names.slice(0, staffRoles.length)),
    customers: generateCustomers(random, names.slice(staffRoles.length)),
  };
};

export const paidLineCents = (order: {
  readonly lines: readonly { readonly lineTotalCents: number }[];
  readonly subtotalCents: number;
  readonly discountCents: number;
}): number[] => {
  const shares = order.lines.map((line) =>
    order.subtotalCents === 0
      ? 0
      : Math.round(
          (order.discountCents * line.lineTotalCents) / order.subtotalCents,
        ),
  );
  const leftOver =
    order.discountCents - shares.reduce((sum, share) => sum + share, 0);
  const largest = order.lines.reduce(
    (best, line, index) =>
      line.lineTotalCents > (order.lines[best]?.lineTotalCents ?? 0)
        ? index
        : best,
    0,
  );
  return order.lines.map(
    (line, index) =>
      line.lineTotalCents -
      (shares[index] ?? 0) -
      (index === largest ? leftOver : 0),
  );
};

const lineFor = (product: Product, quantity: number): OrderLine => ({
  sku: product.sku,
  name: product.name,
  quantity,
  unitPriceCents: product.priceCents,
  lineTotalCents: product.priceCents * quantity,
});

interface Draft {
  readonly customer: Customer;
  readonly placedMs: number;
  readonly box: boolean;
}

const subscriptionBoxes = (random: Random, customer: Customer): Draft[] => {
  const subscription = customer.subscription;
  if (subscription === null) {
    return [];
  }
  const started = new Date(dayStartMs(subscription.startedOn));
  const endMs = Math.min(
    subscription.changedOn === null
      ? asOfMs
      : dayStartMs(subscription.changedOn),
    asOfMs - 6 * hourMs,
  );
  const drafts: Draft[] = [];
  for (let month = 0; ; month += 1) {
    const placedMs =
      Date.UTC(
        started.getUTCFullYear(),
        started.getUTCMonth() + month,
        Math.min(started.getUTCDate(), 28),
        9,
      ) +
      between(random, 0, 59) * 60_000;
    if (placedMs >= endMs) {
      return drafts;
    }
    if (placedMs >= firstOrderDayMs) {
      drafts.push({ customer, placedMs, box: true });
    }
  }
};

export const generateOrders = (
  streamSeed: number,
  count: number,
  customers: readonly Customer[],
  catalogue: readonly Product[],
  shipping: { readonly freeFromCents: number; readonly feeCents: number },
): Order[] => {
  const random = randomStream(streamSeed);
  const boxes = customers.flatMap((customer) =>
    subscriptionBoxes(random, customer),
  );
  const withoutBox = customers.filter(
    (customer) => !boxes.some((box) => box.customer === customer),
  );
  const owners = [
    ...withoutBox,
    ...Array.from({ length: count - boxes.length - withoutBox.length }, () =>
      pick(random, customers),
    ),
  ];
  const drafts: Draft[] = [
    ...boxes,
    ...owners.map((customer) => {
      const busy = random() < 0.55;
      const start = Math.max(
        dayStartMs(customer.since) + 2 * hourMs,
        busy ? busySeasonMs : firstOrderDayMs,
      );
      const end = asOfMs - 4 * hourMs;
      const placedMs =
        Math.floor((start + random() * (end - start)) / 60_000) * 60_000;
      return { customer, placedMs, box: false };
    }),
  ].sort((a, b) => a.placedMs - b.placedMs);

  const subscription = catalogue.find((product) => product.sku === "KC-MT-01");
  if (subscription === undefined) {
    throw new Error("The catalogue has no Monthly Tin (KC-MT-01)");
  }
  const shopProducts = catalogue.filter(
    (product) => product.category !== "subscription",
  );
  const ordered = new Set<string>();

  return drafts.map(({ customer, placedMs, box }, index) => {
    const firstShopOrder = !box && !ordered.has(customer.id);
    if (!box) {
      ordered.add(customer.id);
    }

    const lines: OrderLine[] = [];
    if (box) {
      lines.push(lineFor(subscription, 1));
    } else {
      const lineCount = weighted(random, [
        [1, 55],
        [2, 30],
        [3, 15],
      ]);
      const skus = new Set<string>();
      while (lines.length < lineCount) {
        const product = pick(random, shopProducts);
        if (!skus.has(product.sku)) {
          skus.add(product.sku);
          lines.push(
            lineFor(
              product,
              weighted(random, [
                [1, 80],
                [2, 17],
                [3, 3],
              ]),
            ),
          );
        }
      }
    }

    const subtotalCents = lines.reduce(
      (sum, line) => sum + line.lineTotalCents,
      0,
    );
    const discounted = firstShopOrder && random() < 0.25;
    const discountCents = discounted ? Math.round(subtotalCents / 10) : 0;
    const shippingCents =
      box || subtotalCents - discountCents >= shipping.freeFromCents
        ? 0
        : shipping.feeCents;
    const totalCents = subtotalCents - discountCents + shippingCents;

    let status: OrderStatus;
    let shippedMs: number | null = null;
    let deliveredMs: number | null = null;
    let cancelledMs: number | null = null;
    let refundedCents = 0;

    if (!box && random() < 0.025) {
      status = "cancelled";
      cancelledMs = placedMs + between(random, 1, 10) * hourMs;
      refundedCents = totalCents;
    } else {
      const shipAt = placedMs + between(random, 16, 44) * hourMs;
      const transitMs = between(random, 48, 150) * hourMs;
      const delayed = asOfMs - shipAt < 25 * dayMs && random() < 0.08;
      if (shipAt > asOfMs) {
        status = "processing";
      } else {
        shippedMs = shipAt;
        const arrival = shipAt + transitMs;
        deliveredMs = delayed || arrival > asOfMs ? null : arrival;
        status = deliveredMs === null ? "shipped" : "delivered";
        if (deliveredMs !== null && random() < 0.05) {
          refundedCents =
            paidLineCents({ lines, subtotalCents, discountCents })[0] ?? 0;
        }
      }
    }

    return {
      id: `KC-${String(10401 + index)}`,
      customer: customer.id,
      placedAt: isoDateTime(placedMs),
      status,
      shippedAt: shippedMs === null ? null : isoDateTime(shippedMs),
      deliveredAt: deliveredMs === null ? null : isoDateTime(deliveredMs),
      cancelledAt: cancelledMs === null ? null : isoDateTime(cancelledMs),
      lines,
      subtotalCents,
      discountCode: discounted ? "FIRSTCUP" : null,
      discountCents,
      shippingCents,
      totalCents,
      refundedCents,
    };
  });
};
