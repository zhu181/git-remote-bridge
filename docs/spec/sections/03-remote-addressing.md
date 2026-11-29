# 03 — Remote addressing: resolving a named remote to host, credentials, and account

Scope: this section fixes **how a user names a repository** and **how that name resolves to a
host, a credential, and an account**. It defines the local config file, the schema of a remote
entry, credential referencing, precedence rules, remote selection on the CLI and in the SDK, and
the repository reference grammar inside a remote.

Status: proposed. Binding for the rest of the spec. Transport-level credential consumption is
owned by `05-transport.md` (§4 there references this section).

Related tickets: #5 (this ticket), #1 (parent map). Vocabulary is fixed by
`01-vocabulary-and-adrs.md`: **Host**, **Remote**, **Account**, **Credential**, **Provider**,
**Adapter**, **Canonical model**.

---

## 1. Overview and invariants

A user says "which repository" to the bridge with a **repository reference** (resolved to a `ResolvedRepoRef`):

```
owner/repo
https://github.com/owner/repo
git@github.com:owner/repo.git
```

The reference alone does **not** name a host: the same `owner/repo` may exist on GitHub and on
GitLab. The **remote** supplies the host, the credential, and the default account. Therefore every
addressed repository resolves as a triple:

```
(host, credential, account)  +  (owner, repo)   →   exactly one repository on exactly one host
```

Invariants:

1. **I1 — One host, one credential.** A resolution names exactly one `HostId` and exactly one
   `Credential` (`{ host, token, kind }`, per `05-transport.md` §4.1). Two hosts are never mixed
   in one request.
2. **I2 — The credential belongs to the host.** A `Credential` whose `host` differs from the
   resolved host is a configuration error (`CredentialHostMismatchError`), never a silent retry on
   the other host.
3. **I3 — Determinism.** Given the same config file, environment, and call arguments, resolution
   yields the same result. No network call is made during resolution — no `/user` probe, no
   auto-discovery of the account.
4. **I4 — Account is a default, not a lock.** `remote.account` is the *default owning account*.
   A repository reference whose owner differs resolves to that owner, using the *same* credential;
   the bridge never silently re-selects a remote (see §7.3).
5. **I5 — Secrets never travel in the config by default.** The config file stores a *pointer* to
   a credential (environment variable name, or file path), not the secret (§6).
6. **I6 — Explicit beats implicit.** Every resolution order in this document is total: if no rule
   matches, resolution fails with a typed error listing the candidates. It never guesses.

---

## 2. The config file

### 2.1 Location

The config file is a single JSON document. Resolution order (first existing file wins):

| Order | Path | Notes |
|---|---|---|
| 1 | `--config <path>` (CLI) / `configPath` option (SDK) | Absolute or relative to CWD. |
| 2 | `$GRB_CONFIG` | Same semantics as (1). |
| 3 | `$XDG_CONFIG_HOME/git-remote-bridge/config.json` | `XDG_CONFIG_HOME` defaults to `~/.config`. |
| 4 | `~/.config/git-remote-bridge/config.json` | Used when `XDG_CONFIG_HOME` is unset. |
| 5 | `~/.git-remote-bridge.json` | Legacy/fallback path, probed last. |

**Default (decisive):** if none of these exists, the bridge starts with an **empty config** — no
remote, no default — and every command that needs a remote fails with
`RemoteNotFoundError` ("no remotes configured"). The bridge never creates the file implicitly.

### 2.2 Format

- **JSON**, strict (`JSON.parse` semantics). No comments, no trailing commas, no YAML/INI dialects.
  The file is hand-editable; `grb remote add` writes it back with 2-space indentation and a
  trailing newline.
- **Encoding:** UTF-8, no BOM.
- **Extension:** `.json` — the loader does not inspect the extension.
- **Permissions:** on POSIX the loader warns (does not fail) when the file mode is wider than
  `0600`, i.e. when it is group- or world-readable. On Windows the check is skipped. The
  recommended creation is `chmod 600 ~/.config/git-remote-bridge/config.json`.
- **Size:** no hard limit; files above 1 MiB are rejected with `ConfigInvalidError`.

Rationale (git-style INI was considered): INI cannot express a nested `remotes` map cleanly, and
the config is edited by machines as much as humans. JSON keeps one representation across the CLI,
the SDK, and the HTTP server, and it is directly embeddable in the server's own config.

### 2.3 File schema

```jsonc
{
  "$schema": "https://git-remote-bridge.dev/schema/config.v1.json", // optional, informational
  "version": 1,                       // required, integer, must be 1 in v1
  "defaultRemote": "gh-main",         // optional, string: name of a remote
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
      "tokenKind": "oauth",
      "apiBaseUrl": "https://gitlab.example.com",
      "apiVersion": "v4"
    }
  }
}
```

Top-level fields:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `version` | integer | **yes** | Config schema version. `1` in v1. Any other value → `ConfigInvalidError`. |
| `remotes` | object | yes (may be `{}`) | Map from remote name → remote entry (§3). |
| `defaultRemote` | string | no | Remote used when the caller does not name one and no other rule applies (§8.1). |
| `$schema` | string | no | Ignored by the loader; editor hint only. |

Unknown top-level keys are **rejected** with `ConfigInvalidError` (strictness catches typos like
`remote:` for `remotes:`). Unknown keys **inside a remote entry** are rejected with the same
error. This is deliberate: a silently ignored `tokenEnvs` typo would surface as a confusing
authentication failure later.

### 2.4 Worked example (complete, valid, minimal)

```json
{
  "version": 1,
  "defaultRemote": "gh-main",
  "remotes": {
    "gh-main": {
      "host": "github",
      "account": "zhu181",
      "tokenEnv": "GITHUB_TOKEN"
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

A user with `GITHUB_TOKEN` and `GITLAB_TOKEN` exported can now say:

```sh
grb repo view zhu181/git-remote-bridge      # GitHub, via gh-main
grb --remote gl-main repo view acme/webapp  # GitLab, via gl-main
```

---

## 3. The remote entry schema

A **remote** is a named local binding of a host, a credential, and a default account.

```ts
export type HostId = 'github' | 'gitlab';

export type TokenKind =
  | 'pat'          // classic personal access token / API token
  | 'fine-grained' // GitHub fine-grained PAT
  | 'oauth'        // OAuth2 access token (GitHub App user token, GitLab OAuth2)
  | 'job'          // CI job token (GitLab only)
  | 'installation'; // GitHub App installation token

export interface RemoteEntry {
  /** Host this remote talks to. Required. */
  host: HostId;
  /** Default owning account (user, org, group). Required unless the ref always names the owner. */
  account?: string;
  /** Name of an environment variable holding the token. Preferred credential pointer. */
  tokenEnv?: string;
  /** Path to a file whose first line is the token. Second choice. */
  tokenFile?: string;
  /** Inline token. Discouraged; requires a 0600 config file. */
  token?: string;
  /** Token kind. Required whenever a token is present; defaults to 'pat' with a warning. */
  tokenKind?: TokenKind;
  /** Override the API base URL (self-hosted GitLab, GitHub Enterprise). */
  apiBaseUrl?: string;
  /** API path prefix version, e.g. 'v4'. Default 'v4'. */
  apiVersion?: string;
}
```

Rules, in order of authority:

- **R1** `host` is required. There is no default host for a remote.
- **R2** `account` is required unless the remote is only ever used with references that name an
  owner. In practice: required. A remote without `account` is valid but every reference to it
  must be a full `owner/repo` or a URL.
- **R3** At most **one** of `tokenEnv`, `tokenFile`, `token` may be set. More than one →
  `ConfigInvalidError`. (`tokenKind` is metadata, not a source.)
- **R4** `tokenKind` defaults to `pat` when absent, and the loader emits one warning
  (`config: remote "gh-main" has no tokenKind; assuming "pat"`). This matches
  `05-transport.md` §4.4.
- **R5** `apiBaseUrl`, when present, must be an absolute `https://` URL (http allowed only for
  `localhost`/`127.0.0.1`/`*.local`). `apiVersion` defaults to `v4`.
- **R6** Remote names must match `^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$` and must be unique
  (JSON object keys are unique by definition). Names are case-sensitive.

### 3.1 Host defaults

| Host | `apiBaseUrl` default | `apiVersion` default | Account syntax |
|---|---|---|---|
| `github` | `https://api.github.com` | n/a (path prefix `''`, header `X-GitHub-Api-Version: 2022-11-28`) | single segment: user or org, e.g. `zhu181` |
| `gitlab` | `https://gitlab.com` | `v4` | full namespace path, e.g. `acme`, `acme/platform/web` |

---

## 4. Repository references

### 4.1 Grammar

A repository reference is one of:

```
owner/repo                     path form
repo                           path form, owner omitted → owner := remote.account
https://host/owner/repo(.git)  URL form
http://host/owner/repo(.git)   URL form (http only for localhost/private hosts)
git@host:owner/repo(.git)      SCP-like URL form
ssh://git@host/owner/repo(.git) URL form
```

GitLab nested groups: the owner is the full namespace path minus the last segment, e.g.
`acme/platform/web` → owner `acme/platform`, name `web`.

### 4.2 Parsing rules

- **P1** A path-form reference contains exactly one `/` or, for GitLab nested namespaces, the
  longest prefix that leaves a non-empty final segment. `owner` never contains a trailing `.git`.
- **P2** A path-form reference has **no** host. The host comes from the remote. The bridge never
  infers a host from a bare `owner/repo`.
- **P3** A URL-form reference yields a host. That host must equal the resolved remote's host;
  otherwise `RepoHostMismatchError` ("reference host github does not match remote host gitlab").
  The bridge does **not** switch remotes for you.
- **P4** The scheme `ssh`, `git`, and `http(s)` are all accepted in URL form; only the host and the
  `owner/repo` path matter. Credentials embedded in the URL (user:password@host) are
  rejected with `RepoRefInvalidError`.
- **P5** A trailing `/` and a trailing `.git` are stripped. A trailing `.git` on a path-form
  reference is also stripped (`owner/repo.git` → name `repo`).
- **P6** Case: repository names are compared case-insensitively for GitHub and
  case-sensitively for GitLab, following each host's own rules; the bridge passes the name
  through unchanged and lets the adapter deal with it. Owners are likewise passed through.

### 4.3 Resolved form

```ts
export interface ResolvedRepoRef {
  host: HostId;
  /** Full owner/namespace path, e.g. 'zhu181' or 'acme/platform'. */
  owner: string;
  /** Repository name, e.g. 'git-remote-bridge'. */
  name: string;
  /** Effective owning account: the owner when the reference names one, else remote.account. */
  account: string;
}
```

`ResolvedRepoRef.account` equals `owner` unless the reference was the bare `repo` form, in which case it
equals `remote.account`. Both are carried so adapters that need a distinct "namespace" vs
"account" concept (GitLab) have both.

> **Naming note.** `ResolvedRepoRef` (here) is the *addressing* form: a reference resolved against a
> remote. The canonical model's embedded handle — `RepoRef` in `02-canonical-model.md` §2.4 — is a
> different type with `id`/`uid`/`fullName`/`url`. They are deliberately not the same type and are
> never used interchangeably.

---

## 5. Resolution pipeline

Given (a) a config, (b) an environment, (c) per-call overrides, and (d) an optional repository
reference, resolution runs these steps in order and stops at the first that yields a result:

```
Step 1  Load config      → BridgeConfig              (file discovery, §2.1; parse + validate)
Step 2  Select remote    → RemoteEntry               (§8)
Step 3  Resolve credential → Credential {host,token,kind}   (§6)
Step 4  Resolve repo ref → ResolvedRepoRef            (§4, §7)
```

Each step has exactly one failure mode and one typed error:

| Step | Error | Meaning |
|---|---|---|
| 1 | `ConfigNotFoundError` | `--config`/`GRB_CONFIG` pointed at a missing file. (Absent default paths are *not* an error.) |
| 1 | `ConfigInvalidError` | Malformed JSON, wrong `version`, unknown key, bad remote entry, duplicate credential source. |
| 2 | `RemoteNotFoundError` | Named remote does not exist. |
| 2 | `AmbiguousRemoteError` | More than one candidate and no selector; lists candidates. |
| 3 | `CredentialNotFoundError` | No credential source resolved for the remote. |
| 3 | `CredentialHostMismatchError` | Resolved credential's host ≠ remote host. |
| 4 | `RepoRefInvalidError` | The reference is malformed or unsupported. |
| 4 | `RepoHostMismatchError` | URL-form reference names a different host than the remote. |

All of these are the normalized typed errors of the spec; surfaces map them to exit codes and
HTTP statuses. The final mapping is fixed in `09-errors.md` §7.2 (CLI exit codes) and §8.2
(HTTP statuses) — configuration and credential errors map to exit code **69**, addressing
errors (unknown or ambiguous remote, malformed repository reference) to exit code **64**,
and authentication or authorization errors to exit code **77**. Nothing else here decides
exit codes.

---

## 6. Credentials

### 6.1 Referencing a credential

A remote points at a credential; it does not contain one, except as a discouraged last resort.

| Pointer | Field | How it is read | Recommendation |
|---|---|---|---|
| Environment variable | `tokenEnv: "GITHUB_TOKEN"` | `process.env[tokenEnv]`; the value is the token, trimmed of trailing newline. | **Preferred.** Works with CI secret injection, 1Password/`pass` wrappers, `direnv`. |
| File | `tokenFile: "~/.config/git-remote-bridge/tokens/gh"` | First line of the file, trimmed. `~` is expanded. | Good for OS keychain exports and offline machines. |
| Inline | `token: "ghp_..."` | Literal. | **Discouraged.** Allowed only when the config file mode is `0600`; otherwise the loader warns (`config: inline token in remote "gh-main" but file mode is 0644`) and continues. |

OS keychain integration (`tokenCommand`, e.g. `security find-generic-password`) is **not** in v1;
it is the natural v1.1 extension of `tokenFile`.

### 6.2 Credential resolution order

For the selected remote, the first source that yields a non-empty token wins:

1. `tokenEnv` (config) — the named environment variable.
2. `GRB_TOKEN` (environment) — a global override, used only if the remote defines no `tokenEnv`.
3. Per-host fallback environment variables:
   - host `github`: `GITHUB_TOKEN`, then `GH_TOKEN`.
   - host `gitlab`: `GITLAB_TOKEN`, then `GL_TOKEN`.
4. `tokenFile` (config).
5. `token` (config, inline).
6. → `CredentialNotFoundError`.

If nothing resolves → `CredentialNotFoundError` ("no credential for remote 'gh-main': set GITHUB_TOKEN
or add tokenEnv/tokenFile/token to the config").

### 6.3 Token kind

- `tokenKind` from the remote entry is used verbatim.
- If the remote has no `tokenKind` but the token came from a per-host fallback environment
  variable, the kind is inferred: `pat` for `GITHUB_TOKEN`/`GH_TOKEN`/`GITLAB_TOKEN`/`GL_TOKEN`.
- Otherwise the kind defaults to `pat` with a warning (R4).
- Per-call `tokenKind` overrides the config value.

### 6.4 Per-call token override

`--token` / `token:` accept a literal token; `--token-env NAME` / `tokenEnv:` accepts the name of
an environment variable to read the token from. `--token` on the CLI is discouraged (it lands in
shell history) but is supported for scripting; it takes precedence over every config-level source.

### 6.5 Never logged, never echoed

The resolved token never appears in CLI output, log lines, error messages, or the HTTP server's
request logs. `grb remote show <name>` prints the **source** (`env:GITHUB_TOKEN`, `file:…`,
`inline`) and never the value.

---

## 7. Precedence rules

Three layers contribute: **per-call overrides** (arguments), **environment variables**, and the
**config file**. Higher layers win.

### 7.1 Field-level precedence

For every resolvable field, first non-absent value in this order wins:

```
per-call override  >  environment variable  >  config file  >  built-in default
```

| Field | Per-call | Environment | Config | Default |
|---|---|---|---|---|
| config file path | `--config` | `GRB_CONFIG` | — | §2.1 discovery order |
| remote name | `--remote` | `GRB_REMOTE` | `defaultRemote` | single-remote fallback, else error |
| host | `--host` | `GRB_HOST` | `remote.host` | none (required) |
| account | `--account` | `GRB_ACCOUNT` | `remote.account` | owner from the reference, else error |
| token | `--token` | `GRB_TOKEN` | `tokenEnv`/`tokenFile`/`token` | host fallback env var |
| token kind | `--token-kind` | `GRB_TOKEN_KIND` | `remote.tokenKind` | `pat` (warn) |
| API base URL | `--api-base-url` | `GRB_API_BASE_URL` | `remote.apiBaseUrl` | host default (§3.1) |
| API version | `--api-version` | `GRB_API_VERSION` | `remote.apiVersion` | `v4` |

**Note on `GRB_HOST`/`GRB_ACCOUNT`:** these select *among* configured remotes (step 2 of §5); they
do not create an implicit remote. If no configured remote matches the requested host (and account,
if given), the error is `RemoteNotFoundError` listing the configured remotes.

### 7.2 Environment variables, complete list

| Variable | Meaning |
|---|---|
| `GRB_CONFIG` | Path to the config file. |
| `GRB_REMOTE` | Default remote name. |
| `GRB_HOST` | Default host filter when selecting a remote. |
| `GRB_ACCOUNT` | Default account filter when selecting a remote. |
| `GRB_TOKEN` | Global token override. |
| `GRB_TOKEN_KIND` | Global token kind override. |
| `GRB_API_BASE_URL` | Global API base URL override. |
| `GRB_API_VERSION` | Global API version override. |
| `GITHUB_TOKEN`, `GH_TOKEN` | Per-host token fallback for `github`. |
| `GITLAB_TOKEN`, `GL_TOKEN` | Per-host token fallback for `gitlab`. |

`GRB_*` variables are read at call time (not cached at process start) so a long-lived server
process picks up changes.

### 7.3 Account override and cross-account access

`--account`/`GRB_ACCOUNT`/per-call `account` set the **default owning account** for a reference
that does not name an owner (bare `repo` form). A reference that names an owner (`owner/repo` or a
URL) always wins over the default account — the owner in the reference is the account.

Using the same credential against a different owner is permitted (a PAT may have rights on
several orgs); the bridge does not verify access at resolution time (I3: no network call during
resolution). If the host later rejects the request, the host's 403/404 is translated by the
adapter as usual.

---

## 8. Selecting a remote

### 8.1 Selection order

Given a request, the remote is selected by the first rule that yields exactly one remote:

1. **Named remote.** `--remote <name>` (CLI) / `remote: '<name>'` (SDK) / `GRB_REMOTE`. If the name
   is unknown → `RemoteNotFoundError`.
2. **Per-call `host` (+ optional `account`)** → the unique configured remote with that host (and
   account, if given). Zero matches → `RemoteNotFoundError`; more than one → `AmbiguousRemoteError`
   listing candidates.
3. **Environment `GRB_HOST` / `GRB_ACCOUNT`** → same matching rule as (2).
4. **Config `defaultRemote`** → that remote.
5. **Single-remote fallback.** If the config contains exactly one remote, it is used.
6. **Otherwise** → `AmbiguousRemoteError`, listing every configured remote name and its host and
   account. The error message is actionable: it names the candidates.

The rule order is fixed; there is no host-name guessing and no "first remote in the file" rule.

### 8.2 CLI selection

Global flags, accepted before the subcommand by any CLI parser that supports global options
(the implementation places them on the root command and also accepts them after the subcommand):

```
grb [global flags] <command> [args]

Global flags:
  -r, --remote <name>        remote to use
      --host <host>          host filter: github | gitlab
      --account <account>    account filter
      --config <path>        config file path
      --token <token>        token override (discouraged)
      --token-env <name>     read the token from this environment variable
      --token-kind <kind>    pat | fine-grained | oauth | job | installation
      --api-base-url <url>   API base URL override
      --api-version <ver>    API version override
  -h, --help                 usage
  -v, --version              version
```

Selection order on the CLI is exactly §8.1: `--remote` wins over `--host`/`--account`, which win
over `GRB_REMOTE`, which wins over `defaultRemote`, which wins over the single-remote fallback.
`--host` combined with `--remote` is rejected: `ConfigInvalidError` ("--host and --remote are
mutually exclusive").

Remote-management commands (they never need a remote to be selected):

```
grb remote list [--json]                    list remotes: name, host, account, credential source
grb remote show <name> [--json]             show one remote, including the resolved credential source
grb remote add --name <name> --host <host> [--account <acct>] [--token-env <var>] [--token-kind <kind>]
grb remote remove <name>
grb remote set-default <name>
grb remote check <name>                      validate the remote: config + credential resolution only, no API call
```

`grb remote list` output (text):

```
NAME     HOST     ACCOUNT   CREDENTIAL
gh-main  github   zhu181    env:GITHUB_TOKEN
gl-main  gitlab   acme      env:GITLAB_TOKEN
```

`grb remote list --json` emits:

```json
{
  "remotes": [
    { "name": "gh-main", "host": "github", "account": "zhu181", "credentialSource": "env:GITHUB_TOKEN" },
    { "name": "gl-main", "host": "gitlab", "account": "acme", "credentialSource": "env:GITLAB_TOKEN" }
  ],
  "defaultRemote": "gh-main"
}
```

### 8.3 SDK selection

```ts
export interface RemoteSelector {
  /** Name of a configured remote. */
  remote?: string;
  /** Filter by host; must match exactly one remote. */
  host?: HostId;
  /** Filter by account; combined with host when both are given. */
  account?: string;
}

export interface BridgeOptions {
  /** Path to the config file; overrides `GRB_CONFIG`. */
  configPath?: string;
  /** An inline config; when given, the config file is not read at all. */
  config?: BridgeConfig;
  /** Remote selection (per-call overrides). */
  remote?: string;
  host?: HostId;
  account?: string;
  /** Per-call credential overrides. */
  token?: string;
  tokenEnv?: string;
  tokenKind?: TokenKind;
  /** Transport overrides. */
  apiBaseUrl?: string;
  apiVersion?: string;
  /** Environment to read variables from. Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
}

export function createBridge(options?: BridgeOptions): Bridge;

/**
 * The SDK's entry point: one resolved Remote bound to one Provider.
 * `Provider` is the interface of `04-provider-interface.md` §4.
 */
export interface Bridge {
  /** The resolved remote this bridge is bound to. */
  readonly remote: ResolvedRemote;
  /** The provider for that remote's host and credentials. */
  readonly provider: Provider;
}
```

`createBridge` is exported by the **SDK** package (`@git-remote-bridge/sdk`); the resolution
helpers below live in `packages/core` (`packages/core/src/config/`), because the CLI and the HTTP
server use them directly.

Usage:

```ts
// Named remote.
const gh = createBridge({ remote: 'gh-main' });

// Ad-hoc: host + account + token, no config file at all.
const adhoc = createBridge({
  host: 'github',
  account: 'zhu181',
  tokenEnv: 'GITHUB_TOKEN',
});

// Config-relative: use whichever remote the config's defaultRemote names.
const dflt = createBridge();

// Explicit resolution (no request issued).
const resolved = resolveRemote(loadConfig({ configPath }), { remote: 'gh-main' }, process.env);
// resolved.credential = { host: 'github', token: '…', kind: 'pat' }
```

Public helpers in `packages/core`:

```ts
export function loadConfig(options?: {
  configPath?: string;
  env?: Record<string, string | undefined>;
}): BridgeConfig;

export function resolveRemote(
  config: BridgeConfig,
  selector: RemoteSelector,
  env?: Record<string, string | undefined>,
): ResolvedRemote;

export function resolveRepoRef(ref: string, remote: ResolvedRemote): ResolvedRepoRef;
```

`ResolvedRemote`:

```ts
export interface ResolvedRemote {
  name: string;
  host: HostId;
  account?: string;
  credential: Credential;      // { host, token, kind }
  apiBaseUrl: string;
  apiVersion: string;
}
```

The SDK exposes the **same** resolution functions the CLI uses; the CLI is a thin argument parser
over `createBridge` / `resolveRemote`. The HTTP server resolves a remote per request from its own
config plus the request's `remote` query parameter or `X-GitRemote-Remote` header; when the server
runs with a single configured remote it uses it by default (§8.1 rule 5).

---

## 9. End-to-end examples

### 9.1 CLI

```sh
# Config: two remotes as in §2.4. GITHUB_TOKEN and GITLAB_TOKEN exported.

$ grb repo view zhu181/git-remote-bridge
# → host github, account zhu181, credential env:GITHUB_TOKEN

$ grb -r gl-main repo view acme/webapp
# → host gitlab, account acme, credential env:GITLAB_TOKEN

$ grb repo view https://gitlab.com/acme/webapp
# → RepoHostMismatchError: reference host gitlab does not match remote host github
#   (hint: run with --remote gl-main)

$ grb repo view webapp
# → owner := defaultRemote.account (zhu181); repo zhu181/webapp

$ grb --host gitlab --account acme repo view acme/platform/web
# → owner acme/platform, name web (GitLab nested namespace)

$ grb -r gh-main repo view zhu181/other-repo
# → owner zhu181 ≠ remote.account? same; credential still gh-main's
```

### 9.2 SDK

```ts
import { createBridge } from '@git-remote-bridge/sdk';

const bridge = createBridge({ remote: 'gh-main' });

const repo = await bridge.provider.repos.get('zhu181/git-remote-bridge');
// repo.host === 'github', repo.owner.login === 'zhu181', repo.name === 'git-remote-bridge'

const gl = createBridge({ remote: 'gl-main' });
const prs = await gl.provider.pullRequests.list('acme/platform/web');
```

### 9.3 Resolving to a single triple

| Reference | Remote | → host | → account | → owner | → repo |
|---|---|---|---|---|---|
| `zhu181/x` | `gh-main` | github | zhu181 | zhu181 | x |
| `x` | `gh-main` | github | zhu181 | zhu181 | x |
| `acme/x` | `gl-main` | gitlab | acme | acme | x |
| `acme/platform/x` | `gl-main` | gitlab | acme | acme/platform | x |
| `git@github.com:zhu181/x.git` | `gh-main` | github | zhu181 | zhu181 | x |
| `https://github.com/zhu181/x` | `gl-main` | gitlab | acme | — | error (host mismatch) |

---

## 10. Assumptions

Recorded here so a later ticket may amend them without re-reading the whole section.

- **A1** The config format is JSON (strict), not git-style INI. Chosen because nested remote
  entries and machine-readability matter more than comment support for a file that is usually
  generated by `grb remote add`.
- **A2** One remote binds exactly one account. Multiple accounts on one host are expressed as
  multiple remotes. (The parent map lists "one remote per account vs one remote addressing
  several accounts" as open fog; this section takes the former position.)
- **A3** A repository reference never carries a host implicitly. Only a URL does, and a URL's host
  must agree with the selected remote.
- **A4** A credential is a single token string plus a kind; no OAuth refresh-flow, no multi-credential
  rotation in v1. Short-lived tokens are supplied by the user via `tokenEnv` (e.g. a CI step that
  exports a fresh token).
- **A5** `tokenKind` missing → `pat` plus a warning (aligned with `05-transport.md` §4.4).
- **A6** Config file permissions are a warning, not an error, on POSIX.
- **A7** Resolution performs no network I/O; "does this token work for this repo" is answered by the
  host at request time and surfaced as the host's translated error.
- **A8** The CLI binary is named `grb`.
- **A9** `GRB_*` environment variables are the bridge's namespace; host token variables follow each
  host's own convention (`GITHUB_TOKEN`, `GITLAB_TOKEN`, plus the `GH_TOKEN`/`GL_TOKEN` aliases).

---

## 11. Open points for later sections (not decided here)

- The exact exit-code / HTTP-status mapping for `ConfigInvalidError`, `RemoteNotFoundError`,
  `AmbiguousRemoteError`, `CredentialNotFoundError`, `RepoRefInvalidError`,
  `RepoHostMismatchError` — owned by the errors section.
- Whether the HTTP server may accept a per-request token — assumed **no** in v1: the server
  resolves remotes from its own config only.
- `tokenCommand` (OS keychain) — v1.1.
- `grb remote add` writing back to the config file must preserve unknown-but-valid future keys;
  since unknown keys are rejected today (§2.3), rewriting preserves exactly the parsed model.
