# 0011. Scope boundary: hosting APIs only, no git transport, no mirroring, no webhooks (v1)

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate K; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **Scope boundary: hosting APIs only, no git transport, no mirroring, no webhooks (v1)**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

v1 talks only to hosting APIs. Local git transport (clone/fetch/push), cross-host
  mirroring or sync, and webhook/event ingestion are out of scope and get no partial API surface.

## Alternatives considered

(a) adding clone/fetch/push because users ask for it (git transport
  is a different, large domain — credential helpers, protocol versions, packfile handling — and
  would double the project); (b) mirroring a repository to another host (requires conflict
  semantics, and hosts disagree on issue/PR identity — no coherent v1 semantics);
  (c) ingesting webhooks for near-real-time updates (needs a public endpoint, secret rotation, and
  event normalization per host, for a use case a poll loop serves); (d) an experimental
  "pre-release" version of these features (adds a permanent compatibility burden).

## Consequences

users who want clone/push or cross-host sync must use their existing git
  and CI tooling alongside the bridge; in exchange, v1's semantics stay small, complete, and
  uniform across hosts.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
