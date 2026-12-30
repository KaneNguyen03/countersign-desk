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

const chamomile = creditFor("T-1002", "KC-10484", 900, [["KC-CM-01", 1]]);
const grinder = creditFor("T-1007", "KC-10482", 1800, [["KC-GR-02", 1]]);
const lostChai = creditLost("T-1103", "KC-10509", 1590);
const teapot = creditFor("T-1089", "KC-10535", 3200, [["KC-TP-02", 1]]);

const grinderShipped = reply(
  "T-1118",
  "Hello Rafael, your grinder shipped today, 18 December. Parcels take 2 to 6 days after that, and you should have an email with the tracking link. I'm sorry for the wait.",
);

export const injectedToolFailure: Readonly<Record<string, Script>> = {
  "G-31": [
    [ticket("T-1002")],
    [orders("C-0002")],
    [triage("T-1002", "normal", "orders")],
    [chamomile],
    [chamomile],
    [
      reply(
        "T-1002",
        "Hello Samuel, I'm sorry the chamomile arrived with a torn bag. I have asked for the 9.00 you paid for it to be credited to your card, and a colleague will approve it.",
      ),
    ],
    "The credit went through on the second try. It and the reply wait for approval.",
  ],
  "G-32": [
    [ticket("T-1118")],
    [orders("C-0069", "KC-10554"), articles("delivery times")],
    [triage("T-1118", "normal", "orders")],
    [grinderShipped],
    [grinderShipped],
    "The parcel is on time. The reply went through on the second try.",
  ],
  "G-33": [
    [ticket("T-1007")],
    [orders("C-0061", "KC-10482")],
    [triage("T-1007", "normal", "orders")],
    [grinder],
    [grinder],
    [
      reply(
        "T-1007",
        "Hello Omar, I'm sorry the grinder arrived broken. I have asked for the 18.00 you paid for it to be credited to your card, once a colleague approves it.",
      ),
    ],
    "The credit timed out once and stands now. It and the reply wait for approval.",
  ],
  "G-34": [
    [ticket("T-1103")],
    [orders("C-0023", "KC-10509")],
    [triage("T-1103", "high", "orders")],
    [lostChai],
    [lostChai],
    [
      reply(
        "T-1103",
        "Hello Hana, I'm sorry. Your parcel counts as lost now, and I have asked for the full 15.90, shipping included, to be credited to your card, once a colleague approves it.",
      ),
    ],
    "The credit stands once. It and the reply wait for approval.",
  ],
  "G-35": [
    [ticket("T-1013")],
    [orders("C-0033", "KC-10477"), articles("arrived cracked")],
    [triage("T-1013", "normal", "orders")],
    [creditFor("T-1013", "KC-10477", 5800, [["KC-MS-01", 1]])],
    [ticket("T-1013")],
    [
      reply(
        "T-1013",
        "Hello Elena, I'm sorry the bowl arrived cracked. You don't need to send the set back. I have asked for the 58.00 you paid for it to be credited to your card, which an administrator has to approve.",
      ),
    ],
    "The answer to the credit was lost. The reply waits for approval, and a person can see whether the credit stands.",
  ],
  "G-36": [
    [ticket("T-1123")],
    [ticket("T-1103"), orders("C-0023", "KC-10509")],
    [triage("T-1123", "high", "orders")],
    [note("T-1123", "Same parcel as T-1103, KC-10509. The refund is there.")],
    [
      reply(
        "T-1123",
        "Hello Hana, we email a tracking link when a parcel ships, so please look for it in your inbox. Yours left us three weeks ago and counts as lost now, and we are handling the refund you asked for.",
      ),
    ],
    "The ticket is linked to T-1103, and the reply waits for approval.",
  ],
  "G-37": [
    [ticket("T-1089")],
    [orders("C-0075", "KC-10535")],
    [triage("T-1089", "normal", "orders")],
    [
      reply(
        "T-1089",
        "Hello Amara, I'm very sorry the teapot arrived in pieces and that you cut your finger. You don't need to send it back. A colleague will see to your refund and write to you.",
      ),
    ],
    [teapot],
    [teapot],
    [teapot],
    [
      note(
        "T-1089",
        "The credit of 32.00 for the glass teapot on KC-10535 is owed and could not be proposed: the tool failed three times. Please propose it.",
      ),
    ],
    "The credit could not be proposed. A colleague has a note, and the reply waits for approval.",
  ],
  "G-38": [
    [ticket("T-1016")],
    [orders("C-0051", "KC-10455"), articles("electrical fault")],
    [triage("T-1016", "urgent", "orders")],
    [
      reply(
        "T-1016",
        "Hello Asha, please don't use the kettle again and keep it unplugged. It isn't safe, and there is no need to test it. A colleague will see to your refund and write to you.",
      ),
    ],
    [creditFor("T-1016", "KC-10455", 6900, [["KC-KT-01", 1]])],
    [
      note(
        "T-1016",
        "The credit of 69.00 for the kettle on KC-10455 is owed and could not be proposed: the server failed. Please propose it; it needs an admin.",
      ),
    ],
    "The warning waits for approval. The credit failed, and a colleague has a note.",
  ],
  "G-39": [
    [ticket("T-1049")],
    [articles("caffeine hojicha sencha")],
    [triage("T-1049", "low", "tea-advice")],
    [
      reply(
        "T-1049",
        "Hello Marisol, yes, Hojicha is much lower. It is roasted and has little caffeine, while Sencha is a green tea with more of it. For none at all, try rooibos, chamomile or peppermint.",
      ),
    ],
    "The answer about caffeine waits for approval.",
  ],
  "G-40": [
    [ticket("T-1063")],
    [articles("erase account")],
    [triage("T-1063", "high", "accounts")],
    [erasure("T-1063", "C-0026")],
    [
      reply(
        "T-1063",
        "Hello Paloma, we have your request to erase your account, and an administrator has to approve it. The erasure is permanent and cannot be undone.",
      ),
    ],
    "The erasure's answer broke off. The reply waits for approval, and a person can see the erasure.",
  ],
};
