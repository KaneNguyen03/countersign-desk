# Connect an MCP client

Plan entry 12a. Countersign Desk serves two MCP addresses on its site, both over Streamable HTTP at MCP revision 2026-07-28. Nothing is deployed yet (entries 20 and 26), so `https://<site>` below stands for the site's own address. The Connect screen itself is entry 23's.

| Address                      | For                                                                                                                       | Sign-in                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `https://<site>/mcp`         | Reading the shared shop: the six read tools on the seed, for anybody                                                      | None. A tool that needs one answers 401 with the scopes to ask for                 |
| `https://<site>/sandbox/mcp` | Working in a sandbox of your own: the six read tools, the two write tools, the four proposal tools and `execute_proposal` | Always. Every request without a valid token gets 401, so a client signs in at once |

## Why two addresses

MCP's authorization flow starts when a server answers 401 to a request without a token. A client that can sign in handles that answer on its very first request. The read-only address cannot give it, since it serves readers without a token, and it lists only the tools a caller may call, so no listed tool ever answers with the challenge. The other way the plan named, a list by role that refuses by scope, would answer 403 `insufficient_scope` and rely on a step-up. The clients whose documentation was read on 27 December 2026 handle the 401 and not, or not documented, the step-up; none of their applications has been run against this server:

- The official TypeScript client, `@modelcontextprotocol/client` 2.6.0, starts a sign-in on a 401 and steps up on a 403 `insufficient_scope` by default (its `onInsufficientScope` is `"reauthorize"`). The tests run it with `versionNegotiation: { mode: "auto" }` from a first request to a credit that runs; its default mode, `legacy`, opens with a 2025-11-25 `initialize`, which this server refuses.
- Claude Code "marks a remote server as needing authentication when the server responds with `401 Unauthorized` or `403 Forbidden`", and the person signs in from `/mcp` or with `claude mcp login`; its documentation says nothing of a scope challenge ([its MCP page](https://code.claude.com/docs/en/mcp)).
- Codex signs in with `codex mcp login <name>` and "requests the scopes in the server's initial `WWW-Authenticate` challenge"; "An OAuth `403` response that reports insufficient scope doesn't trigger a helper refresh", and no step-up is described ([its MCP page](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)).
- VS Code says "A browser window opens for authorization on the first connection to the server" and nothing on 401, 403 or scopes ([its configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)).

So the sandbox address answers every request without a token with 401 and all four scopes, `desk:read desk:write desk:propose desk:execute`, and the read-only address stays open.

## Add the read-only address

Add `https://<site>/mcp` to the client as a Streamable HTTP server, with no authentication. For example, in Claude Code:

```sh
claude mcp add --transport http countersign-read https://<site>/mcp
```

## Add your own sandbox

Your client must speak MCP 2026-07-28: an older one can sign in and is then refused. No client application has been run against this server yet.

1. Add `https://<site>/sandbox/mcp` as a Streamable HTTP server. In Claude Code, `claude mcp add --transport http countersign https://<site>/sandbox/mcp`, then sign in from `/mcp` or with `claude mcp login countersign`. In Codex, sign in with `codex mcp login <name>` once the server is in its configuration.
2. The client opens the sign-in page of `https://auth.<site>` in your browser. It says who asks (the app's name, as its own claim, and for an app with a metadata document the host that publishes it), where the answer goes, in words when that is this computer, what the app asks for, and which role the agent gets.
3. Sign the agent in; it signs in as an agent unless you open "Sign it in under another role", which changes only the role the approval page and the audit log show for whoever asked. The client gets an access token for 8 hours and a refresh token that ends with your sandbox's sign-in, 24 hours after this browser first opened the page.
4. The agent proposes and gives you the address of the approval page. Open it in the same browser. It asks you to sign in: it says it is on `<site>`, that only a page on `<site>` can sign, and that no password is asked for. Continue, and `auth.<site>` recognises the browser that signed the agent in, asks which role you sign with, supervisor or admin, and brings you back signed in as the person of that browser, in its sandbox, for 30 minutes and never past its 24 hours. You and the agent are two names there that never equal each other, so you can approve what it proposed and nobody approves their own proposal. Another browser that opens the same address signs in to its own sandbox and is told the proposal is not there.
5. The agent runs what you approved.

If the browser has never opened an agent's sign-in page, or its 24 hours have ended, `auth.<site>` says so and signs nobody in; if no agent signed in from it has called a tool yet, the approval page says there is nothing to sign yet. The sign-in shows that you sign from the browser that signed the agent in, not that a human sits there: a program that plays its own browser plays both sides, in a sandbox of its own ([security.md](security.md#what-is-not-protected)).

Signing in again from the same browser within those 24 hours gives the same sandbox and the same agent identity, so a new sign-in opens no new share of anything. A browser whose 24 hours have less than 30 minutes left gets a new identity and a new sandbox, so that no token outlives its sandbox; the old sandbox, with its work and its open proposals, stays with the apps signed in to it. A sign-in page left open while another one renews the identity signs in to the new sandbox. Opening a sign-in page is enough to renew it, and another site can make the browser do that: the earlier sign-ins then leave the list below, cannot be ended there, and end by themselves within those 30 minutes.

## End a sign-in

`https://auth.<site>/sign-ins`, linked from the approval page once you are signed in there, lists every app signed in from this browser: the name it gives, marked as its own claim, when it was signed in, its role and what it may do, and until when. "End this sign-in" deletes its grant and its tokens, and answers with a page of its own that says so. A request checked where that was done fails at once; Cloudflare says KV, which keeps them, can take 60 seconds or more to show a deletion in its other locations, and the page says that too. The app keeps nothing else, and signs in again only through a new sign-in page. Each address may open the list 10 times a day and end 10 sign-ins a day; neither is spent by requests that bring no identity of this browser, nor an ending by posts to the token address.

To start with a new sandbox, clear the cookies of the sign-in host, `auth.<site>`.

An app that registers itself is forgotten after 2 days without use. If the sign-in page then says that this site does not know the app, and starting again shows the same page, remove the server from the app and add it again.

The site keeps no account, no name and no password: the browser holds a random identity in a cookie of the sign-in host, checked by its signature, and nothing else is asked. What is kept is a count of the day's steps under a scrambled form of the address, and in the sandbox, until it is deleted, the sessions and decisions under the names of this browser's agent and person.

## Run it on your machine

The tests run both Workers on local `workerd` through Wrangler's test harness (`auth/src/harness.ts`): `mcp-server` at `http://localhost:8787` and `auth` at `http://127.0.0.1:8788`, its issuer, with a random identity secret made at start. A deploy sets these, and the committed configuration sets none of them, so it opens nothing:

| Worker       | Setting                 | Value                                                                                                              |
| ------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `mcp-server` | `SESSION_SECRET`        | a secret of at least 32 characters, set with `wrangler secret put`; without it the approval page offers no sign-in |
| `mcp-server` | `SITE_HOSTNAMES`        | the site's host                                                                                                    |
| `mcp-server` | `MCP_RESOURCE`          | `https://<site>/mcp`                                                                                               |
| `mcp-server` | `AUTHORIZATION_SERVERS` | `https://auth.<site>`                                                                                              |
| `auth`       | `AUTH_ISSUER`           | `https://auth.<site>`                                                                                              |
| `auth`       | `MCP_RESOURCE`          | the same `https://<site>/mcp`                                                                                      |
| `auth`       | `IDENTITY_SECRET`       | a secret of at least 32 characters, set with `wrangler secret put`                                                 |
| `auth`       | `OAUTH_KV`              | a KV namespace                                                                                                     |

A test (`mcp-server/src/auth.test.ts`) holds that the settings of `wrangler.jsonc` among these, `SITE_HOSTNAMES`, `MCP_RESOURCE`, `AUTHORIZATION_SERVERS` and `AUTH_ISSUER`, are set together, over https, and that the two `MCP_RESOURCE` values agree. The two secrets and the KV namespace are set apart from `wrangler.jsonc`, and no test holds them: without a secret the Worker that needs it opens nothing, as its own tests hold. Cookies do not keep to a port: when both Workers run on `localhost` or `127.0.0.1`, any program on this computer that the browser opens on another port of the same host receives the session and identity cookies and can sign with them, so the approval rule is not protected there.

No setting turns on a fault: the evaluation makes its faults outside both Workers ([mcp.md](mcp.md#faults-of-the-evaluation)), and a test sets fault-like settings on both and finds every answer and every write as it would be without them (`auth/src/hostile.test.ts`). A binding added to either `wrangler.jsonc` fails `mcp-server/src/bundle.test.ts` until the test's list names it.
