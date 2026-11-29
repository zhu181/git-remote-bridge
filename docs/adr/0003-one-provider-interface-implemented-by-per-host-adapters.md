# 0003. One Provider interface implemented by per-host Adapters

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate C; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **One Provider interface implemented by per-host Adapters**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

The core exposes a single `Provider` interface. Each Host is implemented by an
  `Adapter` that owns all host-specific request/response translation and pagination mechanics.

## Alternatives considered

(a) per-host clients exposed directly to surfaces (no shared surface —
  the abstraction is not real); (b) a base class with host subclasses and shared mutable state
  (leaks host assumptions into shared code); (c) an adapter-per-capability rather than
  per-host (capabilities do not line up 1:1 with hosts); (d) a generic "REST plumbing" layer with
  host-specific declarative mapping (pushes real complexity into a mapping DSL).

## Consequences

a single interface must express hosts that differ in capability, so the
  interface grows and a `Capability` matrix becomes necessary; in exchange, clients are written
  once and new hosts are additive.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
