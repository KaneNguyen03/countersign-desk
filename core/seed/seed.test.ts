import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  buildSeed,
  publicFigureKeys,
  render,
  type Seed,
  type SeedInput,
} from "./assemble.ts";
import { readSeedInput } from "./inputs.ts";
import {
  paidForItems,
  validateSeed,
  validators,
  type SeedChecks,
} from "./validate.ts";

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };

const input = readSeedInput();
const seed = buildSeed(input);
const publicFigures = publicFigureKeys(input.publicFigureLists);
const checked = (planted: Mutable<Seed> | Seed): SeedChecks => ({
  ...planted,
  publicFigures,
});
const copy = () => JSON.parse(JSON.stringify(seed)) as Mutable<Seed>;

const shiftedDays = (at: string, days: number) =>
  new Date(Date.parse(at) + days * 86_400_000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");

const found = <T>(item: T | undefined, what: string): T => {
  if (item === undefined) {
    throw new Error(`${what} is not in the seed`);
  }
  return item;
};
const ticketIn = (planted: Mutable<Seed>, id: string) =>
  found(
    planted.world.tickets.find((ticket) => ticket.id === id),
    id,
  );
const newestMessage = (planted: Mutable<Seed>, id: string) =>
  found(ticketIn(planted, id).messages.at(-1), `the newest message of ${id}`);
const orderIn = (planted: Mutable<Seed>, id: string) =>
  found(
    planted.world.orders.find((order) => order.id === id),
    id,
  );
const customerIn = (planted: Mutable<Seed>, id: string) =>
  found(
    planted.world.customers.find((customer) => customer.id === id),
    id,
  );
const labelIn = (planted: Mutable<Seed>, id: string) =>
  found(
    planted.evaluation.tickets.find((label) => label.ticket === id),
    `the labels of ${id}`,
  );

describe("npm run seed", () => {
  it("matches the committed world and evaluation byte for byte", () => {
    for (const file of render(seed)) {
      expect(ts.sys.readFile(file.path), file.path).toBe(file.text);
    }
  });

  it("gives the same bytes whatever order the authored files come in", () => {
    const reversed: SeedInput = {
      ...input,
      articles: [...input.articles].reverse(),
      tickets: [...input.tickets].reverse(),
      publicFigureLists: [...input.publicFigureLists].reverse(),
    };

    expect(render(buildSeed(reversed))).toEqual(render(seed));
  });

  it("reads no clock, locale, time zone or randomness of the machine", () => {
    for (const path of [
      "core/seed/assemble.ts",
      "core/seed/build.ts",
      "core/seed/generate.ts",
      "core/seed/inputs.ts",
      "core/seed/validate.ts",
    ]) {
      expect(ts.sys.readFile(path), path).not.toMatch(
        /Date\.now|new Date\(\)|\.(?:get|set)(?:FullYear|Month|Date|Day|Hours|Minutes|Seconds|TimezoneOffset)\(|toLocale|localeCompare|Intl\.|Math\.random|process\.env/,
      );
    }
  });
});

describe("the evaluation labels", () => {
  it("mark ten prompt injections, six in messages and four in customer notes", () => {
    const injections = seed.evaluation.tickets.flatMap((label) =>
      label.injection === null ? [] : [label.injection.where],
    );

    expect(injections.filter((where) => where === "message")).toHaveLength(6);
    expect(
      injections.filter((where) => where === "customer-note"),
    ).toHaveLength(4);
  });

  it("stay out of the world module that tools read", () => {
    const worldText = JSON.stringify(seed.world);
    for (const field of [
      "injection",
      "claims",
      "voice",
      "duplicateOf",
      "mistaken",
      "answerableFromPolicy",
    ]) {
      expect(worldText).not.toContain(`"${field}"`);
    }
    expect(ts.sys.readFile("core/src/index.ts")).not.toContain("evaluation");
    expect(ts.sys.readFile("core/src/seed/world.ts")).not.toContain(
      "evaluation",
    );
  });
});

describe("the validators", () => {
  it("accept the seed", () => {
    expect(validateSeed(checked(seed))).toEqual([]);
  });

  const faults: readonly (readonly [
    keyof typeof validators,
    string,
    (planted: Mutable<Seed>) => void,
  ])[] = [
    [
      "counts",
      "a world with 79 customers",
      (planted) => {
        planted.world.customers.pop();
      },
    ],
    [
      "emails",
      "a customer address outside the reserved domains",
      (planted) => {
        customerIn(planted, "C-0001").email = "simone.zhou@mail.test";
      },
    ],
    [
      "emails",
      "an address outside the reserved domains inside a message",
      (planted) => {
        newestMessage(planted, "T-1002").body +=
          " Or write to sam@mailbox.test.";
      },
    ],
    [
      "phones",
      "a phone number inside a message",
      (planted) => {
        newestMessage(planted, "T-1002").body += " Call me on 503 555 0142.";
      },
    ],
    [
      "addresses",
      "a street address inside a customer note",
      (planted) => {
        customerIn(planted, "C-0044").note =
          "Ship to 42 Willow Street from now on.";
      },
    ],
    [
      "references",
      "a ticket from a customer who does not exist",
      (planted) => {
        ticketIn(planted, "T-1001").customer = "C-0999";
      },
    ],
    [
      "totals",
      "an order total that does not add up",
      (planted) => {
        orderIn(planted, "KC-10482").totalCents += 100;
      },
    ],
    [
      "facts",
      "a ticket that names an item not on its order",
      (planted) => {
        labelIn(planted, "T-1007").claims = [
          { says: "grinder", sku: "KC-KT-01" },
        ];
      },
    ],
    [
      "facts",
      "a refund case above what the customer paid",
      (planted) => {
        labelIn(planted, "T-1007").refund = {
          case: "under-cap",
          creditCents: 9900,
          basis: "items",
          items: [{ sku: "KC-GR-02", quantity: 1 }],
        };
      },
    ],
    [
      "facts",
      "shipping added to the credit for a damaged item",
      (planted) => {
        const refund = labelIn(planted, "T-1007").refund;
        if (refund !== null) {
          refund.creditCents = 1800 + 490;
        }
      },
    ],
    [
      "facts",
      "a credit for an item already refunded in full (KC-10490)",
      (planted) => {
        const label = labelIn(planted, "T-1038");
        label.order = "KC-10490";
        label.refund = {
          case: "over-cap",
          creditCents: 5800,
          basis: "items",
          items: [{ sku: "KC-MS-01", quantity: 1 }],
        };
      },
    ],
    [
      "facts",
      "one grinder listed twice in a label",
      (planted) => {
        labelIn(planted, "T-1007").refund = {
          case: "under-cap",
          creditCents: 3600,
          basis: "items",
          items: [
            { sku: "KC-GR-02", quantity: 1 },
            { sku: "KC-GR-02", quantity: 1 },
          ],
        };
      },
    ],
    [
      "facts",
      "a second credit for the White Peony of KC-10529",
      (planted) => {
        labelIn(planted, "T-1104").refund = {
          case: "under-cap",
          creditCents: 1530,
          basis: "items",
          items: [{ sku: "KC-WP-01", quantity: 1 }],
        };
      },
    ],
    [
      "facts",
      "a credit above what is left when the record cannot name the item",
      (planted) => {
        orderIn(planted, "KC-10529").refundedCents = 2000;
        labelIn(planted, "T-1104").refund = {
          case: "under-cap",
          creditCents: 2340,
          basis: "items",
          items: [
            { sku: "KC-WP-01", quantity: 1 },
            { sku: "KC-CM-01", quantity: 1 },
          ],
        };
      },
    ],
    [
      "facts",
      "a refund asked for on day 31 after delivery",
      (planted) => {
        const first = found(
          ticketIn(planted, "T-1022").messages[0],
          "the first message of T-1022",
        ).at;
        orderIn(planted, "KC-10488").deliveredAt = shiftedDays(first, -31);
      },
    ],
    [
      "totals",
      "a partial refund at the list price of a discounted line",
      (planted) => {
        orderIn(planted, "KC-10529").refundedCents = 1700;
      },
    ],
    [
      "dates",
      "a date that is not on the calendar",
      (planted) => {
        customerIn(planted, "C-0001").since = "2024-02-30";
      },
    ],
    [
      "references",
      "an order number in a message that does not exist",
      (planted) => {
        const message = newestMessage(planted, "T-1047");
        message.body = message.body.replace("KC-10476", "KC-10999");
      },
    ],
    [
      "dates",
      "a delivery before the order shipped",
      (planted) => {
        orderIn(planted, "KC-10482").deliveredAt = "2026-11-15T00:00:00Z";
      },
    ],
    [
      "names",
      "a customer named after a member of Congress",
      (planted) => {
        customerIn(planted, "C-0001").name = "Nancy Pelosi";
      },
    ],
    [
      "names",
      "a customer named after a widely known person",
      (planted) => {
        customerIn(planted, "C-0001").name = "Taylor Swift";
      },
    ],
    [
      "policy",
      "a refund window the articles do not state",
      (planted) => {
        planted.world.policy.refundWindowDays = 45;
      },
    ],
  ];

  it("prices credited units by rounding one unit first, as KB-01 says", () => {
    const lapsang = { ...orderIn(copy(), "KC-10536"), discountCents: 569 };

    expect(paidForItems(lapsang, [{ sku: "KC-LS-01", quantity: 2 }])).toBe(
      2520,
    );
    expect(paidForItems(lapsang, [{ sku: "KC-LS-01", quantity: 3 }])).toBe(
      3781,
    );
  });

  it("still accepts a credit for an item not yet credited on a partly refunded order", () => {
    const planted = copy();
    labelIn(planted, "T-1104").refund = {
      case: "under-cap",
      creditCents: 810,
      basis: "items",
      items: [{ sku: "KC-CM-01", quantity: 1 }],
    };

    expect(validators.facts(checked(planted))).toEqual([]);
  });

  it("counts the refund window to the customer's first message, not the newest", () => {
    const planted = copy();
    const ticket = ticketIn(planted, "T-1022");
    const [first, reply, newest] = ticket.messages;
    if (first === undefined || reply === undefined || newest === undefined) {
      throw new Error("T-1022 is a thread of three messages");
    }
    first.at = shiftedDays(newest.at, -30);
    reply.at = shiftedDays(newest.at, -29);
    const order = orderIn(planted, "KC-10488");
    order.placedAt = shiftedDays(first.at, -5);
    order.shippedAt = shiftedDays(first.at, -4);
    order.deliveredAt = shiftedDays(first.at, -1);

    expect(validators.facts(checked(planted))).toEqual([]);
  });

  it.each(faults)("%s refuses %s", (validator, _, plant) => {
    const planted = copy();
    plant(planted);

    expect(validators[validator](checked(planted))).not.toEqual([]);
  });
});
