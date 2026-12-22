# git-remote-bridge

The workspace root changelog is maintained by hand for the product as a whole; per-package release
notes live in each package's own `CHANGELOG.md` and are written by `changeset version` from the
changesets that ship with the release. The root package is private, so Changesets does not touch
this file.

## 0.2.0

The eight-host Provider expansion — the v2 surface of
[docs/spec/host-expansion.md](docs/spec/host-expansion.md) — plus the `gh` compatibility facade
breadth from the S18 slice. Tagged `v0.2.0` as a GitHub release; **not** published to npm (see
`docs/release-notes/v0.2.0.md`).

### Breaking

`Issue.number` and `Comment.parent.number` are now `number | string`. Gitee's issue identifiers are
alphanumeric (`IL430Z`, case-sensitive, no `#`) and CNB may answer numeric-looking strings, so the
canonical model keeps the host-native identifier instead of coercing it. Issue selectors accept
`number | string`; numeric hosts (GitHub, GitLab, Gitea, Forgejo, Bitbucket) reject a non-numeric
string selector client-side with `ValidationError` before any HTTP call. Pull request numbers and PR
selectors stay numeric. Migration: code that compares, sorts or formats `Issue.number` must handle
both types.

### Added

- **Six new adapters** — Gitea, Forgejo, Bitbucket Cloud, Gitee, GitCode and CNB join GitHub and
  GitLab, each with its own transport profile, pagination strategy, canonical mapping and capability
  matrix. `Provider` is unchanged as a surface: every host answers the same canonical model, and the
  capability matrix is what tells you which calls a host can actually serve.
- **55-capability matrix** across eight hosts, with per-cell notes. Gaps are explicit rather than
  discovered at runtime: Bitbucket Cloud has no issue tracker (`issues.*` is `unsupported` for the
  same reason `CHANGE-3401` removed it) and no label API, so those calls error before HTTP instead of
  pretending.
- **`gh` facade breadth** (chapter 11, amendment 50) — `gh repo view` answers the full `--json` field
  set, `gh pr create` reaches `createPullRequest`, `gh issue list` runs the transcribed `IssueList`
  query, and `repos.readme` / `GET /repos/{owner}/{repo}/readme` forward the `ref` parameter.

### Verification status

This release is **fixture-verified, not live-verified**. Say it plainly, because it is the one thing
a reader cannot infer from a green CI badge:

- The six new hosts' fixtures are **transcribed** from documented wire shapes, not recorded from a
  live API. Every fixture carries a `provenance` record naming the source; `github` and `gitlab`
  fixtures predate that requirement and carry no `provenance` key, which the loader reads as
  `recorded`.
- **No host — including GitHub and GitLab — has been exercised against a live API in this
  repository.** The scheduled live-smoke workflow has not yet executed a single live test: no
  `GRB_*` credentials are configured, so every run skips cleanly.
- [docs/spec/host-expansion.md §9.2](docs/spec/host-expansion.md) lists the specific behaviors that
  remain unverified per host, and §9.3 the transport-level ones. That list is the tracking backlog
  for live verification, not a footnote.
- What _is_ verified: `npm run check` (lint, format, typecheck, build, 1731 tests, coverage
  thresholds, fixture lint) and the capability-aware contract suite, which asserts that no adapter
  calls a path its own matrix marks `unsupported`.

## 0.1.0

Superseded before it was ever published: no tag reached `origin` and no GitHub release was created,
because the local `v0.1.0` tag pointed one commit before its own release commit. `0.2.0` is the
first release. This entry is kept as the record of what the v1 surface was.

The v1 surface of [docs/spec/v1.md](docs/spec/v1.md) — GitHub and GitLab only.

- **`@git-remote-bridge/core`** — the canonical model (`Repo`, `PullRequest`, `Issue`, `Comment`,
  `Label`, …), the `Provider` surface with its capability matrix, and the GitHub and GitLab
  adapters with their mapping layer and `raw` escape hatch.
- **`@git-remote-bridge/sdk`** — the programmatic entry point over a configured Remote.
- **`@git-remote-bridge/cli`** — the `grb` command: `remote`, `repo`, `pr`, `issue`, `label`,
  `comment`, `config`, `capabilities`.
- **`@git-remote-bridge/server`** — the `/v1` HTTP API and the `gh` compatibility facade
  (GraphQL and REST shims) that runs `gh`'s command set against a GitHub- or GitLab-backed
  Remote.
- Tooling: the npm workspace, the TypeScript solution, the ESLint/Prettier toolchain, the CI
  pipeline, the recorded fixture corpus and the release workflow.
