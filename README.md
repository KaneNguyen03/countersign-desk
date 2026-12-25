# Countersign Desk

A helpdesk ticket-triage agent for a fictional online tea shop. It will work through a custom Model Context Protocol (MCP) server with role-based permissions, and stop for a person's approval before any risky action. It will run on Cloudflare's free tier with Workers AI only, play recorded runs by default, and publish its traces and an evaluation scorecard.

## Status

Nothing is built yet. This repository holds the scaffold: six placeholder npm workspaces, strict TypeScript, linting with a no-comments rule, formatting, tests and CI. There is no agent, no MCP tool, no data and no deployment. The build plan is [docs/plan.md](docs/plan.md); its section 7 lists the entries in order.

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
