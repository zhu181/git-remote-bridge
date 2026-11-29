# 0010. Optional HTTP server wraps the same core in-process

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate J; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **Optional HTTP server wraps the same core in-process**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

`packages/server` is an optional HTTP surface that resolves a Remote from the
  request, calls the core in-process, and maps canonical models and typed errors to JSON and
  status codes. It holds no domain logic of its own.

## Alternatives considered

(a) a separate backend service with its own domain layer (two
  implementations of the semantics, guaranteed drift); (b) proxying the host APIs directly
  (no canonical model, no uniform errors, no cursor semantics); (c) making the HTTP server
  mandatory in v1 (forces deployment choices on CLI/SDK-only users); (d) a GraphQL/RPC surface
  first (richer query model, but a second design to specify and version alongside REST).

## Consequences

an HTTP surface adds a deployment and a security perimeter, and REST
  forces pagination and error shapes to be flat; in exchange, remote clients get the same
  canonical guarantees as local ones, with no duplicated domain logic.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
