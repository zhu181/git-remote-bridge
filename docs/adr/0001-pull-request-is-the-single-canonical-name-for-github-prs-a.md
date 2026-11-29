# 0001. Pull Request is the single canonical name for GitHub PRs and GitLab MRs

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate A; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **Pull Request is the single canonical name for GitHub PRs and GitLab MRs**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

The canonical resource, Provider operations, CLI nouns, HTTP routes, and SDK types
  use "Pull Request" / `PullRequest` / `pull-request` for both hosts. Host wording survives only in
  `raw` and in host-qualified prose.

## Alternatives considered

(a) "Merge Request" as canonical (privileges GitLab, misreads GitHub);
  (b) two distinct canonical types, `PullRequest` and `MergeRequest`, unified by a union or an
  `isMergeRequest` flag (doubles the model and every client branch); (c) a neutral third name such
  as "Change" or "Review Request" (diverges from both hosts and from every user tool vocabulary);
  (d) keeping host-native types and normalizing at the surface layer (pushes divergence inward).

## Consequences

one canonical name loses the immediate local vocabulary of one host, and
  users must learn one word for both; in exchange, clients, docs, and code have a single name and
  the abstraction is genuinely host-neutral.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
