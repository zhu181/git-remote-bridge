# Capability parity: Bitbucket Cloud (REST API 2.0)

Purpose: determine what the **Bitbucket Cloud** REST API (`https://api.bitbucket.org/2.0`) can
support of the canonical Provider surface, and record the exact field-level mapping into
`docs/spec/sections/02-canonical-model.md`. Scope is Bitbucket Cloud only; Bitbucket
Server/Data Center is excluded.

Sources read for this brief (primary sources; live probes made 2026-12-18 from the
worktree):

- Bitbucket Cloud REST API introduction — <https://developer.atlassian.com/cloud/bitbucket/rest/intro/>
  (URI structure, UUID addressing, auth, pagination, BBQL, partial responses, timestamps,
  standard error responses).
- Bitbucket Cloud OpenAPI/Swagger 2.0 descriptor fetched live — <https://api.bitbucket.org/swagger.json>
  (`info.version: "2.0"`, `host: api.bitbucket.org`, `basePath: /2.0`, `schemes: [https]`,
  `x-revision: 544fc980c261`; 174 paths, 206 definitions).
- Bitbucket Cloud changelog and RSS feed — <https://developer.atlassian.com/cloud/bitbucket/changelog/>
  and <https://developer.atlassian.com/cloud/bitbucket/changelog/rss/a/1d83184a-7bdd-4096-994e-15b070ba2a56/>.
  Entries relied on below: `CHANGE-3401` (Issue Tracker API removal, 20 Aug 2026) and
  `CHANGE-3222` (application passwords deprecation, 29 May 2026); the feed was used because the
  announcement pages linked from it are client-rendered and return no useful body to a
  plain fetch.
- Atlassian Bitbucket Cloud support docs:
  - API request limits — <https://support.atlassian.com/bitbucket-cloud/docs/api-request-limits/>
  - API tokens — <https://support.atlassian.com/bitbucket-cloud/docs/api-tokens/>
  - Using API tokens — <https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/>
  - API token permissions — <https://support.atlassian.com/bitbucket-cloud/docs/api-token-permissions/>
  - Repository access tokens — <https://support.atlassian.com/bitbucket-cloud/docs/using-access-tokens/>
  - Workspace access tokens — <https://support.atlassian.com/bitbucket-cloud/docs/using-workspace-access-tokens/>
  - Project access tokens — <https://support.atlassian.com/bitbucket-cloud/docs/using-project-access-tokens/>
- Atlassian community announcement for the Issues/Wikis sunset —
  <https://community.atlassian.com/forums/Bitbucket-articles/Announcing-sunset-of-Bitbucket-Issues-and-Wikis/ba-p/3193882>
  (linked from `CHANGE-3401`; search index confirms the text; direct fetch of the article
  body is limited because the page is dynamically rendered).
- Repo convention and canonical shape: `docs/research/api-parity.md`,
  `docs/spec/sections/02-canonical-model.md`,
  `docs/spec/sections/04-provider-interface.md`.

Anything marked **UNVERIFIED** was not confirmed from a primary source in this pass.
Path conventions below: `https://api.bitbucket.org/2.0`; paths show the `/2.0`-relative path
(prefix every path with the base URL). Workspace is the path segment `{workspace}`;
repository is `{repo_slug}` unless otherwise noted.

---

## 1. Host basics

### 1.1 Base URL, transport, addressing

| Aspect | Finding | Source |
|---|---|---|
| Base URL | `https://api.bitbucket.org/2.0`; JSON is the default representation, methods are `GET`, `PUT`, `POST`, `DELETE`; legacy `1.0` exists but is out of scope | [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/), [Swagger](https://api.bitbucket.org/swagger.json) (`host`, `basePath`, `schemes`) |
| Request bodies / headers | `PUT` and `POST` expect the normal representation as JSON; the API can return `411 Length Required`; default `Content-Type` is JSON; `Authorization` carries the credential (unless reading a public resource anonymously) | [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/), [Swagger](https://api.bitbucket.org/swagger.json) (`consumes`/`produces: application/json`) |
| Workspace + repository addressing | `GET /repositories/{workspace}/{repo_slug}`. A path segment accepts a slug **or** UUID. A repository UUID is immutable and can be used instead of `{workspace}/{repo_slug}` as `/repositories/%7B%7D/%7Brepo_uuid%7D` (or with its actual workspace). A repository response has `uuid` (immutable id usable in URLs) and `full_name` (`owner/slug`, the string used in Bitbucket URLs) but **no numeric repository id**. | [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/), [Swagger repository](https://api.bitbucket.org/swagger.json) |
| Workspace identity | Workspace objects have immutable `uuid`, `slug`, `name`; `GET /user/workspaces` is the authenticated user's workspace-access list and includes an `administrator` boolean. There is no top-level `GET /repositories` or `GET /workspaces` in the Swagger paths (live unauthenticated probes of both returned 404 `Resource not found`). | [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/), [Swagger](https://api.bitbucket.org/swagger.json), live `GET https://api.bitbucket.org/2.0/repositories` and `GET https://api.bitbucket.org/2.0/workspaces` |
| Repository `name` vs slug | `full_name` is documented as the concatenation of the owner's username and the slugified repository name. `name` is returned; the schema has no `slug` property. Changing `name` on update changes the slug/location and the response can carry a `Location` header. Whether returned `name` can differ from the URL slug is not explicitly documented — use `full_name` as the authoritative address. **UNVERIFIED**: exact `name`/slug divergence cases. | [Swagger repository + PUT operation](https://api.bitbucket.org/swagger.json) |
| Timestamps | ISO-8601; most responses are UTC with `+00:00`; occasionally the original timezone offset is preserved. Normalize to canonical UTC `IsoDateTime`. | [intro, Standard ISO-8601 timestamps](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) |

### 1.2 Authentication schemes and token kinds

| Scheme | How to use it | Status and notes | Source |
|---|---|---|---|
| API token (user-based, scoped) | REST: HTTP Basic `Atlassian-account-email:api_token` **or** `Authorization: Bearer <api_token>`. Git over HTTPS: Bitbucket username (or static `x-bitbucket-api-token-auth` / `x-token-auth`) with the API token as the credential. | Current recommended long-term token for scripting/CI and the replacement for app passwords. Tokens are scoped at creation, can be further scoped to a workspace, expire (maximum validity 1 year per the intro's API-token guidance), cannot be viewed/edited after creation, and cannot be used to log into the website. They use non-OAuth scopes (below). | [API tokens](https://support.atlassian.com/bitbucket-cloud/docs/api-tokens/), [Using API tokens](https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/), [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) |
| App passwords + Basic auth | Formerly username + app passwords via HTTP Basic. | **No longer usable.** `CHANGE-3222` (29 May 2026) announced full deprecation on **28 Jul 2026**, with brownouts starting 9 Jun 2026; during brownouts API requests authenticated with app passwords failed HTTP **401** and Git-over-HTTPS failed HTTP **410**. The support page `/docs/app-passwords/` now redirects to `/docs/api-tokens/`. Design against API tokens/OAuth/access tokens, not app passwords. | [CHANGE-3222](https://developer.atlassian.com/cloud/bitbucket/changelog/#CHANGE-3222), [changelog RSS](https://developer.atlassian.com/cloud/bitbucket/changelog/rss/a/1d83184a-7bdd-4096-994e-15b070ba2a56/), redirected support URL |
| OAuth 2.0 | Authorization-code, client-credentials, and a custom Bitbucket JWT grant (`urn:bitbucket:oauth2:jwt`, sent as `Authorization: JWT <token>`). Authorize at `https://bitbucket.org/site/oauth2/authorize`, token at `https://bitbucket.org/site/oauth2/access_token`. | Implicit and legacy grants are no longer supported. As of **4 May 2026**, all OAuth 2.0 API requests must target `https://api.bitbucket.org` with `Authorization: Bearer <access_token>`. Access tokens expire after 1 hour (401 when expired); refresh tokens rotate on use and an unused refresh token expires after 3 months. Git over HTTPS uses `x-token-auth:{access_token}` as the credential. | [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) |
| Repository / project / workspace access tokens | Resource-scoped tokens linked to the repository, project, or workspace rather than to a person. REST support pages use `Authorization: Bearer <access_token>`; Git over HTTPS uses `x-token-auth:<token>` (or token username forms). Workspace access tokens are documented as a Premium feature and can carry workspace-level scopes. | Treated as a "user" in the API/UI, but cannot manage permissions; not listed in permission APIs; disabled/deleted with their resource. A repository token is revoked on repository transfer. Workspace tokens add project/account scopes; repository tokens cover repository/pullrequest/webhook/pipeline/etc. token scopes. Repo-token Git commits use the token bot identity (`{botid}@bots.bitbucket.org`). | [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/), [Repository access tokens](https://support.atlassian.com/bitbucket-cloud/docs/using-access-tokens/), [Workspace access tokens](https://support.atlassian.com/bitbucket-cloud/docs/using-workspace-access-tokens/) |
| Permission discovery | `GET /user` returns the current account; `GET /user/workspaces` lists accessible workspaces. Repository permissions are managed outside the repository payload (no `permissions` object in the repository schema). | No repository-level `permissions` field like GitHub; branch restrictions/default reviewers are separate resources. | [Swagger](https://api.bitbucket.org/swagger.json) |

**API-token scopes are not OAuth scopes.** They use `read:<resource>:bitbucket`,
`write:<resource>:bitbucket`, `admin:<resource>:bitbucket`, `delete:<resource>:bitbucket`
(for example `read:repository:bitbucket`, `write:repository:bitbucket`,
`admin:repository:bitbucket`, `delete:repository:bitbucket`,
`read:pullrequest:bitbucket`, `write:pullrequest:bitbucket`). A `write:*` token scope
**does not imply** the corresponding `read:*` scope, and pull-request scopes do not imply
repository scopes. OAuth scopes are the older space-delimited names (`repository`,
`repository:write`, `repository:admin`, `repository:delete`, `pullrequest`,
`pullrequest:write`, `project`, `project:admin`, `account`, `account:write`, `webhook`,
`wiki`, `issue`, `issue:write`, `snippet`, `pipeline`, etc.; `project:write` is marked
deprecated/obsolete in favor of `project:admin`). The `issue`/`issue:write` scopes and
`wiki` scopes are still listed in the docs but no longer have a current Bitbucket API
surface after the Issue Tracker/Wiki removal. Sources: [API token permissions](https://support.atlassian.com/bitbucket-cloud/docs/api-token-permissions/), [intro, OAuth scopes](https://developer.atlassian.com/cloud/bitbucket/rest/intro/), [Swagger `securityDefinitions`](https://api.bitbucket.org/swagger.json).

---

## 2. Repositories

### 2.1 Operations

| Operation | Endpoint | Documented responses | Notes | Source |
|---|---|---|---|---|
| List in a workspace | `GET /repositories/{workspace}` | 200, 404, 410 | Paginated. Params: `role` (`admin`, `contributor`, `member`, `owner`), `q`, `sort`. There is no un-scoped "all repositories" endpoint; callers must enumerate workspaces via `/user/workspaces` first. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Get | `GET /repositories/{workspace}/{repo_slug}` | 200, 403, 404 | Workspace/repository path segments accept slugs or UUIDs. | [Swagger](https://api.bitbucket.org/swagger.json), [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) |
| Create | `POST /repositories/{workspace}/{repo_slug}` | 200, 400, 401 | Body is a repository representation; URL supplies workspace/repository location. `owner`/`full_name` are ignored; most fields optional; `project` defaults to the workspace's oldest project. **UNVERIFIED**: whether a successful create ever returns 201 despite Swagger listing only 200. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Update | `PUT /repositories/{workspace}/{repo_slug}` | 200, 201, 400, 401 | Swagger describes this as update-or-upsert. Changing `name` changes the slug/location; response may include `Location`. There is no PATCH. Exact mutability of every property (especially `mainbranch`, `has_issues`/`has_wiki`, `is_private`) is **UNVERIFIED**; verify per field against a fixture. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Delete | `DELETE /repositories/{workspace}/{repo_slug}` | 204, 403, 404 | Irreversible; forks are unaffected. OAuth scope `repository:delete`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Archive / unarchive | — | — | No archive/unarchive path or `archived` field exists in the current Swagger descriptor. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Fork | `POST /repositories/{workspace}/{repo_slug}/forks`; list via `GET .../forks` | 201, 200; list paginated | Fork request takes a new `name` and `workspace.slug`, can override some settings; `scm`/`parent`/`full_name` cannot be overridden. Host-only relative to v1 capability IDs. | [Swagger](https://api.bitbucket.org/swagger.json) |
| README | No README endpoint | — | Compose from `/src` + `/src/{commit}/{path}`; see §2.4. | [Swagger](https://api.bitbucket.org/swagger.json) |

### 2.2 Repository feature availability

- **Pull requests:** always available. There is no repository-level `has_pull_requests` flag in
  the repository schema. Source: [Swagger](https://api.bitbucket.org/swagger.json).
- **Issues and wiki:** the repository schema still contains `has_issues` and `has_wiki`
  booleans (with a note that Issue Tracker features are unsupported in workspaces
  administered through admin.atlassian.com), but the native Issue Tracker and Wiki were
  sunset in mid-August 2026. `CHANGE-3401` (20 Aug 2026) says "the API endpoints that
  support Issue Tracker are now fully removed"; the linked community announcement says
  native Wiki and Issue tracker were fully removed from the app and neither can be
  interacted with via UI or API. **Do not use `has_issues`/`has_wiki` for feature
  detection** on current Bitbucket Cloud. Source: [CHANGE-3401](https://developer.atlassian.com/cloud/bitbucket/changelog/#CHANGE-3401),
  [changelog RSS](https://developer.atlassian.com/cloud/bitbucket/changelog/rss/a/1d83184a-7bdd-4096-994e-15b070ba2a56/),
  [community announcement](https://community.atlassian.com/forums/Bitbucket-articles/Announcing-sunset-of-Bitbucket-Issues-and-Wikis/ba-p/3193882),
  [Swagger repository](https://api.bitbucket.org/swagger.json).
- **Labels, milestones, components, versions, discussions:** no repository flags and no
  API paths for labels, milestones, components, or versions; no separate discussion
  resource (PR comments are the only comment resource). Source: [Swagger](https://api.bitbucket.org/swagger.json).
- **Repository feature flags present elsewhere:** `has_issues` and `has_wiki` remain in the
  schema as legacy fields; `has_pull_requests` is absent. `fork_policy` and
  `enforced_signed_commits` are repository configuration, not feature toggles. Source:
  [Swagger](https://api.bitbucket.org/swagger.json).

### 2.3 `Repo` / `RepoRef` field mapping

Canonical shape: `docs/spec/sections/02-canonical-model.md` §2.4, §2.7, §5.1.

| Canonical field | Bitbucket source | Mapping / gap | Source |
|---|---|---|---|
| `id` | `uuid` | Use the immutable UUID string. **Type mismatch:** canonical `Repo.id` is documented as a decimal numeric string, while Bitbucket has no numeric repository id. This needs a spec decision (UUID is host-native and appears in URLs). | [Swagger](https://api.bitbucket.org/swagger.json), [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) |
| `uid` | `full_name` | `full_name` is `owner/name` as used in Bitbucket URLs. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `host` | adapter constant | Canonical `HostId` currently only permits `'github' \| 'gitlab'`; adding `'bitbucket'` is a spec change. | `02` §2.7, `04` §5 |
| `name` | `name` | Payload `name`; no separate `slug` property is declared. `full_name` is authoritative for addressing. Exact display-name vs URL-slug divergence is **UNVERIFIED**. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `fullName` | `full_name` | Direct. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `owner` | `owner` (account) | Account object has `uuid`, `display_name`, `links`; it does **not** declare a `login`/`username` property in the current schema (`nickname` is documented as a non-unique replacement for `username` and is unusable in URLs/queries). Map `Actor.id` from `account.uuid` (UUID, not numeric), `Actor.login`/`uid` require a spec choice (nickname vs display name vs UUID) — **UNVERIFIED** for account payloads in the wild. Legacy examples still show `username` and `type: "user"`. | [Swagger account/user](https://api.bitbucket.org/swagger.json), [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) |
| `description` | `description` | `null` when empty/absent per canonical convention; Bitbucket can return an empty string. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `visibility` | `is_private` | `is_private: true` → `'private'`, `false` → `'public'`. No `internal` option; `repos.internalVisibility` unsupported. Workspace-level `is_private`/`is_privacy_enforced` is separate state. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `defaultBranch` | `mainbranch.name` | `null` when `mainbranch` is absent/empty (empty repository); `mainbranch` also carries `merge_strategies` and `default_merge_strategy` which go to `raw`. | [Swagger repository + branch](https://api.bitbucket.org/swagger.json) |
| `isFork` | `parent` | True when `parent` is present/non-null; fork metadata is otherwise host-only. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `isArchived` | — | No archive feature; always `false`. Cannot represent `true`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `isDisabled` | — | No disabled field; always `false`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `isTemplate` | — | No template flag; always `false`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `url` | `links.html.href` | HTML repository URL in `links`. | [Swagger repository](https://api.bitbucket.org/swagger.json) |
| `homepage` | — | Not in repository schema; map `null`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `cloneUrl` / `sshUrl` | `links.clone[]` | Array of `{name, href}` clone entries; pick the HTTPS entry for `cloneUrl` and SSH entry for `sshUrl`, `null` if absent. Exact `name` values (`https`, `ssh`) are present in Swagger/docs — verify fixture labels. | [Swagger repository](https://api.bitbucket.org/swagger.json), [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) |
| `language` | `language` | `null` when absent. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `topics` | — | No topics/tags field; always `[]`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `stars` | — | No star feature/count in schema; always `0` (canonical type is non-null number). | [Swagger](https://api.bitbucket.org/swagger.json) |
| `forks` | — | No fork count on the repository payload. `GET .../forks` is paginated; counting it requires an extra call and is not guaranteed to be cheap. Always `0` would be false for forked repos. **Spec decision required.** | [Swagger](https://api.bitbucket.org/swagger.json) |
| `watchers` | — | No watcher count on repository payload. `GET .../watchers` lists watcher accounts; counting requires an extra call. Map `null` (canonical allows `number \| null`) unless the adapter fetches/counts. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `openIssues` | — | Issue API/feature removed; no `open_issues_count` field. Use `0` after Issue Tracker removal, but this is an artificial constant, not a host-reported count. | [CHANGE-3401](https://developer.atlassian.com/cloud/bitbucket/changelog/#CHANGE-3401), [Swagger](https://api.bitbucket.org/swagger.json) |
| `license` | — | No license field in repository schema; `null`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `createdAt` | `created_on` | ISO-8601. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `updatedAt` | `updated_on` | Metadata update timestamp; not a push timestamp. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `pushedAt` | — | No pushed timestamp; `null`. Do not substitute `updated_on`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `defaultBranchProtected` | — | No single protected flag. Bitbucket models branch restrictions and branching models separately (`/branch-restrictions`, `/branching-model`), and mergeability checks separately. Map `null` (host does not expose the canonical single boolean) unless the adapter evaluates restrictions. | [Swagger](https://api.bitbucket.org/swagger.json), `02` §5.1 |
| `raw` | whole payload | `links`, `uuid`, `parent`, `scm`, `owner`, `project`, `size`, `fork_policy`, `enforced_signed_commits`, `mainbranch.merge_strategies`, `default_merge_strategy`, `has_issues`, `has_wiki`, `created_on`, `updated_on` (and any additional properties) are host-only and should stay in `raw` when requested. | [Swagger repository](https://api.bitbucket.org/swagger.json) |

`RepoRef` embedded in PRs/other resources maps from a condensed repository object (or the
address in the request context): `id` from `uuid`, `uid`/`fullName` from `full_name`, `url`
from `links.html.href`. Intro warns embedded objects are condensed by default, so an
embedded repository may omit fields unless requested with `fields=...`; fetch the repo or
request fields when a complete `RepoRef` is required. Source: [intro, Partial responses](https://developer.atlassian.com/cloud/bitbucket/rest/intro/).

### 2.4 README (`RepoReadme`)

Bitbucket Cloud has **no dedicated README endpoint**. The source API is:

- `GET /repositories/{workspace}/{repo_slug}/src` — 302 redirect to the root directory
  listing of the main branch (equivalent to `/src/{commit}/{path}` without knowing the
  branch/SHA); supports `?format=meta`.
- `GET /repositories/{workspace}/{repo_slug}/src/{commit}/{path}` — returns raw file bytes
  (Content-Type derived from filename, Content-Disposition attachment, ETag). With
  `?format=meta` it returns JSON metadata (`path`, `commit.hash`, `type: "commit_file"`,
  `size`, `links`); directories return a paginated listing of `commit_file` /
  `commit_directory` entries. `?format=rendered` renders markup for a set of file
  extensions (Markdown, reStructuredText, Textile, etc.) but is not guaranteed to preserve
  raw content equivalence. Large LFS files can 301-redirect to media services.

Source: [Swagger `/src` and `/src/{commit}/{path}`](https://api.bitbucket.org/swagger.json).

| `RepoReadme` field | Bitbucket availability | Gap |
|---|---|---|
| `content` | Raw endpoint returns bytes; adapter can base64-encode them. `format=meta` returns no bytes. | Client-side base64 required; server does not return base64. |
| `encoding` | `'base64'` when raw bytes were fetched; `'none'` for metadata-only. | No host `encoding` field; adapter decides. |
| `htmlUrl` | `format=meta` has `links` (self/meta) but no documented stable HTML-rendered README URL for the file. | **UNVERIFIED**; must construct or return unavailable. |
| `name`, `path` | Discover by listing root and matching README naming conventions; meta returns `path`. | No server-side README resolution; README case/name/path is a client convention. |
| `sha` | No file **blob** SHA in metadata; `commit.hash` is the commit, not the blob sha. | Unavailable. |

Recommendation: treat `repos.readme` as **unsupported** in v1 unless the canonical
`RepoReadme` contract is relaxed to allow no blob sha / constructed HTML URL — this matches
the GitLab rationale in `02` §2.12. If a raw/file read is ever exposed, it must be a
host-specific raw path, not a canonical README operation. Sources: [Swagger](https://api.bitbucket.org/swagger.json), `02` §2.12.

---

## 3. Pull requests

### 3.1 Operations

| Operation | Endpoint | Documented responses | Notes | Source |
|---|---|---|---|---|
| List | `GET /repositories/{workspace}/{repo_slug}/pullrequests` | 200, 401, 404 | Defaults to only `OPEN`. Repeatable query `state` accepts `OPEN`, `MERGED`, `DECLINED`, `SUPERSEDED`; supports `q`/`sort`. Paginated. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Get | `GET .../pullrequests/{pull_request_id}` | 200, 401, 404 | Single PR response. `reviewers` and `participants` have special inclusion rules (below). | [Swagger](https://api.bitbucket.org/swagger.json) |
| Create | `POST .../pullrequests` | 201, 400, 401 | Destination is the URL repository; minimum body is `title` + `source.branch.name`; destination defaults to `repository.mainbranch`. Optional `description`, `close_source_branch`, `draft`, `reviewers` (array of user objects with `uuid`), etc. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Update | `PUT .../pullrequests/{pull_request_id}` | 200, 400, 401, 404 | Swagger: "Mutates the specified pull request. This can be used to change the pull request's branches or description. Only open pull requests can be mutated." Exact mutable field matrix is **UNVERIFIED**; labels/assignees/milestone reviewers are absent. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Merge | `POST .../pullrequests/{pull_request_id}/merge` | 200, 202, 400, 409, 503, 555 | Request schema `pullrequest_merge_parameters`; query `async`; see §3.3. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Close / decline | `POST .../pullrequests/{pull_request_id}/decline` | 200, 555 | Sets state to `DECLINED`; returns pullrequest. No generic "close" or reopen endpoint. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Reopen | — | — | No reopen path; only open PRs are mutable; once declined/merged/superseded, no state transition back to open is documented. **Unsupported.** | [Swagger](https://api.bitbucket.org/swagger.json) |
| Approve / unapprove | `POST` / `DELETE .../pullrequests/{id}/approve` | 200 participant / 204 | Host review model, not a canonical capability ID. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Request changes / clear | `POST` / `DELETE .../pullrequests/{id}/request-changes` | 200 participant / 204 | Host review model, not canonical. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Mergeability checks | `GET .../pullrequests/{id}/mergeability/checks` | 200, 400, 401, 403, 404, 429, 500 | New checks API; returns checks incl. `blocking`; limited BBQL `q` syntax; no single `mergeable` boolean. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Add reviewers after creation | — | — | No reviewers mutation endpoint is present. `reviewers` is described as "users that were added as reviewers when created" (and only returned on the PR self URL). Verify whether `PUT` accepts a reviewer list; **UNVERIFIED / likely unsupported**. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Merge queue | `/repositories/{workspace}/{repo_slug}/merge-queues`, `.../{merge_queue_uuid}`, `.../{merge_queue_uuid}/queue`, and `.../queue/{pullrequest_id}` | — | Native merge queue endpoints exist in Swagger; the merge endpoint auto-queues when the destination has an active queue. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Activity / commits / diff / diffstat / patch / tasks / statuses / conflicts | `GET .../pullrequests/{id}/{activity,commits,diff,diffstat,patch,tasks,statuses,conflicts}` | — | Host-only PR subresources; not canonical v1. | [Swagger](https://api.bitbucket.org/swagger.json) |

### 3.2 State model

| Bitbucket `state` | Canonical `PullRequestState` | Notes |
|---|---|---|
| `OPEN` | `'open'` | Default list state. |
| `MERGED` | `'merged'` | `closed_on`; `merge_commit.hash`; `closed_by`. |
| `DECLINED` | `'closed'` | Decline reason in `reason`; `closed_on`; `closed_by`. |
| `SUPERSEDED` | `'closed'` | A repository/workflow state with no distinct canonical equivalent; preserve `state` in `raw`. |

There is **no** Bitbucket state corresponding to a separate canonical `closed` vs
`declined` distinction; declined/superseded collapse to canonical `closed`. `closed_on` is
often omitted from list/other responses unless explicitly requested with
`fields=+values.closed_on` (or `+closed_on`); merge/decline responses always include it.
Source: [Swagger pullrequest + fields docs](https://api.bitbucket.org/swagger.json),
[intro, Partial responses](https://developer.atlassian.com/cloud/bitbucket/rest/intro/).

### 3.3 Merge behavior, methods, and mergeability

- `merge_strategy` enum (all six values in the Swagger merge schema): `merge_commit`
  (default), `squash`, `fast_forward`, `squash_fast_forward`, `rebase_fast_forward`,
  `rebase_merge`. Canonical `MergeInput.method` has only `'merge' | 'squash' | 'rebase'`;
  `fast_forward`, `squash_fast_forward`, and `rebase_fast_forward` have no canonical
  selector. Map canonical `merge` → `merge_commit`, `squash` → `squash`, `rebase` →
  `rebase_merge` (the baseline meaning) and keep the rest host-only/raw.
- Merge request body: required `type`; optional `message` (max 128 KiB),
  `close_source_branch`, `merge_strategy`. Query `async` defaults to `false`. If the
  destination branch has an active merge queue, the merge endpoint adds the PR to the queue
  and returns **202** plus a `Location` task-status link even when `async=false`; repeating
  the call on a queued PR returns the same link. A synchronous merge can return 200; async
  or queued returns 202; 409 means refs changed; 503 means queue check failed; **555** means
  timeout/retry later. No 201 is documented. A canonical merge implementation must expose
  queued/async state and handle the task-status polling link, not assume a synchronous
  merged response.
- Mergeability is not a single field. `GET .../mergeability/checks` returns
  `pullrequest_mergeability_checks` (`{size, values[]}` — no next cursor documented on
  this collection) with check types including `pullrequest_state_check`,
  `current_user_permission_check`, `git_mergeability_check`, `standard_merge_check`,
  `custom_pre_merge_check`, `custom_on_merge_check`, `merge_queue_check`; statuses
  include `PASSED`, `FAILED`, `PENDING`, `SKIPPED`, `UNKNOWN`; checks carry
  `required`/`blocking` booleans. Its `q` parameter is limited BBQL (for example excluding
  expensive `git_mergeability_check`), and unsupported `q` returns 400.
- Source: [Swagger pullrequest / merge / mergeability](https://api.bitbucket.org/swagger.json).

### 3.4 `PullRequest` field mapping

Canonical shape: `02` §2.8, §5.2.

| Canonical field | Bitbucket source | Mapping / gap | Source |
|---|---|---|---|
| `id` | `id` (integer) | `String(id)`. **Caution:** Swagger says PR id is unique only within the repository, unlike a global numeric id. Canonical `uid` is therefore the reliable address. | [Swagger pullrequest](https://api.bitbucket.org/swagger.json) |
| `uid` | derived `<repo.full_name>#<id>` | Use the repository's `full_name` and PR `id` (there is no separate `iid`; `id` serves as the human PR number). | [Swagger](https://api.bitbucket.org/swagger.json) |
| `number` | `id` | No separate number; PR `id` is the per-repo sequence. Issues no longer exist, so shared-vs-separate numbering with issues is moot in practice. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `title` | `title` | Direct. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `body` | `description` (request) / `rendered.description.raw` | Create/update docs accept `description`, but the Swagger `pullrequest` definition **does not declare a top-level `description` property**. `rendered.description` is declared (`{raw, markup, html}`). Confirm live payload before finalizing: **UNVERIFIED** whether a top-level `description` is actually returned; until then only `rendered.description.raw` is schema-backed. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `state` | `state` | See §3.2. `DECLINED` and `SUPERSEDED` both map to `'closed'`; preserve host state in `raw`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `isDraft` | `draft` | Create accepts `draft`; payload returns `draft`. Whether PUT can toggle it is **UNVERIFIED**. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `author` | `author` (account) | Actor mapping has the same `login`/`username` gap as Repo owner (§2.3). | [Swagger](https://api.bitbucket.org/swagger.json) |
| `assignees` | — | No assignee field or operation on PRs; always `[]`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `reviewers` | `reviewers` array (only on self URL); `participants` only when requested by id | Map reviewer account objects. Lists can omit `reviewers`/`participants` for performance; request `fields=+reviewers` or fetch the self URL as needed. `participants` additionally carry role/approval/request-changes state which is host-only/raw. `reviewers` is documented as users added at creation. | [Swagger](https://api.bitbucket.org/swagger.json), [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/) |
| `labels` | — | No labels; always `[]`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `milestone` | — | No milestone field; always `null`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `sourceRef` | `source.branch.name` | `pullrequest_endpoint.branch` is a branch object (`name`, `merge_strategies`, `default_merge_strategy`). | [Swagger](https://api.bitbucket.org/swagger.json) |
| `sourceSha` | `source.commit.hash` | `null` when commit absent. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `sourceRepo` | `source.repository` | Map embedded repo to `RepoRef`; note condensed embedded fields may need extra requests. For same-repo PRs the source repository may be present; semantics of whether canonical `sourceRepo` should be `null` for same-repo (canonical notes GitLab null when same project) is a **spec decision**. | [Swagger](https://api.bitbucket.org/swagger.json), `02` §5.2 |
| `targetRef` | `destination.branch.name` | Destination defaults to `repository.mainbranch` on create. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `targetSha` | `destination.commit.hash` | `null` when absent. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `createdAt` | `created_on` | ISO-8601. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `updatedAt` | `updated_on` | ISO-8601. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `closedAt` | `closed_on` | Often absent unless requested with `fields=+values.closed_on` (or `fields=+closed_on`); for `MERGED`, `DECLINED`, `SUPERSEDED` use `closed_on`. `null` for open. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `mergedAt` | `closed_on` | When `state == MERGED`, set to `closed_on`; no separate `merged_on` field is declared. `null` otherwise. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `mergedBy` | `closed_by` | When `state == MERGED`, map `closed_by` to Actor; `null` otherwise. (`closed_by` is declared for merged/declined/superseded; it is host-only for non-merged closures.) | [Swagger](https://api.bitbucket.org/swagger.json) |
| `mergeCommitSha` | `merge_commit.hash` | Present for merged PRs; `null` otherwise. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `url` | `links.html.href` | PR HTML URL. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `commentsCount` | `comment_count` | Integer; comments on PR. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `locked` | — | No lock field/endpoint on PRs; always `false`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `raw` | whole payload | Host-only: `rendered` (`title`, `description`, `reason` each `{raw, markup, html}`), `summary`, `task_count`, `close_source_branch`, `reason`, `queued`, `participants`, `reviewers` detail, `closed_by`, `merge_commit`, `links`, `source`/`destination` full endpoints, `comment_count` (also mapped), `type`, plus any additional properties. `closed_on` must be explicitly requested when needed. | [Swagger](https://api.bitbucket.org/swagger.json) |

---

## 4. Issues

### 4.1 Availability and operations

**No current Issue API exists in Bitbucket Cloud.** `CHANGE-3401` (20 Aug 2026) states that
the API endpoints supporting the Issue Tracker "are now fully removed"; the linked
announcement says native Issues (and Wikis) were fully removed from Bitbucket. The current
Swagger descriptor has no `/issues`, `/issue`, issue comments, issue labels, milestone,
component, or version paths, and no `issue` definition. The intro page's legacy BBQL
examples that mention `/issues` are stale documentation examples. Source:
[CHANGE-3401](https://developer.atlassian.com/cloud/bitbucket/changelog/#CHANGE-3401),
[changelog RSS](https://developer.atlassian.com/cloud/bitbucket/changelog/rss/a/1d83184a-7bdd-4096-994e-15b070ba2a56/),
[community announcement](https://community.atlassian.com/forums/Bitbucket-articles/Announcing-sunset-of-Bitbucket-Issues-and-Wikis/ba-p/3193882),
[Swagger](https://api.bitbucket.org/swagger.json), [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/).

| Issue operation / concept | Bitbucket Cloud status |
|---|---|
| list / get / create / update / close / reopen | Unsupported (API removed) |
| lock / transfer / closeReason / dueDate / internal | Unsupported (no API) |
| issue types / priority / weight | Unsupported (no API) |
| labels / assignees / milestones / components / versions | Unsupported (no issue resource, no label/milestone/component/version APIs) |
| state mapping | None — no current issue payload |

### 4.2 Canonical `Issue` mapping

No canonical `Issue` can be populated from current Bitbucket Cloud; all `issues.*`
capabilities must be `unsupported` and fail before sending a request (`error` behavior), or
be exposed only as historical/degraded host-specific data. There are no canonical fields to
map and no `unrepresentableFields` on a nonexistent payload. `Repo.openIssues` is
consequently a constant `0` post-removal. Source: [CHANGE-3401](https://developer.atlassian.com/cloud/bitbucket/changelog/#CHANGE-3401),
[Swagger](https://api.bitbucket.org/swagger.json), `04` §5.

---

## 5. Comments

### 5.1 Operations

Comments exist only on **pull requests** (there is no issue-comment API after the Issue
Tracker removal). All endpoints are under
`/repositories/{workspace}/{repo_slug}/pullrequests/{pull_request_id}`.

| Operation | Endpoint | Documented responses | Notes | Source |
|---|---|---|---|---|
| List | `GET .../{id}/comments` | 200, 403, 404 | Returns global, inline, and reply comments (default oldest→newest; `sort` override; `q`/`sort` supported). Paginated. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Create | `POST .../{id}/comments` | 201, 403, 404 | Body schema `pullrequest_comment`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Get | `GET .../{id}/comments/{comment_id}` | 200, 403, 404 | — | [Swagger](https://api.bitbucket.org/swagger.json) |
| Update | `PUT .../{id}/comments/{comment_id}` | 200, 403, 404 | Exact mutable fields (`content.raw` etc.) not fully documented — **UNVERIFIED**. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Delete | `DELETE .../{id}/comments/{comment_id}` | 204, 403, 404 | Comment schema has `deleted: boolean`; whether delete is soft/retained in list results is **UNVERIFIED**. | [Swagger](https://api.bitbucket.org/swagger.json) |
| Resolve / unresolve thread | `POST` / `DELETE .../{id}/comments/{comment_id}/resolve` | 200 `comment_resolution` / 204; 409 if already resolved; 403 non-top-level or no access | Only top-level comments can be resolved; resolution state is host-only. | [Swagger](https://api.bitbucket.org/swagger.json) |

### 5.2 Inline/review comments and replies

- `comment.inline` is `{from?, to?, start_from?, start_to?, path (required)}` — a
  position-anchored diff comment. `pullrequest_comment` extends `comment` with
  `pullrequest`, `resolution` (`comment_resolution`), and `pending`.
  Source: [Swagger comment schemas](https://api.bitbucket.org/swagger.json).
- The list endpoint explicitly returns global, inline, and reply comments. The canonical
  `Comment` contract (02 §5.4 scope note) covers **discussion comments only**; inline
  diff-position comments are a distinct host concept and should remain host-only/raw (or
  be filtered out of canonical discussion lists). The endpoint has no documented query flag
  to select "non-inline only"; the adapter must inspect `inline` and/or filter with `q`
  (exact BBQL filter support **UNVERIFIED**).
- `comment.parent` is a comment reference, and the list returns replies; replies therefore
  exist. The exact POST body shape for replying (e.g. `parent.id`) is not documented
  beyond the schema field — **UNVERIFIED**; verify against a fixture before claiming
  `comments.replies` fully supported.
- No `is_system`, `is_internal`, or confidential flag exists on the comment schema.

### 5.3 `Comment` field mapping

Canonical shape: `02` §2.10, §5.4. Only `parent.kind = 'pull_request'` is attainable;
issue comments are impossible.

| Canonical field | Bitbucket source | Mapping / gap | Source |
|---|---|---|---|
| `id` | `id` (int64) | `String(id)`. Uniqueness scope is **UNVERIFIED** (build canonical `uid` from parent + id). | [Swagger comment](https://api.bitbucket.org/swagger.json) |
| `uid` | derived `<repo>#<parent-pr-id>/comments/<id>` | Use PR `id` as parent number. | [Swagger](https://api.bitbucket.org/swagger.json), `02` §3.1 |
| `host` | adapter constant | `'bitbucket'` requires extending `HostId`/`RawEnvelope` union. | `02` §2.1 |
| `repo` | address context / `pullrequest` reference | Repository from endpoint path or PR reference. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `parent.kind` | endpoint | `'pull_request'` only. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `parent.number` | PR `id` | `id` is the per-repo number. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `parent.uid` | derived | `<repo.full_name>#<pr-id>`. | `02` §5.4 |
| `author` | `user` (account) | Same actor `login`/`username` gap as Repo owner. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `body` | `content.raw` | Use raw text; `content.markup` can be `markdown`, `creole`, or `plaintext`; `content.html` is host-only. | [Swagger comment](https://api.bitbucket.org/swagger.json) |
| `createdAt` | `created_on` | ISO-8601. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `updatedAt` | `updated_on` | ISO-8601. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `url` | `links.html.href` | `links` declares `self`, `html`, `code`. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `isSystem` | — | Always `false`; no system flag in schema. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `isInternal` | — | Always `false`; no internal flag in schema. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `inReplyToId` | `parent.id` | Map when `parent` present; otherwise `null`. Exact parent/reply shape is **UNVERIFIED**. | [Swagger](https://api.bitbucket.org/swagger.json) |
| `raw` | whole payload | Host-only: `content.markup`, `content.html`, `inline` anchor, `deleted`, `pending`, `resolution`, `pullrequest` full object, `parent` full object, `links.self`, `links.code`, `created_on`/`updated_on` duplicates, etc. | [Swagger](https://api.bitbucket.org/swagger.json) |

---

## 6. Labels

**No label support exists in Bitbucket Cloud.** The current Swagger has no label paths,
no label definitions, and repository/pullrequest schemas have no label fields; issue APIs
(which could have carried labels) were removed by `CHANGE-3401`. There is no repository or
workspace label list, create, update, delete, description, default, or set-on-item API.
Source: [Swagger](https://api.bitbucket.org/swagger.json), [CHANGE-3401](https://developer.atlassian.com/cloud/bitbucket/changelog/#CHANGE-3401).

Implications:

- All `labels.*` capabilities (`list`, `get`, `create`, `update`, `delete`,
  `description`, `default`, `setOnItem`) are **unsupported** and fail before request.
- Canonical `Label` cannot be populated; `PullRequest.labels` is always `[]`; no `Issue`
  exists. There is no `default` flag or `labels.default` degrade path.
- Any labels from an external system are not visible through this API (no host integration
  to Jira labels is part of the REST surface).

Source for existing label mapping: `02` §2.6, §5.5; `04` §6.

---

## 7. Pagination, filtering, rate limits, and errors

### 7.1 Pagination

- Collection responses are wrapped in `{size?, page?, pagelen?, next?, previous?, values[]}`;
  `size` (total) is optional and may be expensive; `page` and `previous` are optional.
- Global default page size is **10**, maximum **100** (`pagelen`); individual APIs may
  enforce different defaults. Follow the opaque `next` URI; its absence means the end.
  **Do not construct pagination URLs** and do not treat `next` as a stable cursor format.
- `values` and `next` are the only guaranteed fields (except on the last page).
  List-based pagination uses page links; iterator-based endpoints (e.g. commits) use a
  hash-based `next` and may not include `page`/`size`. `previous` is not always available.
- Workspace code search (`POST /workspaces/{workspace}/codesearch`) uses a separate opaque
  `request_id` + `pagination.next_cursor` + `has_more` contract; do not mix it with
  page/next pagination.
- Source: [intro, Pagination](https://developer.atlassian.com/cloud/bitbucket/rest/intro/),
  [Swagger paginated models](https://api.bitbucket.org/swagger.json).

### 7.2 Filtering, sorting, and partial responses

- **BBQL** uses `q=` with SQL-like syntax: operators `=`, `!=`, `~`, `!~`, `>`, `>=`,
  `<`, `<=`, `IN`, `NOT IN`; strings quoted (double quotes), numbers, `null`, booleans,
  unquoted ISO-8601 datetimes (timezone optional, UTC assumed), and lists in parentheses.
  Sort with `sort=field` or `sort=-field` (descending). Embedded objects can be traversed
  (`parent.owner.nickname`) and `q` does **not** prefix field names with `values.`.
- CLI/API option mapping: Bitbucket's `q` is a filter language, **not** GitHub's `state`/
  `direction`/`per_page` or GitLab's `state`/`order_by`. Most collections support `q`/`sort`
  but endpoint field availability is not exhaustively documented; unsupported `q` returns
  400 (mergeability checks explicitly restrict `q`). Filtering/querying by username is
  deprecated for privacy reasons.
- **Partial responses:** `fields=` supports removal (`-links`, wildcards `-links.*`),
  addition (`+reviewers`; URL-encode `+` as `%2B`), exclusive selection
  (`owner.display_name,uuid,links.self.href`), wildcard `*`, and combinations (`-*,+foo`).
  Embedded objects are condensed by default (e.g. a PR destination repository may omit
  `owner` unless `+values.destination.repository.owner` is requested).
- **PR gotchas:** `reviewers` is included only on the PR self URL (or explicitly requested);
  `participants` only when requested by id; `closed_on` may be absent on list/other
  responses unless `fields=+values.closed_on`/`+closed_on`. These affect canonical
  `reviewers`, `closedAt`, `mergedAt`, and `mergedBy` and must be part of request planning.
- Source: [intro, Filter and sort / Partial responses](https://developer.atlassian.com/cloud/bitbucket/rest/intro/),
  [Swagger](https://api.bitbucket.org/swagger.json).

### 7.3 Rate limits

Official [API request limits](https://support.atlassian.com/bitbucket-cloud/docs/api-request-limits/):

- Limits are a **rolling 1-hour window**, measured per IP for unauthenticated calls and per
  user ID for authenticated calls; limits and paging sizes are not part of the API contract
  and can change dynamically.
- Anonymous: **60 requests/hour** per IP across all resources.
- Authenticated:
  - Git operations (HTTPS + SSH): **60,000/hour**
  - Raw files (downloads, not push/pull commits): **5,000/hour**
  - Archive files: **1,500 files/hour**
  - Repository data (`/2.0/repositories/*`): **1,000–10,000/hour** depending on scaling
  - Webhook data list/add/remove: **1,000/hour**
  - Application properties: **2,000/hour**
  - Invitations: **100/minute**
- Scaled repository-data limits require Standard/Premium, at least 100 paid users,
  workspace/project/repository access-token auth or Forge `asApp`; formula
  **1,000 + (paid users − 100) × 10** requests/hour, capped at **10,000/hour**; resource
  group is `api`. Example given for 500 paid seats: 5,000/hour.
- Scaled responses carry `X-RateLimit-Limit` (total hourly permitted, **not remaining**),
  `X-RateLimit-Resource` (e.g. `api`), and `X-RateLimit-NearLimit` (`true` when <20%
  remains). The limits page does **not** document `X-RateLimit-Remaining`/`Reset` or
  standard `Retry-After` semantics. A 429 status is documented on the Swagger
  `mergeability/checks` operation ("rate limit exceeded"); broader 429 `Retry-After`
  behavior is **UNVERIFIED**. Design defensively: treat 429 as retryable with backoff and
  do not assume GitHub/GitLab headers.
- The scale applies to the `api` resource group; Git/raw/archive/webhook limits have their
  own buckets, so a single normalized hourly budget is not exact.

### 7.4 Error envelope and statuses

- Standard error shape (`error` definition):
  `{"type":"error","error":{"message":"...","detail":"...","data":{...},"id":"..."}}`.
  Only `type` and `error.message` are required; `detail`, `data`, and `id` are optional.
  `error.message` may be localized. `error.id` is an optional unique error identifier for
  Atlassian logging (intro asks that it be mentioned in bug reports).
  Source: [Swagger error](https://api.bitbucket.org/swagger.json),
  [intro, Standard error responses](https://developer.atlassian.com/cloud/bitbucket/rest/intro/).
- Live unauthenticated observation (2026-12-18):
  - `GET https://api.bitbucket.org/2.0/repositories` and
    `https://api.bitbucket.org/2.0/workspaces` → HTTP 404 JSON
    `{"type":"error","error":{"message":"Resource not found","detail":"There is no API hosted at this URL..."}}`.
  - `GET https://api.bitbucket.org/2.0/user` → HTTP 401 with
    `Content-Type: text/html; charset=utf-8`; the observed body was not the JSON error
    envelope. Treat the 401 HTML/non-JSON case as **UNVERIFIED** beyond this probe and
    ensure the adapter does not assume every error is JSON.
- Documented statuses by operation include 200/201/204; 400 validation/query; 401
  unauthenticated/expired credential; 403 forbidden; 404 missing/not accessible; 409
  conflict (e.g. changed refs during merge, already-resolved thread); 410 gone (legacy
  repository/list paths); 429 rate limit (mergeability checks); 500; 503 (merge queue check
  failed); **555** (timeout/retry later on merge/decline). The standard error envelope is
  not guaranteed for every status (see 401 probe and localized messages).
  Source: [Swagger operation responses](https://api.bitbucket.org/swagger.json).
- Auth error semantics: expired/invalid OAuth tokens → 401; missing scope/permission → 403/404
  depending on resource visibility; anonymous access is possible for public resources but
  subject to the 60/hour IP limit. Source: [intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/),
  [API limits](https://support.atlassian.com/bitbucket-cloud/docs/api-request-limits/).

---

## 8. Canonical gaps and capability matrix

### 8.1 Capability matrix

Note: the `CapabilityId` union at the inspected repo HEAD (`9180869`, `04` §5) contains
**55** IDs, not 40 (9 repos + 13 PRs + 14 issues + 8 comments + 8 labels + 3 shared). The
matrix covers all 55 as declared. `support` values are recommendations for Bitbucket Cloud
based on the API evidence; `partial` entries require the note.

| Capability IDs | Recommendation | Evidence / note |
|---|---|---|
| `repos.list` | **partial** | Only workspace-scoped `GET /repositories/{workspace}`; no global list. Enumerate `/user/workspaces` then list per workspace; `role` maps to `admin/contributor/member/owner`. |
| `repos.get` | **supported** | `GET /repositories/{workspace}/{repo_slug}`. |
| `repos.create` | **supported** | `POST /repositories/{workspace}/{repo_slug}`; URL supplies location; issues/wiki flags/features removed. |
| `repos.update` | **supported** | `PUT` update/upsert; changing `name` moves slug; mutability matrix caveat. |
| `repos.archive` | **unsupported** (`error`) | No archive endpoint/field. |
| `repos.unarchive` | **unsupported** (`error`) | No unarchive endpoint/field. |
| `repos.delete` | **supported** | `DELETE` 204, irreversible. |
| `repos.readme` | **unsupported** (`error`) | No README endpoint; `/src` raw/meta lacks blob sha and server README resolution. |
| `repos.internalVisibility` | **unsupported** (`error`) | Only public/private via `is_private`; no internal visibility. |
| `pullRequests.list` | **supported** | `GET .../pullrequests`, default `OPEN`; repeatable `state`; BBQL `q`/`sort`. |
| `pullRequests.get` | **supported** | `GET .../pullrequests/{id}`. |
| `pullRequests.create` | **supported** | `POST .../pullrequests`; title + source branch minimum; draft/reviewers at creation. |
| `pullRequests.update` | **supported** (caveat) | `PUT`; only open PRs mutable; branches/description documented; draft/field mutability **UNVERIFIED**. |
| `pullRequests.merge` | **supported** | `POST .../merge`; handle 200/202/555, merge queue and async. |
| `pullRequests.mergeSquash` | **supported** | `merge_strategy: squash`. |
| `pullRequests.mergeRebase` | **supported** | `merge_strategy: rebase_merge` (also `rebase_fast_forward` exists). |
| `pullRequests.close` | **supported** (caveat) | `POST .../decline` sets host `DECLINED` → canonical `closed`; no separate generic close and no reopen. |
| `pullRequests.reopen` | **unsupported** (`error`) | No reopen endpoint/state transition. |
| `pullRequests.requestReviewers` | **unsupported** (`error`) | No post-creation reviewer mutation endpoint; reviewers only in create (`reviewers`); verify PUT — **UNVERIFIED**. |
| `pullRequests.draft` | **partial** | `draft` returned and accepted on create; toggling via PUT **UNVERIFIED**. |
| `pullRequests.setTargetBranch` | **supported** (caveat) | `PUT` can change branches on open PRs; exact request body/field behavior **UNVERIFIED**. |
| `pullRequests.mergeQueue` | **supported** (API-level) | Native merge queue endpoints; merge auto-queues returns 202/Location. Canonical surface for queue operations is a design decision. |
| `issues.list` … `issues.weight` (all 14) | **unsupported** (`error`) | Issue Tracker API removed 20 Aug 2026 (`CHANGE-3401`); no paths/fields in current Swagger. |
| `comments.list` | **partial** | PR comments only (no issue comments); list includes inline/replies and needs filtering; inline review comments excluded from canonical. |
| `comments.get` | **partial** | PR comments only. |
| `comments.create` | **partial** | PR comments only; inline/reply creation shapes need fixture verification. |
| `comments.update` | **partial** | PR comments only; mutable fields **UNVERIFIED**. |
| `comments.delete` | **partial** | PR comments only; soft `deleted` behavior **UNVERIFIED**. |
| `comments.replies` | **partial** | `parent` and replies returned; exact POST reply shape **UNVERIFIED**; issue comments absent. |
| `comments.internal` | **unsupported** (`error`) | No internal/confidential comment field. |
| `comments.review` | **unsupported** in canonical v1 (`error`) | Inline/position review comments and resolution exist only as host-only concepts/raw per `02` §5.4 scope note. |
| `labels.*` (all 8) | **unsupported** (`error`) | No label API, no label fields; issues removed too. |
| `assignees.set` | **unsupported** (`error`) | No assignees on pull requests; no issue API. |
| `milestones.set` | **unsupported** (`error`) | No milestone API/fields. |
| `hostSideSearch` | **partial** | Workspace code search exists (`POST /workspaces/{workspace}/codesearch`, opaque request-id/cursor); no issue search, and PR/comment filtering via BBQL is not general full-text search. |

### 8.2 Canonical fields that cannot be represented

| Entity | Canonical fields with no host value / restricted values | Host-only fields that belong in `raw` (not canonical) |
|---|---|---|
| `Repo` | `id` is UUID not numeric (type mismatch); `isArchived`, `isDisabled`, `isTemplate` cannot be true; `homepage`; `topics` (always `[]`); `stars` (no count); `forks` (no count; extra `/forks` only if fetched); `watchers` (no count; `null` unless extra `/watchers`); `openIssues` (no issue count, constant 0); `license`; `pushedAt`; `defaultBranchProtected` (no flag); `visibility` only public/private | `links` (all), `uuid` (also `id`), `parent`, `scm`, `owner` account details, `project`, `size`, `fork_policy`, `enforced_signed_commits`, `mainbranch.merge_strategies`, `default_merge_strategy`, `has_issues`, `has_wiki`, `created_on`, `updated_on` |
| `PullRequest` | `assignees` always `[]`; `reviewers` omitted on list unless self URL/fields; `labels` always `[]`; `milestone` always `null`; `locked` always `false`; `body` top-level field unconfirmed (`rendered.description.raw` exists); `id` repo-local only (not globally unique); `closedAt`/`mergedAt` absent unless `closed_on` requested and for merged mapped from `closed_on`; `state` cannot distinguish declined/superseded except raw; no `reopen`; no canonical field for approval/mergeability/queue state | `rendered`, `summary`, `task_count`, `close_source_branch`, `reason`, `queued`, `participants`, `reviewers` (full detail), `closed_by`, `merge_commit`, `links`, full `source`/`destination`, `type`, mergeability checks/task-status |
| `Issue` | **all fields unrepresentable** — no issue API or payload | none (no endpoint) |
| `Comment` | `parent.kind` only `'pull_request'`; issue comments absent; `isSystem` always `false`; `isInternal` always `false`; inline/review comments are not canonical; reply `parent` shape unverified | `content` variants (`markup`, `html`), `inline`, `deleted`, `pending`, `resolution`, full `pullrequest`, `parent`, `links.self`, `links.code` |
| `Label` | **all fields unrepresentable** — no label API/payload | none |
| `RepoReadme` | `sha` (no blob sha), `htmlUrl` not documented, server README resolution unavailable; content needs client-side base64 | source file metadata (`commit.hash`, `size`, `attributes`, `links`) if a raw file endpoint is added |
| `MilestoneRef` | **all fields** — no milestone API/fields | none |

Additional canonical-model gaps:

- `HostId` and `RawEnvelope.source` unions do not include `'bitbucket'` /
  `'bitbucket.rest'`.
- Canonical `Repo.id`, `RepoRef.id`, `Actor.id`, and `PullRequest.id` comments assume
  numeric decimal strings; Bitbucket uses UUID strings for repositories/accounts and a
  repository-local integer for PR ids.
- `Actor.login`/`Actor.uid` mapping is unresolved: current account/user schema has
  `uuid`, `display_name`, `nickname` (not unique/URL-safe), no declared `username`; legacy
  payload docs still show `username`.
- No canonical field captures Bitbucket's `SUPERSEDED`/decline reason, reviewer
  approvals/request-changes, mergeability checks, merge-queue state, inline comments, or
  comment resolution.

### 8.3 Host concepts and capabilities the current `CapabilityId` union cannot name

- Workspace discovery/metadata/members (`/user/workspaces`, `/workspaces/{workspace}`)
  and project management.
- Repository fork/star/watch/transfer (transfer is explicitly out of v1; no capability
  IDs for fork/star/watch).
- Repository branch restrictions, branching model, default reviewers, merge queues as
  admin resources (only `pullRequests.mergeQueue` exists as a PR capability).
- Pull-request approvals (`approve`/`request-changes`), participants' review states,
  mergeability checks, activity/commits/diff/diffstat/patch/tasks/commit statuses,
  merge task-status polling, and the extra merge strategies `fast_forward`,
  `squash_fast_forward`, `rebase_fast_forward`.
- Comment resolution/unresolve, inline diff anchors, and soft-delete state; code search
  request-id/cursor semantics beyond `hostSideSearch`; workspace/project permission
  administration.
- Issue Tracker/Wiki lifecycle is not a capability that can be "supported" now; the
  capability IDs still exist but must be unsupported at the host level.

---

## 9. Testing implications

1. **Contract source of truth:** use the live Swagger 2.0 descriptor
   (`https://api.bitbucket.org/swagger.json`, revision `544fc980c261`) for path/status/enum
   fixtures, but pin a snapshot and record that it is generated/stale in three known ways:
   (a) no `description` property on `pullrequest` even though create/update accept it;
   (b) no `username` on `user` despite legacy examples; (c) intro examples reference
   removed `/issues` endpoints. Do not let a schema-only fixture generator pretend those
   gaps are unavailable/absent without explicit tests.
2. **Schema/fixture tests:** build fixtures for `repository`, `pullrequest` (all four
   states, incl. `SUPERSEDED`), `pullrequest_comment` (global/inline/reply/resolved),
   `paginated_*` envelopes, `error`, `branchrestriction`, `pullrequest_merge_parameters`,
   and `pullrequest_mergeability_checks`. Assert mapping of every canonical field in
   §2.3, §3.4, §5.3 and assert host-only fields remain raw when `includeRaw` is on.
3. **Pagination tests:** opaque `next` without constructing URLs; default/min page size 10
   and max 100; list vs iterator payloads; missing `size`/`page`/`previous`; code-search
   `request_id`/`next_cursor` separately. Ensure `fields=+reviewers`/`+participants` and
   `+closed_on` are encoded and requested where needed.
4. **State/merge tests:** OPEN/MERGED/DECLINED/SUPERSEDED mapping; declined/superseded →
   canonical closed with raw state; close maps to `/decline`; reopen always fails with
   `CapabilityUnsupportedError`; merge strategies enum and 200/202/555/409/503 paths;
   merge queue 202 + task-status Location; async polling; mergeability checks limited BBQL
   and 429.
5. **Auth tests:** no application-password code path; API-token Basic email:token and Bearer;
   OAuth Bearer; access-token Bearer; scopes (API-token non-OAuth scopes do not imply
   reverse scopes); 401/403/404 authz distinctions; absent issue endpoints fail
   capability-check before any HTTP request.
6. **Rate-limit/error tests:** parse `X-RateLimit-Limit` as total (not remaining),
   `X-RateLimit-Resource`, `X-RateLimit-NearLimit`; anonymous 60/hour; dynamic limits;
   JSON error envelope with localized message/optional detail/id; non-JSON 401 probe as
   defensive parser case; 555 retry/backoff; 429 without assumed Retry-After (until
   verified); no assumption that 404 means not-found vs not-authorized.
7. **Live smoke tests (optional, credential-gated):** use a dedicated Bitbucket workspace
   and API token; avoid write tests against shared/public repos; exercise public
   unauthenticated rate-limited reads only if explicitly enabled, and treat missing/private
   repo 404 as expected. Capture live payloads for the `description`, `username`,
   `draft` PUT, comment-reply, and updates mutability items currently marked UNVERIFIED.

Primary test references: [Swagger](https://api.bitbucket.org/swagger.json),
[intro](https://developer.atlassian.com/cloud/bitbucket/rest/intro/),
[API limits](https://support.atlassian.com/bitbucket-cloud/docs/api-request-limits/),
[API tokens](https://support.atlassian.com/bitbucket-cloud/docs/api-tokens/),
[CHANGE-3401](https://developer.atlassian.com/cloud/bitbucket/changelog/#CHANGE-3401),
[CHANGE-3222](https://developer.atlassian.com/cloud/bitbucket/changelog/#CHANGE-3222).

---

## Design-relevant gaps

1. **Issue Tracker is gone host-wide.** `CHANGE-3401` removed the API endpoints on 20 Aug
   2026, not just a repository feature flag. All 14 `issues.*` capabilities must be
   `unsupported`/`error`; canonical `Issue` has no Bitbucket population path.
2. **App passwords are gone.** The migration is not optional: API tokens (`Authorization:
   Bearer` or Basic email:token), OAuth 2.0 (Bearer), and resource access tokens (Bearer)
   replace Basic username/application-password. Token scopes are non-OAuth and do not imply reverse
   scopes; auth normalization must preserve that distinction.
3. **Repository shape is a semantic subset, not just missing counts.** UUID replaces numeric
   repo id; `is_private` replaces visibility enum; `full_name` replaces a slug field;
   archive/template/homepage/topics/license/pushed/default-branch-protection have no host
   source; counts (forks/watchers/open issues) are unavailable or extra-call-only. Canonical
   non-null fields will need explicit defaults or schema changes.
4. **PR state model has four host states but only three canonical states.** `DECLINED` and
   `SUPERSEDED` collapse to `closed`; no reopen exists; `closed_on` must often be
   explicitly requested; `closed_by` is not the same as `mergedBy` except when merged.
5. **PR identifiers are repository-local.** `id` is unique only within the repository;
   `uid` must include `repo.full_name`; there is no separate `iid` and no global numeric id.
   `number` is the PR `id`.
6. **PR field-level gaps:** no assignees, labels, milestone, or lock; reviewers are only
   available on self URL/with fields and are create-time seeded; `body` top-level is not
   in the Swagger definition (only `rendered.description.raw`); `draft` mutation is
   unverified; mergeability/approvals/request-changes/queue state are host-only.
7. **Merge semantics are richer than canonical.** Six strategies vs three canonical methods;
   202/merge-queue/task-status polling, 409/503/555, and no single `mergeable` boolean.
   The canonical merge operation cannot express all strategies or queue outcomes without
   extra fields or a host-specific capability.
8. **Comments are PR-only and structurally mixed.** One endpoint returns global, inline,
   and reply comments; inline diff comments are excluded from canonical Comment by spec;
   replies exist via `parent`; no internal/system/confidential flags; resolution and
   anchors are host-only. Issue comments disappear with issues.
9. **Labels and milestones do not exist.** All `labels.*`, `assignees.set`, and
   `milestones.set` are unsupported; item arrays/nulls are deterministic empty/`null`.
10. **README cannot satisfy the canonical `RepoReadme` contract.** No dedicated endpoint,
    no server-side README resolution, no blob sha; only `/src` raw bytes and metadata.
    Treat as unsupported (consistent with GitLab), unless the contract is relaxed.
11. **Pagination/partial responses shape adapter behavior.** Opaque `next`, global default
    10/max 100, optional `size`/`page`/`previous`, and `fields=` ellipsis (reviewers,
    participants, closed_on) can silently omit canonical fields unless explicitly
    requested. Code search uses a distinct cursor protocol.
12. **Rate-limit headers and errors are not GitHub/GitLab-shaped.** Only
    `X-RateLimit-Limit` (total, not remaining), `X-RateLimit-Resource`, and
    `X-RateLimit-NearLimit` are documented for scaled API limits; 429/Retry-After is
    under-documented; 555 is a Bitbucket-specific timeout; `error.message` is localizable;
    a live 401 was non-JSON HTML.
13. **Host-only feature surface has no capability IDs.** Mergeability checks, approvals,
    request-changes, inline comments/resolution, branch restrictions, default reviewers,
    merge queue admin, workspace/member management, forks/stars/watches, and the extra
    fast-forward strategies are visible in the API but not nameable by the current closed
    `CapabilityId` union (which currently contains 55 IDs at HEAD, not 40).
14. **The spec itself needs host-brand updates before implementation:** `HostId` and
    `RawEnvelope.source` need Bitbucket values; canonical ID comments must allow UUIDs and
    repo-local PR IDs; `Issue`/`Label` host notes should state Bitbucket is unsupported;
    `RepoReadme` should document Bitbucket unsupported if no blob sha/HTML URL is
    accepted.

**UNVERIFIED items** (primary-source gaps to close before coding):

- Exact live top-level `PullRequest.description` field vs `rendered.description.raw` (Swagger omits `description`).
- Exact `Actor.login`/`Actor.uid` field mapping for current Bitbucket account/user payloads (`username` vs `nickname` vs `display_name`; `type`/kind values for user/team/organization/workspace accounts).
- Whether repository `POST` returns 201 on some paths (Swagger lists only 200), and complete field mutability for `PUT` (`mainbranch`, `draft`, `reviewers`, `has_issues`/`has_wiki`, `is_private`).
- Whether `PUT /pullrequests/{id}` can toggle `draft`, change title/target branch exactly as desired, or modify reviewers.
- Exact reply-creation body shape for comments (`parent.id` vs full `parent` object), and update/delete soft-delete behavior.
- Comment `id` uniqueness scope and whether `closed_on` can be forced on every PR response with documented `fields` strings (including list-level `values.` prefix).
- Status/Retry-After behavior for 429 beyond the mergeability-checks operation; broader error body for 401/403 (live 401 returned HTML); exact localization behavior.
- Exact `links.clone[]` `name` values and whether `htmlUrl` for a README file can be constructed deterministically.
- Whether the community Issues/Wikis announcement exposes additional API details behind its dynamic page; the primary changelog `CHANGE-3401` is authoritative for removal of Issue Tracker endpoints.
- Whether a workspace code-search query can return PR/issue metadata for general `hostSideSearch` needs (verified only as code search); details of project access tokens beyond the intro/support page existence.

---

## Where this brief meets the existing spec

- `docs/spec/sections/02-canonical-model.md` — `Repo` (§2.7), `PullRequest` (§2.8),
  `Issue` (§2.9), `Comment` (§2.10), host-only concepts (§2.11), `RepoReadme` (§2.12),
  identity rules (§3), mapping tables (§5.1–§5.5). §1, §2, §3, §5 and §8 above map directly
  into §5.1, §5.2, §5.3, §5.4 and the host-only lists.
- `docs/spec/sections/04-provider-interface.md` — capability model (§5), capability matrix
  (§6), unrepresentable fields (§6.1), writes (§7). §8.1–§8.3 above feed the Bitbucket
  column/rows and expose capability IDs that need new descriptors or are inherently
  unsupported.
- `docs/spec/sections/07-cli.md` — pagination flags and provider option ergonomics; §7.1
  and §9 above are relevant to `limit`/`cursor` mapping and `fields` planning.
- `docs/spec/sections/09-errors.md` — error normalization; §7.3–§7.4 above show the
  Bitbucket error envelope, 555, localized message, 429 uncertainty and HTML 401 edge.
- `docs/research/api-parity.md` — this brief follows its source-citation/`UNVERIFIED`
  convention and extends the host comparison to Bitbucket Cloud.
