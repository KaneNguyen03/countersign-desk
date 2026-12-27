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

export interface SignIn {
  readonly choices: readonly SignInChoice[];
  readonly check: (
    choice: string,
    role: string,
  ) => Promise<SignedInPerson | null>;
}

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

export const testSignIn: SignIn = deepFrozen({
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
