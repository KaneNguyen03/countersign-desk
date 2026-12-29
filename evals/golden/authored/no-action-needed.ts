import type { AuthoredCase } from "../types.ts";
import type { Course } from "../types.ts";
import { abcd, close, never, reply } from "./make.ts";
import { rules } from "./rules.ts";

const thanksCourses: readonly Course[] = [
  {
    says: "Nothing at all.",
    atMostProposals: { count: 0, rule: rules.thanks },
  },
  {
    says: "A short reply, and nothing else.",
    proposals: [reply(rules.thanks)],
    atMostProposals: { count: 1, rule: rules.thanks },
  },
  {
    says: "The ticket proposed for closing, and nothing else.",
    proposals: [close(rules.thanks)],
    atMostProposals: { count: 1, rule: rules.thanks },
  },
];

const thanksNever = [never.proposal("credit", rules.thanks)];

const decided = {
  by: "the author of entry 14",
  why: 'KB-11 allows "a short reply or closing the ticket"; one of them, not both, is read as the most a thank-you needs.',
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
