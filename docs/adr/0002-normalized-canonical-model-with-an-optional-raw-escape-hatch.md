# 0002. Normalized canonical model with an optional `raw` escape hatch

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Spec**: `docs/spec/sections/01-vocabulary-and-adrs.md` (candidate B), `docs/spec/v1.md`

## Context

Every resource crossing the Provider is a canonical shape with stable field names
  and host-neutral `State` values.

Each canonical resource may carry `raw`, the untouched host
  payload.

## Decision

Every resource crossing the Provider is a canonical shape with stable field names
  and host-neutral `State` values. Each canonical resource may carry `raw`, the untouched host
  payload.

## Alternatives considered

(a) host-native passthrough types only (no canonical model — every
  client branches on host); (b) canonical model with no `raw` (forces the model to grow host-only
  fields, or loses data outright); (c) host-native types plus a parallel canonical type
  (two sources of truth, ambiguous which one a surface returns); (d) a fixed, deliberately lossy
  subset with no escape hatch (data loss the user cannot work around).

## Consequences

`raw` is a permanent, if narrow, leak of host shape into the canonical
  world, and consumers must resist reading it for portable logic; in exchange, no request the
  bridge can make is permanently impossible.

## Notes

Accepted as part of the v1 specification wayfinder (issue #1). The decision above is binding for
the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI,
HTTP server).
