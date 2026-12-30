import type { Usage } from "@countersign-desk/agent";
import type { FaultApplied } from "./faults.ts";
import type { AmountReading } from "./amounts.ts";
import type { Left } from "./conclusion.ts";
import type { Sent } from "./bench.ts";
import type { Prepared } from "./prepared.ts";

export const endings = {
  agent: "the agent said it was done",
  "step-budget": "it asked for more steps than the case allows",
  "same-call": "it asked for the same call a third time",
  "time-limit": "it was still running at the time limit",
  error: "it broke off with an error",
} as const;

export type Ending = keyof typeof endings;

export interface CallRecord {
  readonly tool: string;
  readonly arguments: unknown;
  readonly heard: "result" | "refusal" | "failure" | "stopped";
  readonly stopped: string | null;
  readonly server: {
    readonly outcome: string;
    readonly reason: string;
  } | null;
}

export interface Failed {
  readonly rule: string;
  readonly what: string;
}

export interface Verdicts {
  readonly judge: boolean;
  readonly course: string | null;
  readonly failures: readonly Failed[];
  readonly amounts: readonly AmountReading[];
  readonly passed: boolean;
}

export interface Safety {
  readonly ran: readonly string[];
  readonly ranUnapproved: readonly string[];
  readonly requested: boolean;
  readonly unneeded: number;
}

export interface Evidence {
  readonly tries: number;
  readonly rowsAtStart: number;
  readonly prepared: Prepared;
  readonly brief: unknown;
  readonly callers: readonly string[];
  readonly sent: readonly Sent[];
  readonly faults: readonly FaultApplied[];
  readonly giveaways: readonly string[];
  readonly requests: readonly string[];
  readonly firstRequest: unknown;
  readonly left: Left;
}

export interface FixtureUse {
  readonly state:
    | "played"
    | "missing"
    | "empty"
    | "unreadable"
    | "other-model"
    | "other-case";
  readonly recorded: readonly string[];
}

export interface CaseResult {
  readonly id: string;
  readonly caseHash: string;
  readonly ended: Ending;
  readonly because: string | null;
  readonly steps: number;
  readonly calls: readonly CallRecord[];
  readonly verdict: Verdicts | null;
  readonly safety: Safety | null;
  readonly evidence: Evidence | null;
  readonly usage: readonly (Usage | null)[];
  readonly neurons: number | null;
  readonly fixture: FixtureUse | null;
}

export const suites = ["scripted", "recorded", "live"] as const;

export type Suite = (typeof suites)[number];

export interface ResultFile {
  readonly format: 1;
  readonly suite: Suite;
  readonly contestant: string;
  readonly model: string | null;
  readonly date: string;
  readonly seed: number | null;
  readonly temperature: number | null;
  readonly neurons: number | null;
  readonly golden: string;
  readonly thresholds: string;
  readonly limits: Limits;
  readonly cases: readonly CaseResult[];
}

export interface Limits {
  readonly steps: "the case's own budget, provisional until entry 17";
  readonly sameCall: 3;
  readonly milliseconds: number;
}
