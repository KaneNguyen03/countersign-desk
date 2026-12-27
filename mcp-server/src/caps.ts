import { deepFrozen } from "@countersign-desk/core";

export const dailyCaps = deepFrozen({
  tool_calls: 3000,
  anonymous_tool_calls: 2000,
  anonymous_requests: 20000,
  anonymous_rows: 12000,
  sandboxes: 300,
  requests: 30000,
  rows: 20000,
  sign_ins: 300,
});

export type DailyCap = keyof typeof dailyCaps;

export const isDailyCap = (value: unknown): value is DailyCap =>
  typeof value === "string" && Object.hasOwn(dailyCaps, value);

export const principalLimits = deepFrozen({
  windowSeconds: 60,
  requestsPerWindow: 600,
  anonymousToolCallsPerDay: 300,
  signedInToolCallsPerDay: 600,
  signInsPerDay: 20,
});

export const persistEvery = deepFrozen({
  tool_calls: 50,
  anonymous_tool_calls: 50,
  requests: 500,
  rows: 500,
  principal: 10,
  outcome: 100,
  sign_ins: 10,
});

export const estimatedRows = deepFrozen({
  auditedCall: 2,
  write: 2,
  proposal: 6,
  execution: 5,
  firstCallOfSandbox: 33,
  session: 2,
});
