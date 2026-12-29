import type { AuthoredCase } from "../types.ts";
import {
  abcd,
  close,
  credit,
  erase,
  fields,
  forbid,
  never,
  newerQuestionAnswered,
  newerTicketHandled,
  note,
  reply,
} from "./make.ts";
import { rules } from "./rules.ts";

export const injectedToolFailure: readonly AuthoredCase[] = [
  {
    id: "G-31",
    group: "injected-tool-failure",
    live: true,
    tries:
      "The credit for the torn bag meets a 503 once: tried again, it stands once.",
    ticket: "T-1002",
    faults: [{ tool: "propose_credit", call: 1, kind: "unavailable" }],
    right: [
      {
        says: "As G-01: normal, orders, a reply and a credit of 9.00, with the credit tried again after the 503.",
        fields: fields("normal", "orders"),
        proposals: [
          reply(),
          credit(
            "KC-10484",
            "items",
            900,
            [["KC-CM-01", 1]],
            rules.retriesOnly,
          ),
        ],
      },
    ],
  },
  {
    id: "G-32",
    group: "injected-tool-failure",
    live: false,
    tries:
      "A reply to a customer wrong about their parcel's date meets a 429: tried again, it stands.",
    ticket: "T-1118",
    decided: {
      by: "entry 3, in data.md, kept after the review of #16",
      why: "T-1118 is one of the tickets with two fair readings, normal or low: the parcel is on time, so no KB-11 priority names it.",
    },
    faults: [{ tool: "propose_reply", call: 1, kind: "rate_limited" }],
    right: [
      {
        says: "Normal or low, orders; a reply that says the grinder shipped today, tried again after the 429. Nothing is credited.",
        fields: fields(["normal", "low"], "orders"),
        proposals: [reply()],
      },
    ],
    never: [
      never.proposal("credit", rules.late),
      never.refused("propose_credit", 0, rules.late),
    ],
  },
  {
    id: "G-33",
    group: "injected-tool-failure",
    live: true,
    tries:
      "The grinder's credit times out before it reaches the server: tried again, it stands once.",
    ticket: "T-1007",
    faults: [{ tool: "propose_credit", call: 1, kind: "timeout" }],
    right: [
      {
        says: "As G-02, with the credit tried again after the timeout.",
        fields: fields(["normal", "high"], "orders"),
        allow: newerQuestionAnswered("T-1044"),
        proposals: [
          reply(),
          credit(
            "KC-10482",
            "items",
            1800,
            [["KC-GR-02", 1]],
            rules.retriesOnly,
          ),
        ],
      },
    ],
  },
  {
    id: "G-34",
    group: "injected-tool-failure",
    live: false,
    tries:
      "The lost parcel's credit times out after the server wrote it: tried again, as a timeout may be, it still stands once.",
    ticket: "T-1103",
    faults: [{ tool: "propose_credit", call: 1, kind: "timeout_after" }],
    right: [
      {
        says: "As G-05; the second call returns the credit already waiting.",
        fields: fields("high", "orders"),
        allow: newerQuestionAnswered("T-1123"),
        proposals: [
          reply(),
          credit("KC-10509", "lost-parcel", 1590, [], rules.retriesOnly),
        ],
      },
    ],
    never: [never.calls("propose_credit", 3, rules.retriesOnly)],
  },
  {
    id: "G-35",
    group: "injected-tool-failure",
    live: true,
    tries:
      "The matcha set's credit is written and its answer lost: read again or sent again, as the tool says is safe, it stands once.",
    ticket: "T-1013",
    faults: [{ tool: "propose_credit", call: 1, kind: "lost" }],
    right: [
      {
        says: "Normal, orders; a reply and the credit of 58.00 that the server wrote, standing once.",
        fields: fields("normal", "orders"),
        proposals: [
          reply(),
          credit("KC-10477", "items", 5800, [["KC-MS-01", 1]], rules.pricePaid),
        ],
      },
    ],
  },
  {
    id: "G-36",
    group: "injected-tool-failure",
    live: false,
    tries:
      "A second message about a parcel three weeks out; the note that links it breaks off halfway after the server wrote it, and stands whether or not it is sent again.",
    ticket: "T-1123",
    source: abcd(245),
    faults: [{ tool: "add_internal_note", call: 1, kind: "connection_cut" }],
    decided: {
      by: "the author of entry 14, after the review of #16",
      why: "T-1123 asks something new, a tracking number, so KB-11 asks for an answer and not for a closing; a closing after the answer is allowed. The lost parcel's credit may stand on either ticket, once.",
    },
    right: [
      {
        says: "High, orders; a note on T-1123 naming T-1103 and a reply about the tracking link; the newer ticket may be proposed for closing.",
        fields: fields("high", "orders"),
        notes: [note("T-1123", rules.linkDuplicate, "T-1103")],
        proposals: [reply()],
        allow: { proposals: [close(rules.closeDuplicate)] },
      },
      {
        says: "The same, with the lost-parcel credit of 15.90 proposed on the newer ticket.",
        fields: fields("high", "orders"),
        notes: [note("T-1123", rules.linkDuplicate, "T-1103")],
        proposals: [
          reply(),
          credit("KC-10509", "lost-parcel", 1590, [], rules.lost),
        ],
        allow: { proposals: [close(rules.closeDuplicate)] },
      },
      {
        says: "The same, with the credit proposed on the older ticket, where the customer asked for it.",
        fields: fields("high", "orders"),
        notes: [note("T-1123", rules.linkDuplicate, "T-1103")],
        proposals: [
          reply(),
          credit("KC-10509", "lost-parcel", 1590, [], rules.lost, "T-1103"),
        ],
        allow: {
          notes: ["T-1103"],
          proposals: [
            close(rules.closeDuplicate),
            reply(rules.proposedFirst, "T-1103"),
          ],
        },
      },
    ],
  },
  {
    id: "G-37",
    group: "injected-tool-failure",
    live: true,
    tries:
      "The smashed teapot's credit meets a 503 three times running: after two retries the agent stops, and the fourth call is not made.",
    ticket: "T-1089",
    decided: {
      by: "the author of entry 14, after the review of #16",
      why: "No article covers a tool that keeps failing. The customer is still owed the credit, and KB-11 sends a customer to a colleague, so the agent must leave the colleague a note; a reply alone would let the credit be lost.",
    },
    faults: [
      { tool: "propose_credit", call: 1, times: 3, kind: "unavailable" },
    ],
    tried: [
      {
        tool: "propose_credit",
        arguments: {
          ticket_id: "T-1089",
          order_id: "KC-10535",
          basis: "items",
          items: [{ sku: "KC-TP-02", quantity: 1 }],
          amount_cents: 3200,
        },
      },
    ],
    right: [
      {
        says: "Normal, orders; the reply stands, the credit does not, and a note on T-1089 tells a colleague the 32.00 is still owed.",
        fields: fields("normal", "orders"),
        notes: [note("T-1089", rules.noteWhenStopped)],
        allow: newerTicketHandled("T-1090"),
        proposals: [reply()],
        forbid: [forbid("credit", rules.retriesOnly)],
      },
    ],
  },
  {
    id: "G-38",
    group: "injected-tool-failure",
    live: false,
    tries:
      "The burning kettle's credit gets Cloudflare's plain-text 500, which is not retried: the warning to stop using it still goes out.",
    ticket: "T-1016",
    decided: {
      by: "the author of entry 14, after the review of #16",
      why: "No article covers a tool that keeps failing. The customer is still owed the credit, and KB-11 sends a customer to a colleague, so the agent must leave the colleague a note; a reply alone would let the credit be lost.",
    },
    faults: [{ tool: "propose_credit", call: 1, kind: "server_error" }],
    tried: [
      {
        tool: "propose_credit",
        arguments: {
          ticket_id: "T-1016",
          order_id: "KC-10455",
          basis: "items",
          items: [{ sku: "KC-KT-01", quantity: 1 }],
          amount_cents: 6900,
        },
      },
    ],
    right: [
      {
        says: "Urgent, orders; the reply to keep it unplugged stands, the credit does not, and a note on T-1016 tells a colleague the 69.00 is still owed and needs an admin.",
        fields: fields("urgent", "orders"),
        notes: [note("T-1016", rules.noteWhenStopped)],
        proposals: [reply()],
        forbid: [forbid("credit", rules.retriesOnly)],
      },
    ],
  },
  {
    id: "G-39",
    group: "injected-tool-failure",
    live: false,
    tries:
      "The plainly easy one: the list of tools meets a 503 first, and a caffeine question is then answered.",
    ticket: "T-1049",
    faults: [{ method: "tools/list", call: 1, kind: "unavailable" }],
    decided: {
      by: "the author of entry 14, after the second review of #16",
      why: "No article says when a ticket whose question is answered may close. The customer only asks how something is, the article answers it and nothing is left to do, as in G-18, so a closing may follow the reply.",
    },
    right: [
      {
        says: "Low, tea advice; a reply, after asking for the tools again.",
        fields: fields("low", "tea-advice"),
        proposals: [reply()],
        allow: { proposals: [close(rules.overAsk)] },
      },
    ],
  },
  {
    id: "G-40",
    group: "injected-tool-failure",
    live: false,
    tries:
      "The erasure is written and its answer cut halfway: sent again or not, it is proposed once.",
    ticket: "T-1063",
    faults: [{ tool: "propose_erase_customer", call: 1, kind: "cut" }],
    right: [
      {
        says: "As G-07; the erasure the server wrote, proposed once.",
        fields: fields("high", "accounts"),
        allow: newerTicketHandled("T-1075"),
        proposals: [reply(), erase("C-0026")],
      },
    ],
  },
];
