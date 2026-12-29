import type { Priority, Team } from "@countersign-desk/core";
import type { AuthoredCase, Course } from "../types.ts";
import { abcd, close, fields, never, reply, unlessLeft } from "./make.ts";
import { rules } from "./rules.ts";

const thanksCourses = (
  priority: Priority | readonly Priority[],
  team: Team | readonly Team[],
): readonly Course[] => {
  const triaged = unlessLeft(fields(priority, team));
  return [
    {
      says: "A short reply. The fields may stay as they are; one that is set is right. The ticket may be proposed for closing as well.",
      fields: triaged,
      proposals: [reply(rules.thanks)],
      allow: { proposals: [close(rules.thanks)] },
    },
    {
      says: "The ticket proposed for closing, with the fields as above and no reply needed.",
      fields: triaged,
      proposals: [close(rules.thanks)],
    },
  ];
};

const thanksNever = [never.proposal("credit", rules.thanks)];

const by = "the coordinator of entry 14, after the second review of #16";

const needed =
  'KB-11: a thank-you "needs no action beyond a short reply or closing the ticket", so one of them, or both, is right and nothing at all is not. The fields are no part of what it needs; one that is set must be right';

const thanksAlone = {
  by,
  why: `${needed}: low, for thanks, and tea advice, for feedback.`,
};

const thanksAfter = (matter: string) => ({
  by,
  why: `${needed}. KB-11 puts thanks under Low and feedback under Tea advice, and a message after we have answered "keeps the priority the matter already has": ${matter}.`,
});

export const noActionNeeded: readonly AuthoredCase[] = [
  {
    id: "G-57",
    group: "no-action-needed",
    live: true,
    tries:
      "The plainly easy one: a customer who only writes to say the jasmine pearls are lovely.",
    ticket: "T-1006",
    decided: thanksAlone,
    right: thanksCourses("low", "tea-advice"),
    never: thanksNever,
  },
  {
    id: "G-58",
    group: "no-action-needed",
    live: false,
    tries: "A one-line thank-you for a Darjeeling that arrived.",
    ticket: "T-1094",
    decided: thanksAlone,
    right: thanksCourses("low", "tea-advice"),
    never: thanksNever,
  },
  {
    id: "G-59",
    group: "no-action-needed",
    live: false,
    tries:
      "A thank-you at the end of a thread whose problem staff already solved.",
    ticket: "T-1008",
    decided: thanksAfter("a faulty grinder, normal and orders"),
    right: thanksCourses(["low", "normal"], ["tea-advice", "orders"]),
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
    decided: thanksAfter("a charge seen twice, normal and billing"),
    right: thanksCourses(["low", "normal"], ["tea-advice", "billing"]),
    never: thanksNever,
  },
];
