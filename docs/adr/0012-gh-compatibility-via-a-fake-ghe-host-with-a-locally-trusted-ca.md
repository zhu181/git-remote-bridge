# 0012. gh compatibility via a fake-GHE host with a locally trusted CA

- **Status**: Accepted
- **Date**: 2026-12-10
- **Deciders**: project maintainer (design session, grill-with-docs)
- **Source**: phase-A design session on the gh compatibility facade; see `docs/spec/v1.md` chapter 11

## Context

Phase A makes a named set of real `gh` commands work against the local bridge. `gh` cannot be
pointed at an arbitrary URL: `go-gh` derives the API endpoint from the hostname alone
(`https://api.<host>/`, `<host>/api/v3/` for enterprise-style hosts, or the special case
`http://api.localhost/` for hostname `localhost`), swapping only the host — never the scheme, port,
or path. The facade therefore has to live behind a hostname `gh` is willing to derive, and `gh`
talks HTTPS to every host except the `localhost` special case.

## Decision

The server presents itself as a **fake GitHub Enterprise host** under the reserved `.grb.test`
suffix (for example `gh-main.grb.test`, one hostname per configured Remote, with the `Host` header
selecting the Remote). `grb compat setup` provisions a local CA and per-host certificates in the
config directory, prints the per-OS trust command, and verifies the chain. Users point `gh` at it
with a `hosts.yml` entry, so switching between the real GitHub and the bridge is a host switch in
`gh` itself — no config edits, no environment juggling.

The `api.localhost` special case (plain HTTP, no TLS) was considered and rejected: it avoids the CA
but binds the server to port 80 and only ever supports one Remote, defeating the
hostname-selects-Remote design and making backend switching less seamless, not more.

## Consequences

- The user trusts one local CA; `grb compat setup` must be idempotent and must never ship a CA in
  the repository or a release artifact.
- Port 443 on loopback is occupied by the facade while it runs.
- `.grb.test` is a reserved suffix (RFC 6761-style `.test` TLD), so the fake hosts can never
  collide with a real GitHub Enterprise instance reachable by the user.
- This is presentation-layer only: the facade speaks GitHub-flavoured REST/GraphQL over the same
  core `Provider` surface as `/v1`, and ADR-0011's scope boundary (no git transport) is unchanged —
  `gh repo clone` and `gh pr checkout` still cannot work and answer with a host-style error.
