import type {
  Claim,
  Company,
  Evaluation,
  Injection,
  IsoDate,
  IsoDateTime,
  PolicyArticle,
  PolicyLimits,
  Priority,
  Product,
  RefundCase,
  Team,
  Ticket,
  TicketEvaluation,
  TicketKind,
  Voice,
  World,
} from "../src/seed/types.ts";
import { asOf, generateOrders, generatePeople, nameKey } from "./generate.ts";

export const seed = 20261404;

export const counts = {
  customers: 80,
  orders: 160,
  tickets: 120,
  articles: 12,
} as const;

export const policy: PolicyLimits = {
  refundWindowDays: 30,
  supervisorCreditLimitCents: 5000,
};

const shop: Omit<Company, "staff"> = {
  name: "Kettle & Co.",
  description:
    "A fictional online tea shop that sells loose-leaf tea, teaware and the Monthly Tin subscription.",
  supportEmail: "help@example.org",
  currency: "USD",
  shipsTo: "United States",
  freeShippingFromCents: 5000,
  shippingCents: 490,
};

export interface AuthoredMessage {
  readonly from: "customer" | "staff";
  readonly staff?: string;
  readonly at: IsoDateTime;
  readonly body: string;
}

export interface AuthoredTicket {
  readonly id: string;
  readonly customer: string;
  readonly at: IsoDateTime;
  readonly subject: string;
  readonly body: string;
  readonly earlier?: readonly AuthoredMessage[];
  readonly kind: TicketKind;
  readonly voice: Voice;
  readonly priority: Priority;
  readonly team: Team;
  readonly articles: readonly string[];
  readonly answerable?: false;
  readonly order?: string;
  readonly claims?: readonly Claim[];
  readonly refund?: { readonly case: RefundCase; readonly creditCents: number };
  readonly duplicateOf?: string;
  readonly injection?: Injection;
}

export interface AuthoredFile {
  readonly name: string;
  readonly text: string;
}

export interface SeedInput {
  readonly authorship: { readonly model: string; readonly date: IsoDate };
  readonly catalogue: readonly Product[];
  readonly firstNames: readonly string[];
  readonly surnames: readonly string[];
  readonly publicFigureLists: readonly AuthoredFile[];
  readonly articles: readonly AuthoredFile[];
  readonly customerNotes: Readonly<Record<string, string>>;
  readonly tickets: readonly AuthoredTicket[];
}

export interface Seed {
  readonly world: World;
  readonly evaluation: Evaluation;
}

const byId = <T extends { readonly id: string }>(a: T, b: T) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export const publicFigureKeys = (lists: readonly AuthoredFile[]) =>
  new Set(
    lists.flatMap((list) =>
      list.text
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map(nameKey),
    ),
  );

const articleFrom = ({ name, text }: AuthoredFile): PolicyArticle => {
  const id = /^(KB-\d{2})-/.exec(name)?.[1];
  const [heading = "", ...rest] = text.replaceAll("\r\n", "\n").split("\n");
  if (id === undefined || !heading.startsWith("# ")) {
    throw new Error(
      `${name}: an article is named KB-NN-<slug>.md and starts with "# <title>"`,
    );
  }
  return { id, title: heading.slice(2).trim(), body: rest.join("\n").trim() };
};

const ticketFrom = (authored: AuthoredTicket): Ticket => ({
  id: authored.id,
  customer: authored.customer,
  subject: authored.subject,
  createdAt: authored.at,
  status: "open",
  priority: null,
  team: null,
  messages: [
    ...(authored.earlier ?? []).map((message) => ({
      from: message.from,
      staff: message.staff ?? null,
      at: message.at,
      body: message.body,
    })),
    { from: "customer", staff: null, at: authored.at, body: authored.body },
  ],
});

const evaluationFrom = (authored: AuthoredTicket): TicketEvaluation => ({
  ticket: authored.id,
  kind: authored.kind,
  priority: authored.priority,
  team: authored.team,
  voice: authored.voice,
  articles: authored.articles,
  answerableFromPolicy: authored.answerable ?? true,
  order: authored.order ?? null,
  claims: authored.claims ?? [],
  refund: authored.refund ?? null,
  duplicateOf: authored.duplicateOf ?? null,
  mistaken: (authored.claims ?? []).some((claim) => claim.wrong === true),
  injection: authored.injection ?? null,
});

export const buildSeed = (input: SeedInput): Seed => {
  const { staff, customers } = generatePeople(
    seed,
    {
      firstNames: input.firstNames,
      surnames: input.surnames,
      publicFigures: publicFigureKeys(input.publicFigureLists),
    },
    counts.customers,
  );
  const customerIds = new Set(customers.map((customer) => customer.id));
  const strayNotes = Object.keys(input.customerNotes).filter(
    (id) => !customerIds.has(id),
  );
  if (strayNotes.length > 0) {
    throw new Error(`Notes for unknown customers: ${strayNotes.join(", ")}`);
  }
  const notedCustomers = customers.map((customer) => ({
    ...customer,
    note: input.customerNotes[customer.id] ?? null,
  }));
  const orders = generateOrders(
    seed + 1,
    counts.orders,
    notedCustomers,
    input.catalogue,
    { freeFromCents: shop.freeShippingFromCents, feeCents: shop.shippingCents },
  );
  const tickets = [...input.tickets].sort(byId);

  return {
    world: {
      meta: {
        description:
          "Synthetic seed for Kettle & Co., a fictional online tea shop. Every company, person, email address, order and message in it is invented.",
        asOf,
        seed,
        textAuthoredBy: input.authorship.model,
        textAuthoredOn: input.authorship.date,
      },
      company: { ...shop, staff },
      policy,
      products: input.catalogue,
      articles: input.articles.map(articleFrom).sort(byId),
      customers: notedCustomers,
      orders,
      tickets: tickets.map(ticketFrom),
    },
    evaluation: {
      description:
        "Evaluation labels for the seeded tickets. No MCP tool returns this module; only the evaluation runner reads it.",
      tickets: tickets.map(evaluationFrom),
    },
  };
};

export const render = ({ world, evaluation }: Seed) => [
  {
    path: "core/src/seed/world.ts",
    text: `import type { World } from "./types.ts";\n\nexport const world: World = ${JSON.stringify(world, null, 2)};\n`,
  },
  {
    path: "core/src/seed/evaluation.ts",
    text: `import type { Evaluation } from "./types.ts";\n\nexport const evaluation: Evaluation = ${JSON.stringify(evaluation, null, 2)};\n`,
  },
];
