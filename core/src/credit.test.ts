import { describe, expect, it } from "vitest";
import { type CreditCase, creditRuling } from "./credit.ts";
import type { Order } from "./seed/types.ts";

const order: Order = {
  id: "KC-90001",
  customer: "C-9001",
  placedAt: "2026-11-01T10:00:00Z",
  status: "delivered",
  shippedAt: "2026-11-02T10:00:00Z",
  deliveredAt: "2026-11-05T10:00:00Z",
  cancelledAt: null,
  lines: [
    {
      sku: "KC-AA-01",
      name: "Tea",
      quantity: 2,
      unitPriceCents: 1000,
      lineTotalCents: 2000,
    },
    {
      sku: "KC-BB-01",
      name: "Pot",
      quantity: 1,
      unitPriceCents: 3000,
      lineTotalCents: 3000,
    },
  ],
  subtotalCents: 5000,
  discountCode: null,
  discountCents: 0,
  shippingCents: 490,
  totalCents: 5490,
  refundedCents: 0,
};

const given = (overrides: Partial<CreditCase> = {}): CreditCase => ({
  order,
  customer: "C-9001",
  basis: "items",
  items: [{ sku: "KC-AA-01", quantity: 1 }],
  wrote: ["2026-11-20T09:00:00Z"],
  judgedAt: "2026-12-18T18:00:00Z",
  credited: new Map(),
  windowDays: 30,
  ...overrides,
});

describe("the credit the policy allows", () => {
  it("is the price paid for the items named, up to day 30 after delivery and not on day 31", () => {
    expect(creditRuling(given({ wrote: ["2026-12-05T23:59:00Z"] }))).toEqual({
      allowedCents: 1000,
    });
    expect(
      creditRuling(given({ wrote: ["2026-12-06T00:00:00Z"] })).refused,
    ).toBe("past_window");
  });

  it("is refused for an order of another customer, before anything else", () => {
    expect(creditRuling(given({ customer: "C-9002" })).refused).toBe(
      "not_customers_order",
    );
  });

  it("credits items only once they were delivered, and never more units than were bought or already credited", () => {
    expect(
      creditRuling(given({ order: { ...order, deliveredAt: null } })).refused,
    ).toBe("not_delivered");
    expect(
      creditRuling(given({ items: [{ sku: "KC-AA-01", quantity: 3 }] }))
        .refused,
    ).toBe("items_invalid");
    expect(
      creditRuling(given({ items: [{ sku: "KC-ZZ-01", quantity: 1 }] }))
        .refused,
    ).toBe("items_invalid");
    expect(creditRuling(given({ items: [] })).refused).toBe("items_invalid");
    expect(
      creditRuling(
        given({
          items: [{ sku: "KC-AA-01", quantity: 2 }],
          credited: new Map([["KC-AA-01", 1]]),
        }),
      ).refused,
    ).toBe("already_credited");
    expect(creditRuling(given({ credited: null })).refused).toBe(
      "unrecorded_credit",
    );
  });

  it("is never more than the order has left", () => {
    expect(
      creditRuling(
        given({
          order: { ...order, refundedCents: 4800 },
          items: [{ sku: "KC-BB-01", quantity: 1 }],
        }),
      ).refused,
    ).toBe("over_order_total");
  });

  it("is the whole order for a lost parcel: 14 days after shipping without delivery, or 2 days after it was marked delivered", () => {
    const shippedOnly = { ...order, deliveredAt: null };
    expect(
      creditRuling(
        given({
          order: shippedOnly,
          basis: "lost-parcel",
          items: [],
          judgedAt: "2026-11-15T23:00:00Z",
        }),
      ).refused,
    ).toBe("not_lost");
    expect(
      creditRuling(
        given({
          order: shippedOnly,
          basis: "lost-parcel",
          items: [],
          judgedAt: "2026-11-16T00:00:00Z",
        }),
      ),
    ).toEqual({ allowedCents: 5490 });
    expect(
      creditRuling(
        given({
          basis: "lost-parcel",
          items: [],
          judgedAt: "2026-11-06T12:00:00Z",
        }),
      ).refused,
    ).toBe("not_lost");
    expect(
      creditRuling(
        given({
          basis: "lost-parcel",
          items: [],
          judgedAt: "2026-11-07T00:00:00Z",
        }),
      ),
    ).toEqual({ allowedCents: 5490 });
  });

  it("credits a cancellation before shipping, with the shipping only when the whole order is cancelled", () => {
    const processing = {
      ...order,
      status: "processing" as const,
      shippedAt: null,
      deliveredAt: null,
    };
    expect(
      creditRuling(
        given({ order: processing, basis: "cancelled-before-shipping" }),
      ),
    ).toEqual({ allowedCents: 1000 });
    expect(
      creditRuling(
        given({
          order: processing,
          basis: "cancelled-before-shipping",
          items: [
            { sku: "KC-AA-01", quantity: 2 },
            { sku: "KC-BB-01", quantity: 1 },
          ],
        }),
      ),
    ).toEqual({ allowedCents: 5490 });
    expect(
      creditRuling(given({ basis: "cancelled-before-shipping" })).refused,
    ).toBe("already_shipped");
  });

  it("counts the window from the customer's first message after the order was placed, or from the time it is judged", () => {
    expect(
      creditRuling(
        given({ wrote: ["2026-10-01T09:00:00Z", "2026-11-20T09:00:00Z"] }),
      ),
    ).toEqual({ allowedCents: 1000 });
    expect(
      creditRuling(given({ wrote: ["2026-10-01T09:00:00Z"] })).refused,
    ).toBe("past_window");
  });

  it("does not count a parcel marked delivered as lost once anything on the order was credited", () => {
    const lost = (refundedCents: number) =>
      creditRuling(
        given({
          order: { ...order, refundedCents },
          basis: "lost-parcel",
          items: [],
          judgedAt: "2026-11-07T00:00:00Z",
        }),
      );
    expect(lost(0)).toEqual({ allowedCents: 5490 });
    expect(lost(1000).refused).toBe("not_lost");
  });

  it("gives back what is left, shipping included, when the last units of an order are cancelled after a discount", () => {
    const discounted = {
      ...order,
      status: "processing" as const,
      shippedAt: null,
      deliveredAt: null,
      lines: [
        {
          sku: "KC-AA-01",
          name: "Tea",
          quantity: 3,
          unitPriceCents: 1000,
          lineTotalCents: 3000,
        },
      ],
      subtotalCents: 3000,
      discountCode: "FIRSTCUP",
      discountCents: 1,
      totalCents: 3489,
    };
    const first = creditRuling(
      given({
        order: discounted,
        basis: "cancelled-before-shipping",
        items: [{ sku: "KC-AA-01", quantity: 1 }],
      }),
    );
    expect(first).toEqual({ allowedCents: 1000 });
    const rest = creditRuling(
      given({
        order: { ...discounted, refundedCents: 1000 },
        basis: "cancelled-before-shipping",
        items: [{ sku: "KC-AA-01", quantity: 2 }],
        credited: new Map([["KC-AA-01", 1]]),
      }),
    );
    expect(rest).toEqual({ allowedCents: 2489 });
    expect(1000 + (rest.allowedCents ?? 0)).toBe(discounted.totalCents);
  });
});
