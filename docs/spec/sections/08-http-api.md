# 08 — HTTP API contract

Status: proposed (v1)
Scope: the optional HTTP server (`packages/server`) that wraps the same core `Provider` surface used by the SDK and the `grb` CLI.

This section is normative for the HTTP surface only. Where it names a type, error class, remote, or field, it reuses the names fixed in earlier sections verbatim:

- `01-vocabulary-and-adrs.md` (Host, Remote, Provider, Adapter, Canonical model)
- `02-canonical-model.md` (Repo, PullRequest, Issue, Comment, Label, Actor, RepoRef, MilestoneRef, RawEnvelope)
- `03-remote-addressing.md` (config schema, `Remote`, resolution order, `grb`, SDK entry points)
- `04-provider-interface.md` (Provider interface, `Page<T>`, `Cursor`, selectors, capabilities)
- `05-transport.md` (auth headers, retry policy, `RateLimitState`, `TransportError`)
- `09-errors.md` (`ErrorCode`, error classes, `ErrorPayload`, `ErrorEnvelope`, status/exit mapping)

---

## 1. Design decisions (summary)

| # | Decision |
|---|---|
| H1 | All routes live under the prefix `/v1`. No unversioned routes exist. |
| H2 | Request and response bodies are JSON (`application/json; charset=utf-8`). No other media type is accepted in v1. |
| H3 | The wire representation of every canonical resource is the **canonical model verbatim, in camelCase** — the exact field names of the TypeScript types in `02-canonical-model.md`. No snake_case translation, no host-native field names. Host-native payloads are reachable only through the optional `raw` envelope (I6 of §02). |
| H4 | Single-resource responses are the resource object itself; collection responses are `Page<T>` (`{ items: T[], cursor?: Cursor }`). |
| H5 | A request selects exactly one **Remote** by name (§4). Host/account selection is a server-startup concern, not a per-request one. |
| H6 | Callers authenticate to the bridge itself with a bearer token. The bridge authenticates to the host with the remote's configured credential. v1 never accepts a host token from the caller. |
| H7 | Destructive operations require both a valid bearer token and the explicit `X-GitRemote-Allow-Destructive: true` request header (mirrors `allowDestructive` in `04-provider-interface.md`). |
| H8 | The server never exposes host credentials, config file paths, or raw config in any response body or error. |
| H9 | Every response carries `X-GitRemote-Request-Id`; every error response additionally carries `X-GitRemote-Error-Code`. |
| H10 | Query parameters are the only place where v1 accepts "option flags" that map to `ProviderOptions` (`includeRaw`) and pagination options. |

---

## 2. Endpoint prefix, versioning, and base URL

- Base URL: `http://127.0.0.1:8787` (default bind; host/port configurable at startup via `GRB_SERVER_HOST` / `GRB_SERVER_PORT`).
- Prefix: `/v1`. Example: `GET /v1/repos/octocat/hello-world`.
- Version negotiation: none. The client chooses the version by path. A request to `/v2/...` or to an unversioned path returns **404** with the server-level error body of `09-errors.md` §8.1 rule S4 (`code: "not_found"`), not an `ErrorCode` from the `ErrorCode` union.
- The server reports its version in the response header `X-GitRemote-Api-Version: 1` on every response.
- Versioning policy inside `v1`:
  - **Additive, non-breaking** changes allowed without a version bump: new routes, new optional query parameters, new optional response fields, new enum members that clients must tolerate as "unknown".
  - **Breaking** changes (removing/renaming a route or field, changing a field's type, changing an error `code`) require a new major prefix `/v2`, served in parallel with `/v1` for at least one release.
- The `version` field of the canonical model is not exposed; the canonical model has no version field.

---

## 3. Canonical model serialization

### 3.1 Field naming

The JSON encoding of every canonical resource uses **camelCase**, identical to the TypeScript property names in `02-canonical-model.md`:

```jsonc
// GET /v1/repos/octocat/hello-world  (200)
{
  "id": "1296269",
  "uid": "octocat/hello-world",
  "host": "github",
  "name": "hello-world",
  "fullName": "octocat/hello-world",
  "owner": { "id": "1", "uid": "1", "login": "octocat", "name": "The Octocat", "avatarUrl": "https://…", "kind": "user", "url": "https://github.com/octocat" },
  "description": "My first repository on GitHub!",
  "visibility": "public",
  "defaultBranch": "main",
  "isFork": false,
  "isArchived": false,
  "isDisabled": false,
  "isTemplate": false,
  "url": "https://github.com/octocat/hello-world",
  "homepage": "https://octocat.github.io",
  "cloneUrl": "https://github.com/octocat/hello-world.git",
  "sshUrl": "git@github.com:octocat/hello-world.git",
  "language": "TypeScript",
  "topics": ["octocat", "atom"],
  "stars": 80,
  "forks": 9,
  "watchers": 80,
  "openIssues": 0,
  "license": { "key": "mit", "name": "MIT License", "spdxId": "MIT" },
  "createdAt": "2011-01-26T19:01:12Z",
  "updatedAt": "2011-01-26T19:14:43Z",
  "pushedAt": "2011-01-26T19:06:43Z",
  "defaultBranchProtected": true
}
```

Rules:

- **No renaming.** A field is either present under its canonical name or absent. There is no aliasing layer and no snake_case variant.
- **Absent ≠ null.** Invariant I4 of `02-canonical-model.md` applies unchanged: optional fields that have no value are **omitted from the JSON entirely**. A field is never emitted as `null` to mean "absent". (A canonical field that is genuinely nullable — e.g. `Actor.name`, `Repo.license`, `Comment.url` — is emitted as `null` when the host says so, because nullability is part of the canonical type.)
- **Enums** are emitted as their canonical string values (`"github"`, `"open"`, `"merged"`, `"pull_request"`, `"organization"`, …). No host-native enum spellings appear on the wire (`merged` is emitted for a GitHub PR with `merged: true`; GitLab `opened` is emitted as `open`).
- **Numbers** (`stars`, `forks`, `watchers`, `openIssues`, `number`) are JSON numbers. **Identifiers** (`id`, `uid`) are decimal strings.
- **Timestamps** (`createdAt`, `updatedAt`, `closedAt`, `mergedAt`, `pushedAt`, `dueOn`) are RFC 3339 UTC strings ending in `Z` (invariant I7).
- **Arrays are never `null`**: `topics`, `assignees`, `reviewers`, `labels` are always arrays (`[]` when empty).
- **Objects** (`owner`, `author`, `repo`, `milestone`, `license`, `sourceRepo`) are emitted in full when present; `milestone` and `license` are omitted when the canonical type allows absence.

### 3.2 The `raw` escape hatch

`raw` is included **only** when the request asks for it:

- query parameter `includeRaw=true`, or
- request field `"includeRaw": true` in a write body (§7.4).

Shape (unchanged from `02-canonical-model.md`):

```jsonc
"raw": {
  "host": "github",
  "source": "github.rest",
  "payload": { "…host-native object…" },
  "fetchedAt": "2024-05-01T10:00:00Z"
}
```

`payload` is the host-native object exactly as the host returned it (host-native key spellings included). `raw` is never present otherwise — not as `null`, not as an empty object.

### 3.3 Request bodies

Request bodies use the **input** types of `04-provider-interface.md` (`CreateRepoInput`, `UpdateRepoInput`, `CreatePullRequestInput`, `UpdatePullRequestInput`, `MergePullRequestInput`, `CreateIssueInput`, `UpdateIssueInput`, `CreateCommentInput`, `UpdateCommentInput`, `CreateLabelInput`, `UpdateLabelInput`), again in camelCase and with the same optional-field rule (omit, do not send `null`). Selector fields are objects, e.g. `"assignees": [{ "login": "octocat" }]`, `"labels": ["bug", "p1"]`, `"milestone": { "title": "v1" }` or `"milestone": null` (clear, per W6 of §04).

---

## 4. Remote selection per request

### 4.1 Where the remote comes from

The server process is started with a config file (same discovery order as `03-remote-addressing.md` §2.1: `--config` > `GRB_CONFIG` > `$XDG_CONFIG_HOME/git-remote-bridge/config.json` > `~/.config/git-remote-bridge/config.json` > `~/.git-remote-bridge.json`). The config file holds the remotes; it is never exposed through the API.

A request selects exactly one **Remote** by name, resolved in this order (first hit wins):

1. Query parameter `remote=<name>` (e.g. `GET /v1/repos?remote=gh-work`).
2. Request header `X-GitRemote-Remote: <name>`.
3. The server's configured default remote (`GRB_REMOTE`, else `defaultRemote` in the config file — `03-remote-addressing.md` §8.1).
4. If exactly one remote is configured, that remote.

If none of the above yields a remote:

- more than one candidate and no default → **400** `AmbiguousRemoteError` (`code: "remote_ambiguous"`).
- the named remote does not exist → **404** `RemoteNotFoundError` (`code: "remote_not_found"`).
- the named remote exists but is not in the server's allow-list (§6.4) → **403** `PermissionError` (`code: "permission_denied"`).

There is no per-request `host`, `account`, `token`, `tokenEnv`, or `apiBaseUrl` parameter. `remote` is the only request-level selector. This follows `03-remote-addressing.md` §11, which already assumes the HTTP server does not accept a per-request token in v1.

### 4.2 Repository references in paths

Path repository references are always `owner/repo` (the `fullName` shape of the canonical model). The resolved remote supplies the host; the server verifies that the referenced repository belongs to the remote's host and account:

- the reference's host (if the caller used a URL form — impossible in v1 paths, since v1 paths are always `owner/repo`) differs from the remote's host → **400** `RepoHostMismatchError`.
- a reference that is not `owner/repo` → **400** `RepoRefInvalidError`.

A `owner/repo` path is passed to the Provider exactly as the `repo: string` parameter of `04-provider-interface.md` §2 (reference grammar of `03-remote-addressing.md` §4).

### 4.3 Provider binding

The server holds one `Provider` per configured remote, created with `providerFor(resolvedRemote, options)` from `04-provider-interface.md` §6. The `options` are per-request: `{ includeRaw }` from `includeRaw=true`, `{ allowDestructive }` from the `X-GitRemote-Allow-Destructive` header (§6.3), and `{ timeoutMs }` from the `GRB_SERVER_TIMEOUT_MS` server setting (default: the transport default of 30 000 ms).

---

## 5. Authentication and authorization of callers

### 5.1 Caller authentication

The bridge is a local privileged component; it authenticates its **callers** with a bearer token, independent of the host credentials it holds.

- Header: `Authorization: Bearer <server-token>`.
- Accepted tokens are configured at startup via `GRB_SERVER_TOKENS` (comma-separated list of opaque strings). At least one must be set unless the server runs in *local-trust mode* (§5.2).
- Token comparison is constant-time.
- A missing, malformed, or unknown token → **401** with `WWW-Authenticate: Bearer realm="git-remote-bridge"` and the `ErrorEnvelope` of `09-errors.md` with `code: "auth_failed"` (`AuthError`, HTTP 401).
- The bridge's own bearer token is never logged and never echoed in responses.

### 5.2 Local-trust mode

If `GRB_SERVER_TOKENS` is unset **and** the server is bound to a loopback address (`127.0.0.1` / `::1`, the default), the server runs in local-trust mode: requests from loopback are accepted without an `Authorization` header. Any non-loopback bind requires `GRB_SERVER_TOKENS` to be set; otherwise the server refuses to start.

### 5.3 Authorization (what a caller may do)

Authorization is coarse-grained and is decided by the server configuration, not per token in v1:

- `GRB_SERVER_REMOTES` (comma-separated remote names) restricts which remotes a request may select. A request naming a remote outside the list → **403** `PermissionError` (`code: "permission_denied"`).
- Destructive operations (repository delete, label delete, comment delete) additionally require the request header `X-GitRemote-Allow-Destructive: true`. Without it the server answers **501** `CapabilityUnsupportedError` (`code: "unsupported_capability"`, `details.reason = "disabled"`), exactly as the SDK does with `allowDestructive: false` (`04-provider-interface.md` W13).
- The host-level permission decisions (is this token allowed to write to this repo?) are **not** the bridge's decision: they are made by the host and surface as **403** `PermissionError` (`code: "permission_denied"`) with the host status and host code preserved (`status`, `hostCode`).

### 5.4 What the bridge never accepts

- Host tokens (`GITHUB_TOKEN`, `GITLAB_TOKEN`, …) from callers — always read from the server's own config/environment by the remote's credential resolution order (`03-remote-addressing.md` §6.2).
- Raw config, config file paths, or credential values, in any response.
- Credentials echoed inside `raw` payloads: the bridge strips `Authorization`, `PRIVATE-TOKEN`, `Job-Token`, and `Proxy-Authorization` headers, and any `token`/`password`/`secret` key from a host response, before placing a payload into `raw` (`05-transport.md` §9).

---

## 6. Common request/response rules

### 6.1 Headers

| Header | Direction | Meaning |
|---|---|---|
| `Authorization: Bearer <token>` | request | Caller authentication (§5.1) |
| `X-GitRemote-Remote: <name>` | request | Remote selection fallback (§4.1) |
| `X-GitRemote-Allow-Destructive: true` | request | Enables destructive operations (§5.3) |
| `X-GitRemote-Request-Id` | response | Unique id of the request; also present in error `details.requestId` |
| `X-GitRemote-Api-Version: 1` | response | API version (§2) |
| `X-GitRemote-Error-Code: <ErrorCode>` | response (errors only) | Machine-readable error code (`09-errors.md` S5) |
| `Retry-After: <seconds>` | response (429 only) | `RateLimitError.retryAfterMs` rounded up to whole seconds |
| `Content-Type: application/json; charset=utf-8` | response | Always, for bodies |

### 6.2 Pagination

- Collection routes accept `limit` (integer) and `cursor` (opaque string).
- `limit` default **30**, maximum **100**. `limit` > 100 → **400** `ValidationError` (`code: "invalid_input"`); `limit` < 1 or non-integer → **400** `ValidationError`.
- The response is `Page<T>`:

```jsonc
{
  "items": [ /* canonical resources */ ],
  "cursor": "eyJ2IjoxLCJvIjoyMH0"   // omitted when there is no next page
}
```

- `cursor` is the **opaque** cursor of `04-provider-interface.md` §4. Clients must treat it as an opaque string and must not parse it. The server passes it to the adapter unchanged and returns the adapter's next cursor unchanged.
- `cursor` is omitted (not `null`) when the page is the last one. `items` is always present, `[]` when empty.
- No `Link` header, no `total`/`count` field, and no page numbers in v1: the host APIs do not agree on totals, and the canonical model has no place for them.
- Ordering is expressed by the `order` query parameter (§7.2) using the `ListOrder` shape of `04-provider-interface.md` (`field` + `direction`), serialized as `field:direction`, e.g. `order=created:desc`.

### 6.3 Destructive operations

A route marked *destructive* in the table below requires `X-GitRemote-Allow-Destructive: true`. Otherwise → **501** `CapabilityUnsupportedError` (`unsupported_capability`, `details.reason = "disabled"`). This is the HTTP expression of `ProviderOptions.allowDestructive` (`04-provider-interface.md` W13).

### 6.4 Remote allow-list

`GRB_SERVER_REMOTES` (comma-separated). Empty/unset ⇒ all configured remotes are allowed. A request selecting a remote outside the list → **403** `PermissionError`.

---

## 7. Route table

Legend: **RP** = path parameter, **QP** = query parameter, **Body** = request body (JSON), **Resp** = response body.

### 7.1 Service routes

| Method | Path | Parameters | Body | Status | Response body |
|---|---|---|---|---|---|
| GET | `/v1/health` | — | — | 200 | `HealthStatus` = `{ "status": "ok", "apiVersion": 1, "remotes": ["gh-work"], "defaultRemote": "gh-work" }` |
| GET | `/v1/capabilities` | QP `remote`, QP `repo` (optional `owner/repo`), QP `includeRaw` | — | 200 | `ProviderCapabilities` (host-level) or `{ "host": "github", "features": [...], "repository": { "owner": "octocat", "name": "hello-world", "features": [...] } }` when `repo` is given — exactly the shape proposed in `04-provider-interface.md` §8.4 |
| GET | `/v1/rate-limit` | QP `remote` | — | 200 | `RateLimitState` (`05-transport.md` §6): `{ "host": "github", "limit": 5000, "remaining": 4999, "resetAt": 1714550000000, "used": 1, "resource": "core", "exhausted": false, "observedAt": 1714546400000 }` (optional fields omitted when unknown) |

`HealthStatus` is a server-local type; it is not part of the canonical model and is the only response body in this API that is not a canonical resource.

### 7.2 Repositories

`owner/repo` is the `fullName` form. Route parameter names: `{owner}`, `{repo}`.

| Method | Path | Parameters | Body | Status | Response body |
|---|---|---|---|---|---|
| GET | `/v1/repos` | QP `remote`, `scope` (`all`\|`owned`\|`member`), `account`, `query`, `order`, `limit`, `cursor`, `includeRaw` | — | 200 | `Page<Repo>` |
| POST | `/v1/repos` | QP `remote`, `includeRaw` | `CreateRepoInput` = `{ "name": "hello-world", "owner": "octocat", "description": "…", "visibility": "public", "isTemplate": false, "initializeWithReadme": true }` | 201 | `Repo` (canonical, re-fetched) |
| GET | `/v1/repos/{owner}/{repo}` | QP `remote`, `includeRaw` | — | 200 | `Repo` |
| PATCH | `/v1/repos/{owner}/{repo}` | QP `remote`, `includeRaw` | `UpdateRepoInput` = `{ "description": "…", "visibility": "private", "defaultBranch": "main", "homepage": "https://…", "topics": ["a","b"] }` | 200 | `Repo` (re-fetched) |
| POST | `/v1/repos/{owner}/{repo}/archive` | QP `remote` | — | 200 | `Repo` (re-fetched; `isArchived: true`) |
| POST | `/v1/repos/{owner}/{repo}/unarchive` | QP `remote` | — | 200 | `Repo` (re-fetched; `isArchived: false`) |
| DELETE | `/v1/repos/{owner}/{repo}` | QP `remote` | — | 204 | empty body — **destructive** |

Notes:
- `owner` in `CreateRepoInput` is the account slug; if omitted it is the remote's default account.
- `topics` replaces the whole topic set (the host's semantics); an empty array clears topics.
- `DELETE` is destructive and irreversible; it requires `X-GitRemote-Allow-Destructive: true`.

### 7.3 Pull requests

| Method | Path | Parameters | Body | Status | Response body |
|---|---|---|---|---|---|
| GET | `/v1/repos/{owner}/{repo}/pulls` | QP `remote`, `state` (`open`\|`closed`\|`merged`\|`all`), `head`, `base`, `labels` (repeatable), `author`, `draft` (`true`\|`false`), `order`, `limit`, `cursor`, `includeRaw` | — | 200 | `Page<PullRequest>` |
| POST | `/v1/repos/{owner}/{repo}/pulls` | QP `remote`, `includeRaw` | `CreatePullRequestInput` = `{ "title": "…", "body": "…", "sourceRef": "feature", "targetRef": "main", "isDraft": false, "assignees": [{"login":"octocat"}], "reviewers": [{"login":"hubot"}], "labels": ["bug"], "milestone": {"title":"v1"} }` | 201 | `PullRequest` (re-fetched) |
| GET | `/v1/repos/{owner}/{repo}/pulls/{number}` | QP `remote`, `includeRaw` | — | 200 | `PullRequest` |
| PATCH | `/v1/repos/{owner}/{repo}/pulls/{number}` | QP `remote`, `includeRaw` | `UpdatePullRequestInput` = `{ "title": "…", "body": "…", "targetRef": "main", "isDraft": true, "assignees": [...], "labels": [...], "milestone": null }` | 200 | `PullRequest` (re-fetched) |
| POST | `/v1/repos/{owner}/{repo}/pulls/{number}/merge` | QP `remote`, `includeRaw` | `MergePullRequestInput` = `{ "commitMessage": "…", "method": "squash", "deleteSourceBranch": true }` (body optional; default method = the host default) | 200 | `PullRequest` (re-fetched; `state: "merged"`) |
| POST | `/v1/repos/{owner}/{repo}/pulls/{number}/close` | QP `remote` | — | 200 | `PullRequest` (re-fetched; `state: "closed"`) |
| POST | `/v1/repos/{owner}/{repo}/pulls/{number}/reopen` | QP `remote` | — | 200 | `PullRequest` (re-fetched; `state: "open"`) |
| PUT | `/v1/repos/{owner}/{repo}/pulls/{number}/reviewers` | QP `remote` | `{ "reviewers": [{"login":"hubot"}] }` (empty array clears) | 200 | `PullRequest` (re-fetched) |
| PUT | `/v1/repos/{owner}/{repo}/pulls/{number}/labels` | QP `remote` | `{ "labels": ["bug","p1"] }` (empty array clears) | 200 | `PullRequest` (re-fetched) |
| PUT | `/v1/repos/{owner}/{repo}/pulls/{number}/assignees` | QP `remote` | `{ "assignees": [{"login":"octocat"}] }` (empty array clears) | 200 | `PullRequest` (re-fetched) |
| PUT | `/v1/repos/{owner}/{repo}/pulls/{number}/milestone` | QP `remote` | `{ "milestone": {"id":"5"} }` or `{ "milestone": null }` (null clears) | 200 | `PullRequest` (re-fetched) |

`{number}` is the host's pull-request number (integer, positive). A non-integer or non-positive number → **400** `ValidationError`.

### 7.4 Issues

| Method | Path | Parameters | Body | Status | Response body |
|---|---|---|---|---|---|
| GET | `/v1/repos/{owner}/{repo}/issues` | QP `remote`, `state` (`open`\|`closed`\|`all`), `labels` (repeatable), `assignee`, `since` (RFC 3339), `search`, `order`, `limit`, `cursor`, `includeRaw` | — | 200 | `Page<Issue>` |
| POST | `/v1/repos/{owner}/{repo}/issues` | QP `remote`, `includeRaw` | `CreateIssueInput` = `{ "title": "…", "body": "…", "assignees": [{"login":"octocat"}], "labels": ["bug"], "milestone": {"title":"v1"}, "dueOn": "2024-06-01T00:00:00Z", "isInternal": false }` | 201 | `Issue` (re-fetched) |
| GET | `/v1/repos/{owner}/{repo}/issues/{number}` | QP `remote`, `includeRaw` | — | 200 | `Issue` |
| PATCH | `/v1/repos/{owner}/{repo}/issues/{number}` | QP `remote`, `includeRaw` | `UpdateIssueInput` = `{ "title": "…", "body": "…", "assignees": [...], "labels": [...], "milestone": null, "state": "closed", "stateReason": "completed", "dueOn": "2024-06-01T00:00:00Z", "isInternal": false }` | 200 | `Issue` (re-fetched) |
| POST | `/v1/repos/{owner}/{repo}/issues/{number}/close` | QP `remote` | `{ "reason": "not_planned" }` (optional; default `completed`) | 200 | `Issue` (re-fetched; `state: "closed"`) |
| POST | `/v1/repos/{owner}/{repo}/issues/{number}/reopen` | QP `remote` | — | 200 | `Issue` (re-fetched; `state: "open"`) |
| POST | `/v1/repos/{owner}/{repo}/issues/{number}/lock` | QP `remote` | `{ "locked": true }` | 200 | `Issue` (re-fetched; `locked: true`) |
| POST | `/v1/repos/{owner}/{repo}/issues/{number}/transfer` | QP `remote` | `{ "toRepo": "octocat/other-repo" }` | 200 | `Issue` (re-fetched in the new repository; `repo` is the new `RepoRef`) |
| PUT | `/v1/repos/{owner}/{repo}/issues/{number}/labels` | QP `remote` | `{ "labels": ["bug"] }` (empty array clears) | 200 | `Issue` (re-fetched) |
| PUT | `/v1/repos/{owner}/{repo}/issues/{number}/assignees` | QP `remote` | `{ "assignees": [{"login":"octocat"}] }` (empty array clears) | 200 | `Issue` (re-fetched) |
| PUT | `/v1/repos/{owner}/{repo}/issues/{number}/milestone` | QP `remote` | `{ "milestone": {"title":"v1"} }` or `{ "milestone": null }` | 200 | `Issue` (re-fetched) |

### 7.5 Comments

Comments attach to an issue **or** a pull request; the canonical `Comment.parent` carries `kind: "issue" | "pull_request"` and `number`. The v1 route therefore takes the parent explicitly.

| Method | Path | Parameters | Body | Status | Response body |
|---|---|---|---|---|---|
| GET | `/v1/repos/{owner}/{repo}/comments` | QP `remote`, `kind` (`issue`\|`pull_request`, **required**), `number` (**required**, parent number), `limit`, `cursor`, `includeRaw` | — | 200 | `Page<Comment>` |
| POST | `/v1/repos/{owner}/{repo}/comments` | QP `remote`, `includeRaw` | `{ "kind": "issue", "number": 42, "body": "…", "inReplyToId": null, "isInternal": false }` | 201 | `Comment` (re-fetched) |
| GET | `/v1/repos/{owner}/{repo}/comments/{commentId}` | QP `remote`, `includeRaw` | — | 200 | `Comment` |
| PATCH | `/v1/repos/{owner}/{repo}/comments/{commentId}` | QP `remote`, `includeRaw` | `UpdateCommentInput` = `{ "body": "…" }` | 200 | `Comment` (re-fetched) |
| DELETE | `/v1/repos/{owner}/{repo}/comments/{commentId}` | QP `remote` | — | 204 | empty body — **destructive** |

Alias (kept for symmetry with the issue routes and because `09-errors.md` §8.3 already names it): `GET /v1/repos/{owner}/{repo}/issues/{number}/comments` is exactly equivalent to `GET /v1/repos/{owner}/{repo}/comments?kind=issue&number={number}`. The alias is read-only; creating comments always uses the unified route. `{commentId}` is the canonical comment `id` (decimal string), not the comment number.

### 7.6 Labels

| Method | Path | Parameters | Body | Status | Response body |
|---|---|---|---|---|---|
| GET | `/v1/repos/{owner}/{repo}/labels` | QP `remote`, `limit`, `cursor`, `includeRaw` | — | 200 | `Page<Label>` |
| POST | `/v1/repos/{owner}/{repo}/labels` | QP `remote`, `includeRaw` | `CreateLabelInput` = `{ "name": "bug", "color": "d73a4a", "description": "Something isn't working" }` | 201 | `Label` (re-fetched) |
| GET | `/v1/repos/{owner}/{repo}/labels/{label}` | QP `remote`, `includeRaw` | — | 200 | `Label` |
| PATCH | `/v1/repos/{owner}/{repo}/labels/{label}` | QP `remote`, `includeRaw` | `UpdateLabelInput` = `{ "name": "defect", "color": "d73a4a", "description": "…" }` | 200 | `Label` (re-fetched) |
| DELETE | `/v1/repos/{owner}/{repo}/labels/{label}` | QP `remote` | — | 204 | empty body — **destructive** |

`{label}` is the `LabelSelector` (a label name, URL-encoded; e.g. `needs%20triage`) or the label id. Name matching is exact and case-sensitive. An unknown label → **404** `NotFoundError`.

### 7.7 Coverage of the Provider interface

Every operation of `04-provider-interface.md` §2–§5 maps to exactly one route:

| Provider operation | Route |
|---|---|
| `provider.repositoryCapabilities` | `GET /v1/capabilities` (+ `repo`) |
| `provider.capabilities` | `GET /v1/capabilities` |
| `provider.rateLimit` | `GET /v1/rate-limit` |
| `repos.get` / `repos.list` / `repos.create` / `repos.update` / `repos.archive` / `repos.unarchive` / `repos.delete` | §7.2 rows 1–7 |
| `pullRequests.get` / `.list` / `.create` / `.update` / `.merge` / `.close` / `.reopen` / `.requestReviewers` / `.setLabels` / `.setAssignees` / `.setMilestone` | §7.3 rows 1–11 |
| `issues.get` / `.list` / `.create` / `.update` / `.close` / `.reopen` / `.lock` / `.transfer` / `.setLabels` / `.setAssignees` / `.setMilestone` | §7.4 rows 1–11 |
| `comments.list` / `.get` / `.create` / `.update` / `.delete` | §7.5 rows 1–5 |
| `labels.list` / `.get` / `.create` / `.update` / `.delete` | §7.6 rows 1–5 |

---

## 8. Error responses

### 8.1 Wire format

Error bodies are the `ErrorEnvelope` of `09-errors.md` §3 — the same envelope the CLI prints on stderr:

```jsonc
{
  "error": {
    "code": "not_found",
    "class": "NotFoundError",
    "message": "Repository 'octocat/missing' not found on github",
    "host": "github",
    "remote": "gh-work",
    "operation": "repos.get",
    "status": 404,
    "hostCode": "404",
    "retryable": false
  }
}
```

- `error` is always the key, always singular (`09-errors.md` W7).
- Optional members (`host`, `remote`, `operation`, `status`, `hostCode`, `retryAfterMs`, `raw`, `details`) are **omitted** when unknown, never `null`.
- `code` is the machine-readable `ErrorCode`; `class` is the concrete error class name; `message` is human-readable and not stable for programmatic use.
- `details.requestId` echoes the `X-GitRemote-Request-Id` value of the request.
- `details.hostRequestId` carries the host's request id (`x-github-request-id` / `x-request-id`) when the host returned one (`09-errors.md` §4).

### 8.2 Status mapping

The HTTP status is a pure function of the error class, exactly as in `09-errors.md` §2:

| `ErrorCode` | Class | HTTP | Notes |
|---|---|---|---|
| `not_found` | `NotFoundError` | 404 | |
| `auth_failed` | `AuthError` | 401 | Also used for a bad/absent caller bearer token |
| `permission_denied` | `PermissionError` | 403 | Also used for a remote outside the allow-list |
| `rate_limited` | `RateLimitError` | 429 | `Retry-After` header set |
| `invalid_input` | `ValidationError` | 400 | |
| `unsupported_capability` | `CapabilityUnsupportedError` | 501 | Also used for destructive ops without `X-GitRemote-Allow-Destructive` |
| `host_unavailable` | `HostUnavailableError` | 502 | |
| `network_error` | `NetworkError` | 502 | |
| `timeout` | `TimeoutError` | 504 | |
| `conflict` | `ConflictError` | 409 | |
| `upstream_error` | `UpstreamError` | 502 | |
| `internal_error` | `InternalError` | 500 | No internal detail leaked |
| `config_not_found` | `ConfigNotFoundError` | 500 | |
| `config_invalid` | `ConfigInvalidError` | 500 | |
| `remote_not_found` | `RemoteNotFoundError` | 404 | |
| `remote_ambiguous` | `AmbiguousRemoteError` | 400 | |
| `credential_not_found` | `CredentialNotFoundError` | 401 | |
| `credential_host_mismatch` | `CredentialHostMismatchError` | 500 | |
| `repo_ref_invalid` | `RepoRefInvalidError` | 400 | |
| `repo_host_mismatch` | `RepoHostMismatchError` | 400 | |

### 8.3 Server-level errors (not from the Provider)

These are produced by the HTTP layer itself and use a **minimal** body, exactly as `09-errors.md` §8.1 rule S4 prescribes. Their `code` values are **not** members of the `ErrorCode` union and must not be confused with it:

| Situation | HTTP | Body |
|---|---|---|
| Malformed JSON body, or a body that fails the input type's shape check | 400 | `{ "error": { "code": "bad_request", "message": "Invalid JSON body" } }` |
| Unknown route (including a wrong version prefix) | 404 | `{ "error": { "code": "not_found", "message": "No such route" } }` |
| Known path, wrong method | 405 | `{ "error": { "code": "method_not_allowed", "message": "Method not allowed" } }` + `Allow` header |
| Missing or invalid `Authorization` header (caller auth) | 401 | full `ErrorEnvelope` with `code: "auth_failed"` (this one *is* an `ErrorCode`) |
| Body too large (> 1 MiB) | 413 | `{ "error": { "code": "bad_request", "message": "Payload too large" } }` |
| Unexpected server fault | 500 | `{ "error": { "code": "bad_request", "message": "Internal error" } }` — never leaks internals |

### 8.4 Which error each operation raises

`error.operation` is the operation id from `09-errors.md` §6.1. A Provider operation always raises the class that its adapter raises; the HTTP layer adds no translation beyond the status mapping.

| Route group | `operation` | Typical error classes |
|---|---|---|
| `GET /v1/repos*` | `repos.get`, `repos.list`, `repos.create`, `repos.update`, `repos.archive`, `repos.unarchive`, `repos.delete` | `NotFoundError`, `AuthError`, `PermissionError`, `RateLimitError`, `ValidationError`, `CapabilityUnsupportedError`, `HostUnavailableError`, `NetworkError`, `TimeoutError`, `ConflictError`, `UpstreamError`, `RepoHostMismatchError`, `RepoRefInvalidError` |
| `GET/POST/PATCH /v1/repos/{o}/{r}/pulls*` | `pullRequests.get`, `pullRequests.list`, `pullRequests.create`, `pullRequests.update`, `pullRequests.merge`, `pullRequests.close`, `pullRequests.reopen`, `pullRequests.requestReviewers`, `pullRequests.setLabels`, `pullRequests.setAssignees`, `pullRequests.setMilestone` | same set as above, plus `ConflictError` (merge conflict / unmergeable) and `CapabilityUnsupportedError` (merge method unsupported by the host) |
| `GET/POST/PATCH /v1/repos/{o}/{r}/issues*` | `issues.get`, `issues.list`, `issues.create`, `issues.update`, `issues.close`, `issues.reopen`, `issues.lock`, `issues.transfer`, `issues.setLabels`, `issues.setAssignees`, `issues.setMilestone` | same set; `issues.transfer` may raise `NotFoundError` for the target repository and `CapabilityUnsupportedError` when the host forbids transfers |
| `/v1/repos/{o}/{r}/comments*` | `comments.list`, `comments.get`, `comments.create`, `comments.update`, `comments.delete` | same set; `comments.update`/`delete` raise `NotFoundError` for an unknown comment |
| `/v1/repos/{o}/{r}/labels*` | `labels.list`, `labels.get`, `labels.create`, `labels.update`, `labels.delete` | same set; `labels.update`/`delete` raise `NotFoundError` for an unknown label, `ConflictError` when a label is still in use and the host refuses |
| `GET /v1/capabilities` | `provider.capabilities`, `provider.repositoryCapabilities` | `RemoteNotFoundError`, `CapabilityUnsupportedError`, `NotFoundError` (unknown repo) |
| `GET /v1/rate-limit` | `provider.rateLimit` | `RemoteNotFoundError` |

Remote-resolution failures (`remote_not_found`, `remote_ambiguous`) and caller-auth failures (`auth_failed` from `AuthError`) can be raised by **any** route and are reported before the Provider is invoked.

---

## 9. Worked examples

### 9.1 List pull requests with pagination

```http
GET /v1/repos/octocat/hello-world/pulls?remote=gh-work&state=open&order=created:desc&limit=2
Authorization: Bearer srv-token-1
```

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
X-GitRemote-Request-Id: 6f2c1f0e-2f0a-4a4e-9d0c-0b5a1e77a111
X-GitRemote-Api-Version: 1
```

```json
{
  "items": [
    {
      "id": "1",
      "uid": "octocat/hello-world#7",
      "host": "github",
      "repo": { "host": "github", "id": "1296269", "uid": "octocat/hello-world", "fullName": "octocat/hello-world", "url": "https://github.com/octocat/hello-world" },
      "number": 7,
      "title": "Fix the thing",
      "body": "Closes #3",
      "state": "open",
      "isDraft": false,
      "author": { "id": "1", "uid": "1", "login": "octocat", "name": "The Octocat", "avatarUrl": "https://…", "kind": "user", "url": "https://github.com/octocat" },
      "assignees": [],
      "reviewers": [],
      "labels": [],
      "milestone": { "id": "5", "uid": "5", "title": "v1", "description": null, "dueOn": null, "state": "open" },
      "sourceRef": "fix/thing",
      "sourceSha": "9f1c…",
      "sourceRepo": { "host": "github", "id": "1296269", "uid": "octocat/hello-world", "fullName": "octocat/hello-world", "url": "https://github.com/octocat/hello-world" },
      "targetRef": "main",
      "targetSha": "1a2b…",
      "createdAt": "2024-04-30T08:15:00Z",
      "updatedAt": "2024-05-01T09:00:00Z",
      "closedAt": null,
      "mergedAt": null,
      "mergedBy": null,
      "mergeCommitSha": null,
      "url": "https://github.com/octocat/hello-world/pull/7",
      "commentsCount": 2,
      "locked": false
    },
    { "…": "second pull request" }
  ],
  "cursor": "eyJ2IjoxLCJvIjoyMH0"
}
```

### 9.2 Create an issue

```http
POST /v1/repos/octocat/hello-world/issues?remote=gh-work
Authorization: Bearer srv-token-1
Content-Type: application/json

{ "title": "Crash on start", "body": "Steps to reproduce…", "labels": ["bug"] }
```

→ **201** with the canonical `Issue` (`state: "open"`, `author` = the caller's host account, `labels` = the canonical `Label` array).

### 9.3 Rate limited by the host

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/json; charset=utf-8
Retry-After: 42
X-GitRemote-Error-Code: rate_limited
X-GitRemote-Request-Id: 6f2c1f0e-…
```

```json
{
  "error": {
    "code": "rate_limited",
    "class": "RateLimitError",
    "message": "GitHub API rate limit exceeded for github",
    "host": "github",
    "remote": "gh-work",
    "operation": "repos.list",
    "status": 403,
    "hostCode": "403",
    "retryable": true,
    "retryAfterMs": 41732,
    "details": { "hostRequestId": "ABC:1234" }
  }
}
```

Note `status` = the **host's** status (403 for GitHub's secondary rate limit) while the HTTP status is the bridge's 429. `retryAfterMs` is copied from the host; `Retry-After` is its ceiling in seconds.

### 9.4 Unknown route

```http
GET /v1/repos/octocat/hello-world/pulls/7/labels
```

→ **405** (the pull-request labels route exists — `PUT /v1/repos/{owner}/{repo}/pulls/{number}/labels` — but it accepts no `GET`):

```json
{ "error": { "code": "method_not_allowed", "message": "Method not allowed" } }
```

---

## 10. Assumptions

1. **Issue number.** The ticket as assigned names issue #10 and artifact `docs/spec/sections/08-http-api.md`. In the repository, issue #10 is "Error taxonomy and surface mapping" (already closed, artifact `docs/spec/sections/09-errors.md`), and no issue covers the HTTP API contract. A new issue "HTTP API contract" was therefore created as a child of #1 and closed with this artifact; the coordinator should reconcile the numbering.
2. **Route naming for "pull requests".** The path segment is `pulls` (GitHub-flavoured but host-neutral in practice; `merge_requests` is a GitLab term and is rejected for host neutrality). `09-errors.md` §8.3 already used `pulls`, so this section keeps that name.
3. **Comment routes.** Comments are routed under `/v1/repos/{owner}/{repo}/comments` with an explicit parent `kind`/`number`, because the canonical `Comment.parent` can be an issue *or* a pull request. The read-only alias `/v1/repos/{owner}/{repo}/issues/{number}/comments` named in `09-errors.md` §8.3 is retained.
4. **Sub-resource actions as POST.** `close`, `reopen`, `lock`, `merge`, `archive`, `unarchive` are `POST`s on a sub-path; collection mutations (`labels`, `assignees`, `reviewers`, `milestone`) are `PUT`s that replace the whole set. This is the REST shape the Provider interface implies (set semantics, W6 of §04) and it avoids `PATCH`-on-collection ambiguity.
5. **`includeRaw`.** `includeRaw=true` is accepted as a query parameter on every route that returns a resource and as a body field on write routes; it maps to `ProviderOptions.includeRaw`.
6. **Server caller auth.** Bearer tokens via `GRB_SERVER_TOKENS`, with loopback local-trust mode when unset. This is not a concept named in earlier sections; it is new in this section because no earlier section specifies caller-side authentication of the bridge.
7. **Destructive-operation header.** `X-GitRemote-Allow-Destructive: true` is the HTTP expression of `ProviderOptions.allowDestructive`. Earlier sections name only the SDK/CLI-side flag; the header name is new here.
8. **Health route.** `GET /v1/health` and its `HealthStatus` body are new here and are not canonical resources.
9. **Error-class naming.** This section uses `CapabilityUnsupportedError` / `code: "unsupported_capability"` — the single class defined by `09-errors.md` §3.6 and `04-provider-interface.md` §9. There is no second spelling of the class anywhere in the spec.
10. **No per-request host/account/token.** Per §4.1 only `remote` selects a target; the host token always comes from the server's config/environment (`03-remote-addressing.md` §5, §11).
