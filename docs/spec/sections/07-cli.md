# 07 — CLI surface: the `grb` command tree, flags, output contract, exit codes

Status: proposed (resolves issue #9)
Scope: `packages/cli` — the command-line surface of the bridge. The CLI is a **thin argument
parser over `packages/core`**: it resolves a Remote, obtains a Provider, calls the Provider
in-process, and renders the canonical model. It contains **no** domain logic, no host-specific
logic, and no second copy of the canonical model.

Related tickets: #10 (error taxonomy and exit codes — `09-errors.md` owns them), #6 (Provider
interface and capability discovery — `04-provider-interface.md` owns it).

Vocabulary is fixed by `01-vocabulary-and-adrs.md`; the canonical model by
`02-canonical-model.md`; Remote resolution, the config file, and the `grb` global flags by
`03-remote-addressing.md`; the Provider surface and capability model by
`04-provider-interface.md`; auth headers, retries, rate limits, and redaction by
`05-transport.md`; the error classes, exit codes, and error rendering by `09-errors.md`.

**Where this section owns something:** the command tree, the flag spellings, the selector
grammar, the output contract for successful results, and the discovery surface. **Where it does
not:** the error taxonomy and exit codes (owned by `09-errors.md`), the canonical types (owned by
`02`), and the Provider operations and capability ids (owned by `04`).

---

## 1. Overview and invariants

The binary is named **`grb`** (`03-remote-addressing.md` §10 A8).

```
grb [global flags] <group> <command> [arguments] [flags]
```

Invariants:

1. **I1 — One command per Provider operation.** Every operation of the Provider interface
   (`04-provider-interface.md` §4) has exactly one CLI command; the CLI adds no capability the
   Provider lacks.
2. **I2 — The CLI is a view, not a model.** In `--json` mode the CLI emits the canonical model
   **verbatim** (§4.2). It never renames a field, never adds CLI-only fields inside a resource,
   and never drops a canonical field.
3. **I3 — Data on stdout, diagnostics on stderr.** Every command writes its *result* to stdout
   and every message, warning, log line, and error to stderr. `--json` guarantees stdout
   contains **only** JSON.
4. **I4 — No side effect without an explicit mutating verb.** `list`/`view`/`capabilities`/
   `check` are read-only; `create`/`update`/`close`/`reopen`/`merge`/`archive`/`unarchive`/
   `delete`/`transfer`/`lock`/`reviewers`/`add`/`remove`/`set-default` mutate.
5. **I5 — Secrets never reach stdout or stderr** (§7).
6. **I6 — Global flags are global.** Every global flag in §2 is accepted by every command,
   before or after the subcommand, and is never redefined by a subcommand.
7. **I7 — The CLI never selects a host by guessing.** Remote selection follows
   `03-remote-addressing.md` §8.1 exactly.
8. **I8 — Human output is a rendering of the same data as `--json`.** A table column is always
   a projection of a canonical field; no value is computed from host data the JSON does not
   carry.
9. **I9 — Destructive operations are explicit.** `repo delete`, `comment delete`, `label delete`,
   and `pull-request merge` are gated on `allowDestructive` (`04` §4, W13). The CLI never sets
   it implicitly: the user must pass `--yes` (§3.4 D1).

---

## 2. Global flags

Global flags are declared on the root command and are accepted **both before and after the
subcommand** (`grb --json repo list` and `grb repo list --json` are identical).

| Flag | Env equivalent | Type | Default | Meaning |
|---|---|---|---|---|
| `-r, --remote <name>` | `GRB_REMOTE` | string | none | Name of a configured Remote. Mutually exclusive with `--host`. |
| `--host <host>` | `GRB_HOST` | `github` \| `gitlab` | none | Host filter used to select among configured Remotes. Mutually exclusive with `--remote`. |
| `--account <account>` | `GRB_ACCOUNT` | string | none | Account filter used together with `--host`. |
| `--config <path>` | `GRB_CONFIG` | path | discovery order (`03` §2.1) | Config file path. |
| `--token <token>` | `GRB_TOKEN` | string | none | Literal credential override. Discouraged (lands in shell history); wins over every other credential source. |
| `--token-env <name>` | — | string | none | Read the credential from this environment variable. |
| `--token-kind <kind>` | `GRB_TOKEN_KIND` | `pat` \| `fine-grained` \| `oauth` \| `job` \| `installation` | `pat` (with a warning) | Credential kind. |
| `--api-base-url <url>` | `GRB_API_BASE_URL` | URL | host default | Override the API base URL (self-hosted GitLab, GHE). |
| `--api-version <ver>` | `GRB_API_VERSION` | string | `v4` | Override the API path prefix version. |
| `--output <format>` | — | `table` \| `json` | `table` | Output format. `--json` is a shorthand for `--output json`. |
| `--json` | — | flag | off | Shorthand for `--output json`. Last one wins if both are given. |
| `--raw` | — | flag | off | Include the host-native payload in the `raw` escape hatch (`02` §I6). Sets `includeRaw: true` in `ProviderOptions` (`04` §4.6). |
| `--limit <n>` | `GRB_LIMIT` | integer ≥ 1 | `30` | Page size for list commands. The host clamps to its own maximum (GitHub 100, GitLab 20/100). |
| `--cursor <token>` | `GRB_CURSOR` | string | none | Resume a list at this opaque Cursor. Mutually exclusive with `--all`. |
| `--all` | — | flag | off | Fetch **every** page of a list and emit one combined result. Mutually exclusive with `--cursor`. |
| `--timeout <ms>` | `GRB_TIMEOUT_MS` | integer ≥ 1 | `30000` | Per-request timeout; maps to `ProviderOptions.timeoutMs` (`05` §10.1). |
| `-q, --quiet` | — | flag | off | Suppress warnings and progress messages. Errors are still printed. |
| `-v, --verbose` | — | repeatable | `0` | `0` = errors only; `1` = info (progress, warnings, retries); `2` = debug (per-request log, `05` §9.1). `--verbose` twice = `-vv`. |
| `--no-color` | `NO_COLOR` | flag | auto | Disable ANSI colour. Default is auto: colour on a TTY, off when stdout is not a TTY or `NO_COLOR` is set. |
| `--color <when>` | — | `auto` \| `always` \| `never` | `auto` | Explicit colour policy. |
| `-h, --help` | — | flag | — | Print usage for the command and exit `0`. |
| `-V, --version` | — | flag | — | Print the version and exit `0`. |

Rules:

- **R1 — Mutually exclusive pairs.** `--remote` / `--host`; `--cursor` / `--all`;
  `--output json` / `--json` is *not* exclusive (last wins). Violation → `ValidationError`
  (`invalid_input`, exit `2`), message naming both flags.
- **R2 — Flags after the subcommand.** Every global flag may appear anywhere on the command
  line; the last occurrence of a repeatable flag wins (`-vv` is two occurrences of `-v`).
- **R3 — Unknown flag or unknown command** → `ValidationError` (exit `2`), message
  `unknown option '--foo'` / `unknown command 'repos'`, followed by one line of the command's
  usage. The CLI does **not** offer "did you mean" suggestions in v1.
- **R4 — `--help` beats everything.** `grb repo list --help` prints usage and exits `0` without
  contacting the host, even if the config is invalid. Same for `grb --help`, `grb help <cmd>`.
- **R5 — `--version`** prints `grb <version>` (and the `core` package version on a second line
  when they differ) and exits `0`.
- **R6 — `--limit` applies to list commands only.** On a non-list command it is a
  `ValidationError`.
- **R7 — `--raw` applies to every command that returns a resource.** It is rejected on the
  `remote` and `config` commands (no host payload is involved) with a `ValidationError`.
- **R8 — Colour.** When colour is on, the table renderer emits ANSI SGR sequences; the JSON
  renderer never does.

---

## 3. Command tree

### 3.1 Complete tree

```
grb
├── help [<command>]                     print usage
├── version                              print version (also --version)
├── config
│   └── path                             print the resolved config file path
├── remote
│   ├── list                             list configured Remotes
│   ├── show <name>                      show one Remote (never its secret)
│   ├── add --name <n> --host <h> …      create/update a Remote entry
│   ├── remove <name>                    delete a Remote entry
│   ├── set-default <name>               set defaultRemote
│   ├── check <name>                     validate config + credential resolution, no API call
│   └── rate-limit <name>                show the Host's rate-limit state
├── capabilities                         show the Host capability matrix
├── repo
│   ├── list                             list repositories
│   ├── view <repo-ref>                  show one repository
│   ├── create                           create a repository
│   ├── update <repo-ref>                update repository metadata
│   ├── archive <repo-ref>               archive a repository
│   ├── unarchive <repo-ref>             unarchive a repository
│   └── delete <repo-ref>                delete a repository (destructive)
├── pull-request
│   ├── list <repo-ref>                  list pull requests of a repository
│   ├── view <repo-ref> <number>         show one pull request
│   ├── create <repo-ref>                create a pull request
│   ├── update <repo-ref> <number>       update a pull request
│   ├── close <repo-ref> <number>        close a pull request
│   ├── reopen <repo-ref> <number>       reopen a pull request
│   ├── merge <repo-ref> <number>        merge a pull request (destructive)
│   └── reviewers <repo-ref> <number>    request reviewers
├── issue
│   ├── list <repo-ref>                  list issues of a repository
│   ├── view <repo-ref> <number>         show one issue
│   ├── create <repo-ref>                create an issue
│   ├── update <repo-ref> <number>       update an issue
│   ├── close <repo-ref> <number>        close an issue
│   ├── reopen <repo-ref> <number>       reopen an issue
│   ├── lock <repo-ref> <number>         lock or unlock an issue
│   └── transfer <repo-ref> <number>     transfer an issue to another repository
├── comment
│   ├── list <repo-ref> <number>         list comments of an issue or pull request
│   ├── view <repo-ref> <comment-id>     show one comment
│   ├── create <repo-ref> <number>       create a comment
│   ├── update <repo-ref> <comment-id>   update a comment
│   └── delete <repo-ref> <comment-id>   delete a comment (destructive)
└── label
    ├── list <repo-ref>                  list the label set of a repository
    ├── view <repo-ref> <name>           show one label
    ├── create <repo-ref>                create a label
    ├── update <repo-ref> <name>         update a label
    └── delete <repo-ref> <name>         delete a label (destructive)
```

Notes on the tree:

- **No `grb alias` / `grb api` / `grb exec` / `grb watch`** in v1 (there is no raw-host escape
  hatch in the CLI; `raw` is per-resource and opt-in).
- **No `grb repo clone` / `grb git`** — local git transport is out of scope (ADR candidate K).
- **No `grb completion`** — shell completion is v1.1.
- **No `grb milestone`** — milestones are not first-class canonical resources in v1
  (`04` §12); they are addressed only through the `--milestone` selector of `issue update` /
  `pull-request update`.
- **No `grb review`** — diff-anchored review comments are not canonical `Comment`s
  (`04` §6, `comments.review`).

### 3.2 Resource selectors

A **repo-ref** is the addressing grammar of `03-remote-addressing.md` §4: `owner/repo`, bare
`repo` (owner := `remote.account`), or a URL form (`https://…`, `git@host:owner/repo.git`).
It is passed to the Provider as the plain `repo: string` of `04` §3.

A **resource selector** identifies one resource inside a repository. It has two spellings:

| Form | Meaning | Example |
|---|---|---|
| `<repo-ref> <number>` | two positional arguments | `grb issue view zhu181/git-remote-bridge 4` |
| `<uid>` | one positional argument, `owner/repo#<n>` (issue) or `owner/repo!<n>` (pull request) | `grb issue view 'zhu181/git-remote-bridge#4'` |

Rules:

- **S1 — `#` means issue, `!` means pull request.** This is the cross-host form fixed by
  `02-canonical-model.md` §3.2, and it is the only unambiguous way to name a pull request,
  because GitHub shares one number space between issues and pull requests while GitLab does not.
- **S2 — `--number <n>`** is accepted as an **alias** for the second positional argument, for
  scripts that prefer flags. Mutually exclusive with the positional form; both given →
  `ValidationError`. (`02` §3.2 anticipates a `--number` selector; this section fixes its exact
  spelling.)
- **S3 — Omitting the owner** in a repo-ref means `remote.account` (`03` §4.1). In the uid form
  the owner is always explicit.
- **S4 — A number is always the canonical `number`** of `02` §2.1 (GitHub's shared `number`,
  GitLab's per-project `iid`). The CLI never asks which space a number belongs to.
- **S5 — Comment parent kind.** The Provider's `ItemRef` is `{ kind: 'issue' | 'pull_request',
  number }` (`04` §3), so the CLI needs the kind. The uid form decides it (`#` → `issue`,
  `!` → `pull_request`); a bare `<number>` defaults to **issue**, and
  `--kind issue|pull-request` overrides that default explicitly.
- **S6 — Label selector.** A label is addressed by **name** (`LabelSelector`, `04` §3), not by
  number: `grb label view <repo-ref> bug`. Names are case-insensitive on GitHub and
  case-sensitive on GitLab; the CLI passes the name through unchanged and lets the adapter
  resolve it.

### 3.3 Command reference

Every command is annotated with the Provider operation it calls (`04` §4). Inputs are **written
in canonical terms and converted to the Provider's selector/input types by the CLI** — the CLI
never sends a canonical object where a selector is required (`04` W2).

#### `grb config path`

- **Arguments:** none. **Flags:** globals only.
- **Behaviour:** prints the path of the config file that *would* be loaded, following the
  discovery order of `03` §2.1. When no config file exists it prints the default path it
  *would* write to and exits `0`; it creates nothing.
- **Text output:** the path, one line.
- **JSON output:** `{ "configPath": "/home/u/.config/git-remote-bridge/config.json",
  "exists": true }`.

#### `grb remote list`

- **Arguments:** none. **Flags:** globals only.
- **Behaviour:** lists every configured Remote. Never contacts a host. Never prints a secret.
- **Text output:** table `NAME`, `HOST`, `ACCOUNT`, `CREDENTIAL`, where `CREDENTIAL` is the
  *source* string (`env:GITHUB_TOKEN`, `file:/path`, `inline`, `none`) and `ACCOUNT` is `-` when
  the Remote has no account. The default Remote is marked with `*` after its name.
- **JSON output:** exactly the shape fixed by `03-remote-addressing.md` §8.2:

```json
{
  "remotes": [
    { "name": "gh-main", "host": "github", "account": "zhu181", "credentialSource": "env:GITHUB_TOKEN" },
    { "name": "gl-main", "host": "gitlab", "account": "acme", "credentialSource": "env:GITLAB_TOKEN" }
  ],
  "defaultRemote": "gh-main"
}
```

#### `grb remote show <name>`

- **Arguments:** `<name>` — the Remote name (required).
- **Behaviour:** shows one Remote. **Never** prints the token value; prints the resolved
  credential *source* only. No host call.
- **Text output:** a key/value block:

```
name            gh-main
host            github
account         zhu181
credential      env:GITHUB_TOKEN
tokenKind       pat
apiBaseUrl      https://api.github.com
apiVersion      -
default         yes
```

- **JSON output:**

```json
{
  "remote": {
    "name": "gh-main",
    "host": "github",
    "account": "zhu181",
    "credentialSource": "env:GITHUB_TOKEN",
    "tokenKind": "pat",
    "apiBaseUrl": "https://api.github.com",
    "apiVersion": null,
    "default": true
  }
}
```

`credentialSource` is one of `"env:<VAR>"`, `"file:<path>"`, `"inline"`, `"none"`. The token value
is **never** a field of this object.

> **Divergence recorded.** `05-transport.md` §6.1 refers to `git-remote-bridge remotes show
> <remote>` as the command that prints the rate-limit state. This section keeps the name
> `grb remote show` (from `03`) and adds `grb remote rate-limit <name>` for the rate-limit
> state, so no competing `remotes` group is introduced.

#### `grb remote add --name <n> --host <h> [--account <a>] [--token-env <v>] [--token-file <p>] [--token <t>] [--token-kind <k>] [--api-base-url <u>] [--api-version <v>] [--default]`

- **Arguments:** none (all options are flags). **Required:** `--name`, `--host`.
- **Behaviour:** creates the Remote entry in the config file and writes it back (2-space indent,
  trailing newline, `03` §2.2). An existing Remote with the same name is **replaced** after a
  confirmation prompt; `--yes` skips the prompt (the default in a non-TTY). At most one of
  `--token-env` / `--token-file` / `--token` may be given (`03` R3 → `ConfigInvalidError`).
  `--default` sets `defaultRemote` to the new entry. The token value is written to the config
  file when `--token` is used and is never echoed.
- **Text output:** `added remote 'gh-main' (github, account zhu181)`.
- **JSON output:**
  `{ "added": { "name": "gh-main", "host": "github", "account": "zhu181", "credentialSource": "env:GITHUB_TOKEN" } }`

#### `grb remote remove <name>`

- **Arguments:** `<name>`. **Flags:** `--yes` (skip the confirmation prompt; the default in a
  non-TTY).
- **Behaviour:** deletes the Remote entry. If it was the `defaultRemote`, `defaultRemote` is
  removed from the config. A missing name → `RemoteNotFoundError`.
- **Text output:** `removed remote 'gl-main'`.
- **JSON output:** `{ "removed": { "name": "gl-main", "host": "gitlab", "account": "acme" } }`.

#### `grb remote set-default <name>`

- **Arguments:** `<name>`.
- **Behaviour:** sets `defaultRemote` in the config. A missing name → `RemoteNotFoundError`.
- **Text output:** `default remote is now 'gh-main'`.
- **JSON output:** `{ "defaultRemote": "gh-main" }`.

#### `grb remote check <name>`

- **Arguments:** `<name>` (required).
- **Behaviour:** validates the Remote **without any network call** (`03` §7 A7): the config entry
  is well-formed, the credential resolves (source found and non-empty), the credential's host
  matches the Remote's host, and the API base URL is acceptable.
- **Text output:**

```
name            gh-main
host            github
config          ok
credential      ok (env:GITHUB_TOKEN)
host match      ok
api base url    ok
```

- **JSON output:**

```json
{
  "remote": { "name": "gh-main", "host": "github", "account": "zhu181", "credentialSource": "env:GITHUB_TOKEN", "tokenKind": "pat" },
  "checks": [
    { "name": "config", "ok": true },
    { "name": "credential", "ok": true, "detail": "env:GITHUB_TOKEN" },
    { "name": "credentialHost", "ok": true },
    { "name": "apiBaseUrl", "ok": true }
  ]
}
```

#### `grb remote rate-limit <name>`

- **Arguments:** `<name>` (required).
- **Behaviour:** prints the `RateLimitState` of the Host bound to that Remote
  (`05` §6.1, `Provider.rateLimit()` of `04` §4). The Provider tracks the state from the
  requests it has made; the command itself makes **no** request, so a fresh CLI process reports
  the state observed during this process (usually `remaining: null`). To observe a fresh value,
  run a command with `-v` first, or use the `--json` output of the operation that hit the limit.
- **Text output:**

```
host            github
limit           5000
remaining       4987
used            13
resource        core
resetAt         2026-11-29T15:00:00.000Z
exhausted       false
observedAt      2026-11-29T14:55:00.000Z
```

- **JSON output:** the `RateLimitState` object verbatim (`05` §6.1):

```json
{
  "host": "github",
  "limit": 5000,
  "remaining": 4987,
  "used": 13,
  "resource": "core",
  "resetAt": 1767225600000,
  "exhausted": false,
  "observedAt": 1767225300000
}
```

`limit`, `remaining`, `used`, `resource`, `resetAt` are omitted when the host did not report
them (`undefined` in `RateLimitState`, not `null`).

#### `grb capabilities [--repo <repo-ref>]`

- **Arguments:** none. **Flags:** `--repo <repo-ref>` (optional), globals; `--raw` is rejected
  (no host payload is involved).
- **Behaviour:** prints the **capability matrix** of the selected Host
  (`Provider.capabilities()`, `04` §5.1). It is a **static, local, I/O-free** read — no network
  call. With `--repo`, the repository-scoped features are resolved too (one GET on the
  repository, cached per Provider, `04` §5.2) and appended.
- **Text output:** the table proposed by `04` §8.3, extended with the behaviour column:

```
HOST      CAPABILITY                 SUPPORT     BEHAVIOUR
github    pullRequests.merge         supported   -
github    pullRequests.mergeRebase   supported   -
gitlab    pullRequests.mergeRebase   unsupported error
```

With `--repo`, a second table follows:

```
HOST      REPO                       FEATURE      AVAILABLE  REASON
github    zhu181/git-remote-bridge   issues       yes       -
github    zhu181/git-remote-bridge   pullRequests yes       -
```

- **JSON output:** the `ProviderCapabilities` object verbatim (`04` §4):

```json
{
  "host": "gitlab",
  "features": {
    "pullRequests.merge": { "support": "supported" },
    "pullRequests.mergeRebase": { "support": "unsupported", "whenUnsupported": "error" },
    "issues.closeReason": { "support": "partial", "whenUnsupported": "degrade", "unrepresentableFields": ["stateReason"], "note": "GitLab has no close reason" }
  }
}
```

With `--repo`, the `repository` object is added:

```json
{
  "host": "github",
  "features": { "…": "…" },
  "repository": {
    "host": "github",
    "repo": "zhu181/git-remote-bridge",
    "features": { "issues": true, "pullRequests": true, "labels": true, "milestones": true, "discussions": false, "wiki": true },
    "unavailable": [ { "feature": "discussions", "reason": "the repository has discussions disabled" } ]
  }
}
```

The capability ids are exactly the `CapabilityId` union of `04` §5 — `repos.list`,
`pullRequests.merge`, `issues.closeReason`, `comments.list`, `labels.setOnItem`,
`assignees.set`, `milestones.set`, `hostSideSearch`, … The CLI prints **every** id in the
union, so a client can diff two hosts row by row.

#### `grb repo list`

- **Arguments:** none.
- **Flags:** `--scope <all|owned|member>` (default `all`), `--account <account>` (default:
  `remote.account`), `--query <text>` (host-side search), `--order <field:dir>` (see below),
  plus `--limit`, `--cursor`, `--all`.
- **Behaviour:** `provider.repos.list({ scope, account, query, order, limit, cursor })` →
  `GET /user/repos`, `/orgs/{org}/repos`, `/users/{user}/repos` /
  `GET /projects?membership=true`.
- **Text output:** columns `FULL NAME`, `VISIBILITY`, `DEFAULT BRANCH`, `LANGUAGE`, `STARS`,
  `UPDATED`. `FULL NAME` is `Repo.fullName`; `UPDATED` is `Repo.updatedAt` truncated to
  `YYYY-MM-DD`.
- **JSON output:** the list envelope (§4.3) with `items` = `Repo[]` verbatim.

#### `grb repo view <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Behaviour:** `provider.repos.get(repo)` → one `Repo`.
- **Text output:** a key/value block over the canonical fields:

```
name            git-remote-bridge
fullName        zhu181/git-remote-bridge
host            github
owner           zhu181
visibility      private
description     A bridge between git hosting services
defaultBranch   main
fork            no
archived        no
url             https://github.com/zhu181/git-remote-bridge
stars           0
topics          -
createdAt       2026-03-01T09:00:00.000Z
updatedAt       2026-03-02T10:11:12.000Z
```

`-` is printed for `null` and `undefined`; an empty array prints as an empty cell.
- **JSON output:** the `Repo` object verbatim (`02` §2.7).

#### `grb repo create --name <slug> [--owner <account>] [--description <text>] [--visibility <public|private|internal>] [--template] [--readme]`

- **Arguments:** none. **Flags:** `--name` (**required**), `--owner`, `--description`,
  `--visibility` (default: the host default — `private` on GitHub, `private` on GitLab),
  `--template` (→ `isTemplate`), `--readme` (→ `initializeWithReadme`).
- **Behaviour:** `provider.repos.create({ name, owner, description, visibility, isTemplate,
  initializeWithReadme })`.
- **Text output:** `created repository zhu181/git-remote-bridge` followed by the `repo view`
  key/value block.
- **JSON output:** the `Repo` object verbatim.

#### `grb repo update <repo-ref> [--description <text>] [--visibility <v>] [--default-branch <b>] [--homepage <url>] [--topic <t>]… [--clear-description] [--clear-homepage]`

- **Arguments:** `<repo-ref>` (required).
- **Behaviour:** `provider.repos.update(repo, { description, visibility, defaultBranch,
  homepage, topics })`. `--clear-description` sends `description: null`; `--clear-homepage` sends
  `homepage: null` (`04` W7). `--topic` is repeatable and **replaces** the topic set (the CLI
  sends the full list). At least one flag is required; none → `ValidationError`.
- **Text output:** `updated repository zhu181/git-remote-bridge` followed by the `repo view`
  key/value block.
- **JSON output:** the `Repo` object verbatim, re-fetched after the write (`04` W12).

#### `grb repo archive <repo-ref>` / `grb repo unarchive <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Behaviour:** `provider.repos.archive(repo)` / `provider.repos.unarchive(repo)`.
- **Text output:** `archived repository zhu181/git-remote-bridge` followed by the `repo view`
  key/value block.
- **JSON output:** the `Repo` object verbatim.

#### `grb repo delete <repo-ref> --yes`

- **Arguments:** `<repo-ref>` (required). **Flags:** `--yes` (**required**, see D1).
- **Behaviour:** `provider.repos.delete(repo)` with `allowDestructive: true`. Without `--yes`
  the CLI refuses with a `ValidationError` (`invalid_input`, exit `2`) whose hint names the flag.
  On GitLab the adapter degrades to archive-then-delete (`04` A6); the CLI reports the
  degradation at `warn` level (stderr).
- **Text output:** `deleted repository zhu181/git-remote-bridge`.
- **JSON output:** `{ "deleted": { "repo": "zhu181/git-remote-bridge", "host": "github" } }`.

#### `grb pull-request list <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--state <open|closed|merged|all>` (default `open`), `--head <branch>`,
  `--base <branch>`, `--label <name>` (repeatable), `--author <login>`, `--draft` (only drafts),
  `--order <field:dir>` (fields: `created`, `updated`, `pushed`, `number`, `title`;
  default `created:desc`), plus `--limit`, `--cursor`, `--all`.
- **Behaviour:** `provider.pullRequests.list(repo, { state, head, base, labels, author, draft,
  order, limit, cursor })`.
- **Text output:** columns `NUMBER`, `STATE`, `TITLE`, `AUTHOR`, `SOURCE`, `TARGET`, `LABELS`,
  `UPDATED`. `STATE` is the canonical `open` / `closed` / `merged`; `LABELS` is a comma-separated
  list of `Label.name` (`-` when empty).
- **JSON output:** the list envelope with `items` = `PullRequest[]` verbatim.

#### `grb pull-request view <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Behaviour:** `provider.pullRequests.get(repo, number)` → one `PullRequest`.
- **Text output:** key/value block over the canonical `PullRequest` fields (`number`, `title`,
  `state`, `draft`, `author`, `assignees`, `reviewers`, `labels`, `milestone`, `sourceRef`,
  `targetRef`, `sourceSha`, `targetSha`, `createdAt`, `updatedAt`, `closedAt`, `mergedAt`,
  `mergedBy`, `mergeCommitSha`, `commentsCount`, `locked`, `url`, `uid`).
- **JSON output:** the `PullRequest` object verbatim (`02` §2.8).

#### `grb pull-request create <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--title <text>` (**required**), `--body <text>` / `--body-file <path>`
  (`-` = stdin; `--body-file` wins over `--body`), `--head <branch>` (**required** → `sourceRef`),
  `--base <branch>` (→ `targetRef`; defaults to the repository's default branch),
  `--draft` (→ `isDraft`), `--assignee <login>` (repeatable), `--reviewer <login>` (repeatable),
  `--label <name>` (repeatable), `--milestone <number>` / `--milestone-title <title>`
  (→ `MilestoneSelector`).
- **Behaviour:** `provider.pullRequests.create(repo, { title, body, sourceRef, targetRef, isDraft,
  assignees, reviewers, labels, milestone })`.
- **Text output:** `created pull request #12 zhu181/git-remote-bridge!12` followed by the same
  key/value block as `pull-request view`.
- **JSON output:** the `PullRequest` object verbatim.

#### `grb pull-request update <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--title <text>`, `--body <text>` / `--body-file <path>`, `--base <branch>`
  (→ `targetRef`; capability `pullRequests.setTargetBranch`), `--draft` / `--no-draft`
  (→ `isDraft`), `--assignee <login>` (repeatable, **replaces** the set), `--label <name>`
  (repeatable, **replaces** the set), `--milestone <number>` / `--milestone-title <title>` /
  `--clear-milestone`, `--state <open|closed>`.
- **Behaviour:** `provider.pullRequests.update(repo, number, { title, body, targetRef, isDraft,
  assignees, labels, milestone, state })`. Empty collections clear the collection
  (`04` W6): `--assignee` with no value is not allowed, so clearing is done with
  `--clear-assignees` / `--clear-labels`. At least one flag is required.
- **Text output:** `updated pull request #12 zhu181/git-remote-bridge!12` followed by the
  `pull-request view` key/value block.
- **JSON output:** the `PullRequest` object verbatim, re-fetched after the write.

#### `grb pull-request close <repo-ref> <number>` / `grb pull-request reopen <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>`.
- **Behaviour:** `provider.pullRequests.close(repo, number)` / `.reopen(repo, number)`.
- **Text output:** `closed pull request #12 zhu181/git-remote-bridge!12` followed by the
  `pull-request view` key/value block.
- **JSON output:** the `PullRequest` object verbatim.

#### `grb pull-request merge <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--method <merge|squash|rebase>` (default: `merge`, the host's default), `--delete-branch`
  (→ `deleteSourceBranch`; GitLab honours it, GitHub ignores it), `--commit-message <text>`,
  `--yes` (**required**, see D1).
- **Behaviour:** `provider.pullRequests.merge(repo, number, { commitMessage, method,
  deleteSourceBranch })` with `allowDestructive: true` (`04` A9). A merge method the Host lacks
  (`pullRequests.mergeRebase` on GitLab) → the capability error of `04` §9. A pull request that
  is not mergeable (closed, already merged, conflicting) → `ConflictError` (exit `3`).
- **Text output:** `merged pull request #12 (squash, merge commit 0a1b2c3)` followed by the
  `pull-request view` key/value block.
- **JSON output:** the `PullRequest` object verbatim, re-fetched after the merge so `state`,
  `mergedAt`, `mergedBy`, and `mergeCommitSha` are populated.

#### `grb pull-request reviewers <repo-ref> <number> --reviewer <login>…`

- **Arguments:** `<repo-ref>`, `<number>`. **Flags:** `--reviewer <login>` (repeatable,
  **required**; the set replaces the current reviewers, `04` W6), `--clear-reviewers`.
- **Behaviour:** `provider.pullRequests.requestReviewers(repo, number, reviewers)`.
- **Text output:** `requested reviewers on pull request #12 zhu181/git-remote-bridge!12`.
- **JSON output:** the `PullRequest` object verbatim.

#### `grb issue list <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--state <open|closed|all>` (default `open`), `--label <name>` (repeatable),
  `--assignee <login>`, `--since <iso-datetime>`, `--search <text>`, `--order <field:dir>`
  (default `created:desc`), plus `--limit`, `--cursor`, `--all`.
- **Behaviour:** `provider.issues.list(repo, { state, labels, assignee, since, search, order,
  limit, cursor })`. On GitHub, pull requests are filtered out by the adapter (`04` §4.3).
- **Text output:** columns `NUMBER`, `STATE`, `TITLE`, `AUTHOR`, `ASSIGNEES`, `LABELS`, `UPDATED`.
- **JSON output:** the list envelope with `items` = `Issue[]` verbatim.

#### `grb issue view <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form `owner/repo#n`, or `--number`).
- **Behaviour:** `provider.issues.get(repo, number)` → one `Issue`.
- **Text output:** key/value block over the canonical `Issue` fields (`number`, `title`, `state`,
  `stateReason`, `author`, `assignees`, `labels`, `milestone`, `dueOn`, `isInternal`,
  `createdAt`, `updatedAt`, `closedAt`, `closedBy`, `commentsCount`, `locked`, `url`, `uid`).
- **JSON output:** the `Issue` object verbatim (`02` §2.9).

#### `grb issue create <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--title <text>` (**required**), `--body <text>` / `--body-file <path>`,
  `--assignee <login>` (repeatable), `--label <name>` (repeatable), `--milestone <number>` /
  `--milestone-title <title>`, `--due <YYYY-MM-DD>` (→ `dueOn`), `--internal` (→ `isInternal`).
- **Behaviour:** `provider.issues.create(repo, { title, body, assignees, labels, milestone,
  dueOn, isInternal })`. `--internal` on GitHub → the capability error of `04` §9
  (`issues.internal` is `unsupported`), raised before any request.
- **Text output:** `created issue #7 zhu181/git-remote-bridge#7` followed by the `issue view`
  key/value block.
- **JSON output:** the `Issue` object verbatim.

#### `grb issue update <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--title <text>`, `--body <text>` / `--body-file <path>`, `--state <open|closed>`,
  `--reason <completed|not_planned|reopened>` (→ `stateReason`; degrades on GitLab, `04` A4),
  `--assignee <login>` (repeatable, replaces the set), `--label <name>` (repeatable, replaces the
  set), `--clear-assignees`, `--clear-labels`, `--milestone <number>` / `--milestone-title <t>` /
  `--clear-milestone`, `--due <YYYY-MM-DD>` (→ `dueOn`), `--internal` / `--no-internal`.
- **Behaviour:** `provider.issues.update(repo, number, { title, body, assignees, labels,
  milestone, state, stateReason, dueOn, isInternal })`. At least one mutating flag is required.
- **Text output:** `updated issue #7 zhu181/git-remote-bridge#7` followed by the `issue view`
  key/value block.
- **JSON output:** the `Issue` object verbatim, re-fetched after the write.

#### `grb issue close <repo-ref> <number> [--reason <r>]`

- **Arguments:** `<repo-ref>`, `<number>`. **Flags:** `--reason <completed|not_planned|reopened>`.
- **Behaviour:** `provider.issues.close(repo, number, reason)`. On GitLab the reason is dropped
  and `Issue.stateReason` comes back `undefined` (`04` A4); the CLI logs the degradation at
  `warn` level on stderr.
- **Text output:** `closed issue #7 zhu181/git-remote-bridge#7` followed by the `issue view`
  key/value block.
- **JSON output:** the `Issue` object verbatim.

#### `grb issue reopen <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>`.
- **Behaviour:** `provider.issues.reopen(repo, number)`.
- **Text output:** `reopened issue #7 zhu181/git-remote-bridge#7` + key/value block.
- **JSON output:** the `Issue` object verbatim.

#### `grb issue lock <repo-ref> <number> [--unlock]`

- **Arguments:** `<repo-ref>`, `<number>`. **Flags:** `--unlock` (default: lock).
- **Behaviour:** `provider.issues.lock(repo, number, locked)`. Unsupported on GitLab
  (`issues.lock` is `unsupported`, behaviour `error`) → the capability error of `04` §9, before
  any request.
- **Text output:** `locked issue #7 zhu181/git-remote-bridge#7` + key/value block.
- **JSON output:** the `Issue` object verbatim.

#### `grb issue transfer <repo-ref> <number> --to <repo-ref>`

- **Arguments:** `<repo-ref>`, `<number>`. **Flags:** `--to <repo-ref>` (**required**).
- **Behaviour:** `provider.issues.transfer(repo, number, toRepo)`.
- **Text output:** `transferred issue #7 to zhu181/other-repo`.
- **JSON output:** the `Issue` object verbatim.

#### `grb comment list <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--kind <issue|pull-request>` (default: `issue` for a bare number; implied by the
  uid form).
- **Behaviour:** `provider.comments.list(repo, { kind, number })`.
- **Pagination:** the Provider's `comments.list` takes no `ListOptions` in v1 (`04` §4.4), so
  this command has no `--limit`/`--cursor`/`--all`; it returns the host's first page and the
  envelope's `cursor` is `null`. See §10 A17.
- **Text output:** columns `ID`, `AUTHOR`, `CREATED`, `BODY`. `BODY` is the first line of the
  body, truncated to 60 characters with newlines replaced by a space; the full body is only in
  `--json`.
- **JSON output:** the list envelope with `items` = `Comment[]` verbatim.

#### `grb comment view <repo-ref> <comment-id>`

- **Arguments:** `<repo-ref>`, `<comment-id>` (the canonical `Comment.id`, a decimal string).
- **Behaviour:** `provider.comments.get(repo, commentId)` → one `Comment`. The parent number is
  not needed: a comment id is unique within a repository (`04` §4.4).
- **Text output:** key/value block over the canonical `Comment` fields (`id`, `author`, `body`,
  `createdAt`, `updatedAt`, `isSystem`, `isInternal`, `inReplyToId`, `url`, `uid`).
- **JSON output:** the `Comment` object verbatim (`02` §2.10).

#### `grb comment create <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--kind <issue|pull-request>` (same default rule), `--body <text>` /
  `--body-file <path>` (`-` = stdin), `--reply-to <comment-id>` (→ `inReplyToId`),
  `--internal` (→ `isInternal`).
- **Behaviour:** `provider.comments.create(repo, number, { body, inReplyToId, isInternal })`. An
  empty body → `ValidationError`. On GitLab a reply is created as a top-level comment
  (`comments.replies` degrades, `04` A5); the CLI logs the degradation at `warn` level.
- **Text output:** `created comment 555 on zhu181/git-remote-bridge#7` followed by the `id`,
  `author`, and `createdAt` lines.
- **JSON output:** the `Comment` object verbatim.

#### `grb comment update <repo-ref> <comment-id> --body <text>`

- **Arguments:** `<repo-ref>`, `<comment-id>`.
- **Flags:** `--body <text>` / `--body-file <path>` (**required**).
- **Behaviour:** `provider.comments.update(repo, commentId, { body })`.
- **Text output:** `updated comment 555 on zhu181/git-remote-bridge`.
- **JSON output:** the `Comment` object verbatim.

#### `grb comment delete <repo-ref> <comment-id> --yes`

- **Arguments:** `<repo-ref>`, `<comment-id>`. **Flags:** `--yes` (**required**, D1).
- **Behaviour:** `provider.comments.delete(repo, commentId)` with `allowDestructive: true`.
- **Text output:** `deleted comment 555 on zhu181/git-remote-bridge`.
- **JSON output:** `{ "deleted": { "id": "555", "host": "github" } }`.

#### `grb label list <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Pagination:** the Provider's `labels.list(repo)` takes no `ListOptions` in v1 (`04` §4.5),
  so this command has no `--limit`/`--cursor`/`--all`; the envelope's `cursor` is `null`. See
  §10 A17.
- **Text output:** columns `NAME`, `COLOR`, `DESCRIPTION`. `COLOR` is printed without the leading
  `#`; `-` when `Label.color` is `null`.
- **JSON output:** the list envelope with `items` = `Label[]` verbatim.

#### `grb label view <repo-ref> <name>`

- **Arguments:** `<repo-ref>`, `<name>` (the label name).
- **Behaviour:** `provider.labels.get(repo, name)` → one `Label`.
- **Text output:** key/value block: `name`, `color`, `description`, `default`, `url`, `uid`.
- **JSON output:** the `Label` object verbatim (`02` §2.6).

#### `grb label create <repo-ref> --name <name> [--color <hex>] [--description <text>] [--default]`

- **Arguments:** `<repo-ref>` (required). **Flags:** `--name` (**required**), `--color` (6 hex
  digits, with or without a leading `#`; the CLI strips the `#` and uppercases the value, `04`
  W9), `--description`, `--default` (→ `default`; unsupported on GitLab, `labels.default`
  degrades).
- **Behaviour:** `provider.labels.create(repo, { name, color, description })`. An existing label
  with the same name → `ConflictError` (exit `3`). A colour the Host rejects →
  `ValidationError` (exit `2`).
- **Text output:** `created label 'bug' on zhu181/git-remote-bridge` followed by the
  `name` / `color` / `description` lines.
- **JSON output:** the `Label` object verbatim.

#### `grb label update <repo-ref> <name> [--new-name <name>] [--color <hex>] [--description <text>] [--clear-description]`

- **Arguments:** `<repo-ref>`, `<name>`. **Flags:** `--new-name`, `--color`, `--description`,
  `--clear-description`.
- **Behaviour:** `provider.labels.update(repo, name, { name, color, description })`. At least one
  flag is required.
- **Text output:** `updated label 'bug' on zhu181/git-remote-bridge` + name/color/description.
- **JSON output:** the `Label` object verbatim.

#### `grb label delete <repo-ref> <name> --yes`

- **Arguments:** `<repo-ref>`, `<name>`. **Flags:** `--yes` (**required**, D1).
- **Behaviour:** `provider.labels.delete(repo, name)` with `allowDestructive: true`.
- **Text output:** `deleted label 'bug' on zhu181/git-remote-bridge`.
- **JSON output:** `{ "deleted": { "name": "bug", "host": "github" } }`.

### 3.4 Destructive commands

- **D1 — `--yes` is the destructive gate.** `repo delete`, `comment delete`, `label delete`, and
  `pull-request merge` map to Provider operations that require `allowDestructive: true`
  (`04` W13, A9). The CLI sets that flag **only** when `--yes` is present; without it the CLI
  stops before any host call with a `ValidationError` (`invalid_input`, exit `2`) whose hint is
  `destructive operation: re-run with --yes to confirm`.
- **D2 — `issues.transfer` and `pull-request close` are not destructive** (`04` A13); they need
  no `--yes`.
- **D3 — `remote remove`** is destructive to the *local config* only and uses `--yes` for the
  confirmation prompt.

---

## 4. Output contract

### 4.1 Two modes

- `--output table` (default): a human rendering — a table for lists, a key/value block for a
  single resource, one line for scalar results.
- `--output json`: a machine rendering — exactly the JSON documents specified below.

Both modes are rendered from the **same** in-memory canonical value. The table renderer never
fetches anything the JSON renderer would not, and vice versa.

### 4.2 Is the JSON the canonical model verbatim?

**Yes.** In `--json` mode:

- a command that returns a single resource emits **the canonical object verbatim** — the exact
  field names, types, and optionality of `02-canonical-model.md` §2. `Repo`, `PullRequest`,
  `Issue`, `Comment`, and `Label` are not renamed, re-nested, or flattened.
- `undefined` fields are **omitted** from the JSON (JSON has no `undefined`). `null` fields are
  emitted as `null`. This is the distinction fixed by `02` §I4.
- `raw` is emitted **only** when `--raw` is given. It is the `RawEnvelope` object verbatim
  (`host`, `source`, `payload`, `fetchedAt`).
- The CLI adds **no** wrapper object around a single resource: `grb repo view … --json` prints
  the `Repo` object at the top level, not `{"repo": {…}}`. The wrapper shape exists only for list
  results (§4.3) and for the composite commands (`remote`, `config`, `capabilities`), whose
  output is not a canonical resource.

Field-level examples are given in §3.3 for every command.

### 4.3 The list envelope

Every list command emits exactly this envelope:

```json
{
  "items": [ /* canonical resources, verbatim */ ],
  "cursor": "opaque-token-or-null"
}
```

- `items` is always present; it is `[]` when the result set is empty (never `null`).
- `cursor` is the opaque Cursor for the next page, or `null` when there is no next page. It
  matches `Page<T>` of `04` §3, rendered with `cursor: null` instead of an omitted key so a
  consumer can read one fixed shape. The CLI never interprets a cursor and never derives one
  from an offset.
- With `--all`, the CLI follows the cursor chain until it is exhausted and emits **one** envelope
  whose `items` is the concatenation of all pages and whose `cursor` is `null`.
- The cursor string is opaque; clients must pass it back verbatim via `--cursor`.

### 4.4 Pagination flags and their interaction

| Flag | Effect |
|---|---|
| `--limit <n>` | page size for the next request; default `30`. |
| `--cursor <token>` | start at the position the cursor names. |
| `--all` | fetch every page and emit one combined envelope. |

- `--cursor` and `--all` are mutually exclusive → `ValidationError` (exit `2`).
- `--limit` is a *per-request* page size, not a total. `--all` may therefore produce far more
  than `n` items.
- A cursor is only meaningful for the **same** remote, the **same** command, and the **same**
  filters. It is not portable across remotes or hosts and is not stable across calls (ADR
  candidate E).
- The CLI never paginates a single-resource command.

### 4.5 Table rendering rules

1. Columns are fixed per command (§3.3) and are a projection of canonical fields.
2. `null` and `undefined` both render as `-`.
3. Empty arrays render as an empty cell; empty strings render as an empty cell.
4. A cell is truncated to 60 characters and suffixed with `…`; the full value is always available
   in `--json`. The `BODY` column of `comment list` is truncated to 60 characters *without* an
   ellipsis suffix.
5. A table is never wider than the terminal; columns beyond the width are dropped from the
   right, in reverse order of priority (the leftmost — identifying — columns are kept). When
   stdout is not a TTY, no truncation is applied and the full table is printed.
6. Column headers are upper-case in table mode (`NUMBER`, `TITLE`).
7. Colour, when enabled, is limited to the header row and to the `STATE` column
   (`open`/`closed`/`merged`); it never changes the text content.

### 4.6 stdout / stderr split

| Stream | Content |
|---|---|
| stdout | the command's result: the table, the JSON document, or the one-line scalar. Nothing else. |
| stderr | warnings, progress notes (`--verbose`), debug logs (`-vv`), and the error report. |

In `--json` mode stdout contains **only** the JSON document, so `grb … --json | jq` is always
safe. In table mode the result is also on stdout, so `grb repo list | wc -l` works.

---

## 5. Exit codes

**This table is owned by `09-errors.md` §7.2 and reproduced here unchanged.** The CLI does not
add, remove, or reinterpret a code; it maps the canonical error class to the exit code through
one table in `packages/cli/src/exit-codes.ts`.

| Exit | Meaning | Error classes (`09-errors.md` §3) |
|---|---|---|
| `0` | success | — |
| `1` | unexpected internal error | `InternalError` |
| `2` | invalid input | `ValidationError`, `RepoRefInvalidError`, `RepoHostMismatchError` |
| `3` | conflict | `ConflictError` |
| `4` | not found | `NotFoundError` |
| `64` | usage / addressing error | `RemoteNotFoundError`, `AmbiguousRemoteError` |
| `69` | configuration or credential error | `ConfigNotFoundError`, `ConfigInvalidError`, `CredentialNotFoundError`, `CredentialHostMismatchError` |
| `70` | upstream failure | `HostUnavailableError`, `NetworkError`, `UpstreamError` |
| `75` | rate limited | `RateLimitError` |
| `77` | authentication / authorization failure | `AuthError`, `PermissionError` |
| `78` | unsupported capability | `CapabilityError` (`04` calls the same class `CapabilityUnsupportedError`; see §10 A3) |
| `124` | timeout | `TimeoutError` |

Rules:

- **E1 — One code per class**, independent of the message. The code is derived from the error's
  class, never from parsing its message.
- **E2 — A non-zero exit always prints a diagnostic to stderr**, in the format of §6.1.
- **E3 — Exit code 2 means "the request was malformed"; nothing happened on the host.** Codes 3,
  4, 70, 75, 77, 78, and 124 may follow a partial side effect (for example a comment created
  but the follow-up fetch failed); the message says which.

> **Divergence recorded (historical, now resolved).** `03-remote-addressing.md` §5 suggested
> "exit code 2 for configuration errors, 3 for authentication errors" and `05-transport.md` §8.3
> was provisional. `09-errors.md` §7.2 is authoritative: `2` = invalid input, `69` = configuration
> or credential error, `64` = addressing error, `77` = authentication/authorization. The CLI
> follows `09`.

---

## 6. Errors

The error **content** — class names, codes, the payload shape, the hints — is owned by
`09-errors.md` §§ 7.1, 7.2, and 9. The CLI renders it; it does not define it.

### 6.1 Text mode

`09-errors.md` §7.1 fixes the format:

```
grb: not_found: repository "zhu181/nope" not found on github
  host: github
  remote: gh-main
  operation: repository.get
  status: 404
  retryable: no
```

- The first line is always `grb: <code>: <message>`.
- The context lines appear in the fixed order `host`, `remote`, `operation`, `status`,
  `hostCode`, `retryable`, then `hint`. Absent fields are omitted entirely.
- `raw` is never printed in text mode. `details` is printed only for the classes where it is the
  actionable content (per `09` §7.1 T3).
- `InternalError` prints no stack trace; the stack goes to the log (`05` §9.1).

### 6.2 JSON mode

With `--output json`, the failure is reported as the `ErrorEnvelope` of `09-errors.md` §9.2,
written to **stderr**; stdout stays empty.

```json
{
  "error": {
    "code": "not_found",
    "class": "NotFoundError",
    "message": "repository \"zhu181/nope\" not found on github",
    "host": "github",
    "remote": "gh-main",
    "operation": "repository.get",
    "status": 404,
    "hostCode": "Not Found",
    "retryable": false,
    "details": { "resource": "repository", "uid": "zhu181/nope" }
  }
}
```

- `code`, `class`, `message`, `retryable` are always present; the other fields are omitted when
  unknown (`09` §9.3 W2).
- `raw` is present when the host sent a body; it is redacted and truncated by the transport.
- The envelope key is always `error` (singular).

### 6.3 CLI-level errors

Errors the CLI itself raises (not the core) are expressed as the same canonical classes, so the
exit codes and the rendering stay uniform:

| Situation | Class | Exit |
|---|---|---|
| unknown flag / unknown command / missing required flag / conflicting flags | `ValidationError` | 2 |
| a bare `repo` selector that cannot be resolved to an owner | `RepoRefInvalidError` | 2 |
| a repo-ref whose host does not match the Remote's host | `RepoHostMismatchError` | 2 |
| `--yes` missing on a destructive command | `ValidationError` (hint names the flag) | 2 |
| a remote name that is not configured | `RemoteNotFoundError` | 64 |
| an ambiguous remote selection | `AmbiguousRemoteError` | 64 |
| a missing or unreadable config file | `ConfigNotFoundError` / `ConfigInvalidError` | 69 |
| a missing credential | `CredentialNotFoundError` | 69 |

---

## 7. Secrets never appear in output

Rules, enforced by the CLI layer and by the transport's redaction (`05` §9.3):

1. **S1 — The token value is never printed.** Not in `remote show`, not in `remote list`, not in
   an error message, not in a `--verbose` log line. Only the *source* is shown:
   `env:GITHUB_TOKEN`, `file:/path`, `inline`, `none`.
2. **S2 — `--token <value>` is accepted but never echoed**, and the CLI prints a one-line warning
   to stderr when it is used:
   `warning: --token places the credential in your shell history; prefer --token-env`.
   The warning is suppressed by `--quiet`.
3. **S3 — The CLI redacts anything that looks like a credential before printing it.** The token
   resolved for the current command is replaced with `<redacted>` in every rendered string, in
   addition to the transport's header/query/body redaction.
4. **S4 — `grb remote show` never includes a token field**, even when the config stores one
   inline; it reports `credentialSource: "inline"`.
5. **S5 — Error bodies are redacted** before being shown: the transport already redacts `token`,
   `access_token`, `private_token`, `password`, `secret`, `client_secret`, `authorization`, and
   `private-token`, and the CLI applies the same list again to any host text it renders.
6. **S6 — `raw` payloads are the user's explicit request** and are printed verbatim, but the CLI
   still applies the redaction of S3 to the rendered payload.
7. **S7 — The config file path may be printed** (`grb config path`); the config file's *contents*
   are never printed by the CLI. There is no `grb config dump` command.
8. **S8 — `--verbose` / `-vv` logs** contain the method, redacted path, status, duration,
   attempts, and request id — never headers, never bodies (`05` §9.1).

---

## 8. Discovery: how a human finds remotes and capabilities

| Question | Command |
|---|---|
| Which remotes exist? | `grb remote list` |
| What is in a remote (host, account, credential source)? | `grb remote show <name>` |
| Is a remote usable? | `grb remote check <name>` (no network call) |
| Which remote am I using right now? | `grb remote list` (the `*` marker) and the `default` field of `grb remote show <name>` |
| What can this host do? | `grb capabilities` |
| What can this repository do? | `grb capabilities --repo owner/repo` |
| What commands exist? | `grb --help`, `grb help <command>`, `grb <group> --help` |
| Which host does a reference belong to? | The host is *never* inferred from a bare `owner/repo`; `--host github` pins it, and a URL reference must agree with the Remote's host (`03` P3). |

Additional rules:

- **D1 — Every error names the candidates.** `RemoteNotFoundError` lists the configured Remote
  names; `AmbiguousRemoteError` lists them with host and account; `RepoHostMismatchError` names
  a Remote whose host matches.
- **D2 — `grb remote list` is cheap and offline.** It never contacts a host, so it is safe in a
  script or before any credential exists.
- **D3 — `grb capabilities` is static and offline** (`04` §5.1): it reports the matrix for the
  *selected* Remote's host, so a user with two Remotes can compare them by running it once per
  Remote.
- **D4 — The help text is the contract.** `grb --help` prints the global flags and the group
  list; `grb <group> --help` prints the group's commands with a one-line description and the
  full flag list of each.

---

## 9. Worked examples

```sh
# Which remotes do I have?
$ grb remote list
NAME     HOST     ACCOUNT   CREDENTIAL
gh-main* github   zhu181    env:GITHUB_TOKEN
gl-main  gitlab   acme      env:GITLAB_TOKEN

# What can GitLab not do?
$ grb -r gl-main capabilities
HOST      CAPABILITY                 SUPPORT     BEHAVIOUR
gitlab    pullRequests.mergeRebase   unsupported error
gitlab    issues.lock                unsupported error
gitlab    issues.closeReason         partial     degrade

# List open issues, machine-readable, first page only.
$ grb issue list zhu181/git-remote-bridge --state open --limit 2 --json
{
  "items": [ { "id": "1234567", "uid": "zhu181/git-remote-bridge#4", "host": "github" } ],
  "cursor": "eyJvIjo0LCJpZCI6MTIzNDU2N30"
}

# Same, as a human sees it.
$ grb issue list zhu181/git-remote-bridge --state open
NUMBER  STATE  TITLE                                  AUTHOR   ASSIGNEES  LABELS           UPDATED
4       open   Canonical model: field-level mapping   zhu181  -          wayfinder:task  2026-03-02
```

---

## 10. Assumptions

1. **Binary name `grb`** and the resolution-related global flags are taken from
   `03-remote-addressing.md` §8.2 unchanged. §2 adds the presentation globals
   (`--output`, `--json`, `--raw`, `--limit`, `--cursor`, `--all`, `--timeout`, `--quiet`,
   `--verbose`, `--no-color`, `--color`), which no other section contradicts.
2. **`--limit` default 30**, matching `04` §3 (`ListOptions`) and `04` §4.1. The adapter clamps
   to the host maximum.
3. **The JSON output of a successful result is the canonical model verbatim** (§4.2), with
   `undefined` omitted and `null` kept. A CLI-specific wrapper for single resources was
   rejected so the CLI and the SDK return the same object.
4. **Exit codes follow `09-errors.md` §7.2 exactly** and are not owned by this section. The
   provisional tables of `05` §8.3 and the `03` §5 footnote are superseded.
5. **Error rendering follows `09-errors.md` §7.1 (text) and §9.2 (JSON envelope)**. The CLI adds
   no error codes and no hints of its own beyond the destructive-command hint (§3.4 D1), which
   is a `ValidationError` hint like the others.
6. **The command tree mirrors the Provider surface of `04` §4** (repositories 7 operations, pull
   requests 13, issues 12, comments 5, labels 5). Where `04` has an operation the CLI exposes
   it as a subcommand; where `04` groups several setters (`setLabels`, `setAssignees`,
   `setMilestone`), the CLI folds them into the resource's `update` command, because the
   Provider's update inputs already carry those collections (`04` W6: an empty collection
   clears).
7. **The `update` commands replace collections, they do not add to them.** `04` W6 makes
   `labels: []` and `assignees: []` mean "clear", so `--label` and `--assignee` are
   *replacements*; `--clear-labels` / `--clear-assignees` express an empty replacement
   explicitly.
8. **`--kind` exists only for comments**, because the Provider's `ItemRef` needs the parent kind
   and a bare number cannot express it on GitHub (shared number space).
9. **`--number` is an alias** for the second positional argument, not a replacement: the
   positional form is the documented default.
10. **`--milestone` uses a selector**, matching `MilestoneSelector` of `04` §3: `--milestone
    <number>` and `--milestone-title <title>`. Milestones are not first-class resources in v1,
    so there is no `grb milestone` command.
11. **`grb capabilities` prints the whole `CapabilityId` union** of `04` §5, so two hosts can be
    diffed row by row, and `--repo` adds the repository-scoped features of `04` §5.2. The JSON
    output is the `ProviderCapabilities` object verbatim.
12. **`grb remote rate-limit` reports the state observed in this process.** `Provider.rateLimit()`
    reads a local tracker (`04` §4); a fresh CLI process has no observations. The command is
    therefore useful immediately after an operation in the same process, and after any command
    that printed rate-limit details at `-v`.
13. **Destructive commands require `--yes`**, which is what sets `allowDestructive: true`
    (`04` W13, A9). The CLI never sets it implicitly.
14. **`RepoRef` name collision.** `02-canonical-model.md` §2.4 defines the canonical `RepoRef`
    embedded in resources; `03-remote-addressing.md` §4.3 defines a resolving `RepoRef`. `04`
    A2 proposes renaming the latter to `ResolvedRepoRef` / `RepoAddress`. The CLI uses the
    canonical `RepoRef` in its JSON output and the resolving one only as the input grammar
    (passed to the Provider as the plain string `repo`); this section renames neither.
15. **A3 of `04` (capability error exit code 5) is superseded** by `09-errors.md` §7.2, which
    maps the capability class to exit `78` and HTTP `501`. The **class name** differs too:
    `04` §9 calls it `CapabilityUnsupportedError`, `09` §2 calls it `CapabilityError` with the
    code `unsupported_capability`. This section uses `CapabilityError` (the error section owns
    the taxonomy) and flags the naming conflict for the coordinator.
16. **No `grb config dump`** — the config contents are never printed (S7).
17. **`comments.list` and `labels.list` take no `ListOptions` in `04` §4.4–§4.5**, so the CLI
    exposes no pagination flags for `grb comment list` and `grb label list`; those commands
    return the host's first page with `cursor: null`. The CLI asks issue #6 to add
    `ListOptions` to those two signatures so the CLI can expose `--limit`/`--cursor`/`--all`
    uniformly.

---

## 11. Open points for other tickets

- Issue #10 (`09-errors.md`): owns the error classes, the exit-code table, the error payload
  shape, and the hints. This section renders them.
- Issue #6 (`04-provider-interface.md`): owns the Provider operations, the input types, and the
  capability ids. This section maps them to commands.
- Issue #12: this section's command tree is the CLI slice of the implementation plan.
- Coordinator: resolve the `CapabilityUnsupportedError` (`04`) vs `CapabilityError` (`09`) class
  name, and the `RepoRef` (`02`/`03`) vs `ResolvedRepoRef` rename proposed by `04` A2.
