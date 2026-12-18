# git-remote-bridge

The workspace root changelog is maintained by [Changesets](https://github.com/changesets/changesets);
per-package release notes live in each package's own `CHANGELOG.md`. Until the first Changesets
run there are no per-package files, so this entry is the release note.

## 0.1.0

The v1 surface of [docs/spec/v1.md](docs/spec/v1.md) — tagged `v0.1.0` as a GitHub release, not
yet published to npm (see `docs/release-notes/v0.1.0.md`).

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
