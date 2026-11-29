# 0005. Opaque cursors for pagination

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate E; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **Opaque cursors for pagination**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

Every list operation returns `items` plus an optional opaque `cursor`; passing the
  cursor returns the next page. Cursor contents are never exposed and not guaranteed stable.

## Alternatives considered

(a) page number + page size (GitHub's style — breaks when the
  underlying collection shifts, and does not exist on GitLab's keyset pagination);
  (b) offset/limit (same instability, plus a cost that grows with the offset);
  (c) host-native pagination tokens leaked through (each client learns two pagination schemes and
  cannot be written generically); (d) loading all results and paginating locally (unbounded
  memory, and impossible for large repositories).

## Consequences

cursors are opaque, so a client cannot compute a page count, jump to an
  arbitrary page, or persist a position across sessions; in exchange, pagination is correct and
  uniform across hosts.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
