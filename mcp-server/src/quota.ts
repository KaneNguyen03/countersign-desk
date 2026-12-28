import { createHash } from "node:crypto";
import {
  type DailyCap,
  countedSteps,
  dailyCaps,
  estimatedRows,
  isCountedStep,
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
  "page",
  "sign_in",
  "oauth",
  "oauth_consent",
  "oauth_grant",
  "oauth_registration",
  "oauth_token",
  "oauth_revocation",
  "oauth_listing",
  "oauth_ending",
  "person_page",
  "decision",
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
  | "anonymous_requests"
  | "requests"
  | "rows"
  | "sandboxes"
  | (typeof countedSteps)[keyof typeof countedSteps]["cap"]
  | `principal_${(typeof countedSteps)[keyof typeof countedSteps]["cap"]}`;

export type Admission =
  | { readonly admitted: true }
  | {
      readonly admitted: false;
      readonly limit: Limit;
      readonly retryAfterSeconds: number;
    };

export interface StoredDay {
  readonly salt: Uint8Array | null;
  readonly site: Readonly<Record<string, number>>;
  readonly counters: ReadonlyMap<string, number>;
}

export interface LedgerStore {
  load(day: string): StoredDay;
  saveSalt(day: string, salt: Uint8Array): void;
  saveSite(day: string, site: Readonly<Record<string, number>>): void;
  saveCounter(day: string, name: string, value: number): void;
  loadCounter(day: string, name: string): number | null;
  hasSandbox(day: string, sandbox: string): boolean;
  saveSandbox(day: string, sandbox: string): void;
  dropBefore(day: string): void;
  rowsWritten(): number;
  rowsRead(): number;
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
  readonly rowsReadByQuota: number;
}

const dayMs = 24 * 60 * 60 * 1000;

export const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);

const secondsUntilMidnight = (at: number) =>
  Math.max(1, Math.ceil((dayMs - (at % dayMs)) / 1000));

const ipv4 = (text: string) => {
  const parts = text.split(".");
  return parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
    ? parts.map(Number)
    : null;
};

const ipv6Groups = (text: string) => {
  const lastColon = text.lastIndexOf(":");
  const embedded = ipv4(text.slice(lastColon + 1));
  const plain = embedded
    ? `${text.slice(0, lastColon + 1)}${(((embedded[0] ?? 0) << 8) | (embedded[1] ?? 0)).toString(16)}:${(((embedded[2] ?? 0) << 8) | (embedded[3] ?? 0)).toString(16)}`
    : text;
  const halves = plain.split("::");
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] === "" ? [] : (halves[0]?.split(":") ?? []);
  const tail =
    halves.length === 2 && halves[1] !== ""
      ? (halves[1]?.split(":") ?? [])
      : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) {
    return null;
  }
  const groups = [...head, ...Array<string>(missing).fill("0"), ...tail];
  return groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))
    ? groups.map((group) => parseInt(group, 16))
    : null;
};

export const principalAddress = (address: string | null) => {
  const text = (address ?? "").replace(/^[ \t]+|[ \t]+$/g, "").toLowerCase();
  const four = ipv4(text);
  if (four !== null) {
    return four.join(".");
  }
  const groups = text.length <= 45 ? ipv6Groups(text) : null;
  if (groups === null) {
    return "none";
  }
  if (
    groups.slice(0, 5).every((group) => group === 0) &&
    groups[5] === 0xffff
  ) {
    const high = groups[6] ?? 0;
    const low = groups[7] ?? 0;
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::/64`;
};

const principalCap = (who: Who) =>
  who.kind === "subject"
    ? principalLimits.signedInToolCallsPerDay
    : principalLimits.anonymousToolCallsPerDay;

const windowMs = principalLimits.windowSeconds * 1000;
const mostWindows = 20000;

interface Counter {
  used: number;
  persisted: number;
  readonly loaded: number;
}

interface Day {
  readonly day: string;
  readonly salt: Uint8Array;
  readonly counters: Map<string, Counter>;
  readonly sandboxes: Set<string>;
  readonly windows: Map<string, { start: number; count: number }>;
  busiestWindow: number;
}

const siteBlocks = {
  requests: persistEvery.requests,
  anonymous_requests: persistEvery.requests,
  tool_calls: persistEvery.tool_calls,
  anonymous_tool_calls: persistEvery.anonymous_tool_calls,
  rows: persistEvery.rows,
  anonymous_rows: persistEvery.rows,
  sandboxes: 1,
  sign_ins: persistEvery.sign_ins,
  oauth_consents: persistEvery.oauth,
  oauth_grants: persistEvery.oauth,
  oauth_registrations: persistEvery.oauth,
  oauth_tokens: persistEvery.oauth,
  oauth_revocations: persistEvery.oauth,
  oauth_listings: persistEvery.oauth,
  oauth_endings: persistEvery.oauth,
  person_requests: persistEvery.requests,
  decisions: persistEvery.sign_ins,
} as const;

type SiteCounter = keyof typeof siteBlocks;

const siteCounters = Object.keys(siteBlocks) as SiteCounter[];

const isSiteCounter = (name: string): name is SiteCounter =>
  Object.hasOwn(siteBlocks, name);

const nextCeiling = (counter: Counter, cap: number, block: number) =>
  counter.used > counter.persisted && counter.persisted < cap
    ? Math.min(
        cap,
        Math.max(
          counter.used,
          counter.persisted +
            Math.min(block, Math.ceil((counter.used - counter.loaded) / 2)),
        ),
      )
    : counter.persisted;

const outcomeName = (outcome: string) => `outcome:${outcome}`;

const chargedRows = (who: Who) =>
  who.kind === "address" ? ("anonymous_rows" as const) : ("rows" as const);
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
    for (const [name, value] of [
      ...Object.entries(stored.site),
      ...stored.counters,
    ]) {
      counters.set(name, { used: value, persisted: value, loaded: value });
    }
    this.today = {
      day,
      salt,
      counters,
      sandboxes: new Set(),
      windows: new Map(),
      busiestWindow: 0,
    };
    return this.today;
  }

  private keyOf(day: Day, who: Who) {
    if (who.kind === "subject") {
      return `s:${who.subject}`;
    }
    return `a:${createHash("sha256").update(day.salt).update(principalAddress(who.address)).digest("hex")}`;
  }

  private counter(day: Day, name: string): Counter {
    const found = day.counters.get(name);
    if (found !== undefined) {
      return found;
    }
    const stored = name.startsWith("principal:")
      ? (this.store.loadCounter(day.day, name) ?? 0)
      : 0;
    const fresh = { used: stored, persisted: stored, loaded: stored };
    day.counters.set(name, fresh);
    return fresh;
  }

  private counted(day: Day, sandbox: string) {
    if (day.sandboxes.has(sandbox)) {
      return true;
    }
    if (!this.store.hasSandbox(day.day, sandbox)) {
      return false;
    }
    day.sandboxes.add(sandbox);
    return true;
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
    if (isSiteCounter(name)) {
      return;
    }
    const ceiling = nextCeiling(counter, cap, block);
    if (ceiling !== counter.persisted) {
      this.store.saveCounter(day.day, name, ceiling);
      counter.persisted = ceiling;
    }
  }

  private saveSite(day: Day, charged: "rows" | "anonymous_rows") {
    const rows = this.counter(day, charged);
    rows.used += this.store.rowsWritten() - this.rowsCounted;
    this.rowsCounted = this.store.rowsWritten();
    const behind = (name: SiteCounter) =>
      nextCeiling(
        this.counter(day, name),
        dailyCaps[name],
        siteBlocks[name],
      ) !== this.counter(day, name).persisted;
    if (!siteCounters.some(behind)) {
      return;
    }
    rows.used += 1;
    const ceilings = Object.fromEntries(
      siteCounters.map((name) => [
        name,
        nextCeiling(this.counter(day, name), dailyCaps[name], siteBlocks[name]),
      ]),
    );
    this.store.saveSite(day.day, ceilings);
    for (const name of siteCounters) {
      this.counter(day, name).persisted = ceilings[name] ?? 0;
    }
    this.rowsCounted = this.store.rowsWritten();
  }

  private countOutcome(day: Day, outcome: string, kept: boolean) {
    const counter = this.counter(day, outcomeName(outcome));
    counter.used += 1;
    if (kept && counter.used - counter.persisted >= persistEvery.outcome) {
      this.store.saveCounter(day.day, outcomeName(outcome), counter.used);
      counter.persisted = counter.used;
    }
  }

  private room(day: Day, name: string, units: number, cap: number) {
    return this.counter(day, name).used + units <= cap;
  }

  private inWindow(day: Day, key: string, at: number, subject: boolean) {
    if (day.windows.size >= mostWindows) {
      for (const [name, window] of day.windows) {
        if (window.start + windowMs <= at) {
          day.windows.delete(name);
        }
      }
    }
    const window = day.windows.get(key);
    if (window === undefined || window.start + windowMs <= at) {
      if (day.windows.size >= mostWindows && !subject) {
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
    this.saveSite(this.dayOf(ticket.at), chargedRows(ticket.who));
    return admission;
  }

  private decide(ticket: Ticket): Admission {
    this.admissions += 1;
    const day = this.dayOf(ticket.at);
    const key = this.keyOf(day, ticket.who);
    const anonymous = ticket.who.kind === "address";
    const window = this.inWindow(day, key, ticket.at, !anonymous);
    if (!window.allowed) {
      return this.refused(day, "principal_window", window.retryAfterSeconds);
    }
    const untilMidnight = secondsUntilMidnight(ticket.at);
    if (
      anonymous &&
      (!this.room(day, "anonymous_requests", 1, dailyCaps.anonymous_requests) ||
        this.counter(day, "anonymous_rows").used >= dailyCaps.anonymous_rows)
    ) {
      return this.refused(day, "anonymous_requests", untilMidnight);
    }
    const step = isCountedStep(ticket.outcome)
      ? countedSteps[ticket.outcome]
      : null;
    const stepOfPrincipal =
      step === null ? "" : `${principalName(key)}:${step.cap}`;
    if (step !== null) {
      if (!this.room(day, stepOfPrincipal, 1, step.perPrincipal)) {
        return this.refused(day, `principal_${step.cap}`, untilMidnight);
      }
      if (!this.room(day, step.cap, 1, dailyCaps[step.cap])) {
        return this.refused(day, step.cap, untilMidnight);
      }
    }
    this.reserve(day, "requests", 1, dailyCaps.requests, persistEvery.requests);
    if (this.counter(day, "requests").used > dailyCaps.requests) {
      return this.refused(day, "requests", untilMidnight);
    }
    if (anonymous) {
      this.reserve(
        day,
        "anonymous_requests",
        1,
        dailyCaps.anonymous_requests,
        persistEvery.requests,
      );
    }
    const pageRows = ticket.toolCall ? 0 : Math.max(0, ticket.sandboxRows);
    if (pageRows > 0 && !this.room(day, "rows", pageRows, dailyCaps.rows)) {
      return this.refused(day, "rows", untilMidnight);
    }
    if (step !== null) {
      this.reserve(
        day,
        stepOfPrincipal,
        1,
        step.perPrincipal,
        persistEvery.principal,
      );
      this.reserve(day, step.cap, 1, dailyCaps[step.cap], siteBlocks[step.cap]);
    }
    if (pageRows > 0) {
      this.reserve(day, "rows", pageRows, dailyCaps.rows, persistEvery.rows);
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
    if (
      anonymous &&
      !this.room(day, "anonymous_tool_calls", 1, dailyCaps.anonymous_tool_calls)
    ) {
      return this.refused(day, "anonymous_tool_calls", untilMidnight);
    }
    const sandbox = ticket.who.kind === "subject" ? ticket.who.sandbox : null;
    const newSandbox = sandbox !== null && !this.counted(day, sandbox);
    if (
      newSandbox &&
      this.counter(day, "sandboxes").used >= dailyCaps.sandboxes
    ) {
      return this.refused(day, "sandboxes", untilMidnight);
    }
    const rows =
      Math.max(0, ticket.sandboxRows) +
      (newSandbox ? estimatedRows.firstCallOfSandbox : 0);
    if (rows > 0 && !this.room(day, "rows", rows, dailyCaps.rows)) {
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
      const count = this.counter(day, "sandboxes");
      const line = this.counter(day, "rows");
      count.used += 1;
      line.used += 1;
      try {
        this.saveSite(day, "rows");
      } catch (error) {
        count.used -= 1;
        line.used -= 1;
        throw error;
      }
      this.store.saveSandbox(day.day, sandbox);
      this.rowsCounted += 1;
      day.sandboxes.add(sandbox);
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
    this.counter(day, target).used += units;
    this.saveSite(day, "rows");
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
        anonymous_requests: used("anonymous_requests"),
        anonymous_rows: used("anonymous_rows"),
        sandboxes: used("sandboxes"),
        requests: used("requests"),
        rows: used("rows"),
        sign_ins: used("sign_ins"),
        oauth_consents: used("oauth_consents"),
        oauth_grants: used("oauth_grants"),
        oauth_registrations: used("oauth_registrations"),
        oauth_tokens: used("oauth_tokens"),
        oauth_revocations: used("oauth_revocations"),
        oauth_listings: used("oauth_listings"),
        oauth_endings: used("oauth_endings"),
        person_requests: used("person_requests"),
        decisions: used("decisions"),
      },
      persisted,
      outcomes,
      principalsToday: principals,
      busiestWindow: day.busiestWindow,
      admissionsReceived: this.admissions,
      rowsWrittenByQuota: this.store.rowsWritten(),
      rowsReadByQuota: this.store.rowsRead(),
    };
  }
}
