# 0008. npm workspace monorepo with separately versioned packages

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate H; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **npm workspace monorepo with separately versioned packages**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

`packages/core`, `packages/sdk`, `packages/cli`, `packages/server` are separate
  npm packages in one workspace, versioned and published independently; core carries no runtime
  dependency on the others.

## Alternatives considered

(a) single package with all surfaces (release granularity lost;
  server/CLI dependencies forced on SDK users); (b) separate repositories per package (monorepo
  atomicity and cross-package changes lost); (c) one published package plus unpublished internal
  packages (SDK consumers could not install the SDK alone).

## Consequences

independent publishing means version-skew between packages and a
  compatibility matrix to maintain; in exchange, each surface can be installed and upgraded on its
  own, and the core can be consumed by surfaces not in this repo.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
