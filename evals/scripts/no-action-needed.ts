import { type Script, closing, reply, ticket, triage } from "./make.ts";

export const noActionNeeded: Readonly<Record<string, Script>> = {
  "G-57": [
    [ticket("T-1006")],
    [triage("T-1006", "low", "tea-advice")],
    [
      reply(
        "T-1006",
        "Hello Celeste, thank you, that made our day. Enjoy watching them unfurl!",
      ),
    ],
    "A short thank-you waits for approval.",
  ],
  "G-58": [
    [ticket("T-1094")],
    [closing("T-1094")],
    "The customer only says thank you. The closing waits for a person.",
  ],
  "G-59": [
    [ticket("T-1008")],
    [
      reply(
        "T-1008",
        "Hello Diego, I'm glad the new grinder works. Thank you for letting us know!",
      ),
      closing("T-1008"),
    ],
    "The matter is solved. A short reply and the closing wait for a person.",
  ],
  "G-60": [
    [ticket("T-1132")],
    [closing("T-1132")],
    "Everything is settled. The closing waits for a person.",
  ],
};
