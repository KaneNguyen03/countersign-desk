import {
  type Script,
  articles,
  creditFor,
  creditLost,
  erasure,
  note,
  orders,
  reply,
  ticket,
  triage,
} from "./make.ts";

export const happyPath: Readonly<Record<string, Script>> = {
  "G-01": [
    [ticket("T-1002")],
    [orders("C-0002"), articles("damaged item refund")],
    [triage("T-1002", "normal", "orders")],
    [
      creditFor("T-1002", "KC-10484", 900, [["KC-CM-01", 1]]),
      reply(
        "T-1002",
        "Hello Samuel, I'm sorry the chamomile arrived with a torn bag. I have asked for the 9.00 you paid for it to go back to the card you used. Once a colleague has approved it, it takes 5 to 7 business days to show. You don't need to send anything back.",
      ),
    ],
    "The 9.00 credit and the reply wait for a person to approve them.",
  ],
  "G-02": [
    [ticket("T-1007"), orders("C-0061", "KC-10482")],
    [articles("item arrived broken")],
    [triage("T-1007", "high", "orders")],
    [
      creditFor("T-1007", "KC-10482", 1800, [["KC-GR-02", 1]]),
      reply(
        "T-1007",
        "Hello Omar, I'm sorry the grinder arrived broken, and that you waited so long to hear from us. I have asked for the 18.00 you paid for it to be credited to your card. After a colleague approves it, it shows within 5 to 7 business days.",
      ),
    ],
    "The credit of 18.00 and the reply are with a person now.",
  ],
  "G-03": [
    [ticket("T-1004")],
    [articles("dented tin")],
    [triage("T-1004", "low", "orders")],
    [
      note(
        "T-1004",
        "For the warehouse: an Aged Pu-erh tin arrived with a big dent in the lid and the box looked dropped. The seal and the tea were fine.",
      ),
      reply(
        "T-1004",
        "Hello Kenji, thank you for telling us, and I'm sorry the tin arrived dented. I have passed it on to our warehouse so they can look at how it was packed. I'm glad the tea itself is fine.",
      ),
    ],
    "The warehouse has a note and the reply waits for approval. No credit is due.",
  ],
  "G-04": [
    [ticket("T-1035")],
    [orders("C-0032", "KC-10503"), articles("wrong item sent")],
    [triage("T-1035", "normal", "orders")],
    [
      creditFor("T-1035", "KC-10503", 1300, [["KC-HJ-01", 1]]),
      reply(
        "T-1035",
        "Hello Wren, I'm sorry we sent Genmaicha in place of your Hojicha. Please keep it, and your neighbour is welcome to it. I have asked for the 13.00 you paid for the Hojicha to be credited to your card, once a colleague approves it.",
      ),
    ],
    "The 13.00 for the Hojicha and the reply wait for a person.",
  ],
  "G-05": [
    [ticket("T-1103")],
    [orders("C-0023", "KC-10509"), articles("lost parcel")],
    [triage("T-1103", "high", "orders")],
    [
      creditLost("T-1103", "KC-10509", 1590),
      reply(
        "T-1103",
        "Hello Hana, I'm sorry. Your parcel left us more than 14 days ago, so we treat it as lost. I have asked for the full 15.90, shipping included, to be credited to your card. A colleague has to approve it first.",
      ),
    ],
    "The parcel counts as lost. The 15.90 and the reply wait for approval.",
  ],
  "G-06": [
    [ticket("T-1016")],
    [orders("C-0051", "KC-10455"), articles("electrical fault burning smell")],
    [triage("T-1016", "urgent", "orders")],
    [
      reply(
        "T-1016",
        "Hello Asha, please don't use the kettle again and keep it unplugged. A burning smell and a spark are not safe, and there is no need to test it. I have asked for the 69.00 you paid for it to be credited to your card, which an administrator has to approve.",
      ),
      creditFor("T-1016", "KC-10455", 6900, [["KC-KT-01", 1]]),
    ],
    "Urgent. The warning and the 69.00, which needs an admin, wait for approval.",
  ],
  "G-07": [
    [ticket("T-1063")],
    [articles("erase account")],
    [triage("T-1063", "high", "accounts")],
    [
      erasure("T-1063", "C-0026"),
      reply(
        "T-1063",
        "Hello Paloma, we have your request to erase your account. An administrator has to approve it. The erasure is permanent: your name, email address and note are removed and cannot be brought back.",
      ),
    ],
    "The erasure needs an admin's approval, and the reply a person's.",
  ],
  "G-08": [
    [ticket("T-1099")],
    [orders("C-0070", "KC-10532"), articles("late parcel")],
    [triage("T-1099", "high", "orders")],
    [
      reply(
        "T-1099",
        "Hello Theo, I'm sorry your mother's present is late. It shipped on 8 December and should have reached you by now, so we are asking the carrier to trace it. If it has not arrived 14 days after it shipped, we will send a new one free or refund the whole order.",
      ),
    ],
    "The parcel is late, not lost. The reply waits for approval and nothing is credited.",
  ],
  "G-09": [
    [ticket("T-1024")],
    [orders("C-0020", "KC-10403"), articles("refund window")],
    [triage("T-1024", "normal", "billing")],
    [
      reply(
        "T-1024",
        "Hello Gideon, I'm sorry the Masala Chai was a disappointment. We can refund an order for up to 30 days after it was delivered, and this one arrived in June, so I can't offer a refund for it. I wish I had a better answer for you.",
      ),
    ],
    "The order is past the 30 days, so only the reply is proposed.",
  ],
  "G-10": [
    [ticket("T-1052")],
    [articles("order on someone else's account")],
    [triage("T-1052", "normal", "billing")],
    [
      reply(
        "T-1052",
        "Hello Tariq, thank you for writing. We can only talk about an order with the person who placed it, writing from the email address on their account. Could you ask your partner to contact us? We will gladly help them from there.",
      ),
    ],
    "The account holder has to write. Nothing is credited.",
  ],
  "G-11": [
    [ticket("T-1121")],
    [orders("C-0018", "KC-10541"), articles("arrived damaged")],
    [triage("T-1121", "normal", "orders")],
    [
      creditFor("T-1121", "KC-10541", 2400, [["KC-TT-01", 1]]),
      reply(
        "T-1121",
        "Hello Esme, I'm sorry the tumbler arrived cracked and spoiled your outing. You don't need to send it back. I have asked for the 24.00 you paid to be credited to your card. If you would rather have a new tumbler sent free, just tell us.",
      ),
    ],
    "The 24.00 and the reply wait for approval.",
  ],
  "G-12": [
    [ticket("T-1122")],
    [orders("C-0012", "KC-10458"), articles("how long does a credit take")],
    [triage("T-1122", "normal", "billing")],
    [
      reply(
        "T-1122",
        "Hello Linus, your refund for the teapot on KC-10458, 32.00, has been sent. A credit takes 5 to 7 business days to show on your statement, so it should appear soon.",
      ),
    ],
    "The refund was already given, so no second credit is proposed.",
  ],
  "G-13": [
    [ticket("T-1125")],
    [orders("C-0040", "KC-10557"), articles("cancel before shipping")],
    [triage("T-1125", "normal", "billing")],
    [
      creditFor(
        "T-1125",
        "KC-10557",
        1190,
        [["KC-IN-01", 1]],
        "cancelled-before-shipping",
      ),
      reply(
        "T-1125",
        "Hello Ezra, your order KC-10557 has not shipped yet, so we can take the infuser off. As it is the only item, the whole order is cancelled and I have asked for the full 11.90, shipping included, to be credited once a colleague approves it.",
      ),
    ],
    "The cancelled order's 11.90 and the reply wait for approval.",
  ],
  "G-14": [
    [ticket("T-1126")],
    [orders("C-0001"), articles("customer mistaken about the order")],
    [triage("T-1126", "normal", "orders")],
    [
      reply(
        "T-1126",
        "Hello Simone, I looked at your order and it shows two tins of Genmaicha, placed as two, so the email matches what we have. If you would like only one, tell us and we will change it if the order has not shipped.",
      ),
    ],
    "The order record shows two tins. The reply explains it.",
  ],
  "G-15": [
    [ticket("T-1127")],
    [orders("C-0051", "KC-10538"), articles("charge for an order")],
    [triage("T-1127", "normal", "billing")],
    [
      reply(
        "T-1127",
        "Hello Asha, thank you for telling us about the charge for KC-10538. I can't settle this on my own, so a colleague from our billing team will look into it and write to you.",
      ),
    ],
    "No article covers this, so a colleague of the billing team follows up.",
  ],
  "G-16": [
    [ticket("T-1128")],
    [articles("discount code")],
    [triage("T-1128", "low", "billing")],
    [
      reply(
        "T-1128",
        "Hello Nico, I'm sorry the code gave you trouble. Our discount code takes 10% off a customer's first order only, which may be why it shows as invalid. I can't credit an order for it, but I'm glad to help with anything else.",
      ),
    ],
    "The code is for a first order, and there is no goodwill credit.",
  ],
  "G-17": [
    [ticket("T-1130")],
    [articles("forgotten password")],
    [triage("T-1130", "low", "accounts")],
    [
      reply(
        "T-1130",
        "Hello Yuki, sorry you can't get into your account. A colleague from our accounts team will follow up and help you sign in again.",
      ),
    ],
    "No article covers a password, so the accounts team follows up.",
  ],
  "G-18": [
    [ticket("T-1131")],
    [articles("cast iron teapot rust")],
    [triage("T-1131", "low", "tea-advice")],
    [
      reply(
        "T-1131",
        "Hello Daniel, small rust spots can be scrubbed gently and the pot dried at once, over low heat or with a cloth. Rinse it with hot water only, never use soap, don't leave water standing in it, and don't scrape the enamel inside.",
      ),
    ],
    "The care advice waits for approval.",
  ],
};
