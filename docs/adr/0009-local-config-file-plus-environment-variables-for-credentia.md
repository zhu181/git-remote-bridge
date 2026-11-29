# 0009. Local config file plus environment variables for credentials; no OAuth flow in v1

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: project maintainers
- **Source**: `docs/spec/sections/01-vocabulary-and-adrs.md` — ADR candidate I; see also `docs/spec/v1.md`

## Context

The v1 specification of git-remote-bridge needed one settled answer to: **Local config file plus environment variables for credentials; no OAuth flow in v1**. Several plausible alternatives existed, and the choice constrains the canonical model, the Provider interface, the addressing layer, and every surface (SDK, CLI, HTTP server).

## Decision

A per-User config file stores Remotes and references to tokens; tokens may be
  supplied by environment variable (e.g. `GIT_REMOTE_BRIDGE_GITHUB_TOKEN`) so CI can inject
  secrets. The bridge never performs an interactive login.

## Alternatives considered

(a) OAuth device/app flow with token refresh (significant v1 scope,
  refresh-token storage and expiry handling); (b) OS keychain integration (platform-specific,
  out of scope for v1); (c) credentials in a single global config with no per-Remote scoping
  (cannot express two accounts on one host); (d) reading credentials only from the environment
  (no persistent, discoverable configuration of Remotes).

## Consequences

token-based auth has no built-in expiry refresh and no multi-user
  delegation, and users must manage tokens by hand; in exchange, authentication is transparent,
  scriptable, and CI-ready with no browser interaction.

## Notes

Accepted during the v1 specification wayfinder (GitHub issue #1). This decision is binding for
the canonical model, the Provider interface, the addressing layer, and every surface.
