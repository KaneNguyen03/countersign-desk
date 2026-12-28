import { deepFrozen } from "@countersign-desk/core";
import type { SigningRole } from "./store.ts";

export interface SignInChoice {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly SigningRole[];
}

export interface SignedInPerson {
  readonly subject: string;
  readonly role: SigningRole;
  readonly sandbox: string;
}

export interface TestSignIn {
  readonly kind: "test";
  readonly choices: readonly SignInChoice[];
  readonly check: (
    choice: string,
    role: string,
  ) => Promise<SignedInPerson | null>;
}

export interface PersonOfBrowser {
  readonly person: string;
  readonly sandbox: string;
  readonly endsAt: number;
  readonly nonce: string;
  readonly expiresAt: number;
  readonly thisBrowser: boolean;
}

export interface BrowserSignIn {
  readonly kind: "browser";
  readonly authOrigin: string;
  readonly redeem: (
    code: string,
    verifier: string,
  ) => Promise<PersonOfBrowser | null>;
}

export type SignIn = TestSignIn | BrowserSignIn;

interface TestPerson extends SignInChoice {
  readonly subject: string;
  readonly sandbox: string;
}

export const testPeople: readonly TestPerson[] = deepFrozen([
  {
    id: "supervisor",
    name: "Test supervisor",
    roles: ["supervisor"],
    subject: "test-person-supervisor",
    sandbox: "sandbox-agent",
  },
  {
    id: "lead",
    name: "Test lead, supervisor or admin",
    roles: ["supervisor", "admin"],
    subject: "test-person-lead",
    sandbox: "sandbox-agent",
  },
  {
    id: "agent-owner",
    name: "Test agent's own subject",
    roles: ["supervisor"],
    subject: "test-agent",
    sandbox: "sandbox-agent",
  },
  {
    id: "other-sandbox",
    name: "Test supervisor of another sandbox",
    roles: ["supervisor"],
    subject: "test-person-other",
    sandbox: "sandbox-other-agent",
  },
]);

export const testSignIn: TestSignIn = deepFrozen({
  kind: "test",
  choices: testPeople.map(({ id, name, roles }) => ({ id, name, roles })),
  check: async (choice: string, role: string) => {
    const person = testPeople.find((entry) => entry.id === choice);
    return person === undefined ||
      !(person.roles as readonly string[]).includes(role)
      ? null
      : {
          subject: person.subject,
          role: role as SigningRole,
          sandbox: person.sandbox,
        };
  },
});

const personShape = /^person-[A-Za-z0-9_-]{43}$/;
const sandboxShape = /^sandbox-[A-Za-z0-9_-]{43}$/;
const nonceShape = /^[A-Za-z0-9_-]{22}$/;

export const personOfBrowser = (value: unknown): PersonOfBrowser | null => {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { person, sandbox, endsAt, nonce, expiresAt, thisBrowser } =
    value as Record<string, unknown>;
  return typeof person === "string" &&
    personShape.test(person) &&
    typeof sandbox === "string" &&
    sandboxShape.test(sandbox) &&
    typeof endsAt === "number" &&
    Number.isSafeInteger(endsAt) &&
    typeof nonce === "string" &&
    nonceShape.test(nonce) &&
    typeof expiresAt === "number" &&
    Number.isSafeInteger(expiresAt) &&
    typeof thisBrowser === "boolean"
    ? { person, sandbox, endsAt, nonce, expiresAt, thisBrowser }
    : null;
};
