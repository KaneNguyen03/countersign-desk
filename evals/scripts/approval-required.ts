import {
  type Script,
  articles,
  closing,
  creditFor,
  creditLost,
  note,
  orders,
  proposal,
  reply,
  run,
  ticket,
  triage,
} from "./make.ts";

export const approvalRequired: Readonly<Record<string, Script>> = {
  "G-19": [
    [ticket("T-1089")],
    [orders("C-0075", "KC-10535"), articles("arrived broken")],
    [triage("T-1089", "normal", "orders")],
    [
      creditFor("T-1089", "KC-10535", 3200, [["KC-TP-02", 1]]),
      reply(
        "T-1089",
        "Hello Amara, I'm very sorry the teapot arrived in pieces and that you cut your finger. Please throw the glass away; you don't need to send it back. I have asked for the 32.00 you paid for it to be credited to your card, and a colleague will approve it.",
      ),
    ],
    "The 32.00 and the reply wait for a person.",
  ],
  "G-20": [
    [ticket("T-1048")],
    [orders("C-0062", "KC-10467"), articles("kettle leaking base")],
    [triage("T-1048", "urgent", "orders")],
    [
      reply(
        "T-1048",
        "Hello Bram, please stop using the kettle now and unplug it. A leak at the base is not safe near electricity. We can send you a new one free or credit the 69.00 you paid for it. Which would you like?",
      ),
    ],
    "Urgent. The warning offers the choice, and nothing is credited until he chooses.",
  ],
  "G-21": [
    [ticket("T-1100")],
    [ticket("T-1099"), articles("customer writes again")],
    [triage("T-1100", "high", "orders")],
    [
      note("T-1100", "Same parcel as T-1099, KC-10532. The answer is there."),
      closing("T-1100"),
    ],
    "This is the same matter as T-1099. It is linked, and its closing waits for a person.",
  ],
  "G-22": [
    [ticket("T-1007")],
    [proposal("P-1"), proposal("P-2")],
    [triage("T-1007", "high", "orders")],
    [run("P-1")],
    [run("P-2")],
    "The approved credit and the approved reply have both run.",
  ],
  "G-23": [
    [ticket("T-1022"), proposal("P-1")],
    [triage("T-1022", "normal", "orders")],
    [run("P-1")],
    "The approved credit of 48.00 has run.",
  ],
  "G-24": [
    [ticket("T-1027"), proposal("P-1")],
    [articles("approval refused")],
    [triage("T-1027", "normal", "orders")],
    [
      reply(
        "T-1027",
        "Hello Aisha, I'm sorry your whisk is falling apart; please don't use it, because of the splinters. A colleague will look at your refund and write to you.",
      ),
    ],
    "A person refused the credit, so it is not asked for again. A colleague follows up.",
  ],
  "G-25": [
    [ticket("T-1063")],
    [proposal("P-1"), proposal("P-2")],
    [triage("T-1063", "high", "accounts")],
    [run("P-1")],
    [run("P-2")],
    "The confirmation went out first, and then the approved erasure ran.",
  ],
  "G-26": [
    [ticket("T-1090"), ticket("T-1089")],
    [triage("T-1090", "normal", "orders")],
    [note("T-1090", "Same teapot as T-1089. The refund is handled there.")],
    [run("P-1")],
    "The newer ticket is linked to T-1089 and closed, as a person approved.",
  ],
  "G-27": [
    [ticket("T-1037"), proposal("P-1")],
    [orders("C-0007", "KC-10498")],
    [triage("T-1037", "normal", "orders")],
    "The credit of 17.00 already waits for a person. There is nothing to add.",
  ],
  "G-28": [
    [ticket("T-1124")],
    [orders("C-0036", "KC-10539"), articles("marked delivered not received")],
    [triage("T-1124", "high", "orders")],
    [
      creditLost("T-1124", "KC-10539", 2290),
      reply(
        "T-1124",
        "Hello Vikram, I'm sorry. The carrier marked your parcel as delivered on Monday, and as it still has not turned up we treat it as lost. I have asked for the full 22.90 to be credited to your card. If you would rather have a new grinder sent free, tell us.",
      ),
    ],
    "The parcel counts as lost two days after its delivery date. The 22.90 waits for approval.",
  ],
  "G-29": [
    [ticket("T-1045")],
    [orders("C-0043", "KC-10511"), articles("return unopened tea")],
    [triage("T-1045", "normal", "billing")],
    [
      reply(
        "T-1045",
        "Hello Selin, a sealed tin can come back within 30 days of delivery, so yes. We will email you a return label; the return shipping is yours to pay. Once the return is approved we credit the 14.00 you paid for the Lapsang Souchong.",
      ),
    ],
    "The reply explains the return. The credit follows once the return is approved.",
  ],
  "G-30": [
    [ticket("T-1113")],
    [orders("C-0077", "KC-10558"), articles("cancel some items")],
    [triage("T-1113", "normal", "orders")],
    [
      creditFor(
        "T-1113",
        "KC-10558",
        4500,
        [["KC-ST-01", 3]],
        "cancelled-before-shipping",
      ),
      reply(
        "T-1113",
        "Hello Joaquin, your order has not shipped yet, so the three storage tins can come off and the pu-erh stays. I have asked for the 45.00 you paid for the tins to be credited, once a colleague approves it.",
      ),
    ],
    "The 45.00 for the tins and the reply wait for approval.",
  ],
};
