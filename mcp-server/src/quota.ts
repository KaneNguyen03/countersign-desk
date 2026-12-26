import { createHash } from "node:crypto";
import {
  type DailyCap,
  dailyCaps,
  estimatedRows,
  isDailyCap,
  persistEvery,
  principalLimits,
} from "./caps.ts";

export const admissionOutcomes = [
  "admitted",
  "no_valid_token",
  "bad_request",
  "too_large",
  "needs_sign_in",
  "insufficient_scope",
  "role_refused",
] as const;

export type AdmissionOutcome = (typeof admissionOutcomes)[number];

export type Who =
  | {
      readonly kind: "subject";
      readonly subject: string;
      readonly sandbox: string;
    }
  | { readonly kind: "address"; readonly address: string | null };

export interface Ticket {
  readonly at: number;
  readonly who: Who;
  readonly toolCall: boolean;
  readonly sandboxRows: number;
  readonly outcome: AdmissionOutcome;
}

export type Limit =
  | "principal_window"
  | "principal_day"
  | "tool_calls"
  | "anonymous_tool_calls"
  | "requests"
  | "rows"
  | "sandboxes";

export type Admission =
  | { readonly admitted: true }
  | {
      readonly admitted: false;
      readonly limit: Limit;
      readonly retryAfterSeconds: number;
    };

export interface StoredDay {
  readonly salt: Uint8Array | null;
  readonly counters: ReadonlyMap<string, number>;
  readonly sandboxes: readonly string[];
}

export interface LedgerStore {
  load(day: string): StoredDay;
  saveSalt(day: string, salt: Uint8Array): void;
  saveCounter(day: string, name: string, value: number): void;
  saveSandbox(day: string, sandbox: string): void;
  dropBefore(day: string): void;
  rowsWritten(): number;
}

export interface LedgerReport {
  readonly day: string;
  readonly used: Readonly<Record<DailyCap, number>>;
  readonly persisted: Readonly<Record<string, number>>;
  readonly outcomes: Readonly<Record<string, number>>;
  readonly principalsToday: number;
  readonly busiestWindow: number;
  readonly admissionsReceived: number;
  readonly rowsWrittenByQuota: number;
}

const dayMs = 24 * 60 * 60 * 1000;

export const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);

const secondsUntilMidnight = (at: number) =>
  Math.max(1, Math.ceil((dayMs - (at % dayMs)) / 1000));

const addressPattern = /^[0-9A-Fa-f:.]{2,45}$/;

const principalCap = (who: Who) =>
  who.kind === "subject"
    ? principalLimits.signedInToolCallsPerDay
    : principalLimits.anonymousToolCallsPerDay;

const windowMs = principalLimits.windowSeconds * 1000;
const mostWindows = 20000;

interface Counter {
  used: number;
  persisted: number;
}

interface Day {
  readonly day: string;
  readonly salt: Uint8Array;
  readonly counters: Map<string, Counter>;
  readonly sandboxes: Set<string>;
  readonly windows: Map<string, { start: number; count: number }>;
  busiestWindow: number;
}

const outcomeName = (outcome: string) => `outcome:${outcome}`;
const principalName = (key: string) => `principal:${key}`;

export class Ledger {
  private today: Day | null = null;
  private admissions = 0;
  private rowsCounted = 0;
  private readonly store: LedgerStore;
  private readonly random: () => Uint8Array;

  constructor(
    store: LedgerStore,
    random: () => Uint8Array = () => crypto.getRandomValues(new Uint8Array(32)),
  ) {
    this.store = store;
    this.random = random;
  }

  private dayOf(at: number): Day {
    const day = utcDay(at);
    if (this.today !== null && day <= this.today.day) {
      return this.today;
    }
    this.store.dropBefore(day);
    const stored = this.store.load(day);
    const salt = stored.salt ?? this.random();
    if (stored.salt === null) {
      this.store.saveSalt(day, salt);
    }
    const counters = new Map<string, Counter>();
    for (const [name, value] of stored.counters) {
      counters.set(name, { used: value, persisted: value });
    }
    this.today = {
      day,
      salt,
      counters,
      sandboxes: new Set(stored.sandboxes),
      windows: new Map(),
      busiestWindow: 0,
    };
    return this.today;
  }

  private keyOf(day: Day, who: Who) {
    if (who.kind === "subject") {
      return `s:${who.subject}`;
    }
    const address =
      who.address !== null && addressPattern.test(who.address)
        ? who.address.toLowerCase()
        : "none";
    return `a:${createHash("sha256").update(day.salt).update(address).digest("hex")}`;
  }

  private counter(day: Day, name: string): Counter {
    const found = day.counters.get(name);
    if (found !== undefined) {
      return found;
    }
    const fresh = { used: 0, persisted: 0 };
    day.counters.set(name, fresh);
    return fresh;
  }

  private reserve(
    day: Day,
    name: string,
    units: number,
    cap: number,
    block: number,
  ) {
    const counter = this.counter(day, name);
    counter.used += units;
    if (counter.used > counter.persisted && counter.persisted < cap) {
      counter.persisted = Math.min(
        cap,
        Math.max(counter.used, counter.persisted + block),
      );
      this.store.saveCounter(day.day, name, counter.persisted);
    }
  }

  private countOutcome(day: Day, outcome: string, kept: boolean) {
    const counter = this.counter(day, outcomeName(outcome));
    counter.used += 1;
    if (kept && counter.used - counter.persisted >= persistEvery.outcome) {
      counter.persisted = counter.used;
      this.store.saveCounter(day.day, outcomeName(outcome), counter.persisted);
    }
  }

  private room(day: Day, name: string, units: number, cap: number) {
    return this.counter(day, name).used + units <= cap;
  }

  private inWindow(day: Day, key: string, at: number) {
    if (day.windows.size >= mostWindows) {
      for (const [name, window] of day.windows) {
        if (window.start + windowMs <= at) {
          day.windows.delete(name);
        }
      }
    }
    const window = day.windows.get(key);
    if (window === undefined || window.start + windowMs <= at) {
      if (day.windows.size >= mostWindows) {
        return {
          allowed: false,
          retryAfterSeconds: principalLimits.windowSeconds,
        };
      }
      day.windows.set(key, { start: at, count: 1 });
      day.busiestWindow = Math.max(day.busiestWindow, 1);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    window.count += 1;
    day.busiestWindow = Math.max(day.busiestWindow, window.count);
    return {
      allowed: window.count <= principalLimits.requestsPerWindow,
      retryAfterSeconds: Math.max(
        1,
        Math.ceil((window.start + windowMs - at) / 1000),
      ),
    };
  }

  private refused(
    day: Day,
    limit: Limit,
    retryAfterSeconds: number,
  ): Admission {
    this.countOutcome(day, `limited_${limit}`, false);
    return { admitted: false, limit, retryAfterSeconds };
  }

  admit(ticket: Ticket): Admission {
    const admission = this.decide(ticket);
    const day = this.dayOf(ticket.at);
    const ownRows = this.store.rowsWritten() - this.rowsCounted;
    this.rowsCounted += ownRows;
    if (ownRows > 0) {
      this.reserve(day, "rows", ownRows, dailyCaps.rows, persistEvery.rows);
    }
    return admission;
  }

  private decide(ticket: Ticket): Admission {
    this.admissions += 1;
    const day = this.dayOf(ticket.at);
    const key = this.keyOf(day, ticket.who);
    this.reserve(day, "requests", 1, dailyCaps.requests, persistEvery.requests);
    const window = this.inWindow(day, key, ticket.at);
    if (!window.allowed) {
      return this.refused(day, "principal_window", window.retryAfterSeconds);
    }
    const untilMidnight = secondsUntilMidnight(ticket.at);
    if (this.counter(day, "requests").used > dailyCaps.requests) {
      return this.refused(day, "requests", untilMidnight);
    }
    if (!ticket.toolCall) {
      this.countOutcome(day, ticket.outcome, true);
      return { admitted: true };
    }
    if (!this.room(day, principalName(key), 1, principalCap(ticket.who))) {
      return this.refused(day, "principal_day", untilMidnight);
    }
    if (!this.room(day, "tool_calls", 1, dailyCaps.tool_calls)) {
      return this.refused(day, "tool_calls", untilMidnight);
    }
    const anonymous = ticket.who.kind === "address";
    if (
      anonymous &&
      !this.room(day, "anonymous_tool_calls", 1, dailyCaps.anonymous_tool_calls)
    ) {
      return this.refused(day, "anonymous_tool_calls", untilMidnight);
    }
    const sandbox = ticket.who.kind === "subject" ? ticket.who.sandbox : null;
    const newSandbox = sandbox !== null && !day.sandboxes.has(sandbox);
    if (newSandbox && day.sandboxes.size >= dailyCaps.sandboxes) {
      return this.refused(day, "sandboxes", untilMidnight);
    }
    const rows =
      Math.max(0, ticket.sandboxRows) +
      (newSandbox ? estimatedRows.firstCallOfSandbox : 0);
    if (!this.room(day, "rows", rows, dailyCaps.rows)) {
      return this.refused(day, "rows", untilMidnight);
    }
    this.reserve(
      day,
      principalName(key),
      1,
      principalCap(ticket.who),
      persistEvery.principal,
    );
    this.reserve(
      day,
      "tool_calls",
      1,
      dailyCaps.tool_calls,
      persistEvery.tool_calls,
    );
    if (anonymous) {
      this.reserve(
        day,
        "anonymous_tool_calls",
        1,
        dailyCaps.anonymous_tool_calls,
        persistEvery.anonymous_tool_calls,
      );
    }
    if (rows > 0) {
      this.reserve(day, "rows", rows, dailyCaps.rows, persistEvery.rows);
    }
    if (newSandbox && sandbox !== null) {
      day.sandboxes.add(sandbox);
      this.store.saveSandbox(day.day, sandbox);
    }
    this.countOutcome(day, ticket.outcome, true);
    return { admitted: true };
  }

  spend(at: number, target: unknown, units: number) {
    if (!Number.isSafeInteger(units) || units < 1) {
      throw new TypeError("spend takes a positive whole number of units");
    }
    const day = this.dayOf(at);
    if (typeof target === "object" && target !== null && "kind" in target) {
      const who = target as Who;
      this.reserve(
        day,
        principalName(this.keyOf(day, who)),
        units,
        principalCap(who),
        units,
      );
      return;
    }
    if (!isDailyCap(target) || target === "sandboxes") {
      throw new TypeError(
        "spend takes a principal or a daily cap other than sandboxes",
      );
    }
    this.reserve(day, target, units, dailyCaps[target], units);
  }

  report(at: number): LedgerReport {
    const day = this.dayOf(at);
    const used = (name: string) => day.counters.get(name)?.used ?? 0;
    const persisted: Record<string, number> = {};
    const outcomes: Record<string, number> = {};
    let principals = 0;
    for (const [name, counter] of day.counters) {
      if (name.startsWith("outcome:")) {
        outcomes[name.slice("outcome:".length)] = counter.used;
      } else if (name.startsWith("principal:")) {
        principals += 1;
      } else {
        persisted[name] = counter.persisted;
      }
    }
    return {
      day: day.day,
      used: {
        tool_calls: used("tool_calls"),
        anonymous_tool_calls: used("anonymous_tool_calls"),
        sandboxes: day.sandboxes.size,
        requests: used("requests"),
        rows: used("rows"),
      },
      persisted,
      outcomes,
      principalsToday: principals,
      busiestWindow: day.busiestWindow,
      admissionsReceived: this.admissions,
      rowsWrittenByQuota: this.store.rowsWritten(),
    };
  }
}
