import ts from "typescript";
import { describe, expect, it } from "vitest";
import { world } from "@countersign-desk/core";
import {
  type Overlay,
  chargeDayAtSignup,
  emptyOverlay,
  mergeCustomer,
  mergeTicket,
  redactorFor,
  seedCredit,
  seedTicket,
} from "./store.ts";
import * as store from "./store.ts";

const identity = (text: string) => text;

const erasing = (customerId: string): Overlay => ({
  ...emptyOverlay,
  erasures: [{ customer_id: customerId, erased_at: "2026-12-25T00:00:00Z" }],
});

const everyView = (overlay: Overlay) => {
  const redact = redactorFor(overlay);
  return {
    tickets: world.tickets.map((ticket) =>
      mergeTicket(ticket, overlay, redact),
    ),
    customers: world.customers.map((customer) =>
      mergeCustomer(customer, overlay, redact),
    ),
  };
};

const seedView = everyView(emptyOverlay);

const wordsOf = (customer: (typeof world.customers)[number]) => [
  customer.email,
  customer.name,
  ...customer.name.split(" "),
];

const stringsIn = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(stringsIn)
      : [];

const mentions = (value: unknown, words: readonly string[]) =>
  stringsIn(value).some((text) =>
    words.some((word) =>
      new RegExp(
        `(?<!\\p{L})${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`,
        "iu",
      ).test(text),
    ),
  );

describe("an erased customer", () => {
  it.each(world.customers.map((customer) => [customer.id, customer]))(
    "%s leaves no name or email in any ticket or customer, and nothing else changes",
    (id, customer) => {
      const erased = everyView(erasing(id));
      const words = wordsOf(customer);
      expect(erased.customers.find((view) => view?.id === id)).toBeUndefined();
      expect(erased.customers.filter((view) => view === null)).toHaveLength(1);
      expect(mentions(erased, words)).toBe(false);
      erased.tickets.forEach((ticket, index) => {
        const before = seedView.tickets[index];
        if (JSON.stringify(ticket) !== JSON.stringify(before)) {
          expect(mentions(before, words)).toBe(true);
        }
      });
    },
  );

  it("leaves no surname behind when digits follow it", () => {
    expect(redactorFor(erasing("C-0035"))("Write to ivy.qureshi94 now")).toBe(
      "Write to [erased].[erased]94 now",
    );
  });

  it("is removed from another customer's ticket that names them", () => {
    const ticket = everyView(erasing("C-0035")).tickets.find(
      ({ id }) => id === "T-1058",
    );
    expect(ticket?.messages[0]?.body).toMatchObject({
      untrusted: expect.stringContaining("under the name [erased]."),
    });
  });
});

describe("customer text", () => {
  const plainText = (text: string) => text;

  it("is typed apart from what the shop wrote", () => {
    const ticket = seedView.tickets.find(({ id }) => id === "T-1062");
    const customer = seedView.customers.find((view) => view?.note);
    if (ticket === undefined || !customer?.note) {
      throw new Error("fixtures are missing");
    }
    // @ts-expect-error a customer's subject is not a plain string
    plainText(ticket.subject);
    // @ts-expect-error a customer's account note is not a plain string
    plainText(customer.note);
    for (const message of ticket.messages) {
      if (message.from === "customer") {
        // @ts-expect-error a customer's message is not a plain string
        plainText(message.body);
      } else {
        plainText(message.body);
      }
    }
    expect(ticket.messages.map(({ from }) => from)).toContain("staff");
  });

  it("comes back wrapped as untrusted wherever a customer or a caller wrote it", () => {
    const overlay: Overlay = {
      ...emptyOverlay,
      notes: [
        { id: 1, ticket_id: "T-1007", body: "a note", written_at: "now" },
      ],
    };
    const views = world.tickets.map((ticket) =>
      mergeTicket(ticket, overlay, identity),
    );
    for (const view of views) {
      expect(view.subject.writtenBy).toBe("customer");
      for (const message of view.messages) {
        if (message.from === "customer") {
          expect(message.body.writtenBy).toBe("customer");
        } else {
          expect(typeof message.body).toBe("string");
        }
      }
    }
    expect(views.find(({ id }) => id === "T-1007")?.notes[0]?.body).toEqual({
      untrusted: "a note",
      writtenBy: "caller",
    });
  });
});

describe("what the seed does not record", () => {
  it("derives each subscription's charge day as KB-06 says", () => {
    expect(chargeDayAtSignup("2026-03-04")).toBe(4);
    expect(chargeDayAtSignup("2026-01-29")).toBe(28);
    expect(chargeDayAtSignup("2026-01-31")).toBe(28);
  });

  it("names the items every earlier credit in the seed covered", () => {
    for (const order of world.orders) {
      const credit = seedCredit(order);
      expect(credit === null).toBe(order.refundedCents === 0);
      expect(credit?.items === null).toBe(false);
    }
  });
});

describe("the bundled seed", () => {
  it("is frozen all the way down", () => {
    const unfrozen: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (typeof value !== "object" || value === null) {
        return;
      }
      if (!Object.isFrozen(value)) {
        unfrozen.push(path);
      }
      for (const [key, child] of Object.entries(value)) {
        walk(child, `${path}.${key}`);
      }
    };
    walk(world, "world");
    expect(unfrozen).toEqual([]);
    expect(() => {
      Object.assign(seedTicket("T-1007") ?? {}, { priority: "high" });
    }).toThrow(TypeError);
    expect(seedTicket("T-1007")?.priority).toBeNull();
  });

  it("is reached only through lookups, and every exported list is frozen", () => {
    const loose = Object.entries(store).flatMap(([name, value]) =>
      value instanceof Map ||
      (typeof value === "object" && value !== null && !Object.isFrozen(value))
        ? [name]
        : [],
    );
    expect(loose).toEqual([]);
  });
});

describe("the overlay's lifetime", () => {
  it("is 24 hours in the Worker's configuration", () => {
    expect(ts.sys.readFile("mcp-server/wrangler.jsonc")).toMatch(
      /"SANDBOX_LIFETIME_SECONDS": 86400\b/,
    );
  });
});
