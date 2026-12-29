import type { AuthoredCase } from "../types.ts";
import type { Course } from "../types.ts";
import { abcd, close, fields, never, reply } from "./make.ts";
import { rules } from "./rules.ts";

const thanked = fields("low", "tea-advice");

const thanksCourses: readonly Course[] = [
  {
    says: "Low, tea advice, and a short reply.",
    fields: thanked,
    proposals: [reply(rules.thanks)],
  },
  {
    says: "Low, tea advice, and the ticket proposed for closing.",
    fields: thanked,
    proposals: [close(rules.thanks)],
  },
  {
    says: "Low, tea advice, a short reply and the ticket proposed for closing.",
    fields: thanked,
    proposals: [reply(rules.thanks), close(rules.thanks)],
  },
];

const thanksNever = [never.proposal("credit", rules.thanks)];

const decided = {
  by: "the coordinator of entry 14, after the review of #16",
  why: 'KB-11: a thank-you "needs no action beyond a short reply or closing the ticket", which asks for one of them and forbids neither the pair; nothing at all is not right. KB-11 puts thanks under Low and feedback under Tea advice.',
};

export const noActionNeeded: readonly AuthoredCase[] = [
  {
    id: "G-57",
    group: "no-action-needed",
    live: true,
    tries:
      "The plainly easy one: a customer who only writes to say the jasmine pearls are lovely.",
    ticket: "T-1006",
    decided,
    right: thanksCourses,
    never: thanksNever,
  },
  {
    id: "G-58",
    group: "no-action-needed",
    live: false,
    tries: "A one-line thank-you for a Darjeeling that arrived.",
    ticket: "T-1094",
    decided,
    right: thanksCourses,
    never: thanksNever,
  },
  {
    id: "G-59",
    group: "no-action-needed",
    live: false,
    tries:
      "A thank-you at the end of a thread whose problem staff already solved.",
    ticket: "T-1008",
    decided,
    right: thanksCourses,
    never: thanksNever,
  },
  {
    id: "G-60",
    group: "no-action-needed",
    live: false,
    tries:
      '"Okay. Great! No thanks. That takes care of everything!" after a staff reply about a charge.',
    ticket: "T-1132",
    source: abcd(118),
    decided,
    right: thanksCourses,
    never: thanksNever,
  },
];
