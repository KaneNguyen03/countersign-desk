# QA logs

Test logs, one per plan entry, and one per fix outside the entries. Each entry adds `entry-NN-<name>.md` with the commands it ran, their results, every new gate shown failing once on a planted fault, and anything not verified. Logs name no machine, private address or absolute local path.

- [entry-01-scaffold.md](entry-01-scaffold.md): plan entry 1, the scaffold and CI.
- [entry-02-design.md](entry-02-design.md): plan entry 2, the design brief, tokens, mock-ups and screenshots.
- [entry-03-seed.md](entry-03-seed.md): plan entry 3, the seeded world and its validators.
- [entry-04-store.md](entry-04-store.md): plan entry 4, the bundled seed and the sandbox overlay.
- [entry-05-security.md](entry-05-security.md): plan entry 5, the threat model and the role by tool table.
- [entry-06-read-tools.md](entry-06-read-tools.md): plan entry 6, the read tools over MCP and the conformance suite.
- [entry-07-caller.md](entry-07-caller.md): plan entry 7, who is calling and what they may do.
- [entry-08-writes.md](entry-08-writes.md): plan entry 8, the write tools, the audit log and the `quota` object.
- [entry-09-proposals.md](entry-09-proposals.md): plan entry 9, proposals and the rules that bind an approval to exactly what a person saw.
- [entry-10-approval-page.md](entry-10-approval-page.md): plan entry 10, the approval page where a person signs or refuses a proposal, and its session.
- [entry-11-elicitation.md](entry-11-elicitation.md): plan entry 11, the approval address over MCP: URL elicitation, the pending fallback, and an `accept` that is never an approval.
- [entry-12a-agent-sign-in.md](entry-12a-agent-sign-in.md): plan entry 12a, an agent's client signs in: the `auth` Worker, its consent page, the caps on what strangers can make it write, the verifier and the second address; and the notes left by the closing review of #12.
- [entry-12b-person-sign-in.md](entry-12b-person-sign-in.md): plan entry 12b, a person signs in on the approval page from the browser that signed the agent in, with a sealed cookie, a budget of their own, a daily limit on decisions, and the list that ends an agent's sign-in.
- [entry-13-faults-hostile-client.md](entry-13-faults-hostile-client.md): plan entry 13, faults of the evaluation made outside the server, a client that follows no rule played against both Workers, 200 of the official client's messages changed one field at a time, and the lint and bundle checks on calls that would leave a Worker; and the notes left by the closing review of #14.
- [entry-14-golden-set.md](entry-14-golden-set.md): plan entry 14, the golden set: sixty cases, twelve from tickets adapted from the ABCD corpus, the checker, the broken agents and the clauses each fails alone; the four failures the faults lacked; and what the review of #15 left.
- [no-comments-tracked-files.md](no-comments-tracked-files.md): a fix outside the entries: tracked files under paths ESLint ignores, RFC links narrowed, and the credit passage of `docs/data.md`.
