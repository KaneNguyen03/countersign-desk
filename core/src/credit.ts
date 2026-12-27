import { dayMs, paidLineCents } from "../seed/generate.ts";
import { deepFrozen } from "./frozen.ts";
import type { Order } from "./seed/types.ts";

export const creditBases = deepFrozen([
  "items",
  "lost-parcel",
  "cancelled-before-shipping",
] as const);
export type CreditBasis = (typeof creditBases)[number];

export interface CreditItem {
  readonly sku: string;
  readonly quantity: number;
}

export const lostAfterShippingDays = 14;
export const lostAfterDeliveryDays = 2;

export const calendarDaysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / dayMs,
  );

export const usd = (cents: number) =>
  `${cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)} USD`;

export const paidForItems = (order: Order, items: readonly CreditItem[]) => {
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

export const creditRules = deepFrozen([
  "not_customers_order",
  "past_window",
  "not_lost",
  "not_delivered",
  "already_shipped",
  "items_invalid",
  "unrecorded_credit",
  "already_credited",
  "over_order_total",
] as const);
export type CreditRule = (typeof creditRules)[number];

export interface CreditCase {
  readonly order: Order;
  readonly customer: string;
  readonly basis: CreditBasis;
  readonly items: readonly CreditItem[];
  readonly wrote: readonly string[];
  readonly judgedAt: string;
  readonly credited: ReadonlyMap<string, number> | null;
  readonly windowDays: number;
}

export type CreditRuling =
  | { readonly allowedCents: number; readonly refused?: undefined }
  | {
      readonly refused: CreditRule;
      readonly why: string;
      readonly allowedCents?: undefined;
    };

const refused = (rule: CreditRule, why: string): CreditRuling => ({
  refused: rule,
  why,
});

const unitsOf = (list: readonly { readonly quantity: number }[]) =>
  list.reduce((sum, item) => sum + item.quantity, 0);

const itemsCredit = (
  given: CreditCase,
  creditable: number,
  withShipping: boolean,
): CreditRuling => {
  const { order, items, credited } = given;
  const already = [...(credited?.values() ?? [])].reduce(
    (sum, units) => sum + units,
    0,
  );
  const paid = items.length === 0 ? null : paidForItems(order, items);
  if (paid === null) {
    return refused(
      "items_invalid",
      `name the items, each on ${order.id} and no more units than were bought (KB-01)`,
    );
  }
  if (credited === null) {
    return refused(
      "unrecorded_credit",
      `an earlier credit on ${order.id} covers items nobody recorded, so no item on it can be credited again (KB-01)`,
    );
  }
  for (const item of items) {
    const bought =
      order.lines.find((line) => line.sku === item.sku)?.quantity ?? 0;
    const before = credited.get(item.sku) ?? 0;
    if (item.quantity > bought - before) {
      return refused(
        "already_credited",
        `${item.sku}: ${String(before)} of ${String(bought)} units were already credited, and an item is not credited again (KB-01)`,
      );
    }
  }
  const amount =
    withShipping && unitsOf(items) + already === unitsOf(order.lines)
      ? creditable
      : paid;
  return amount > creditable
    ? refused(
        "over_order_total",
        `${usd(amount)} is more than the ${usd(creditable)} left to credit on ${order.id} (KB-01)`,
      )
    : { allowedCents: amount };
};

export const windowStart = (
  order: Order,
  wrote: readonly string[],
  judgedAt: string,
) => [...wrote].sort().find((at) => at >= order.placedAt) ?? judgedAt;

export const creditRuling = (given: CreditCase): CreditRuling => {
  const { order, basis, wrote, judgedAt, windowDays } = given;
  const firstWrote = windowStart(order, wrote, judgedAt);
  if (order.customer !== given.customer) {
    return refused(
      "not_customers_order",
      `${order.id} is not this customer's order, and an order is credited only to the customer who placed it (KB-08)`,
    );
  }
  if (order.deliveredAt !== null) {
    const days = calendarDaysBetween(order.deliveredAt, firstWrote);
    if (days > windowDays) {
      return refused(
        "past_window",
        `delivered ${String(days)} days before the customer first wrote about it, past the ${String(windowDays)}-day window (KB-01)`,
      );
    }
  }
  const creditable = order.totalCents - order.refundedCents;
  switch (basis) {
    case "lost-parcel": {
      const shipped = order.shippedAt;
      const lost =
        shipped !== null &&
        (order.deliveredAt === null
          ? calendarDaysBetween(shipped, judgedAt) >= lostAfterShippingDays
          : order.refundedCents === 0 &&
            calendarDaysBetween(order.deliveredAt, judgedAt) >=
              lostAfterDeliveryDays);
      if (!lost) {
        return refused(
          "not_lost",
          `the parcel does not count as lost: it must not have arrived ${String(lostAfterShippingDays)} days after it shipped, or ${String(lostAfterDeliveryDays)} days after it was marked delivered with nothing on the order credited before (KB-04)`,
        );
      }
      return { allowedCents: creditable };
    }
    case "items":
      return order.deliveredAt === null
        ? refused(
            "not_delivered",
            `${order.id} has not been delivered, so its items are credited only once it arrives, or in full once it counts as lost (KB-01, KB-04)`,
          )
        : itemsCredit(given, creditable, false);
    case "cancelled-before-shipping":
      return order.shippedAt !== null
        ? refused(
            "already_shipped",
            `${order.id} has already shipped and cannot be cancelled; the customer can return it instead (KB-05)`,
          )
        : itemsCredit(given, creditable, true);
  }
};
