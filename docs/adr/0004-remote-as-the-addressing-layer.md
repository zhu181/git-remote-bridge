# 0004. Remote as the addressing layer

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate D; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **Remote as the addressing layer**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

The user addresses a resource through a named `Remote` (host + credentials +
  account scope); the Provider is obtained from a Remote, and every operation takes a Remote plus
  a resource reference within it.

## Alternatives considered

(a) URL-first addressing ("pass the repo URL") — re-implements git
  remote semantics, ambiguity between fork and upstream, no place for credential scoping);
  (b) host-first addressing with credentials per call ("github + token + owner/repo" everywhere) —
  pushes credential plumbing into every client call; (c) a single global credential per host —
  cannot express two accounts on one host; (d) one Remote able to address several accounts —
  blurs "which identity am I acting as", which authentication and audit need to be unambiguous.

## Consequences

an indirection layer the user must configure before doing anything, and
  multi-account work needs multiple Remotes; in exchange, credentials never appear in client code
  and "which repo" has exactly one answer.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
