import { configFrom, mcpHandler } from "./mcp.ts";
import type { SignIn } from "./sign-in.ts";

export { Quota } from "./quota-object.ts";
export { ClockedSandbox } from "./sandbox.fixture.ts";

const personIn = (sandbox: string): SignIn => ({
  kind: "test",
  choices: [
    {
      id: "lead",
      name: "Test lead, supervisor or admin",
      roles: ["supervisor", "admin"],
    },
  ],
  check: async (choice, role) =>
    choice === "lead" && (role === "supervisor" || role === "admin")
      ? { subject: "test-person-lead", role, sandbox }
      : null,
});

export default {
  fetch(request, env) {
    const sandbox = (env as { readonly PERSON_SANDBOX?: unknown })
      .PERSON_SANDBOX;
    return mcpHandler({
      ...configFrom(env),
      signIn: typeof sandbox === "string" ? personIn(sandbox) : null,
    })(request);
  },
} satisfies ExportedHandler<Env>;
