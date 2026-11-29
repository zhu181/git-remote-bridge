# 0006. Normalized typed error hierarchy

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate F; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **Normalized typed error hierarchy**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

The core raises a fixed set of typed errors (authentication failed, not found,
  forbidden, conflict, rate limited, host unavailable, capability unsupported, invalid request,
  internal), each with a stable code; hosts' native errors are mapped into them, with the original
  retained in `raw`/context. Surfaces map errors to exit codes and HTTP statuses.

## Alternatives considered

(a) propagate host-native errors (clients must know both hosts' error
  shapes); (b) string error codes with no types (no exhaustiveness checking, drift);
  (c) a single generic `BridgeError` with a message (loses the distinction between retryable and
  fatal, and between "not found" and "forbidden"); (d) Result-style returns instead of throwing
  (doubles every signature and complicates adapters).

## Consequences

a closed error set cannot perfectly describe host-specific failures, so
  some information must survive only in context/raw; in exchange, clients handle failure modes
  generically and surfaces map them mechanically.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
