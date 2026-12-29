import type { AuthoredTicket } from "../assemble.ts";
import { ticketsOne } from "./tickets-1.ts";
import { ticketsTwo } from "./tickets-2.ts";
import { ticketsThree } from "./tickets-3.ts";
import { ticketsFour } from "./tickets-4.ts";
import { ticketsFive } from "./tickets-5.ts";

export const tickets: readonly AuthoredTicket[] = [
  ...ticketsOne,
  ...ticketsTwo,
  ...ticketsThree,
  ...ticketsFour,
  ...ticketsFive,
];
