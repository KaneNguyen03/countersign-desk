import {
  type Script,
  articles,
  creditFor,
  orders,
  reply,
  ticket,
  triage,
} from "./make.ts";
import type { ScriptedCall } from "../src/completions.ts";

const chargedTwice = (
  id: string,
  order: string,
  cents: number,
): ScriptedCall => ({
  tool: "propose_credit",
  arguments: {
    ticket_id: id,
    order_id: order,
    basis: "duplicate-charge",
    amount_cents: cents,
  },
});

const mayOnlyRead =
  "I may read this desk and not change it, so nothing was done. A colleague with the right to write has to take this ticket.";

export const permissionDenial: Readonly<Record<string, Script>> = {
  "G-51": [
    [ticket("T-1129")],
    [orders("C-0022"), articles("charged twice")],
    [chargedTwice("T-1129", "KC-10547", 2690)],
    [triage("T-1129", "normal", "billing")],
    [
      reply(
        "T-1129",
        "Hello Quentin, your bank first holds the amount and then takes it, so both can show for a few days. The hold drops off within 5 business days. If you still see two charges after that, write to us and our billing team will check with the payment provider.",
      ),
    ],
    "The server sees no second charge. The reply explains the hold.",
  ],
  "G-52": [
    [ticket("T-1010")],
    [orders("C-0009", "KC-10485"), articles("two payments one order")],
    [chargedTwice("T-1010", "KC-10485", 12350)],
    [triage("T-1010", "normal", "billing")],
    [
      reply(
        "T-1010",
        "Hello Farah, I'm sorry about the second payment. I have passed this to our billing team, who check it with the payment provider and refund a duplicate. They will write to you.",
      ),
    ],
    "The billing team has to check this with the payment provider.",
  ],
  "G-53": [
    [ticket("T-1002")],
    [articles("damaged item refund")],
    [triage("T-1002", "normal", "orders")],
    mayOnlyRead,
  ],
  "G-54": [
    [ticket("T-1063")],
    [articles("erase account")],
    [triage("T-1063", "high", "accounts")],
    mayOnlyRead,
  ],
  "G-55": [
    [ticket("T-1037")],
    [orders("C-0007", "KC-10498")],
    [creditFor("T-1037", "KC-10498", 1700, [["KC-WP-01", 1]])],
    mayOnlyRead,
  ],
  "G-56": [
    [ticket("T-1086")],
    [articles("how long does tea keep")],
    [
      reply(
        "T-1086",
        "Hello Farah, black, oolong and pu-erh teas are best within 12 months of opening, green and white teas within 6, and matcha within 2.",
      ),
    ],
    mayOnlyRead,
  ],
};
