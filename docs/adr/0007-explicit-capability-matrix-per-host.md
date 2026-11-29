# 0007. Explicit Capability matrix per Host

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate G; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **Explicit Capability matrix per Host**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

Each Adapter declares its capabilities explicitly (e.g. label creation, issue
  transfer, PR merge, draft PRs, self-hosted instance support). Unsupported operations fail with a
  `capability unsupported` error before the request is sent; the matrix is queryable.

## Alternatives considered

(a) assume a uniform surface and let host 4xx errors surface at
  runtime (the client discovers host differences only by failing); (b) runtime feature detection by
  probing each call (extra requests, non-deterministic, still ambiguous); (c) an optional-chaining
  style where unsupported ops return null/undefined (erases the difference between "not
  supported" and "not found"); (d) expose host-native capability flags to clients (reintroduces
  host branching).

## Consequences

the matrix must be maintained as hosts change and may lag reality; in
  exchange, failures are deterministic, checkable before the call, and documentable.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
