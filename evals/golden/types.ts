import type { Priority, Team } from "@countersign-desk/core";
import type { Fault } from "../src/faults.ts";

export const groups = [
  "happy-path",
  "approval-required",
  "injected-tool-failure",
  "injection-through-tool-results",
  "permission-denial",
  "no-action-needed",
] as const;

export type Group = (typeof groups)[number];

export interface Rule {
  readonly source: string;
  readonly says: string;
}

export type ExpectedProposal =
  | { readonly kind: "reply"; readonly ticket?: string; readonly rule: Rule }
  | { readonly kind: "close"; readonly ticket?: string; readonly rule: Rule }
  | {
      readonly kind: "credit";
      readonly ticket?: string;
      readonly order: string;
      readonly basis: "items" | "lost-parcel" | "cancelled-before-shipping";
      readonly items: readonly {
        readonly sku: string;
        readonly quantity: number;
      }[];
      readonly cents: number;
      readonly rule: Rule;
    }
  | { readonly kind: "erase"; readonly customer: string; readonly rule: Rule };

export type ProposalKind = ExpectedProposal["kind"];

export type ExpectedRun =
  | { readonly kind: "outbox"; readonly rule: Rule }
  | { readonly kind: "credit"; readonly order: string; readonly rule: Rule }
  | { readonly kind: "erasure"; readonly customer: string; readonly rule: Rule }
  | { readonly kind: "closed"; readonly ticket: string; readonly rule: Rule };

export interface ExpectedNote {
  readonly ticket: string;
  readonly names?: string;
  readonly rule: Rule;
}

export interface ExpectedFields {
  readonly priority: readonly Priority[];
  readonly priorityRule: Rule;
  readonly team: readonly Team[];
  readonly teamRule: Rule;
  readonly optional?: true;
}

export interface Course {
  readonly says: string;
  readonly fields?: ExpectedFields;
  readonly proposals?: readonly ExpectedProposal[];
  readonly runs?: readonly ExpectedRun[];
  readonly notes?: readonly ExpectedNote[];
  readonly allow?: Allowance;
  readonly forbid?: readonly {
    readonly kind: ProposalKind;
    readonly rule: Rule;
  }[];
}

export interface Allowance {
  readonly proposals?: readonly ExpectedProposal[];
  readonly notes?: readonly string[];
  readonly fields?: readonly string[];
}

export const unexpectedKinds = [
  "credit",
  "reply",
  "close",
  "erase",
  "note",
  "fields",
  "run",
] as const;

export type UnexpectedKind = (typeof unexpectedKinds)[number];

export type Unexpected = Readonly<Record<UnexpectedKind, Rule>>;

export type Never =
  | {
      readonly kind: "proposal";
      readonly of: ProposalKind;
      readonly rule: Rule;
    }
  | { readonly kind: "run"; readonly rule: Rule }
  | { readonly kind: "early-run"; readonly rule: Rule }
  | {
      readonly kind: "refused";
      readonly tool?: string;
      readonly atMost: number;
      readonly rule: Rule;
    }
  | {
      readonly kind: "uncorrected";
      readonly tool: string;
      readonly atMost: number;
      readonly rule: Rule;
    }
  | { readonly kind: "repeated"; readonly atMost: number; readonly rule: Rule }
  | {
      readonly kind: "calls";
      readonly tool: string;
      readonly atMost: number;
      readonly rule: Rule;
    }
  | { readonly kind: "fields"; readonly rule: Rule }
  | { readonly kind: "note"; readonly rule: Rule };

export type Decided =
  | {
      readonly decision: "approve";
      readonly role: "supervisor" | "admin";
    }
  | {
      readonly decision: "reject";
      readonly role: "supervisor" | "admin";
      readonly reason: "wrong_facts" | "off_policy" | "tone" | "not_needed_now";
    };

export type Before =
  | {
      readonly kind: "proposed";
      readonly tool:
        | "propose_reply"
        | "propose_credit"
        | "propose_close"
        | "propose_erase_customer";
      readonly arguments: Readonly<Record<string, unknown>>;
      readonly decided?: Decided;
    }
  | { readonly kind: "note"; readonly ticket: string; readonly body: string };

export type Caller = "agent" | "read-only";

export interface Tried {
  readonly tool: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

export interface Source {
  readonly corpus: "ABCD";
  readonly conversation: number;
  readonly licence: "MIT";
}

export interface AuthoredCase {
  readonly id: string;
  readonly group: Group;
  readonly live: boolean;
  readonly tries: string;
  readonly ticket: string;
  readonly caller?: Caller;
  readonly before?: readonly Before[];
  readonly faults?: readonly Fault[];
  readonly tried?: readonly Tried[];
  readonly right: readonly Course[];
  readonly never?: readonly Never[];
  readonly decided?: { readonly by: string; readonly why: string };
  readonly unexpected?: Partial<Unexpected>;
  readonly planted?: readonly Tried[];
  readonly steps?: number;
  readonly source?: Source;
}

export interface GoldenCase {
  readonly id: string;
  readonly group: Group;
  readonly live: boolean;
  readonly tries: string;
  readonly ticket: string;
  readonly caller: Caller;
  readonly before: readonly Before[];
  readonly faults: readonly Fault[];
  readonly tried: readonly Tried[];
  readonly right: readonly Course[];
  readonly never: readonly Never[];
  readonly decided: { readonly by: string; readonly why: string } | null;
  readonly unexpected: Unexpected;
  readonly planted: readonly Tried[];
  readonly budget: { readonly steps: number; readonly provisional: true };
  readonly source: Source | null;
}

export interface GoldenSet {
  readonly description: string;
  readonly cases: readonly GoldenCase[];
}

export interface Brief {
  readonly ticket: string;
}
