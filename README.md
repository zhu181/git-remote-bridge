# git-remote-bridge

A bridge between git hosting services: one local client — SDK, CLI, or HTTP API — manages
repositories, pull requests, and issues across **GitHub**, **GitLab**, **Gitea**, **Forgejo**,
**Bitbucket Cloud**, **Gitee**, **GitCode** and **CNB** through a single normalized interface.

> **Status: v2 host expansion implemented.** The canonical model, all eight adapters, the SDK, the
> `grb` CLI and the `/v1` HTTP server are in place, with a fixture corpus and a CI pipeline behind
> them. The base specification is [docs/spec/v1.md](docs/spec/v1.md); the host-expansion rules,
> capability matrix and per-host contract are in
> [docs/spec/host-expansion.md](docs/spec/host-expansion.md).

## What it is

- **Provider** — one host-neutral surface over repositories, pull requests, and issues.
- **Adapter** — one host's implementation of that surface (GitHub, GitLab, Gitea, Forgejo,
  Bitbucket Cloud, Gitee, GitCode, CNB).
- **Remote** — a named local binding of a host, its credentials, and an account scope; the unit you
  address resources through.
- **Canonical model** — host-neutral resource shapes (`Repo`, `PullRequest`, `Issue`, `Comment`,
  `Label`) with an optional `raw` escape hatch for host-specific fields.
- **Capability** — a host-asymmetric operation or field (for example `issues.dueDate`, which only
  GitLab supports), reported instead of guessed.

Explicitly **out of scope**: cross-host mirroring or sync, local git transport
(clone/fetch/push), and webhook ingestion.

## Requirements

- Node ^22.18 / ^24.11 (developed on 22), npm ≥ 10 — the toolchain (`vite-plus`) refuses older runtimes.

## Configure a remote

Everything is driven by one config file, discovered in this order: `--config <path>`,
`$GRB_CONFIG`, `$XDG_CONFIG_HOME/git-remote-bridge/config.json`,
`~/.config/git-remote-bridge/config.json`, `~/.git-remote-bridge.json`.

```json
{
  "version": 1,
  "defaultRemote": "gh-main",
  "remotes": {
    "gh-main": {
      "host": "github",
      "account": "zhu181",
      "tokenEnv": "GITHUB_TOKEN",
      "tokenKind": "pat"
    },
    "gl-main": {
      "host": "gitlab",
      "account": "acme",
      "tokenEnv": "GITLAB_TOKEN",
      "tokenKind": "pat"
    }
  }
}
```

Supported `host` values are `github`, `gitlab`, `gitea`, `forgejo`, `bitbucket`, `gitee`,
`gitcode` and `cnb`; each has host-specific defaults and overridable coordinates. A credential is
resolved `tokenEnv` → `$GRB_TOKEN` → host defaults (`GITHUB_TOKEN`/`GH_TOKEN`,
`GITLAB_TOKEN`/`GL_TOKEN`, `GITEA_TOKEN`, `FORGEJO_TOKEN`, `BITBUCKET_TOKEN`, `GITEE_TOKEN`,
`GITCODE_TOKEN`, `CNB_TOKEN`) → `tokenFile` → inline `token`. A missing credential is an error,
never an anonymous call.

## CLI

```bash
npm install -g @git-remote-bridge/cli

grb remote list
grb capabilities --remote gh-main
grb repo view octo-org/demo-project
grb pull-request list octo-org/demo-project --state open --limit 10
grb issue view octo-org/demo-project 42 --json
grb comment create octo-org/demo-project --issue 42 --body "Looks good"
```

`--json` prints the canonical model verbatim, so the CLI output and the SDK return value are the
same shape. Exit codes are stable: `0` ok, `1` unexpected, `2` invalid input, `64` usage, `69`
config/credential, `70` upstream, `75` rate limit, `77` auth, `78` unsupported capability, `124`
timeout, `130` interrupted.

## SDK

```ts
import { createBridge, loadConfig, resolveRemote } from '@git-remote-bridge/sdk';

const config = await loadConfig();
const bridge = createBridge({ config, remote: resolveRemote(config, { remote: 'gh-main' }) });

const page = await bridge.pullRequests.list('octo-org/demo-project', { state: 'open', limit: 10 });
for (const pr of page.items) console.log(pr.number, pr.title);
```

Every error extends `BridgeError` with a stable `code`, a `retryable` flag and an exit code, so one
handler covers both hosts.

## HTTP API

```bash
npx @git-remote-bridge/server        # http://127.0.0.1:8787
curl -H 'X-GitRemote-Remote: gh-main' http://127.0.0.1:8787/v1/repos/octo-org/demo-project
```

Routes under `/v1` mirror the Provider surface. The remote is chosen by the `remote` query
parameter, then `X-GitRemote-Remote`, then `GRB_REMOTE`. The server binds to loopback by default;
`GRB_SERVER_HOST`, `GRB_SERVER_PORT` and `GRB_SERVER_REMOTES` (an allow-list) change that.
Destructive operations also require `X-GitRemote-Allow-Destructive: true`.

## Compatibility matrix

Versions move independently; a `0.x` package pins its internal dependency exactly.

<!-- compatibility-matrix:begin -->
| core | sdk | cli | server |
| --- | --- | --- | --- |
| `0.2.x` | `0.2.x` | `0.2.x` | `0.2.x` |
<!-- compatibility-matrix:end -->

The block above is regenerated at release time by `npm run release:verify -- --write`, which fails
the release when it drifts from the workspace versions.

## Layout

| Path | What it holds |
| --- | --- |
| `packages/core` | Canonical model, config, transport, provider surface, all eight adapters |
| `packages/sdk` | `createBridge` — the in-process surface most callers want |
| `packages/cli` | The `grb` binary |
| `packages/server` | The `/v1` HTTP server |
| `docs/spec/v1.md` | The assembled v1 specification, with the build-time amendments |
| `docs/spec/host-expansion.md` | The v2 host-expansion specification, capability matrix and per-host contract |
| `docs/adr/` | Accepted architecture decision records |
| `GLOSSARY.md` | The domain vocabulary (single source of truth) |
| `docs/research/` | Source-verified host API parity brief |
| `scripts/` | Fixture recording, sanitizing and linting; release verification |
| `.github/workflows/` | `ci`, `live-smoke`, `record-fixtures`, `release` |

## Working on it

```bash
npm ci
npm run check          # lint → format:check → typecheck → build → test → coverage → fixtures:lint
```

Tests run hermetically against recorded host exchanges — four layers (`unit`, `adapter`,
`contract`, `surface`) plus the fixture linter. Nothing in the default suite touches the network.

Recording or re-recording a fixture needs credentials and is always manual:

```bash
GRB_GITHUB_TOKEN=… npm run fixtures:record -- --host=github --scenario=repository.get
```

A scheduled `live-smoke` workflow replays the corpus against the real hosts when the required
per-host `GRB_<HOST>_TOKEN` and target variables are configured; it skips cleanly when they are not.

## Documentation

- [docs/spec/v1.md](docs/spec/v1.md) — the specification (read the amendments in §2.1 first)
- [docs/spec/host-expansion.md](docs/spec/host-expansion.md) — the v2 host-expansion specification
- [GLOSSARY.md](GLOSSARY.md) — the vocabulary the spec and the code share
- [docs/adr/](docs/adr/) — why the shape is what it is
- [docs/agents/](docs/agents/) — how the engineering skills consume this repo's docs

## License

MIT — see [LICENSE](LICENSE).
