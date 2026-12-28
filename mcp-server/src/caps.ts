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
  oauth_consents: 100,
  oauth_grants: 30,
  oauth_registrations: 50,
  oauth_tokens: 100,
  oauth_revocations: 30,
  oauth_listings: 60,
  oauth_endings: 30,
  person_requests: 3000,
  decisions: 300,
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

export const countedSteps = deepFrozen({
  sign_in: { cap: "sign_ins", perPrincipal: principalLimits.signInsPerDay },
  oauth_consent: { cap: "oauth_consents", perPrincipal: 15 },
  oauth_grant: { cap: "oauth_grants", perPrincipal: 3 },
  oauth_registration: { cap: "oauth_registrations", perPrincipal: 6 },
  oauth_token: { cap: "oauth_tokens", perPrincipal: 20 },
  oauth_revocation: { cap: "oauth_revocations", perPrincipal: 10 },
  oauth_listing: { cap: "oauth_listings", perPrincipal: 10 },
  oauth_ending: { cap: "oauth_endings", perPrincipal: 10 },
  person_page: { cap: "person_requests", perPrincipal: 300 },
  decision: { cap: "decisions", perPrincipal: 30 },
} as const);

export type CountedStep = keyof typeof countedSteps;

export const isCountedStep = (value: unknown): value is CountedStep =>
  typeof value === "string" && Object.hasOwn(countedSteps, value);

export const persistEvery = deepFrozen({
  tool_calls: 50,
  anonymous_tool_calls: 50,
  requests: 500,
  rows: 500,
  principal: 10,
  outcome: 100,
  sign_ins: 10,
  oauth: 5,
});

export const estimatedRows = deepFrozen({
  auditedCall: 2,
  write: 2,
  proposal: 4,
  execution: 5,
  firstCallOfSandbox: 33,
  session: 2,
  browserSession: 4,
});
