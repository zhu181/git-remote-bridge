# git-remote-bridge

A bridge between git hosting services: one local client — SDK, CLI, or HTTP API — manages
repositories, pull requests, and issues across **GitHub** and **GitLab** through a single
normalized interface.

> **Status: specification in progress.** v1 is being designed and written as an implementation-ready
> spec (see [docs/spec/](docs/spec/)). No implementation code exists yet.

## What it is

- **Provider** — one host-neutral surface over repositories, pull requests, and issues.
- **Adapter** — one host's implementation of that surface (GitHub, GitLab).
- **Remote** — a named local binding of a host, its credentials, and an account scope; the unit you
  address resources through.
- **Canonical model** — host-neutral resource shapes (`Repo`, `PullRequest`, `Issue`, `Comment`,
  `Label`) with an optional `raw` escape hatch for host-specific fields.
- **Surfaces** — the core library used in-process, a CLI (`grb`), and an optional HTTP server
  (`/v1`), all over the same core.

Explicitly **out of scope for v1**: cross-host mirroring or sync, local git transport
(clone/fetch/push), and webhook ingestion.

## Layout

| Path | What it holds |
| --- | --- |
| `docs/spec/v1.md` | The assembled v1 specification |
| `docs/spec/sections/` | The section files it is assembled from |
| `docs/adr/` | Accepted architecture decision records |
| `GLOSSARY.md` | The domain vocabulary (single source of truth) |
| `docs/research/` | Source-verified host API parity brief |
| `docs/agents/` | How the engineering skills consume this repo's docs |

## Planning tracker

The v1 spec is being produced through the wayfinder map in issue
[#1](https://github.com/zhu181/git-remote-bridge/issues/1); each section has its own ticket.
