# Countersign Desk

A helpdesk ticket-triage agent for a fictional online tea shop. It will work through a custom Model Context Protocol (MCP) server with role-based permissions, and stop for a person's approval before any risky action. It will run on Cloudflare's free tier with Workers AI only, play recorded runs by default, and publish its traces and an evaluation scorecard.

## Status

Early. This repository holds the scaffold (six npm workspaces, strict TypeScript, linting with a no-comments rule, formatting, tests and CI) and the seeded world of the fictional shop, described in [docs/data.md](docs/data.md). The MCP server serves six read tools, to anonymous callers and to callers with a verified token, and two write tools, four proposal tools and `execute_proposal` to signed-in callers in their own sandbox, where a proposal runs only after a person other than its proposer approved exactly what is stored, on the server's approval page, once and within the hour; it checks the role by tool table on every call, records each signed-in call it takes up in the sandbox's audit log, and counts every request against daily caps; [docs/mcp.md](docs/mcp.md) describes it. A demo authorization server, the `auth` Worker, signs an agent's client in from a browser and signs that browser's person in on the approval page, where the person's sign-in shows the browser, not that a human sits there ([docs/security.md](docs/security.md#what-is-not-protected)); [docs/connect.md](docs/connect.md) describes it. There is no agent and no deployment yet. The build plan is [docs/plan.md](docs/plan.md); its section 7 lists the entries in order.

## Run the checks

Needs Node 26 and npm. From the repository root:

```sh
npm ci
npm run lint
npm run typecheck
npm test
```

[AGENTS.md](AGENTS.md) describes the layout, the commands and the rules every change follows. [docs/README.md](docs/README.md) indexes the documents.

## Licence

MIT; see [LICENSE](LICENSE).
