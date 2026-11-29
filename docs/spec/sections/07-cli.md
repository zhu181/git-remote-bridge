# 07 — CLI surface: the `grb` command tree, flags, output contract, exit codes

Status: proposed (resolves issue #9)
Scope: `packages/cli` — the command-line surface of the bridge. The CLI is a **thin argument
parser over `packages/core`**: it resolves a Remote, calls the Provider in-process, and renders
the canonical model. It contains **no** domain logic, no host-specific logic, and no second copy
of the canonical model.

Related tickets: #10 (error taxonomy and exit-code ownership — this section *proposes* the
table, #10 owns it), #6 (Provider interface and capability discovery).

Vocabulary is fixed by `01-vocabulary-and-adrs.md`; the canonical model by
`02-canonical-model.md`; Remote resolution, the config file, and the `grb` global flags by
`03-remote-addressing.md`; auth headers, retries, rate limits, and redaction by
`05-transport.md`.

---

## 1. Overview and invariants

The binary is named **`grb`** (`03-remote-addressing.md` §10 A8).

```
grb [global flags] <group> <command> [arguments] [flags]
```

Invariants:

1. **I1 — One command tree.** Every operation the v1 Provider exposes (§6) has exactly one CLI
   command. The CLI adds no capability the Provider lacks, and the Provider exposes no
   capability the CLI cannot reach.
2. **I2 — The CLI is a view, not a model.** In `--json` mode the CLI emits the canonical model
   **verbatim** (§4.2). It never renames a field, never adds CLI-only fields inside a resource,
   and never drops a canonical field.
3. **I3 — Data on stdout, diagnostics on stderr.** Every command writes its *result* to stdout
   and every message, warning, log line, and error to stderr. `--json` guarantees stdout
   contains **only** JSON.
4. **I4 — No side effect without an explicit mutating verb.** `list`/`show`/`view`/`capabilities`
   are read-only; `create`/`update`/`merge`/`add`/`remove`/`set-default` mutate.
5. **I5 — Secrets never reach stdout or stderr.** See §7.
6. **I6 — Global flags are global.** Every global flag in §2 is accepted by every command,
   before or after the subcommand, and is never redefined by a subcommand.
7. **I7 — The CLI never selects a host by guessing.** Remote selection follows
   `03-remote-addressing.md` §8.1 exactly.
8. **I8 — Human output is a rendering of the same data as `--json`.** A table column is always
   a projection of a canonical field; no value is computed from host data the JSON does not
   carry.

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
| `--raw` | — | flag | off | Include the host-native payload in the `raw` escape hatch (`02` §I6). Sets `includeRaw: true` on every adapter call. |
| `--limit <n>` | `GRB_LIMIT` | integer ≥ 1 | `30` | Page size for list commands. Clamped to the host's maximum page size by the adapter. |
| `--cursor <token>` | `GRB_CURSOR` | string | none | Resume a list at this opaque Cursor. Mutually exclusive with `--all`. |
| `--all` | — | flag | off | Fetch **every** page of a list and emit one combined result. Mutually exclusive with `--cursor`. |
| `-q, --quiet` | — | flag | off | Suppress warnings and progress messages. Errors are still printed. |
| `-v, --verbose` | — | repeatable | `0` | `0` = errors only; `1` = info (progress, warnings, retries); `2` = debug (per-request log, `05` §9.1). `--verbose` twice = `-vv`. |
| `--no-color` | `NO_COLOR` | flag | auto | Disable ANSI colour. Default is auto: colour on a TTY, off when stdout is not a TTY or `NO_COLOR` is set. |
| `--color <when>` | — | `auto` \| `always` \| `never` | `auto` | Explicit colour policy. |
| `-h, --help` | — | flag | — | Print usage for the command and exit `0`. |
| `-V, --version` | — | flag | — | Print the version and exit `0`. |

Rules:

- **R1 — Mutually exclusive pairs.** `--remote` / `--host`; `--cursor` / `--all`; `--output json`
  / `--json` is *not* exclusive (last wins). Violation → `UsageError` (exit `2`), message naming
  both flags.
- **R2 — Flags after the subcommand.** Every global flag may appear anywhere in the command
  line; the last occurrence of a repeatable flag wins (`-vv` is two occurrences of `-v`).
- **R3 — Unknown flag or unknown command** → `UsageError` (exit `2`), message:
  `unknown option '--foo'` / `unknown command 'repos'`, followed by one line of the command's
  usage. The CLI does **not** offer "did you mean" suggestions in v1.
- **R4 — `--help` beats everything.** `grb repo list --help` prints usage and exits `0` without
  contacting the host, even if the config is invalid. Same for `grb --help`, `grb help <cmd>`.
- **R5 — `--version`** prints `grb <version>` (and the `core` package version on a second
  line when they differ) and exits `0`.
- **R6 — `--limit` applies to list commands only.** On a non-list command it is a `UsageError`.
- **R7 — `--raw` applies to every command that returns a resource.** It is rejected on
  `remote` commands and on `capabilities` (no host payload is involved) with a `UsageError`.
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
│   └── check <name>                     validate config + credential resolution, no API call
├── capabilities                         list the capabilities of the selected Host
├── repo
│   ├── list                             list repositories
│   └── view <repo-ref>                  show one repository
├── pull-request
│   ├── list <repo-ref>                  list pull requests of a repository
│   ├── show <repo-ref> <number>         show one pull request
│   ├── create <repo-ref>                create a pull request
│   └── merge <repo-ref> <number>        merge a pull request
├── issue
│   ├── list <repo-ref>                  list issues of a repository
│   ├── show <repo-ref> <number>         show one issue
│   ├── create <repo-ref>                create an issue
│   └── update <repo-ref> <number>       update an issue
├── comment
│   ├── list <repo-ref> <number>         list comments of an issue or pull request
│   └── create <repo-ref> <number>       create a comment
└── label
    ├── list <repo-ref>                  list the label set of a repository
    └── create <repo-ref>                create a label
```

There is **no** `grb alias`/`grb api`/`grb exec`/`grb watch`/`grb repo clone`/`grb git` in v1
(local git transport is out of scope — ADR K), and no `grb completion` (shell completion is
v1.1).

### 3.2 Resource selectors

A **repo-ref** is the addressing grammar of `03-remote-addressing.md` §4:
`owner/repo`, bare `repo` (owner := `remote.account`), or a URL form
(`https://…`, `git@host:owner/repo.git`).

A **resource selector** identifies one resource inside a repository. It has two spellings:

| Form | Meaning | Example |
|---|---|---|
| `<repo-ref> <number>` | two positional arguments | `grb issue show zhu181/git-remote-bridge 4` |
| `<uid>` | one positional argument, `owner/repo#<n>` (issue) or `owner/repo!<n>` (pull request) | `grb issue show 'zhu181/git-remote-bridge#4'` |

Rules:

- **S1 — `#` means issue, `!` means pull request.** This is the cross-host form fixed by
  `02-canonical-model.md` §3.2 and it is the *only* unambiguous way to name a pull request,
  because GitHub shares one number space between issues and pull requests while GitLab does
  not.
- **S2 — `--number <n>`** is accepted as an **alias** for the second positional argument, for
  scripts that prefer flags. Mutually exclusive with the positional form; when both are given →
  `UsageError`. (`02` §3.2 anticipates a `--number` selector; this section fixes its exact
  spelling.)
- **S3 — Omitting the owner** in a repo-ref means `remote.account` (`03` §4.1). With a uid form
  the owner is always explicit.
- **S4 — A number is always the canonical `number`**: GitHub's `number` (shared space) and
  GitLab's `iid` (per-project space). The CLI never asks which space a number belongs to.
- **S5 — Comment parent kind.** `grb comment …` needs to know whether the parent is an issue
  or a pull request. Resolution: the uid form decides (`#` → issue, `!` → pull request); a bare
  `<number>` defaults to **issue**, and `--kind issue|pull-request` overrides that default
  explicitly.

### 3.3 Command reference

Every command below is annotated with the Provider operation it calls. Operations are those of
`02-canonical-model.md` §6; the Provider interface itself is owned by issue #6.

#### `grb config path`

- **Arguments:** none.
- **Flags:** none beyond globals.
- **Behaviour:** prints the path of the config file that *would* be loaded, following the
  discovery order of `03` §2.1. When no config file exists it prints the default path it
  *would* write to and exits `0` — it does not create anything.
- **Text output:** the path, one line.
- **JSON output:** `{ "configPath": "/home/u/.config/git-remote-bridge/config.json",
  "exists": true }`.

#### `grb remote list`

- **Arguments:** none.
- **Flags:** globals only.
- **Behaviour:** lists every configured Remote. Never contacts a host. Never prints a secret.
- **Text output:** a table with columns `NAME`, `HOST`, `ACCOUNT`, `CREDENTIAL`, where
  `CREDENTIAL` is the *source* string (`env:GITHUB_TOKEN`, `file:/path`, `inline`, `none`) and
  `ACCOUNT` is `-` when the remote has no account. The default Remote is marked with `*` after
  its name.
- **JSON output:**

```json
{
  "remotes": [
    { "name": "gh-main", "host": "github", "account": "zhu181", "credentialSource": "env:GITHUB_TOKEN" },
    { "name": "gl-main", "host": "gitlab", "account": "acme", "credentialSource": "env:GITLAB_TOKEN" }
  ],
  "defaultRemote": "gh-main"
}
```

(Exactly the shape fixed by `03-remote-addressing.md` §8.2.)

#### `grb remote show <name>`

- **Arguments:** `<name>` — the Remote name (required).
- **Flags:** globals only.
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

`credentialSource` is one of `"env:<VAR>"`, `"file:<path>"`, `"inline"`, `"none"`. The token
value is **never** a field of this object.

> **Divergence recorded:** `05-transport.md` §6.1 refers to `git-remote-bridge remotes show
> <remote>` as the command that prints rate-limit state. This section keeps the name
> `grb remote show` (from `03`) and adds a separate `grb remote rate-limit <name>` command
> (below) for the rate-limit state, so no competing name is introduced.

#### `grb remote add --name <n> --host <h> [--account <a>] [--token-env <v>] [--token-file <p>] [--token <t>] [--token-kind <k>] [--api-base-url <u>] [--api-version <v>] [--default]`

- **Arguments:** none (all options are flags).
- **Required:** `--name`, `--host`.
- **Behaviour:** creates the Remote entry in the config file and writes the file back
  (2-space indent, trailing newline, `03` §2.2). An existing Remote with the same name is
  **replaced** after a confirmation prompt; `--yes` skips the prompt (non-interactive default is
  "replace"). At most one of `--token-env` / `--token-file` / `--token` may be given
  (`03` R3 → `ConfigInvalidError`). `--default` sets `defaultRemote` to the new entry.
  The token value is written to the config file when `--token` is used, and is never echoed.
- **Text output:** `added remote 'gh-main' (github, account zhu181)`.
- **JSON output:**

```json
{ "added": { "name": "gh-main", "host": "github", "account": "zhu181", "credentialSource": "env:GITHUB_TOKEN" } }
```

#### `grb remote remove <name>`

- **Arguments:** `<name>`.
- **Flags:** `--yes` (skip the confirmation prompt; the default in a non-TTY).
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
- **Behaviour:** validates the Remote **without any network call** (`03` §7 A7): the config
  entry is well-formed, the credential resolves (source found and non-empty), the credential's
  host matches the Remote's host, and the API base URL is acceptable. Reports each check.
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
- **Behaviour:** performs **one** cheap authenticated request to the host and prints the
  resulting `RateLimitState` (`05` §6.1). This is the command `05` §6.1 was looking for.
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
them (they are `undefined` in `RateLimitState`, not `null`).

#### `grb capabilities`

- **Arguments:** none.
- **Flags:** globals only; `--raw` is rejected (`UsageError`).
- **Behaviour:** prints the **Capability matrix** of the selected Host (`01` §1.1, ADR G). It
  contacts the host only if the capability set requires a probe; in v1 the matrix is static
  per Adapter and **no network call is made**. The Remote must still resolve, because the
  matrix is reported *for the selected Host*.
- **Text output:** two columns, `CAPABILITY` and `SUPPORTED` (`yes` / `no`):

```
CAPABILITY                        SUPPORTED
repo.list                         yes
repo.get                          yes
pull_request.list                 yes
pull_request.get                  yes
pull_request.create               yes
pull_request.merge                yes
pull_request.draft                yes
pull_request.reviewers            yes
issue.list                        yes
issue.get                         yes
issue.create                      yes
issue.update                      yes
issue.transfer                    no
comment.list                      yes
comment.create                    yes
label.list                        yes
label.create                      yes
label.update                      no
milestone.assign                  no
```

- **JSON output:**

```json
{
  "host": "gitlab",
  "capabilities": [
    { "name": "repo.list", "supported": true },
    { "name": "pull_request.draft", "supported": true },
    { "name": "issue.transfer", "supported": false, "reason": "not supported by gitlab" }
  ]
}
```

`reason` is present only when `supported` is `false`. The `name` values are the canonical
capability identifiers; `02` §5.1–§5.5 records which host supports which.

> **Assumption:** the exact capability identifier vocabulary and the `provider.capabilities()`
> signature are owned by issue #6. This section fixes the **CLI rendering** of that matrix and
> the identifier spelling used above (dot-separated `<resource>.<operation>` in kebab-case
> segments). If #6 chooses different identifiers, the CLI renders whatever #6 defines; the JSON
> *shape* above stays.

#### `grb repo list`

- **Arguments:** none.
- **Flags:** `--owner <account>` (default: `remote.account`), `--visibility <public|private|internal>`
  (default: all), plus `--limit`, `--cursor`, `--all`.
- **Behaviour:** lists the repositories visible to the credential: the authenticated user's
  repositories on GitHub (`GET /user/repos`), the membership projects on GitLab
  (`GET /projects?membership=true`). `--owner` narrows to one account
  (`GET /orgs/{org}/repos`, `GET /groups/{id}/projects`).
- **Text output:** columns `FULL NAME`, `VISIBILITY`, `DEFAULT BRANCH`, `LANGUAGE`, `STARS`,
  `UPDATED`. `FULL NAME` is `Repo.fullName`; `UPDATED` is `Repo.updatedAt` truncated to
  `YYYY-MM-DD`.
- **JSON output:** the list envelope (§4.3) with `items` = `Repo[]` verbatim.

#### `grb repo view <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** globals only (`--raw` allowed).
- **Behaviour:** `GET /repos/{owner}/{repo}` / `GET /projects/{id}` → one `Repo`.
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

`-` is printed for `null` and for `undefined`; `[]` is printed as an empty list.
- **JSON output:** the `Repo` object verbatim (`02` §2.7).

#### `grb pull-request list <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--state <open|closed|merged|all>` (default `open`), `--author <login>`,
  `--assignee <login>`, `--reviewer <login>`, `--label <name>` (repeatable), `--base <branch>`,
  `--head <branch>`, `--draft` (only drafts), `--search <text>`, `--sort <created|updated|comments>`
  (default `created`), `--desc` (descending; default ascending), plus `--limit`, `--cursor`,
  `--all`.
- **Behaviour:** `GET /repos/{owner}/{repo}/pulls?state=…` /
  `GET /projects/{id}/merge_requests?state=…`.
- **Text output:** columns `NUMBER`, `STATE`, `TITLE`, `AUTHOR`, `SOURCE`, `TARGET`, `LABELS`,
  `UPDATED`. `STATE` is the canonical `open` / `closed` / `merged`; `LABELS` is a
  comma-separated list of `Label.name` (`-` when empty).
- **JSON output:** the list envelope with `items` = `PullRequest[]` verbatim.

#### `grb pull-request show <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Behaviour:** one `PullRequest`.
- **Text output:** key/value block over the canonical `PullRequest` fields (`number`, `title`,
  `state`, `draft`, `author`, `assignees`, `reviewers`, `labels`, `milestone`, `sourceRef`,
  `targetRef`, `sourceSha`, `targetSha`, `createdAt`, `updatedAt`, `closedAt`, `mergedAt`,
  `mergedBy`, `mergeCommitSha`, `commentsCount`, `locked`, `url`, `uid`).
- **JSON output:** the `PullRequest` object verbatim (`02` §2.8).

#### `grb pull-request create <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--title <text>` (**required**), `--body <text>` / `--body-file <path>`
  (`-` = stdin; `--body-file` wins over `--body`), `--base <branch>` (default: the
  repository's default branch; required if the repository is empty), `--head <branch>`
  (**required**), `--draft`, `--assignee <login>` (repeatable), `--reviewer <login>`
  (repeatable), `--label <name>` (repeatable).
- **Behaviour:** `POST /repos/{owner}/{repo}/pulls` / `POST /projects/{id}/merge_requests`.
  The created pull request is fetched back with a `GET` so the emitted object carries the
  canonical `id`, `uid`, `state`, and `labels` — the POST response alone is not canonical.
- **Text output:** `created pull request #12 zhu181/git-remote-bridge!12` followed by the same
  key/value block as `pull-request show`.
- **JSON output:** the `PullRequest` object verbatim.

#### `grb pull-request merge <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--method <merge|squash|rebase>` (default: the host's default merge method; the
  field is omitted from the request when the flag is absent), `--delete-branch` (default
  off; maps to GitHub's delete-branch-on-merge and GitLab's remove-source-branch),
  `--commit-title <text>`, `--commit-message <text>`, `--yes` (skip the confirmation prompt).
- **Behaviour:** `PUT /repos/{owner}/{repo}/pulls/{number}/merge` /
  `PUT /projects/{id}/merge_requests/{iid}/merge`. A pull request that is not mergeable
  (closed, already merged, conflicting) → `ConflictError` (exit `3`). A merge method the Host
  does not support → `CapabilityUnsupportedError` (exit `2`).
- **Text output:** `merged pull request #12 (squash, merge commit 0a1b2c3)` followed by the
  `pull-request show` key/value block.
- **JSON output:** the `PullRequest` object verbatim, fetched after the merge so `state`,
  `mergedAt`, `mergedBy`, and `mergeCommitSha` are populated.

#### `grb issue list <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--state <open|closed|all>` (default `open`), `--author <login>`,
  `--assignee <login>` (repeatable), `--label <name>` (repeatable), `--search <text>`,
  `--sort <created|updated|comments>` (default `created`), `--desc`, plus `--limit`,
  `--cursor`, `--all`.
- **Behaviour:** `GET /repos/{owner}/{repo}/issues` (entries carrying a `pull_request` object
  are filtered out by the adapter — `02` §6 N1) / `GET /projects/{id}/issues?scope=all`.
- **Text output:** columns `NUMBER`, `STATE`, `TITLE`, `AUTHOR`, `ASSIGNees` → `ASSIGNEES`,
  `LABELS`, `UPDATED`.
- **JSON output:** the list envelope with `items` = `Issue[]` verbatim.

#### `grb issue show <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form `owner/repo#n`, or `--number`).
- **Text output:** key/value block over the canonical `Issue` fields (`number`, `title`,
  `state`, `stateReason`, `author`, `assignees`, `labels`, `milestone`, `createdAt`,
  `updatedAt`, `closedAt`, `closedBy`, `commentsCount`, `locked`, `url`, `uid`).
- **JSON output:** the `Issue` object verbatim (`02` §2.9).

#### `grb issue create <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--title <text>` (**required**), `--body <text>` / `--body-file <path>`,
  `--assignee <login>` (repeatable), `--label <name>` (repeatable).
- **Behaviour:** `POST /repos/{owner}/{repo}/issues` / `POST /projects/{id}/issues`. The
  issue is fetched back after creation so the emitted object is canonical.
- **Text output:** `created issue #7 zhu181/git-remote-bridge#7` followed by the `issue show`
  key/value block.
- **JSON output:** the `Issue` object verbatim.

#### `grb issue update <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--title <text>`, `--body <text>` / `--body-file <path>`,
  `--state <open|closed>`, `--add-assignee <login>` (repeatable),
  `--remove-assignee <login>` (repeatable), `--add-label <name>` (repeatable),
  `--remove-label <name>` (repeatable).
- **Behaviour:** `PATCH /repos/{owner}/{repo}/issues/{number}` /
  `PUT /projects/{id}/issues/{iid}`. Assignment and label changes are computed by the
  adapter from the current state, so `--add-assignee` and `--remove-assignee` may be combined
  in one call. At least one mutating flag is required; none → `UsageError`. A closed issue may
  be reopened with `--state open`.
- **Text output:** `updated issue #7 zhu181/git-remote-bridge#7` followed by the `issue show`
  key/value block.
- **JSON output:** the `Issue` object verbatim, fetched after the update.

#### `grb comment list <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--kind <issue|pull-request>` (default: `issue` for a bare number; implied by the
  uid form), plus `--limit`, `--cursor`, `--all`.
- **Behaviour:** `GET /repos/{owner}/{repo}/issues/{number}/comments` /
  `GET /projects/{id}/issues/{iid}/notes` /
  `GET /projects/{id}/merge_requests/{iid}/notes`.
- **Text output:** columns `ID`, `AUTHOR`, `CREATED`, `BODY`. `BODY` is the first line of the
  body, truncated to 60 characters, with newlines replaced by a space; the full body is never
  printed in a table (use `--json` for the whole body).
- **JSON output:** the list envelope with `items` = `Comment[]` verbatim.

#### `grb comment create <repo-ref> <number>`

- **Arguments:** `<repo-ref>`, `<number>` (or the uid form, or `--number`).
- **Flags:** `--kind <issue|pull-request>` (same default rule), `--body <text>` /
  `--body-file <path>` (`-` = stdin). One of `--body` / `--body-file` is required; an empty
  body → `ValidationError`.
- **Behaviour:** `POST /repos/{owner}/{repo}/issues/{number}/comments` /
  `POST /projects/{id}/issues/{iid}/notes`.
- **Text output:** `created comment 555 on zhu181/git-remote-bridge#7` followed by the
  `id`, `author`, and `createdAt` lines.
- **JSON output:** the `Comment` object verbatim (`02` §2.10).

#### `grb label list <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--limit`, `--cursor`, `--all`.
- **Text output:** columns `NAME`, `COLOR`, `DESCRIPTION`. `COLOR` is printed without the
  leading `#`; `-` when `Label.color` is `null`.
- **JSON output:** the list envelope with `items` = `Label[]` verbatim.

#### `grb label create <repo-ref>`

- **Arguments:** `<repo-ref>` (required).
- **Flags:** `--name <name>` (**required**), `--color <hex>` (6 hex digits, **without** the
  leading `#`; optional — the host default is used when absent), `--description <text>`
  (optional).
- **Behaviour:** `POST /repos/{owner}/{repo}/labels` /
  `POST /projects/{id}/labels`. An existing label with the same name → `ConflictError`
  (exit `3`). A colour the Host rejects → `ValidationError` (exit `2`).
- **Text output:** `created label 'bug' on zhu181/git-remote-bridge` followed by the
  `name` / `color` / `description` lines.
- **JSON output:** the `Label` object verbatim.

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
- `undefined` fields are **omitted** from the JSON (JSON has no `undefined`). `null` fields
  are emitted as `null`. This is the distinction fixed by `02` §I4.
- `raw` is emitted **only** when `--raw` is given. It is the `RawEnvelope` object verbatim
  (`host`, `source`, `payload`, `fetchedAt`).
- The CLI adds **no** wrapper object around a single resource: `grb repo view … --json` prints
  the `Repo` object at the top level, not `{"repo": {...}}`. The wrapper shape exists only for
  list results (§4.3) and for the composite commands (`remote`, `config`, `capabilities`),
  whose output is not a canonical resource.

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
- `cursor` is the opaque Cursor for the next page, or `null` when there is no next page.
  The CLI never interprets a cursor and never derives one from an offset.
- With `--all`, the CLI follows the cursor chain until it is exhausted and emits **one**
  envelope whose `items` is the concatenation of all pages and whose `cursor` is `null`.
- The cursor string is base64-ish and opaque; clients must pass it back verbatim via
  `--cursor`.

### 4.4 Pagination flags and their interaction

| Flag | Effect |
|---|---|
| `--limit <n>` | page size for the next request; default `30`. |
| `--cursor <token>` | start at the position the cursor names. |
| `--all` | fetch every page and emit one combined envelope. |

- `--cursor` and `--all` are mutually exclusive → `UsageError` (exit `2`).
- `--limit` is a *per-request* page size, not a total. `--all` may therefore produce far more
  than `n` items.
- A cursor is only meaningful for the **same** remote, the **same** command, and the **same**
  filters. It is not portable across remotes or hosts and is not stable across calls
  (ADR E).
- The CLI never paginates a single-resource command.

### 4.5 Table rendering rules

1. Columns are fixed per command (§3.3) and are a projection of canonical fields.
2. `null` and `undefined` both render as `-`.
3. Empty arrays render as an empty cell; empty strings render as an empty cell.
4. A cell is truncated to 60 characters and suffixed with `…`; the full value is always
   available in `--json`. The `BODY` column of `comment list` is truncated to 60 characters
   *without* an ellipsis suffix.
5. A table is never wider than the terminal; columns beyond the width are dropped from the
   right, in reverse order of priority (the leftmost columns — the identifying ones — are
   kept). When stdout is not a TTY, no truncation is applied and the full table is printed.
6. Column headers are upper-case in table mode (`NUMBER`, `TITLE`).
7. Colour, when enabled, is limited to the header row and to the `STATE` column
   (`open`/`closed`/`merged`); it never changes the text content.

### 4.6 stdout / stderr split

| Stream | Content |
|---|---|
| stdout | the command's result: the table, the JSON document, or the one-line scalar. Nothing else. |
| stderr | warnings, progress notes (`--verbose`), debug logs (`-vv`), and the error report. |

In `--json` mode, stdout contains **only** the JSON document, so `grb … --json | jq` is always
safe. In table mode, the result is also on stdout, so `grb repo list | wc -l` works.

---

## 5. Exit codes

Exit codes are produced by a single mapping table in `packages/cli/src/exit-codes.ts`, keyed on
the canonical error class (issue #10 owns the class names; this table is the CLI's proposed
mapping, consistent with `05-transport.md` §8.3).

| Code | Name | Canonical error classes | Meaning |
|---|---|---|---|
| `0` | success | — | The command completed. |
| `1` | internal | `InternalError` | An unexpected bridge error (a bug). A stack trace is printed only with `-vv`. |
| `2` | usage / config / invalid request | `UsageError`, `ConfigNotFoundError`, `ConfigInvalidError`, `RemoteNotFoundError`, `AmbiguousRemoteError`, `CredentialNotFoundError`, `CredentialHostMismatchError`, `RepoRefInvalidError`, `RepoHostMismatchError`, `ValidationError`, `CapabilityUnsupportedError` | The request was rejected before or during validation. Nothing was changed on the host. |
| `3` | conflict | `ConflictError` | The host refused the change because of a conflict (already merged, label exists, edit conflict). |
| `4` | not found | `NotFoundError` | The resource does not exist (or is invisible to the credential). |
| `70` | upstream | `UpstreamError` | The host failed, the network failed, or the response was malformed. |
| `75` | rate limited | `RateLimitError` | The host's rate limit was hit. The message includes the retry delay when known. |
| `77` | authentication / permission | `AuthError`, `PermissionError` | The credential was rejected (401) or lacks permission (403). |
| `124` | timeout | `TimeoutError` | The request timed out (30 s default, `05` §10.1). |
| `130` | interrupted | — | The process received SIGINT. |

Rules:

- **E1 — One code per error class**, independent of the message. The code is derived from the
  error's class, never from parsing its message.
- **E2 — A non-zero exit always prints a diagnostic to stderr.** A command that fails prints
  nothing to stdout (except a JSON error document, see §6.3).
- **E3 — Exit code 2 means "the request was malformed or misconfigured"; nothing happened on
  the host.** Codes 3, 4, 70, 75, 77, and 124 may follow a partial side effect (for example a
  comment created but the follow-up fetch failed); the message says which.

> **Divergence recorded.** `03-remote-addressing.md` §5 says "CLI: exit code 2 for
> configuration errors, 3 for authentication errors", while `05-transport.md` §8.3 maps
> authentication to `77` and conflict to `3`. This section follows `05` (the later, more
> specific table): configuration errors → `2`, authentication → `77`, conflict → `3`. The
> `03` remark is a placeholder that its own text defers to the error-taxonomy ticket.

---

## 6. Errors

### 6.1 Text mode

```
error: repository 'zhu181/git-remote-bridge' not found
```

With a cause, the CLI prints the cause on the next line:

```
error: failed to merge pull request #12
  cause: pull request is not mergeable (conflicting changes)
```

When the error carries an actionable hint, the hint is printed on a third line:

```
error: no remote configured
  hint: run 'grb remote add --name gh-main --host github --account <you> --token-env GITHUB_TOKEN'
```

### 6.2 Exit codes and hints

| Class | Exit | Typical hint |
|---|---|---|
| `RemoteNotFoundError` | 2 | list the configured Remote names, or `grb remote list` |
| `AmbiguousRemoteError` | 2 | list the candidates with their host and account; suggest `--remote` |
| `CredentialNotFoundError` | 2 | name the environment variables that would satisfy it |
| `RepoHostMismatchError` | 2 | name a configured Remote whose host matches the reference host |
| `RateLimitError` | 75 | the retry delay, when the host reported one |
| `NotFoundError` | 4 | the exact resource and the remote used |
| `ConflictError` | 3 | what conflicts |

### 6.3 JSON mode

With `--output json`, the error is reported as a JSON document on **stderr** (stdout stays
empty, so a consumer parsing stdout sees no partial data):

```json
{
  "error": {
    "type": "NotFoundError",
    "code": "not_found",
    "message": "repository 'zhu181/git-remote-bridge' not found",
    "host": "github",
    "remote": "gh-main",
    "status": 404,
    "requestId": "ABC:123",
    "hint": null,
    "details": null
  }
}
```

- `type` is the canonical error class name; `code` is its stable kebab-case identifier.
- `host`, `remote`, `status`, `requestId` are omitted when unknown.
- `hint` is a string or `null`; `details` is an object or `null`.
- The token never appears in `message`, `details`, or anywhere else (§7).

---

## 7. Secrets never appear in output

Rules, enforced by the CLI layer and by the transport's redaction (`05` §9.3):

1. **S1 — The token value is never printed.** Not in `remote show`, not in `remote list`, not in
   a config dump, not in an error message, not in a `--verbose` log line. Only the *source* is
   shown: `env:GITHUB_TOKEN`, `file:/path`, `inline`, `none`.
2. **S2 — `--token <value>` is accepted but never echoed**, and the CLI prints a one-line
   warning to stderr when it is used:
   `warning: --token places the credential in your shell history; prefer --token-env`.
   The warning is suppressed by `--quiet`.
3. **S3 — The CLI redacts anything that looks like a credential before printing it.** The
   token that was resolved for the current command is replaced with `<redacted>` in every
   rendered string, in addition to the transport's header/query/body redaction.
4. **S4 — `grb remote show` never includes a token field**, even when the config stores one
   inline; it reports `credentialSource: "inline"`.
5. **S5 — Error bodies are redacted** before being shown: the transport already redacts
   `token`, `access_token`, `private_token`, `password`, `secret`, `client_secret`,
   `authorization`, and `private-token` fields, and the CLI applies the same list again to
   any host text it renders.
6. **S6 — `raw` payloads are the user's explicit request** and are printed verbatim, but the
   CLI still applies the redaction of S3 to the rendered payload. A host payload that
   contained a credential is therefore not a leak channel.
7. **S7 — The config file path may be printed** (`grb config path`); the config file's
   *contents* are never printed by the CLI. There is no `grb config dump` command.
8. **S8 — `--verbose`/`-vv` logs** contain the method, redacted path, status, duration,
   attempts, and request id — never headers, never bodies (`05` §9.1).

---

## 8. Discovery: how a human finds remotes and capabilities

| Question | Command |
|---|---|
| Which remotes exist? | `grb remote list` |
| What is in a remote (host, account, credential source)? | `grb remote show <name>` |
| Is a remote usable? | `grb remote check <name>` (no network call) |
| Which remote am I using right now? | `grb remote list` (the `*` marker) and the `default` field of `grb remote show <name>` |
| Which host does this resolve to? | `grb repo view … --verbose` prints the resolved remote; `grb capabilities` names the host explicitly |
| What can this host do? | `grb capabilities` |
| What commands exist? | `grb --help`, `grb help <command>`, `grb <group> --help` |
| Which host does a reference belong to? | The host is *never* inferred from a bare `owner/repo`; `grb repo view owner/repo --host github` pins it, and a URL reference must agree with the Remote's host (`03` P3). |

Additional rules:

- **D1 — Every error names the candidates.** `RemoteNotFoundError` lists the configured
  Remote names; `AmbiguousRemoteError` lists them with host and account; `RepoHostMismatchError`
  names a Remote whose host matches.
- **D2 — `grb remote list` is cheap and offline.** It never contacts a host, so it is safe in a
  script or before any credential exists.
- **D3 — `grb capabilities` reports the matrix for the *selected* Remote's host**, so a user
  with two Remotes can compare them by running the command once per Remote.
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

# What can GitLab do?
$ grb -r gl-main capabilities
CAPABILITY                        SUPPORTED
repo.list                         yes
...
issue.transfer                    no

# List open issues, machine-readable, first page only.
$ grb issue list zhu181/git-remote-bridge --state open --limit 2 --json
{
  "items": [ { "id": "1234567", "uid": "zhu181/git-remote-bridge#4", "host": "github", "…": "…" } ],
  "cursor": "eyJvIjo0LCJpZCI6MTIzNDU2N30"
}

# Same, as a human sees it.
$ grb issue list zhu181/git-remote-bridge --state open
NUMBER  STATE  TITLE                                     AUTHOR   ASSIGNEES  LABELS           UPDATED
4       open   Canonical model: field-level mapping      zhu181  -          wayfinder:task  2026-03-02
```

---

## 10. Assumptions

1. **Binary name `grb`** and the global flags of §2 are taken from `03-remote-addressing.md`
   §8.2 unchanged. `03` lists only the resolution-related globals; §2 adds the presentation
   globals (`--output`, `--json`, `--raw`, `--limit`, `--cursor`, `--all`, `--quiet`,
   `--verbose`, `--no-color`, `--color`) which no earlier section contradicts.
2. **`--limit` default 30.** Stated here as a default; the Provider's default page size may
   override it for a host, and the adapter clamps to the host maximum.
3. **The JSON output is the canonical model verbatim**, with `undefined` omitted and `null`
   kept. A CLI-specific wrapper for single resources was rejected so that the CLI and the SDK
   return the same object.
4. **Exit codes follow `05-transport.md` §8.3**, extended with configuration errors at `2`,
   internal errors at `1`, and SIGINT at `130`. This supersedes the placeholder remark in
   `03` §5 (see the divergence note in §5).
5. **Issue #10 owns the canonical error class names and the final exit-code table.** The names
   used here (`AuthError`, `PermissionError`, `NotFoundError`, `ConflictError`,
   `ValidationError`, `RateLimitError`, `UpstreamError`, `TimeoutError`,
   `CapabilityUnsupportedError`, `InternalError`, plus the config errors from `03` §5) are
   taken from `05` §8.3 and `03` §5; if #10 renames them, this section's table is updated
   mechanically.
6. **Mutating commands fetch after writing.** `create`, `update`, and `merge` re-read the
   resource so the emitted object is a complete canonical resource (with `id`, `uid`, `state`,
   `labels`, `mergedAt`, …). This costs one extra request per mutation.
7. **`--raw` is global** and applies to every resource-returning command; it sets
   `includeRaw: true` on the adapter call, per `02` §I6.
8. **Milestone assignment is not exposed in the v1 CLI.** `MilestoneRef` is a value object
   (`02` §2.5) and the Provider does not fetch milestones, so `--milestone` on
   `issue create` / `pull-request create` is deferred to v1.1 rather than emitting a
   half-populated `MilestoneRef`.
9. **Pull-request update and pull-request comment/review operations are out of the v1 CLI**,
   because the v1 endpoint map (`02` §6) contains no "update pull request" operation and
   GitHub review comments are not canonical `Comment`s (`02` §2.10). `grb pull-request update`
   therefore does not exist; adding it requires a Provider operation first (issue #6).
10. **`--all` follows the cursor chain eagerly**, with no upper bound on the number of pages.
    A host that misbehaves and always returns a cursor would loop forever; v1 does not guard
    against this (the Provider owns cursor termination).
11. **The capability identifier vocabulary** (`repo.list`, `pull_request.merge`, …) is this
    section's proposal; issue #6 owns the Provider's `capabilities()` signature. The CLI
    renders whatever the Provider returns, in the shape of §3.3.
12. **`grb remote rate-limit` performs one authenticated request** to obtain a rate-limit
    state; it is the command `05` §6.1 was looking for under a different name (§3.3,
    `remote show`).
13. **`RepoRef` name collision.** `02-canonical-model.md` §2.4 defines the canonical `RepoRef`
    embedded in resources (`host`, `id`, `uid`, `fullName`, `url`), while
    `03-remote-addressing.md` §4.3 defines a resolving `RepoRef` (`host`, `owner`, `name`,
    `account`). The CLI uses the **canonical** `RepoRef` in its JSON output and the
    **resolving** one only internally as the input grammar; this section does not rename
    either.
14. **`Comment.parent.kind`** is the canonical discriminator (`issue` | `pull_request`). The
    CLI's `--kind` flag exists only because a bare number cannot express it on GitHub
    (shared number space); the CLI does not use `--kind` in its output.

---

## 11. Open points for other tickets

- Issue #6 (Provider interface): the exact operation names the CLI calls, the
  `capabilities()` signature, and the final capability identifiers.
- Issue #10 (error taxonomy): the canonical error class names and the final exit-code /
  HTTP-status table. This section's table is the CLI's proposal and is expected to converge
  onto #10's.
- Issue #12 (spec assembly): this section's command tree is the CLI slice of the
  implementation plan.
