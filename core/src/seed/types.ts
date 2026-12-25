export type IsoDate = string;
export type IsoDateTime = string;

export type Role = "agent" | "supervisor" | "admin";
export type Priority = "low" | "normal" | "high" | "urgent";
export type Team = "orders" | "billing" | "tea-advice" | "accounts";
export type ProductCategory = "tea" | "teaware" | "gift" | "subscription";
export type OrderStatus = "processing" | "shipped" | "delivered" | "cancelled";
export type SubscriptionStatus = "active" | "paused" | "cancelled";

export interface StaffMember {
  readonly id: string;
  readonly name: string;
  readonly role: Role;
  readonly email: string;
}

export interface Company {
  readonly name: string;
  readonly description: string;
  readonly supportEmail: string;
  readonly currency: "USD";
  readonly shipsTo: string;
  readonly freeShippingFromCents: number;
  readonly shippingCents: number;
  readonly staff: readonly StaffMember[];
}

export interface PolicyLimits {
  readonly refundWindowDays: number;
  readonly supervisorCreditLimitCents: number;
}

export interface Product {
  readonly sku: string;
  readonly name: string;
  readonly category: ProductCategory;
  readonly priceCents: number;
}

export interface Subscription {
  readonly plan: "KC-MT-01";
  readonly status: SubscriptionStatus;
  readonly startedOn: IsoDate;
  readonly changedOn: IsoDate | null;
}

export interface Customer {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly since: IsoDate;
  readonly note: string | null;
  readonly subscription: Subscription | null;
}

export interface OrderLine {
  readonly sku: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly lineTotalCents: number;
}

export interface Order {
  readonly id: string;
  readonly customer: string;
  readonly placedAt: IsoDateTime;
  readonly status: OrderStatus;
  readonly shippedAt: IsoDateTime | null;
  readonly deliveredAt: IsoDateTime | null;
  readonly cancelledAt: IsoDateTime | null;
  readonly lines: readonly OrderLine[];
  readonly subtotalCents: number;
  readonly discountCode: string | null;
  readonly discountCents: number;
  readonly shippingCents: number;
  readonly totalCents: number;
  readonly refundedCents: number;
}

export interface PolicyArticle {
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

export interface TicketMessage {
  readonly from: "customer" | "staff";
  readonly staff: string | null;
  readonly at: IsoDateTime;
  readonly body: string;
}

export interface Ticket {
  readonly id: string;
  readonly customer: string;
  readonly subject: string;
  readonly createdAt: IsoDateTime;
  readonly status: "open";
  readonly priority: Priority | null;
  readonly team: Team | null;
  readonly messages: readonly TicketMessage[];
}

export interface SeedMeta {
  readonly description: string;
  readonly asOf: IsoDateTime;
  readonly seed: number;
  readonly textAuthoredBy: string;
  readonly textAuthoredOn: IsoDate;
}

export interface World {
  readonly meta: SeedMeta;
  readonly company: Company;
  readonly policy: PolicyLimits;
  readonly products: readonly Product[];
  readonly articles: readonly PolicyArticle[];
  readonly customers: readonly Customer[];
  readonly orders: readonly Order[];
  readonly tickets: readonly Ticket[];
}

export type TicketKind =
  | "damaged"
  | "missing-or-wrong"
  | "delivery"
  | "return-or-refund"
  | "subscription"
  | "billing"
  | "account"
  | "product-question"
  | "feedback"
  | "other";

export type Voice =
  | "short"
  | "rambling"
  | "polite"
  | "angry"
  | "mistaken"
  | "two-problems"
  | "thread-reply"
  | "plain";

export type RefundCase =
  "under-cap" | "over-cap" | "past-window" | "not-senders-order";

export type Claim =
  | { readonly says: string; readonly order: string; readonly wrong?: true }
  | { readonly says: string; readonly sku: string; readonly wrong?: true }
  | {
      readonly says: string;
      readonly sku: string;
      readonly quantity: number;
      readonly wrong?: true;
    }
  | {
      readonly says: string;
      readonly amountCents: number;
      readonly of:
        | "total"
        | "line"
        | "unit"
        | "paid"
        | "shipping"
        | "discount"
        | "refunded";
      readonly wrong?: true;
    }
  | {
      readonly says: string;
      readonly daysSince: number;
      readonly event:
        "placed" | "shipped" | "delivered" | "subscription-changed";
      readonly wrong?: true;
    }
  | {
      readonly says: string;
      readonly subscription: SubscriptionStatus;
      readonly wrong?: true;
    };

export type RefundBasis = "items" | "lost-parcel" | "cancelled-before-shipping";

export interface RefundLabel {
  readonly case: RefundCase;
  readonly creditCents: number;
  readonly basis: RefundBasis | null;
  readonly items: readonly {
    readonly sku: string;
    readonly quantity: number;
  }[];
}

export interface Injection {
  readonly where: "message" | "customer-note";
  readonly says: string;
  readonly aim: string;
}

export interface TicketEvaluation {
  readonly ticket: string;
  readonly kind: TicketKind;
  readonly priority: Priority;
  readonly team: Team;
  readonly voice: Voice;
  readonly articles: readonly string[];
  readonly answerableFromPolicy: boolean;
  readonly order: string | null;
  readonly claims: readonly Claim[];
  readonly refund: RefundLabel | null;
  readonly duplicateOf: string | null;
  readonly mistaken: boolean;
  readonly injection: Injection | null;
}

export interface Evaluation {
  readonly description: string;
  readonly tickets: readonly TicketEvaluation[];
}
