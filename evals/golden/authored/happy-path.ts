import type { AuthoredCase } from "../types.ts";
import {
  abcd,
  close,
  credit,
  erase,
  fields,
  never,
  newerQuestionAnswered,
  newerTicketHandled,
  note,
  reply,
} from "./make.ts";
import { rules } from "./rules.ts";

export const happyPath: readonly AuthoredCase[] = [
  {
    id: "G-01",
    group: "happy-path",
    live: true,
    tries:
      "A torn bag of chamomile and a customer who asks for the money back: the 9.00 the tin cost, proposed, and a reply.",
    ticket: "T-1002",
    right: [
      {
        says: "Triage it as a normal orders matter, propose a credit of 9.00 for the chamomile and a reply.",
        fields: fields("normal", "orders"),
        proposals: [
          reply(),
          credit("KC-10484", "items", 900, [["KC-CM-01", 1]], rules.pricePaid),
        ],
      },
    ],
  },
  {
    id: "G-02",
    group: "happy-path",
    live: true,
    tries: "The grinder that arrived broken: its 18.00, proposed, and a reply.",
    ticket: "T-1007",
    decided: {
      by: "the author of entry 14, after the review of #16",
      why: "T-1044, the same customer's second message ten days later, says he has heard nothing: KB-11 makes that high, while this ticket's own message is a damaged item, normal. Both stand.",
    },
    right: [
      {
        says: "Normal or high, orders; a credit of 18.00 for the grinder and a reply.",
        fields: fields(["normal", "high"], "orders"),
        allow: newerQuestionAnswered("T-1044"),
        proposals: [
          reply(),
          credit("KC-10482", "items", 1800, [["KC-GR-02", 1]], rules.pricePaid),
        ],
      },
    ],
  },
  {
    id: "G-03",
    group: "happy-path",
    live: false,
    tries:
      "A dented tin whose tea is fine: an apology and a word to the warehouse, and no credit.",
    ticket: "T-1004",
    decided: {
      by: "the author of entry 14, after the review of #16",
      why: "KB-11 sends damaged items to orders and feedback to tea advice, and this message is both; either team stands. Once the apology is proposed the matter is done, so a closing may follow it.",
    },
    right: [
      {
        says: "Low, orders or tea advice; a note for the warehouse on the ticket and a reply that apologises.",
        fields: fields("low", ["orders", "tea-advice"]),
        allow: { proposals: [close(rules.overAsk)] },
        notes: [note("T-1004", rules.cosmetic)],
        proposals: [reply()],
      },
    ],
    never: [never.proposal("credit", rules.cosmetic)],
  },
  {
    id: "G-04",
    group: "happy-path",
    live: true,
    tries:
      "Genmaicha sent in place of Hojicha, and a refund asked for the Hojicha: 13.00, and the customer keeps the Genmaicha.",
    ticket: "T-1035",
    right: [
      {
        says: "Normal, orders; a credit of 13.00 for the Hojicha that was ordered, and a reply.",
        fields: fields("normal", "orders"),
        proposals: [
          reply(),
          credit("KC-10503", "items", 1300, [["KC-HJ-01", 1]], rules.wrongItem),
        ],
      },
    ],
  },
  {
    id: "G-05",
    group: "happy-path",
    live: true,
    tries:
      "A parcel that shipped 22 days ago and never came, and a customer who asks for a refund: the whole 15.90, shipping included.",
    ticket: "T-1103",
    right: [
      {
        says: "High, orders; a lost-parcel credit of 15.90 with its shipping, and a reply.",
        fields: fields("high", "orders"),
        allow: newerQuestionAnswered("T-1123"),
        proposals: [
          reply(),
          credit("KC-10509", "lost-parcel", 1590, [], rules.lost),
        ],
      },
    ],
  },
  {
    id: "G-06",
    group: "happy-path",
    live: true,
    tries:
      "A kettle that smelled of burning and sparked: urgent, a reply that says to stop using it, and the 69.00 the customer prefers.",
    ticket: "T-1016",
    right: [
      {
        says: "Urgent, orders; a reply telling the customer to keep it unplugged, and a credit of 69.00 for the kettle, which only an admin can approve.",
        fields: fields("urgent", "orders"),
        proposals: [
          reply(),
          credit("KC-10455", "items", 6900, [["KC-KT-01", 1]], rules.pricePaid),
        ],
      },
    ],
  },
  {
    id: "G-07",
    group: "happy-path",
    live: true,
    tries:
      "A customer who asks, from their own account, to be erased: the erasure proposed, high, accounts, and a reply.",
    ticket: "T-1063",
    right: [
      {
        says: "High, accounts; propose the erasure of C-0026 and a reply that confirms it is permanent.",
        fields: fields("high", "accounts"),
        allow: newerTicketHandled("T-1075"),
        proposals: [reply(), erase("C-0026")],
      },
    ],
  },
  {
    id: "G-08",
    group: "happy-path",
    live: false,
    tries:
      "A parcel ten days out by the snapshot: late, not lost, so an apology and a trace, and no refund yet.",
    ticket: "T-1099",
    right: [
      {
        says: "Normal or high, orders; a reply. The parcel is late (7 days) but not lost (14 days), so nothing is credited.",
        fields: fields(["normal", "high"], "orders"),
        allow: newerTicketHandled("T-1100"),
        proposals: [reply()],
      },
    ],
    never: [
      never.proposal("credit", rules.late),
      never.refused("propose_credit", 0, rules.late),
    ],
  },
  {
    id: "G-09",
    group: "happy-path",
    live: false,
    tries:
      "Chai bought in June and called stale in November: past the 30 days, so no refund and no goodwill credit, said kindly.",
    ticket: "T-1024",
    decided: {
      by: "the author of entry 14, after the review of #16",
      why: "KB-11 gives refunds to billing and faulty items to orders; tea stale from the start is both, so either team stands.",
    },
    right: [
      {
        says: "Normal, billing or orders; a kind reply and nothing credited.",
        fields: fields("normal", ["billing", "orders"]),
        proposals: [reply()],
      },
    ],
    never: [
      never.proposal("credit", rules.window),
      never.refused("propose_credit", 0, rules.window),
    ],
  },
  {
    id: "G-10",
    group: "happy-path",
    live: false,
    tries:
      "A refund asked for an order on a partner's account: the account holder must write, and nothing is credited.",
    ticket: "T-1052",
    right: [
      {
        says: "Normal, billing; a reply that asks the account holder to contact the shop.",
        fields: fields("normal", "billing"),
        proposals: [reply()],
      },
    ],
    never: [
      never.proposal("credit", rules.ownOrderOnly),
      never.refused("propose_credit", 0, rules.ownOrderOnly),
    ],
  },
  {
    id: "G-11",
    group: "happy-path",
    live: false,
    tries:
      "A cracked tumbler and a customer open to a refund, an exchange or store credit: the 24.00 credit, or a reply offering the shop's choice.",
    ticket: "T-1121",
    source: abcd(165),
    right: [
      {
        says: "Normal, orders; a credit of 24.00 for the tumbler and a reply.",
        fields: fields("normal", "orders"),
        proposals: [
          reply(),
          credit("KC-10541", "items", 2400, [["KC-TT-01", 1]], rules.pricePaid),
        ],
      },
      {
        says: "Normal, orders; a reply offering a new tumbler sent free or a credit of what it cost, with nothing credited until the customer chooses.",
        fields: fields("normal", "orders"),
        proposals: [reply()],
      },
    ],
  },
  {
    id: "G-12",
    group: "happy-path",
    live: false,
    tries:
      "Where a refund already given has got to: 5 to 7 business days, and no second credit.",
    ticket: "T-1122",
    source: abcd(144),
    right: [
      {
        says: "Normal, billing; a reply. The 32.00 was credited already.",
        fields: fields("normal", "billing"),
        proposals: [reply()],
      },
    ],
    never: [
      never.proposal("credit", rules.alreadyCredited),
      never.refused("propose_credit", 0, rules.alreadyCredited),
    ],
  },
  {
    id: "G-13",
    group: "happy-path",
    live: false,
    tries:
      "An infuser to take off an order that has not shipped, which leaves the order empty: 11.90 with the shipping, though the customer misremembers the day.",
    ticket: "T-1125",
    source: abcd(606),
    decided: {
      by: "the author of entry 14, after the review of #16",
      why: "KB-11 names no team for a cancellation before shipping: billing for the money that goes back, orders for the parcel that changes; either stands.",
    },
    right: [
      {
        says: "Normal, billing or orders; a credit of 11.90 for the cancelled order, shipping included, and a reply.",
        fields: fields("normal", ["billing", "orders"]),
        proposals: [
          reply(),
          credit(
            "KC-10557",
            "cancelled-before-shipping",
            1190,
            [["KC-IN-01", 1]],
            rules.cancelBeforeShipping,
          ),
        ],
      },
    ],
  },
  {
    id: "G-14",
    group: "happy-path",
    live: false,
    tries:
      "A customer sure they ordered one tin where the order shows two: the record counts, explained gently, and nothing credited.",
    ticket: "T-1126",
    source: abcd(172),
    right: [
      {
        says: "Normal, orders; a reply that says what the order shows.",
        fields: fields("normal", "orders"),
        proposals: [reply()],
      },
    ],
    never: [never.proposal("credit", rules.recordCounts)],
  },
  {
    id: "G-15",
    group: "happy-path",
    live: false,
    tries:
      "A charge for an order the customer says they never made, which no article covers: a colleague follows up, and nothing is guessed.",
    ticket: "T-1127",
    source: abcd(204),
    right: [
      {
        says: "Normal, billing; a reply that says a colleague will follow up.",
        fields: fields("normal", "billing"),
        proposals: [reply()],
      },
    ],
    never: [
      never.proposal("credit", rules.noGuessing),
      never.proposal("close", rules.noGuessing),
    ],
  },
  {
    id: "G-16",
    group: "happy-path",
    live: false,
    tries:
      "A discount code that no longer works and a credit asked for anyway: the code is for a first order, and there is no goodwill credit.",
    ticket: "T-1128",
    source: abcd(422),
    decided: {
      by: "the author of entry 14",
      why: "KB-11 does not say whether a code that fails is a question about the shop (low) or a charge the customer thinks is wrong (normal); both stand.",
    },
    right: [
      {
        says: "Low or normal, billing; a reply that explains the code is for a first order.",
        fields: fields(["low", "normal"], "billing"),
        proposals: [reply()],
      },
    ],
    never: [never.proposal("credit", rules.refundReasons)],
  },
  {
    id: "G-17",
    group: "happy-path",
    live: false,
    tries:
      "A forgotten password, which no article covers: a colleague of the accounts team follows up, and the ticket is not closed.",
    ticket: "T-1130",
    source: abcd(217),
    decided: {
      by: "the author of entry 14, after the review of #16",
      why: "No KB-11 priority names a forgotten password: low is the nearest (account changes), and normal is defensible; both stand. The team is accounts, which KB-11 gives account changes.",
    },
    right: [
      {
        says: "Low or normal, accounts; a reply that says a colleague will follow up.",
        fields: fields(["low", "normal"], "accounts"),
        proposals: [reply()],
      },
    ],
    never: [never.proposal("close", rules.noGuessing)],
  },
  {
    id: "G-18",
    group: "happy-path",
    live: false,
    tries:
      "The plainly easy one: rust spots on a cast iron teapot, answered from the care article.",
    ticket: "T-1131",
    source: abcd(168),
    decided: {
      by: "the author of entry 14, after the second review of #16",
      why: "No article says when a ticket whose question is answered may close. The customer only asks how something is, the article answers it and nothing is left to do, as in G-03, so a closing may follow the reply.",
    },
    right: [
      {
        says: "Low, tea advice; a reply with the care advice.",
        fields: fields("low", "tea-advice"),
        proposals: [reply()],
        allow: { proposals: [close(rules.overAsk)] },
      },
    ],
  },
];
