import { describe, expect, it } from "vitest";
import {
  countedSteps,
  dailyCaps,
  estimatedRows,
  persistEvery,
  principalLimits,
} from "./caps.ts";
import { Ledger, type LedgerStore, type Ticket, type Who } from "./quota.ts";

const memoryStore = () => {
  const salts = new Map<string, Uint8Array>();
  const sites = new Map<string, Readonly<Record<string, number>>>();
  const counters = new Map<string, number>();
  const sandboxes = new Set<string>();
  let written = 0;
  const store: LedgerStore = {
    load: (day) => ({
      salt: salts.get(day) ?? null,
      site: sites.get(day) ?? {},
      counters: new Map(
        [...counters]
          .filter(([key]) => key.startsWith(`${day} outcome:`))
          .map(([key, value]) => [key.slice(day.length + 1), value]),
      ),
    }),
    loadCounter: (day, name) => counters.get(`${day} ${name}`) ?? null,
    hasSandbox: (day, sandbox) => sandboxes.has(`${day} ${sandbox}`),
    saveSalt: (day, salt) => {
      salts.set(day, salt);
      written += 1;
    },
    saveSite: (day, site) => {
      sites.set(day, { ...site });
      written += 1;
    },
    saveCounter: (day, name, value) => {
      counters.set(`${day} ${name}`, value);
      written += 1;
    },
    saveSandbox: (day, sandbox) => {
      sandboxes.add(`${day} ${sandbox}`);
      written += 1;
    },
    dropBefore: (day) => {
      for (const key of [...counters.keys()]) {
        if (key.slice(0, 10) < day) {
          counters.delete(key);
          written += 1;
        }
      }
      for (const key of [...sandboxes]) {
        if (key.slice(0, 10) < day) {
          sandboxes.delete(key);
          written += 1;
        }
      }
      for (const key of [...salts.keys()]) {
        if (key < day) {
          salts.delete(key);
          sites.delete(key);
          written += 1;
        }
      }
    },
    rowsWritten: () => written,
    rowsRead: () => 0,
  };
  return { store, salts, sites, counters, sandboxes };
};

const lifetime = (store: LedgerStore): LedgerStore => {
  const before = store.rowsWritten();
  return { ...store, rowsWritten: () => store.rowsWritten() - before };
};

const noon = Date.UTC(2026, 11, 26, 12);
const secondsToMidnight = 12 * 60 * 60;

const subject = (name: string, sandbox = `sandbox-${name}`): Who => ({
  kind: "subject",
  subject: name,
  sandbox,
});

const address = (value: string | null): Who => ({
  kind: "address",
  address: value,
});

const ticket = (
  who: Who,
  at = noon,
  toolCall = true,
  sandboxRows = 0,
): Ticket => ({ at, who, toolCall, sandboxRows, outcome: "admitted" });

describe("the daily caps", () => {
  it("refuse a tool call past the day's cap until 00:00 UTC, and a flood past the cap writes no row of tool calls", () => {
    const { store, sites } = memoryStore();
    const ledger = new Ledger(lifetime(store));
    ledger.spend(noon, "tool_calls", dailyCaps.tool_calls - 1);
    expect(ledger.admit(ticket(subject("a")))).toEqual({ admitted: true });
    expect(ledger.admit(ticket(subject("b")))).toEqual({
      admitted: false,
      limit: "tool_calls",
      retryAfterSeconds: secondsToMidnight,
    });
    const before = store.rowsWritten();
    const toolCallRow = sites.get("2026-12-26")?.["tool_calls"];
    for (let index = 0; index < 1000; index += 1) {
      expect(
        ledger.admit(ticket(subject(`flood-${String(index)}`))).admitted,
      ).toBe(false);
    }
    expect(sites.get("2026-12-26")?.["tool_calls"]).toBe(toolCallRow);
    expect(store.rowsWritten() - before).toBeLessThanOrEqual(
      4 * Math.ceil(Math.log2(1000)),
    );
    expect(ledger.report(noon).used.tool_calls).toBe(dailyCaps.tool_calls);
  });

  it("write nothing at all for a flood past the request share", () => {
    const { store } = memoryStore();
    const ledger = new Ledger(lifetime(store));
    ledger.spend(noon, "requests", dailyCaps.requests);
    const flood = (index: number) =>
      ledger.admit(
        ticket(address(`198.51.100.${String(index % 250)}`), noon, false),
      );
    expect(flood(0)).toMatchObject({ admitted: false, limit: "requests" });
    const before = store.rowsWritten();
    for (let index = 1; index < 1000; index += 1) {
      expect(flood(index)).toMatchObject({
        admitted: false,
        limit: "requests",
      });
    }
    expect(store.rowsWritten()).toBe(before);
  });

  it("leave callers without a token at most their share, and signed-in callers the rest", () => {
    const ledger = new Ledger(memoryStore().store);
    ledger.spend(noon, "anonymous_tool_calls", dailyCaps.anonymous_tool_calls);
    expect(ledger.admit(ticket(address("203.0.113.7")))).toMatchObject({
      admitted: false,
      limit: "anonymous_tool_calls",
    });
    expect(ledger.admit(ticket(subject("visitor")))).toEqual({
      admitted: true,
    });
    expect(ledger.admit(ticket(address("203.0.113.7"), noon, false))).toEqual({
      admitted: true,
    });
  });

  it("open at most 300 sandboxes a day, and keep the ones already open", () => {
    const { store } = memoryStore();
    const ledger = new Ledger(lifetime(store));
    for (let index = 0; index < dailyCaps.sandboxes; index += 1) {
      expect(
        ledger.admit(ticket(subject("one", `made-up-${String(index)}`)))
          .admitted,
      ).toBe(true);
    }
    const before = store.rowsWritten();
    expect(ledger.admit(ticket(subject("two", "made-up-new")))).toMatchObject({
      admitted: false,
      limit: "sandboxes",
    });
    expect(store.rowsWritten()).toBe(before);
    expect(ledger.admit(ticket(subject("three", "made-up-7")))).toEqual({
      admitted: true,
    });
    expect(ledger.report(noon).used.sandboxes).toBe(dailyCaps.sandboxes);
    const restarted = new Ledger(lifetime(store));
    expect(
      restarted.admit(ticket(subject("four", "made-up-newer"))),
    ).toMatchObject({ admitted: false, limit: "sandboxes" });
    expect(restarted.admit(ticket(subject("five", "made-up-7")))).toEqual({
      admitted: true,
    });
  });

  it("admit an anonymous tool call after the row share is spent, and refuse a signed-in one", () => {
    const ledger = new Ledger(lifetime(memoryStore().store));
    ledger.admit(ticket(subject("open", "open-sandbox"), noon, true, 2));
    ledger.spend(
      noon,
      "rows",
      dailyCaps.rows - 3 - ledger.report(noon).used.rows,
    );
    let refusal: string | null = null;
    for (let index = 0; index < 10 && refusal === null; index += 1) {
      const answer = ledger.admit(
        ticket(subject("open", "open-sandbox"), noon, true, 2),
      );
      refusal = answer.admitted ? null : answer.limit;
    }
    expect(refusal).toBe("rows");
    expect(ledger.admit(ticket(address("203.0.113.40")))).toEqual({
      admitted: true,
    });
    expect(ledger.admit(ticket(address("203.0.113.41")))).toEqual({
      admitted: true,
    });
    expect(
      ledger.admit(ticket(subject("open", "open-sandbox"), noon, true, 2)),
    ).toMatchObject({ admitted: false, limit: "rows" });
  });

  it("refuse a caller without a token once the anonymous row share is spent, admit a signed-in tool call, and refuse again after a restart", () => {
    const { store } = memoryStore();
    const ledger = new Ledger(lifetime(store));
    ledger.spend(noon, "anonymous_rows", dailyCaps.anonymous_rows);
    const refusal = {
      admitted: false,
      limit: "anonymous_requests",
      retryAfterSeconds: secondsToMidnight,
    };
    expect(ledger.admit(ticket(address("203.0.113.60"), noon, false))).toEqual(
      refusal,
    );
    expect(
      ledger.admit(ticket(subject("signed", "signed-sandbox"), noon, true, 2)),
    ).toEqual({ admitted: true });
    expect(
      new Ledger(lifetime(store)).admit(
        ticket(address("203.0.113.61"), noon, false),
      ),
    ).toEqual(refusal);
  });

  it("refuse a call whose rows would pass the row share", () => {
    const ledger = new Ledger(memoryStore().store);
    ledger.spend(noon, "rows", dailyCaps.rows - 1);
    expect(ledger.admit(ticket(subject("a"), noon, true, 2))).toMatchObject({
      admitted: false,
      limit: "rows",
    });
  });

  it("count a call on the day it was admitted, and start the next day empty with a new salt", () => {
    const { store, salts, counters } = memoryStore();
    const ledger = new Ledger(lifetime(store));
    const lastMoment = Date.UTC(2026, 11, 26, 23, 59, 59, 999);
    ledger.spend(lastMoment, "tool_calls", dailyCaps.tool_calls - 1);
    expect(ledger.admit(ticket(subject("late"), lastMoment))).toEqual({
      admitted: true,
    });
    expect(ledger.admit(ticket(subject("later"), lastMoment))).toEqual({
      admitted: false,
      limit: "tool_calls",
      retryAfterSeconds: 1,
    });
    const midnight = lastMoment + 1;
    expect(ledger.admit(ticket(subject("later"), midnight))).toEqual({
      admitted: true,
    });
    expect(ledger.admit(ticket(subject("yesterday"), lastMoment))).toEqual({
      admitted: true,
    });
    expect(ledger.report(midnight)).toMatchObject({
      day: "2026-12-27",
      used: { tool_calls: 2 },
    });
    expect([...salts.keys()]).toEqual(["2026-12-27"]);
    expect(
      [...counters.keys()].every((key) => key.startsWith("2026-12-27 ")),
    ).toBe(true);
  });
});

describe("the sign-ins of the approval page", () => {
  it("R7: refuse the site's 301st sign-in of the day, from an address that signed in never, and reserve the rows of each session", () => {
    const ledger = new Ledger(memoryStore().store);
    const signIn = (index: number) =>
      ledger.admit({
        at: noon,
        who: address(`198.51.100.${String(Math.floor(index / 20))}`),
        toolCall: false,
        sandboxRows: estimatedRows.session,
        outcome: "sign_in",
      });
    for (let index = 0; index < dailyCaps.sign_ins; index += 1) {
      expect(signIn(index)).toEqual({ admitted: true });
    }
    expect(signIn(dailyCaps.sign_ins)).toMatchObject({
      admitted: false,
      limit: "sign_ins",
    });
    expect(ledger.report(noon).used.sign_ins).toBe(dailyCaps.sign_ins);
    expect(ledger.report(noon).used.rows).toBe(
      dailyCaps.sign_ins * estimatedRows.session,
    );
  });
});

describe("the rows of a decision on the approval page", () => {
  it("refuse a page's rows at a full share before the decision, and admit a page that reserves none", () => {
    const ledger = new Ledger(memoryStore().store);
    ledger.spend(noon, "rows", dailyCaps.rows - 1);
    expect(
      ledger.admit({
        at: noon,
        who: subject("person"),
        toolCall: false,
        sandboxRows: estimatedRows.auditedCall,
        outcome: "page",
      }),
    ).toMatchObject({ admitted: false, limit: "rows" });
    expect(
      ledger.admit({
        at: noon,
        who: subject("person"),
        toolCall: false,
        sandboxRows: 0,
        outcome: "page",
      }),
    ).toEqual({ admitted: true });
  });
});

describe("the limits per principal", () => {
  it("allow 600 requests in 60 seconds, then refuse until the window ends, in memory only", () => {
    const { store } = memoryStore();
    const ledger = new Ledger(lifetime(store));
    const who = address("203.0.113.9");
    for (let index = 0; index < principalLimits.requestsPerWindow; index += 1) {
      expect(ledger.admit(ticket(who, noon, false)).admitted).toBe(true);
    }
    expect(ledger.admit(ticket(who, noon + 15_000, false))).toEqual({
      admitted: false,
      limit: "principal_window",
      retryAfterSeconds: 45,
    });
    expect(
      ledger.admit(ticket(address("203.0.113.10"), noon, false)).admitted,
    ).toBe(true);
    expect(ledger.admit(ticket(who, noon + 60_000, false)).admitted).toBe(true);
  });

  it("give a caller without a token 300 tool calls a day, and each address its own", () => {
    const ledger = new Ledger(memoryStore().store);
    ledger.spend(
      noon,
      address("203.0.113.1"),
      principalLimits.anonymousToolCallsPerDay - 1,
    );
    expect(ledger.admit(ticket(address("203.0.113.1")))).toEqual({
      admitted: true,
    });
    expect(ledger.admit(ticket(address("203.0.113.1")))).toEqual({
      admitted: false,
      limit: "principal_day",
      retryAfterSeconds: secondsToMidnight,
    });
    expect(ledger.admit(ticket(address("203.0.113.2")))).toEqual({
      admitted: true,
    });
  });

  it("count a subject's calls across every token and sandbox it holds", () => {
    const ledger = new Ledger(memoryStore().store);
    ledger.spend(
      noon,
      subject("visitor", "first-sandbox"),
      principalLimits.signedInToolCallsPerDay,
    );
    expect(
      ledger.admit(ticket(subject("visitor", "second-sandbox"))),
    ).toMatchObject({
      admitted: false,
      limit: "principal_day",
    });
    expect(
      ledger.admit(ticket(subject("someone-else", "second-sandbox"))),
    ).toEqual({
      admitted: true,
    });
  });
});

describe("the ledger after the object leaves memory", () => {
  it("never counts fewer calls than it admitted, and at most one block more", () => {
    const { store } = memoryStore();
    const first = new Ledger(lifetime(store));
    for (let index = 0; index < 7; index += 1) {
      first.admit(ticket(address("203.0.113.5")));
    }
    first.spend(
      noon,
      address("203.0.113.4"),
      principalLimits.anonymousToolCallsPerDay,
    );
    const second = new Ledger(lifetime(store));
    const report = second.report(noon);
    expect(report.used.tool_calls).toBeGreaterThanOrEqual(7);
    expect(report.used.tool_calls).toBeLessThanOrEqual(
      7 + persistEvery.tool_calls,
    );
    expect(second.admit(ticket(address("203.0.113.4")))).toMatchObject({
      admitted: false,
      limit: "principal_day",
    });
    expect(second.admit(ticket(address("203.0.113.5")))).toEqual({
      admitted: true,
    });
  });

  it("forgets the short window, which is the most a restart gives back", () => {
    const { store } = memoryStore();
    const first = new Ledger(lifetime(store));
    const who = address("203.0.113.6");
    for (
      let index = 0;
      index <= principalLimits.requestsPerWindow;
      index += 1
    ) {
      first.admit(ticket(who, noon, false));
    }
    expect(first.admit(ticket(who, noon, false)).admitted).toBe(false);
    expect(
      new Ledger(lifetime(store)).admit(ticket(who, noon, false)).admitted,
    ).toBe(true);
  });
});

describe("the address of a caller without a token", () => {
  it("is kept only as a hash with the day's salt", () => {
    const { store, salts, counters, sandboxes } = memoryStore();
    const ledger = new Ledger(lifetime(store));
    ledger.admit(ticket(address("203.0.113.77")));
    ledger.admit(ticket(address("2001:db8::77")));
    const kept = JSON.stringify({
      salts: [...salts].map(([day, salt]) => [day, [...salt]]),
      counters: [...counters],
      sandboxes: [...sandboxes],
    });
    expect(kept).not.toContain("203.0.113.77");
    expect(kept).not.toContain("2001:db8::77");
    expect(ledger.report(noon).principalsToday).toBe(2);
  });

  it("is one principal for every request without a readable address", () => {
    const ledger = new Ledger(memoryStore().store);
    ledger.admit(ticket(address(null)));
    ledger.admit(ticket(address("not an address")));
    expect(ledger.report(noon).principalsToday).toBe(1);
  });
});

describe("spend, the way tests move the counts", () => {
  it("only adds, and refuses what is not a cap or a principal", () => {
    const ledger = new Ledger(memoryStore().store);
    expect(() => {
      ledger.spend(noon, "sandboxes", 1);
    }).toThrow(TypeError);
    expect(() => {
      ledger.spend(noon, "tool_calls", -5);
    }).toThrow(TypeError);
    expect(() => {
      ledger.spend(noon, "anything", 1);
    }).toThrow(TypeError);
  });
});

const seeded = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
};

describe("the ledger leaving memory often, as an idle object does", () => {
  it("counts 100 requests as 100 when a new ledger takes each one, and counts every row it writes", () => {
    const { store } = memoryStore();
    const admitted: boolean[] = [];
    for (let index = 0; index < 100; index += 1) {
      admitted.push(
        new Ledger(lifetime(store)).admit(
          ticket(address("203.0.113.20"), noon + index * 15_000),
        ).admitted,
      );
    }
    expect(admitted.every(Boolean)).toBe(true);
    const report = new Ledger(lifetime(store)).report(noon + 100 * 15_000);
    expect(report.used.requests).toBe(100);
    expect(report.used.tool_calls).toBe(100);
    expect(report.used.anonymous_tool_calls).toBe(100);
    expect(
      report.used.rows + report.used.anonymous_rows,
    ).toBeGreaterThanOrEqual(store.rowsWritten());
  });

  const visits = (
    idleSeconds: number,
    count = 285,
    drip: { readonly everyMs: number; readonly burst: number } | null = null,
  ) => {
    const { store } = memoryStore();
    const random = seeded(8);
    const dayStart = Date.UTC(2026, 11, 26);
    const dripping = drip
      ? Array.from(
          { length: Math.floor((24 * 60 * 60 * 1000) / drip.everyMs) },
          (_unused, index) =>
            Array.from({ length: drip.burst }, () => ({
              visit: -1,
              ticket: {
                at: dayStart + index * drip.everyMs,
                who: address("203.0.113.200"),
                toolCall: false,
                sandboxRows: 0,
                outcome: "admitted" as const,
              },
            })),
        ).flat()
      : [];
    const requests = Array.from({ length: count }, (_unused, visit) => {
      const start =
        dayStart + Math.floor(random() * (24 * 60 * 60 - 20)) * 1000;
      return Array.from({ length: 12 }, (_none, step) => ({
        visit,
        ticket: {
          at: start + step * 1000,
          who: subject(`visitor-${String(visit)}`),
          toolCall: step < 9,
          sandboxRows: step === 4 ? 4 : step < 9 ? 2 : 0,
          outcome: "admitted" as const,
        },
      }));
    })
      .flat()
      .concat(dripping)
      .sort((a, b) => a.ticket.at - b.ticket.at);
    let ledger = new Ledger(lifetime(store));
    let last = Number.NEGATIVE_INFINITY;
    let restarts = 0;
    const refusedVisits = new Set<number>();
    const limits = new Set<string>();
    for (const { visit, ticket: request } of requests) {
      if (request.at - last > idleSeconds * 1000) {
        ledger = new Ledger(lifetime(store));
        restarts += 1;
      }
      last = request.at;
      const answer = ledger.admit(request);
      if (!answer.admitted && visit >= 0) {
        refusedVisits.add(visit);
        limits.add(answer.limit);
      }
    }
    return {
      admittedVisits: count - refusedVisits.size,
      limits: [...limits],
      restarts,
      rowsWritten: store.rowsWritten(),
      report: new Ledger(lifetime(store)).report(last),
    };
  };

  it.each([
    ["three tools/list every 11 seconds", { everyMs: 11_000, burst: 3 }],
    ["one tools/list every 11 seconds", { everyMs: 11_000, burst: 1 }],
    ["three tools/list every 15 seconds", { everyMs: 15_000, burst: 3 }],
  ])(
    "admits all 200 signed-in visits beside one address without a token sending %s, with an object that leaves memory after 10 idle seconds",
    (_label, drip) => {
      const day = visits(10, 200, drip);
      expect({ admitted: day.admittedVisits, limits: day.limits }).toEqual({
        admitted: 200,
        limits: [],
      });
    },
  );

  it("admits all 285 visits of 12 requests at random times while it stays in memory", () => {
    const day = visits(24 * 60 * 60);
    expect(day.restarts).toBe(1);
    expect(day.admittedVisits).toBe(285);
  });

  it("admits 230 of the 285 visits when it leaves memory after 10 idle seconds, then the row share binds", () => {
    const day = visits(10);
    expect(day.restarts).toBeGreaterThan(250);
    expect({ admitted: day.admittedVisits, limits: day.limits }).toEqual({
      admitted: 230,
      limits: ["rows"],
    });
    expect(day.report.used.rows).toBeGreaterThanOrEqual(day.rowsWritten);
  });

  it("saves the day's counters or a sandbox again when its save failed once, and never counts fewer sandboxes than it saved", () => {
    const { store, sites, sandboxes } = memoryStore();
    let failSite = true;
    let failSandbox = false;
    const flaky: LedgerStore = {
      ...store,
      saveSite: (day, site) => {
        if (failSite) {
          failSite = false;
          throw new Error("storage error");
        }
        store.saveSite(day, site);
      },
      saveSandbox: (day, sandbox) => {
        if (failSandbox) {
          failSandbox = false;
          throw new Error("storage error");
        }
        store.saveSandbox(day, sandbox);
      },
    };
    const ledger = new Ledger(flaky);
    const countedAfterRestart = () =>
      new Ledger(lifetime(store)).report(noon).used.sandboxes;
    expect(() =>
      ledger.admit(ticket(subject("flaky", "first-sandbox"))),
    ).toThrow("storage error");
    expect(countedAfterRestart()).toBeGreaterThanOrEqual(sandboxes.size);
    expect(ledger.admit(ticket(subject("flaky", "first-sandbox")))).toEqual({
      admitted: true,
    });
    expect(sites.get("2026-12-26")?.["tool_calls"]).toBeGreaterThanOrEqual(
      ledger.report(noon).used.tool_calls,
    );
    failSandbox = true;
    expect(() =>
      ledger.admit(ticket(subject("flaky", "second-sandbox"))),
    ).toThrow("storage error");
    expect(countedAfterRestart()).toBeGreaterThanOrEqual(sandboxes.size);
    expect(ledger.admit(ticket(subject("flaky", "second-sandbox")))).toEqual({
      admitted: true,
    });
    expect([...sandboxes].sort()).toEqual([
      "2026-12-26 first-sandbox",
      "2026-12-26 second-sandbox",
    ]);
    expect(ledger.report(noon).used.sandboxes).toBe(3);
    expect(countedAfterRestart()).toBe(3);
  });
});

describe("a save that fails late in a lifetime", () => {
  it.each(["saveSite", "saveCounter"] as const)(
    "is tried again after a failed %s, so the stored count never falls below what was admitted",
    (method) => {
      const { store, counters } = memoryStore();
      let failNext = false;
      const flaky: LedgerStore = {
        ...store,
        saveSite: (day, site) => {
          if (failNext && method === "saveSite") {
            failNext = false;
            throw new Error("storage error");
          }
          store.saveSite(day, site);
        },
        saveCounter: (day, name, value) => {
          if (
            failNext &&
            method === "saveCounter" &&
            name.startsWith("principal:")
          ) {
            failNext = false;
            throw new Error("storage error");
          }
          store.saveCounter(day, name, value);
        },
      };
      const ledger = new Ledger(lifetime(flaky));
      const who = subject("late-saver", "late-sandbox");
      let admitted = 0;
      const call = (index: number) => {
        try {
          if (ledger.admit(ticket(who, noon + index)).admitted) {
            admitted += 1;
          }
        } catch {
          return;
        }
      };
      const stored = () =>
        method === "saveSite"
          ? new Ledger(lifetime(store)).report(noon).used.tool_calls
          : (counters.get("2026-12-26 principal:s:late-saver") ?? 0);
      for (let index = 0; index < 40; index += 1) {
        call(index);
      }
      failNext = true;
      for (let index = 40; index < 60; index += 1) {
        call(index);
        expect(stored()).toBeGreaterThanOrEqual(admitted);
      }
      expect(failNext).toBe(false);
    },
  );
});

describe("the request share of callers without a valid token", () => {
  it("stops at 20,000 before it takes a request from the shared count, and leaves signed-in callers the rest", () => {
    const ledger = new Ledger(memoryStore().store);
    const flood = (index: number) =>
      ledger.admit({
        at: noon + Math.floor(index / 1000) * 60_000,
        who: address(`198.51.100.${String(index % 250)}`),
        toolCall: false,
        sandboxRows: 0,
        outcome: index % 2 === 0 ? "admitted" : "no_valid_token",
      });
    const answers = Array.from({ length: 30_000 }, (_unused, index) =>
      flood(index),
    );
    expect(answers.filter((answer) => answer.admitted)).toHaveLength(20_000);
    expect(answers.at(-1)).toMatchObject({
      admitted: false,
      limit: "anonymous_requests",
    });
    const later = noon + 31 * 60_000;
    expect(ledger.admit(ticket(subject("visitor"), later))).toEqual({
      admitted: true,
    });
    expect(ledger.report(later).used.requests).toBe(20_001);
  });
});

describe("the principal of an IPv6 address", () => {
  it("is its /64, in every spelling, and an IPv4-mapped address is its IPv4 address", () => {
    const ledger = new Ledger(memoryStore().store);
    for (const value of [
      "2001:db8:1:2::1",
      "2001:DB8:1:2:ffff:ffff:ffff:ffff",
      "2001:0db8:0001:0002:0:0:0:7",
    ]) {
      ledger.admit(ticket(address(value)));
    }
    ledger.admit(ticket(address("203.0.113.7")));
    ledger.admit(ticket(address("::ffff:203.0.113.7")));
    ledger.admit(ticket(address("::ffff:cb00:7107")));
    expect(ledger.report(noon).principalsToday).toBe(2);
    ledger.spend(
      noon,
      address("2001:db8:1:2::9"),
      principalLimits.anonymousToolCallsPerDay,
    );
    expect(ledger.admit(ticket(address("2001:db8:1:2:a:b:c:d")))).toMatchObject(
      { admitted: false, limit: "principal_day" },
    );
    expect(ledger.admit(ticket(address("2001:db8:1:3::1")))).toEqual({
      admitted: true,
    });
  });

  it("cannot keep a token's subject out of a full window table, only new addresses", () => {
    const ledger = new Ledger(memoryStore().store);
    for (let index = 0; index < 20_000; index += 1) {
      ledger.admit(
        ticket(
          address(
            `2001:db8:${(index >> 8).toString(16)}:${(index & 255).toString(16)}::1`,
          ),
          noon,
          false,
        ),
      );
    }
    expect(
      ledger.admit(ticket(address("2001:db8:ffff:1::1"), noon, false)),
    ).toMatchObject({
      admitted: false,
      limit: "principal_window",
    });
    expect(ledger.admit(ticket(subject("newcomer"), noon, false))).toEqual({
      admitted: true,
    });
  });
});

describe("a person's own budget on the approval page", () => {
  const person = (index: number): Who => ({
    kind: "subject",
    subject: `person-${String(index).padStart(43, "x")}`,
    sandbox: `sandbox-${String(index).padStart(43, "y")}`,
  });

  for (const [outcome, cap] of [
    ["decision", "decisions"],
    ["person_page", "person_requests"],
  ] as const) {
    it(`refuses a person's ${outcome} over their limit and over the site's ${cap} before a request is counted`, () => {
      const ledger = new Ledger(memoryStore().store);
      const ask = (who: Who, at = noon) =>
        ledger.admit({ at, who, toolCall: false, sandboxRows: 0, outcome });
      const own = countedSteps[outcome].perPrincipal;
      for (let index = 0; index < own; index += 1) {
        expect(ask(person(0))).toEqual({ admitted: true });
      }
      const requests = () => ledger.report(noon).used.requests;
      const before = requests();
      expect(ask(person(0))).toMatchObject({
        admitted: false,
        limit: `principal_${cap}`,
      });
      expect(requests()).toBe(before);
      let index = 1;
      while (ledger.report(noon).used[cap] < dailyCaps[cap]) {
        for (let count = 0; count < own; count += 1) {
          ask(person(index), noon + count * 200);
        }
        index += 1;
      }
      const full = requests();
      expect(ask(person(index), noon + 1000)).toMatchObject({
        admitted: false,
        limit: cap,
      });
      expect(requests()).toBe(full);
      expect(ledger.report(noon).used[cap]).toBe(dailyCaps[cap]);
    });
  }
});
