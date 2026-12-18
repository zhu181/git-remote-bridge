# API parity brief: Gitea and Forgejo

Purpose: inform the design of the canonical Provider adapter over Gitea and Forgejo self-hosted APIs
(TypeScript/Node). The brief maps the ticket's API-parity questions to primary sources and flags every
place where the canonical model or the 55-id capability union cannot represent the host surface.

Sources read for this brief:

- Gitea REST Swagger 2 schema for v28.5.0: `https://docs.gitea.com/swagger-28.json` (linked from
  [Gitea API docs](https://docs.gitea.com/api/)). Live `https://gitea.com/api/v1/version` reports
  `29.0.0+dev-444-gb6f232087a` (main/development, not v28.5.0).
- Gitea source at tag `v28.5.0`:
  [modules/structs](https://github.com/go-gitea/gitea/tree/v28.5.0/modules/structs),
  [routers/api/v1](https://github.com/go-gitea/gitea/tree/v28.5.0/routers/api/v1),
  [services/forms/repo_form.go](https://github.com/go-gitea/gitea/blob/v28.5.0/services/forms/repo_form.go),
  [models/issues](https://github.com/go-gitea/gitea/tree/v28.5.0/models/issues),
  [modules/setting](https://github.com/go-gitea/gitea/tree/v28.5.0/modules/setting).
- Gitea API usage docs: [docs.gitea.com/development/api-usage](https://docs.gitea.com/development/api-usage/).
- Forgejo API docs: [forgejo.org/docs/latest/user/api](https://forgejo.org/docs/latest/user/api/),
  [usage](https://forgejo.org/docs/latest/user/api/usage/),
  [versions](https://forgejo.org/docs/latest/user/api/versions/),
  [token scopes](https://forgejo.org/docs/latest/user/authentication/token-scope/).
- Forgejo live schema from Codeberg: `https://codeberg.org/swagger.v1.json` (live instance reports
  `17.0.0-178-4e13368+gitea-1.22.0` at `https://codeberg.org/api/v1/version`); Forgejo source inspected at tag
  [v17.0.4](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4).
- Repo conventions/current code: `docs/research/api-parity.md`, `docs/spec/v1.md` (amendments 30, 41, 42, 44),
  `packages/core/src/model/*` and `packages/core/src/provider/capabilities.ts` at HEAD. Where the prose
  `docs/spec/sections/*` files lag HEAD code/amendments, this brief uses HEAD code/amendments as truth.

Snapshot limits: the v28.5.0 schema and the live gitea.com 29-dev schema are not exhaustively diffed; the
live Codeberg 17.0.0-178 schema and the v17.0.4 tag are not exhaustively diffed either. Everything not
confirmed against a primary source in this pass is marked **UNVERIFIED**.

Path convention below: every path is relative to `https://<host>/api/v1` unless stated otherwise.
Both products use the same `/api/v1` surface; the web URL is a separate thing.

---

## 0. Executive findings

1. **Gitea and Forgejo are API-compatible forks, not identical products.** They share `/api/v1`,
   `page`/`limit` pagination, `Authorization: token`/Basic auth, and most repo/issue/PR/label endpoints,
   but their v28/v17 schemas diverge in PR-list filters, sorting, label removal, review-comment endpoints,
   error/quota handling, merge-form JSON keys, and lock-form JSON keys. A single adapter needs per-host
   branches, not just a single base URL.
2. **The model is mostly mappable for the core entities** (repo, PR, issue, comment, label, assignees,
   milestone), with host-only extras available only through `raw` or deliberately emulated client-side.
3. **Hard canonical gaps:** `Repo.pushedAt`/`Repo.isDisabled` and license key/SPDX are absent; milestone
   `number` (and therefore the canonical milestone UID number component) is absent; comments expose no
   numeric parent number, only HTML URLs; draft PRs are title-prefix derived; close reason, issue types,
   priority/weight, internal issues/comments, threaded comment replies, merge queue, and review comments
   are not representable by the current canonical surface; issue transfer does not exist at all.
4. **No documented built-in rate limiter or rate-limit headers were found** in either product's schema,
   config sample, or source pass. Hosted/proxy rate limits remain **UNVERIFIED**. Forgejo has a separate
   resource-quota response (`413`, `quotaExceeded`) that is not a request-rate limit.

---

## 1. Host basics, versions, and authentication

### 1.1 Base URL, versions, and detection

| Fact | Gitea | Forgejo | Gap / note |
|---|---|---|---|
| API base path | `/api/v1` ([Gitea API docs](https://docs.gitea.com/api/)) | `/api/v1` ([Forgejo API docs](https://forgejo.org/docs/latest/user/api/)); Codeberg serves it at `/api/v1` | Same path; host detection cannot use the base path |
| Version endpoint | `GET /version`; live `gitea.com` returns `{"version":"29.0.0+dev-444-gb6f232087a"}` (`https://gitea.com/api/v1/version`) | `GET /version`; Codeberg returns `{"version":"17.0.0-178-4e13368+gitea-1.22.0"}` (`https://codeberg.org/api/v1/version`) | Version strings are the reliable discriminator |
| Version format | SemVer plus optional `+dev-...` build suffix ([Gitea API usage](https://docs.gitea.com/development/api-usage/)) | `X.Y.Z+gitea-A.B.C`; docs cite Gitea compatibility baseline `1.22.0` ([Forgejo versions](https://forgejo.org/docs/latest/user/api/versions/)) | Forgejo docs also state `GET /api/v1/version` and `GET /api/forgejo/v1/version` return the same value from Forgejo 7.0+; pre-7 behavior **UNVERIFIED** |
| Version compatibility | v28.5.0 schema and live 29-dev schema differ; docs snapshot is pinned to v28 | API compatibility is promised within the same major; breaking changes are called out at major bumps ([Forgejo versions](https://forgejo.org/docs/latest/user/api/versions/)) | Adapter must gate version-sensitive features rather than assume one schema |
| Swagger / OpenAPI discovery | Gitea serves `/swagger.v1.json` when swagger is enabled; the published v28 schema is `https://docs.gitea.com/swagger-28.json`; docs also link an OpenAPI3 document (`/openapi3-28.json`) | Instances expose `/swagger.v1.json`; Codeberg's live schema is `https://codeberg.org/swagger.v1.json` | Do not bundle one schema for both products; pin per release for tests |
| Subpath / reverse-proxy installs | API paths are host-relative `/api/v1`; returned absolute URLs depend on instance `ROOT_URL`/proxy config | Same | Exact embedded-URL rewriting under a subpath is **UNVERIFIED**; adapter should treat host base URL as configurable and avoid assuming links are rooted at `/` |

Detection recommendation (not a host contract): call `GET /api/v1/version`; treat a version containing
`+gitea-` or a successful `GET /api/forgejo/v1/version` from Forgejo 7+ as Forgejo. Whether Gitea returns
404 for `/api/forgejo/v1/version` was not exercised here (**UNVERIFIED** for Gitea; do not rely on the
absence of a Forgejo path alone if the version string is available). Both products expose
`GET /settings/api`, `/settings/repository`, `/settings/ui`, and `/licenses[/{name}]` in the v28/v17
schemas ([Gitea Swagger v28](https://docs.gitea.com/swagger-28.json),
[Forgejo live Swagger](https://codeberg.org/swagger.v1.json)).

### 1.2 Authentication, headers, and token kinds

| Mechanism | Gitea | Forgejo | Mapping / gap |
|---|---|---|---|
| HTTP Basic | Supported | Supported | Standard `Authorization: Basic`; token creation itself requires Basic auth with the account ([Gitea usage](https://docs.gitea.com/development/api-usage/), [Forgejo usage](https://forgejo.org/docs/latest/user/api/usage/)) |
| Token header | `Authorization: token <token>` | `Authorization: token <token>` or `Authorization: Bearer <token>` | Canonical provider auth header must be decided; `token` works on both, `Bearer` is the OAuth2 form |
| OAuth2 | Bearer token from OAuth2 flow | Bearer token; docs also list query `token=`/`access_token=` | Query-string tokens are deprecated for removal in Gitea 1.23 per usage docs; never use query tokens for new integrations |
| 2FA | `X-Gitea-OTP` header | `X-Forgejo-OTP` header | Header name differs; omitting it yields auth failure when 2FA is required (**UNVERIFIED** exact status in tested flow) |
| Sudo / impersonation | `sudo=` query param or `Sudo:` header | Same (`sudo=` / `Sudo:`) | Host-only identity override; not part of canonical auth input |
| SSH / HTTP signatures | Gitea usage documents SSH HTTP signatures using `Signature` + `x-ssh-certificate` (draft-cavage, not RFC 9421) | Not checked in this pass (**UNVERIFIED**) | Out of scope for canonical token auth unless the host adapter must expose it |
| Token creation | `POST /users/{username}/tokens` with Basic auth using the account, body `{name, scopes}`; returns the token SHA-1 **once** ([Gitea usage](https://docs.gitea.com/development/api-usage/)) | `POST /users/{username}/tokens` same flow; docs list token scopes at [Forgejo token scopes](https://forgejo.org/docs/latest/user/authentication/token-scope/) | Provider auth should accept an existing token; token minting is an operator/CLI concern. Do not log or persist returned secret outside the host's vault |
| Token scopes | Gitea scope families: `activitypub`, `admin`, `issue`, `misc`, `notification`, `organization`, `package`, `repository`, `user`; each accepts `read:`/`write:` or `all` ([Gitea usage](https://docs.gitea.com/development/api-usage/)) | Forgejo token-scope doc; schema also exposes token `repositories []RepoTargetOption` for repo-scoped tokens on the live schema | Scope taxonomy is product-specific; adapter should treat missing scope as host 403 rather than inventing a canonical scope layer |
| Current-token / admin-token endpoints | Gitea v28 has `GET/DELETE /token` (current token metadata/revoke) and `/repos/{owner}/{repo}/keys/tokens` | Forgejo v17 has `/users/{username}/tokens[/{token}]` and admin `/admin/users/{username}/tokens[/{token}]`; no `/token` path in the inspected schema | Host-only auth-management API; not canonical |
| API enablement | Swagger configuration exists (`[api] ENABLE_SWAGGER=true` default per sample config) | Docs state an administrator can disable the API ([Forgejo usage](https://forgejo.org/docs/latest/user/api/usage/)) | Adapter must surface host 404/403/connection errors distinctly; capability probing is not enough |

Security definitions in the inspected schemas include `AccessToken`/`AuthorizationHeaderToken`/`BasicAuth`/
`SudoHeader`/`SudoParam`/`TOTPHeader` (and Gitea's `Token`) with the header names above
([Gitea v28](https://docs.gitea.com/swagger-28.json), [Forgejo live](https://codeberg.org/swagger.v1.json)).
Gitea's usage docs also document Basic-auth disablement and reverse-proxy auth; those are
deployment concerns, not Provider API surface.

---

## 2. Repositories

### 2.1 Endpoint inventory

| Capability | Gitea v28 | Forgejo v17 | Gap |
|---|---|---|---|
| List — user/owned | `GET /user/repos` (`page`, `limit`); handler sets `OwnerID: ctx.Doer.ID` — **owned repos only**, despite loose summary wording | Same, plus `order_by` query (invalid value → 422); handler also filters `OwnerID: ctx.Doer.ID` | Canonical `RepoListOptions.scope: 'all'|'owned'|'member'` is not one host call. `/user/repos` is owned-only; `/users/{username}/repos` and `/orgs/{org}/repos` cover those namespaces; searching all/member repos requires `/repos/search` or a client-side merge |
| List — org | `GET /orgs/{org}/repos` (`page`, `limit`) | Same | — |
| List — user | `GET /users/{username}/repos` (`page`, `limit`) | Same | — |
| Search | `GET /repos/search` (`q`, `topic`, `includeDesc`, `uid`, `priority_owner_id`, `team_id`, `starredBy`, `private`, `is_private`, `template`, `archived`, `mode`, `exclusive`, `sort`, `order`, `page`, `limit`) returning `SearchResults{ok,data:Repository[]}` | Same schema | Search result envelope differs from canonical repo list; `ok` flag and host relevance sort need mapping |
| Get | `GET /repos/{owner}/{repo}` | Same | — |
| Create | `POST /user/repos` (current user) or `POST /orgs/{org}/repos` | Same | Canonical `CreateRepoInput.owner` must select path; no `visibility` field, only `private` |
| Update | `PATCH /repos/{owner}/{repo}` with `EditRepoOption` | Same | Topics are **not** in `EditRepoOption`; call topics endpoint separately |
| Archive / unarchive | `PATCH /repos/{owner}/{repo}` with `archived: true|false` | Same | No dedicated archive endpoint; canonical `repos.archive`/`unarchive` must PATCH |
| Delete | `DELETE /repos/{owner}/{repo}` → 204 | Same | Gitea also has `DELETE /orgs/{org}/repos` (bulk org repo delete) in v28; host-only |
| Topics | `GET /repos/{owner}/{repo}/topics` (`page`,`limit` → `{topics[]}`); `PUT /topics` replaces (`{topics: []}` → 204); `PUT/DELETE /topics/{topic}` → 204; `GET /topics/search` | Same | Separate endpoint; not included in repo create/PATCH. Handler rejects invalid topics or >25 valid topics with 422 `invalidTopics` ([Gitea topics handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/topic.go), [Forgejo topics handler](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/topic.go)) |
| README | No `/repos/{owner}/{repo}/readme` path in v28 schema. Contents/raw/media endpoints exist (`GET /contents`, `/contents/{path}`, `/raw/...`, `/media/...`; Gitea additionally `/contents-ext` and `/file-contents`) | No `/readme` path in live v17 schema; contents/raw/media exist | Canonical `RepoReadme` requires `{content, encoding:'base64'|'none', htmlUrl, name, path, sha}` (`packages/core/src/model/readme.ts`). An adapter could emulate README lookup via the root listing + raw/contents calls, but the repo's GitLab precedent marks `repos.readme` **unsupported** ("serves README through files API; v1 has no canonical README operation"). Spec decision: emulate or mark unsupported like GitLab |
| Branch protection on default branch | No `default_branch_protected` on `Repository`; branch-protection APIs are separate | Same | Canonical `Repo.defaultBranchProtected` is `boolean \| null`; either fetch branch protection for `default_branch` (extra call) or emit `null`/false. **UNVERIFIED** exact branch-protection endpoint shape in this pass; decide extra-call vs null |
| Repo transfer | `POST /repos/{owner}/{repo}/transfer`, plus accept/reject endpoints in v28/v17 schemas | Same | Host-only; not part of canonical 55 capability ids (do not confuse with issue transfer, which is absent) |
| Repo feature flags | `has_issues`, `has_pull_requests`, `has_wiki`, `has_projects`, `has_packages`, `has_releases`, `has_actions`, `has_code` (Gitea); no `has_discussions`, no `has_labels`, no `has_milestones` | Same except no `has_code`; adds `has_wiki_contents`, `wiki_branch`, wiki clone/ssh URL fields | Map canonical `RepositoryFeatureId` as below |
| Repo flags / deploy keys / releases / wiki / projects | v28 has `/repos/{owner}/{repo}/flags`, keys/deploy keys, projects APIs, wiki paths | v17 has `/flags`, `/sync_fork`, `/convert`, wiki paths, no projects paths found in inspected live schema | Host-only; canonical feature boolean only for wiki, no wiki-content entity |

`GET /user/repos` owned-only behavior is explicit in both handlers
([Gitea](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/user/repo.go),
[Forgejo](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/user/repo.go)).
Forgejo's `order_by` enum on this list is
`name|id|newest|oldest|recentupdate|leastupdate|reversealphabetically|alphabetically|reversesize|size|reversegitsize|gitsize|reverselfssize|lfssize|moststars|feweststars|mostforks|fewestforks`;
Gitea has no `order_by` there ([schemas](https://codeberg.org/swagger.v1.json)). Canonical `ListOrder`
fields are only `created|updated|pushed|number|title`; the repo order mapping is lossy and must be
client-side or documented.

### 2.2 `Repo` canonical field mapping

| Canonical field | Gitea `Repository` | Forgejo `Repository` | Gap / action |
|---|---|---|---|
| `id` | `id` (int) | `id` (int) | Stringify |
| `uid`, `fullName` | `full_name` | `full_name` | — |
| `host` | `'gitea'`/`'forgejo'` (HostId does not yet include either; `HostId` is `'github' \| 'gitlab'` at HEAD) | Same | Extend `HostId` or add host discriminator; affects all models/capabilities |
| `name` | `name` | `name` | — |
| `owner` | `owner` (`User`) | `owner` (`User`) | Actor mapping caveat below |
| `description` | `description` | `description` | Null vs empty string needs normalization |
| `visibility` | `internal`, `private` booleans | `internal`, `private` booleans | `internal` → `'internal'`; else `private` → `'private'`; else `'public'`. Read is representable; writes have no internal selector (below) |
| `defaultBranch` | `default_branch` | `default_branch` | — |
| `isFork` | `fork` | `fork` | — |
| `isArchived` | `archived` | `archived` | — |
| `isDisabled` | No `disabled` field on `Repository` | No `disabled` field | Emit `false` (or `null`? model says boolean); **spec decision**, currently unrepresentable |
| `isTemplate` | `template` | `template` | — |
| `url` | `html_url` for the web URL; `url` is the API endpoint | Same | Canonical existing adapters use web URLs (`html_url`); do **not** map host `url` field into canonical `.url` if convention is web URL — confirm in spec mapping table |
| `homepage` | `website` | `website` | — |
| `cloneUrl`, `sshUrl` | `clone_url`, `ssh_url` | Same | — |
| `language` | `language` | `language` | — |
| `topics` | `topics` (`[]string`) | `topics` | — |
| `stars` | `stars_count` | `stars_count` | — |
| `forks` | `forks_count` | `forks_count` | — |
| `watchers` | `watchers_count` | `watchers_count` | — |
| `openIssues` | `open_issues_count` | `open_issues_count` | Host count may include PRs; **UNVERIFIED** exact inclusion; note as semantics gap |
| `license` | `licenses` is an array of license names on Gitea (`Repository.licenses`); no `key`/`spdx_id`/license object | No `licenses` field on Forgejo `Repository` | Canonical object `{key,name,spdxId}` cannot be filled faithfully. Emit only if the spec defines a fallback; otherwise `null` / partial capability. Gitea license list may not carry SPDX identifiers |
| `createdAt`, `updatedAt` | `created_at`, `updated_at` | Same | — |
| `pushedAt` | No `pushed_at` field | No `pushed_at` field | Canonical nullable; set `null` (do not silently substitute `updated_at` unless spec decides) |
| `defaultBranchProtected` | Not on `Repository`; branch-protection API only | Same | Either extra call or `null`; spec decision |
| `raw` | Host object | Host object | Keep as escape hatch |

`Repository` fields above are from
[Gitea Swagger v28](https://docs.gitea.com/swagger-28.json) and
[Forgejo live Swagger](https://codeberg.org/swagger.v1.json); schemas also expose
`archived_at`, `avatar_url`, `permissions`, `parent`, `mirror*`, `allow_*`, `default_*` merge settings,
`projects_mode` (Gitea), `has_wiki_contents`/wiki URLs (Forgejo) with no canonical fields.

### 2.3 Create and update mappings

`CreateRepoOption` in both products ([Gitea](https://github.com/go-gitea/gitea/blob/v28.5.0/modules/structs/repo.go),
[Forgejo](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/modules/structs/repo.go)):
`name` required (`AlphaDashDot`, max 100), `description` (Gitea max 2048), `private`, `issue_labels`,
`auto_init`, `template`, `gitignores`, `license`, `readme`, `default_branch` (`GitRefName`, max 100),
`trust_model` (`default|collaborator|committer|collaboratorcommitter`), `object_format_name` (`sha1|sha256`).
There is **no** `visibility`, `internal`, `topics`, `website`/homepage, or default-branch-protection field.
`CreateUserRepo` sets `Readme="Default"` when `auto_init` and `readme` is empty; invalid readme template
returns 400 ([Gitea handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/repo.go),
[Forgejo handler](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/repo.go)).
Successful create returns 201 `Repository` (converted).

| Canonical `CreateRepoInput` | Host write | Gap |
|---|---|---|
| `name` | `name` | required |
| `owner` | Path selection `/orgs/{org}/repos` vs `/user/repos` | Adapter chooses endpoint |
| `description` | `description` | — |
| `visibility: 'public'` | `private: false` | — |
| `visibility: 'private'` | `private: true` | — |
| `visibility: 'internal'` | **No field** | Unrepresentable on create. `repos.internalVisibility` must mark this; error vs drop is a spec decision (spec amendment 30 behavior applies) |
| `isTemplate` | `template` | — |
| `initializeWithReadme` | `auto_init: true` (optionally `readme:'Default'`) | Default branch init behavior host-defined; `auto_init` true plus empty repo handling should be tested |

`EditRepoOption` common fields in both: `name`, `description`, `website`, `private`, `template`,
`default_branch`, `archived`, `has_issues`, `has_pull_requests`, `has_wiki`, `has_projects`,
`has_packages`, `has_releases`, `has_actions`, `allow_merge_commits`, `allow_rebase`,
`allow_rebase_explicit`, `allow_squash_merge`, `allow_fast_forward_only_merge`, `allow_manual_merge`,
`autodetect_manual_merge`, `allow_rebase_update`, `default_delete_branch_after_merge`,
`default_merge_style`, `default_update_style`, `default_allow_maintainer_edit`, `ignore_whitespace_conflicts`,
`internal_tracker`, `external_tracker`, `external_wiki`, `mirror_interval`, `enable_prune`.
Gitea-only: `has_code`, `projects_mode`, `allow_merge_update`, `mirror_username`, `mirror_token`, and a
mirror secret field. Forgejo-only: `globally_editable_wiki`, `wiki_branch`. Neither exposes `internal`,
`visibility`, or `topics`; Forgejo's `default_merge_style` binding also permits `rebase-merge`,
`fast-forward-only`, `manually-merged`, `rebase-update-only`, and `default_update_style` permits
`merge|rebase` ([schemas](https://codeberg.org/swagger.v1.json)). The repo PATCH handler applies `private`
through visibility/force-private checks and rejects making a forced-private repo public with 422
`cannot change private repository to public`; it validates `default_branch` and handles `archived`
via its archive update path ([Gitea handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/repo.go),
[Forgejo handler](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/repo.go)).

| Canonical `UpdateRepoInput` | Host write | Gap |
|---|---|---|
| `description` | PATCH `description` | `null` handling needs check against host optional fields |
| `visibility` | PATCH `private: true/false` | `internal` impossible; public↔private may be forbidden for forks/force-private instances (422) |
| `defaultBranch` | PATCH `default_branch` | Branch existence validated; 404/422 possible |
| `homepage` | PATCH `website` | — |
| `topics` | Separate `PUT /repos/{owner}/{repo}/topics` | Not part of PATCH; adapter must issue second call (and decide transaction/rollback semantics) |

Archive/unarchive by PATCH `archived`; delete returns 204. Archive/delete of forks or repos with dependencies
may be guarded; exact guards are **UNVERIFIED** beyond handler statuses.

### 2.4 Repository feature capability mapping

`RepositoryFeatureId` is `'issues'|'pullRequests'|'labels'|'milestones'|'discussions'|'wiki'`
(`packages/core/src/provider/capabilities.ts`). Mapping from `Repository`/`EditRepoOption`:

| `RepositoryFeatureId` | Source | Notes |
|---|---|---|
| `issues` | `has_issues` | Boolean on repo; toggle via PATCH |
| `pullRequests` | `has_pull_requests` | Boolean on repo; toggle via PATCH |
| `wiki` | `has_wiki` | Boolean on repo; no canonical wiki-content entity |
| `labels` | No `has_labels` field | Proposed: always `true` when the repo is readable; labels have no independent repo toggle. Spec decision if a feature-unavailable entry is required |
| `milestones` | No `has_milestones` field | Proposed: always `true` when repo readable; spec decision |
| `discussions` | No discussions feature/API | Always `false`, with unavailable reason such as "discussions are not supported by this host" (match GitHub/GitLab reason pattern) |

Feature detection should cache from `GET /repos/{owner}/{repo}` as the GitHub/GitLab adapters do, and map
`RepositoryCapabilities.unavailable` accordingly. The canonical capability matrix for Gitea/Forgejo must
be added to `CAPABILITY_IDS`/host tables; there is no host descriptor at HEAD.

---

## 3. Pull requests

### 3.1 Endpoints and query parameters

| Operation | Gitea v28 | Forgejo v17 | Gap |
|---|---|---|---|
| List | `GET /repos/{owner}/{repo}/pulls`; `state` (`open|closed|all`), `base_branch`, `sort` (`oldest|recentupdate|recentclose|leastupdate|mostcomment|leastcomment|priority`), `milestone` (int), `labels` (int[]), `poster`, `page`, `limit` | Same base, but **`base` and `head`** branch filters instead of `base_branch`; same `state`, `sort`, `milestone`, `labels`, `poster`, `page`, `limit` | Canonical `head`/`base` filters must branch: Gitea target-base uses `base_branch` (source-head filter absent); Forgejo has both `base` and `head`. No `draft` filter, no `merged` filter, and no author-login filter besides `poster` (creator). Canonical `PullRequestListOptions.draft`/`order` require client-side filtering/sorting or partial capability |
| Get | `GET /pulls/{index}` | Same | `{index}` is repo-local issue number, not global `id` |
| Create | `POST /pulls`; `CreatePullRequestOption` requires `head`, `base`, `title`; options `body`, `assignee`/`assignees`, `milestone` (int), `labels` (int[]), `due_date`, and Gitea only `reviewers`, `team_reviewers`, `allow_maintainer_edit` | Same core option, **no `reviewers`/`team_reviewers`/`allow_maintainer_edit`** in v17 live schema | Forgejo create reviewers must be a follow-up `POST /pulls/{index}/requested_reviewers`; Gitea can pass reviewers at create. Draft is not an option in either |
| Update / close / reopen / target branch | `PATCH /pulls/{index}` 201 (schema returns 201 on update) with `EditPullRequestOption`: `title`, `body`, `base`, `assignee`/`assignees`, `milestone`, `labels`, `state` (`open|closed`), `due_date`, `unset_due_date`, `allow_maintainer_edit`; Gitea adds `content_version`; Forgejo adds `updated_at` | Same core; see differences | Close/reopen and `setTargetBranch` are all `PATCH /pulls/{index}` (`state`, `base`). Merged PR state changes are rejected (412/422); base branch validation and conflicts differ. `milestone` clearing via PR PATCH is blocked: both handlers only update milestone when `milestone != 0`, whereas issue PATCH accepts `0` to clear — a canonical `UpdatePullRequestInput.milestone: null` cannot be honored through this call; need a workaround/issue endpoint decision (**UNVERIFIED** whether issue PATCH with PR index works reliably) |
| Merge | `POST /pulls/{index}/merge`, `GET /pulls/{index}/merge` (mergeability check, 204), `DELETE /pulls/{index}/merge` (cancel auto-merge, 204) | Same endpoints | See §3.3 |
| Requested reviewers | `POST/DELETE /pulls/{index}/requested_reviewers` body `PullReviewRequestOptions{reviewers, team_reviewers}`; `GET /pulls/{index}/requested_reviewers` | Same endpoints | Teams (`team_reviewers`) have no canonical slot; only user `reviewers` map to `PullRequest.reviewers` / canonical `requestReviewers` |
| Labels / assignees / milestone mutation | PR PATCH fields (`labels` int[], `assignees` strings, `milestone` int); issue-scoped endpoints also exist for PR numbers in schemas (`/issues/{index}/labels`, `/assignees`) | Same | Canonical label selectors are strings (`LabelSelector`), but PR PATCH takes numeric label IDs; name resolution requires fetching repo labels. Assignee inputs are usernames. See PR milestone-clear caveat above |
| Diff / files / commits | `GET /pulls/{index}/diff`, `/patch`, `/files`, `/commits` (schemas) | Same core | Host-only diff surface; canonical PullRequest exposes no file/diff model |

List query sources: [Gitea Swagger v28](https://docs.gitea.com/swagger-28.json) and
[Forgejo live Swagger](https://codeberg.org/swagger.v1.json). Create/update options are from the same
schemas and the handlers ([Gitea pull handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/pull.go),
[Forgejo pull handler](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/pull.go)).
A PR is an issue in both products: `POST /pulls` creates the issue row and PR edge; `index`/`number`
share the issue counter.

### 3.2 `PullRequest` canonical field mapping

| Canonical field | Host field / derivation | Gap |
|---|---|---|
| `id`, `uid`, `host`, `repo`, `number` | PR `id` (global DB id), `number` (repo-local index); `uid` follows canonical repo + number convention | Keep both id and number; path routes use `number` |
| `title`, `body` | `title`, `body` | `body` null/empty normalization |
| `state` | Host `state` is only `open|closed`; `merged` boolean and `merged_at`/`merged_by`/`merge_commit_sha` derive canonical `merged` | When `merged == true`, canonical `state` must be `'merged'`; host `state` alone is `'closed'`. Confirm canonical `PullRequestState` includes `'merged'` (it does at HEAD) |
| `isDraft` | Derived from title prefix via `IsWorkInProgress`; response field `draft` is computed server-side | Default prefixes are `WIP:` and `[WIP]` (`modules/setting/repository.go` defaults); matching is case-insensitive; response `draft` is the reliable read. No `draft` write field. Create/update `isDraft` requires prefixing/stripping title. Custom WIP prefix settings are **not exposed** by `/settings/api` or `/settings/repository` — adapter cannot discover custom prefixes (**UNVERIFIED** whether any host API exposes WIP prefixes) |
| `author` | `user` | Actor mapping |
| `assignees` | `assignees` array (single `assignee` deprecated) | Empty array clears; host requires valid assignable users (422 otherwise) |
| `reviewers` | `requested_reviewers` (users) | Team requests (`requested_reviewers_teams`) have no canonical slot; drop/raw |
| `labels` | `labels: Label[]` objects | Label objects map through §6; writes on PR PATCH are numeric IDs only |
| `milestone` | `milestone: Milestone \| null` | Milestone object has `id` but no `number`; see §8 |
| `sourceRef`, `sourceSha` | `head.ref`, `head.sha` (`PRBranchInfo`) | — |
| `sourceRepo` | `head.repo` (a `Repository` object; `head.repo_id` also available) | If `head.repo` is omitted/null (deleted fork), use `repo_id` only if enough data; canonical `RepoRef.id` may be nullable. **UNVERIFIED** exact deleted-fork payload |
| `targetRef`, `targetSha` | `base.ref`, `base.sha` | — |
| `createdAt`, `updatedAt`, `closedAt` | `created_at`, `updated_at`, `closed_at` | — |
| `mergedAt`, `mergedBy`, `mergeCommitSha` | `merged_at`, `merged_by`, `merge_commit_sha` | Null when open/closed-unmerged |
| `url` | `html_url` (web) | Host `url` is API URL; follow existing adapter convention |
| `commentsCount` | Host PR has `comments` (issue comments) and `review_comments` (review comments) separately; `comments_count` appears on `PullReview`, not PR | Canonical has one `commentsCount`; mapping to `comments` is natural (issue comments only) but excludes diff review comments — spec decision; do not silently add `review_comments` unless semantics say all comments |
| `locked` | `is_locked` | Lock is issue lock; see §4 |
| `raw` | Host object | — |

Host PR schema additionally exposes `additions`, `deletions`, `changed_files`, `mergeable`, `diff_url`,
`patch_url`, `pin_order`, `due_date`, `review_comments`, `requested_reviewers_teams` (and Forgejo `flow`)
with no current canonical fields; use `raw`.

### 3.3 Merge methods, auto-merge, and JSON-key divergence

`POST /pulls/{index}/merge` binds `MergePullRequestForm` (Gitea
[services/forms/repo_form.go](https://github.com/go-gitea/gitea/blob/v28.5.0/services/forms/repo_form.go),
Forgejo `services/forms/repo_form.go`):

- Gitea `MergePullRequestForm`: lowercase JSON tags for `do`, `merge_title_field`,
  `merge_message_field`, `merge_commit_id`, `head_commit_id`, `force_merge`,
  `merge_when_checks_succeed`, `delete_branch_after_merge`; custom `UnmarshalJSON` accepts lowercase or
  capitalized variants for `Do`, `MergeTitleField`, `MergeMessageField`, `MergeCommitID`.
- Forgejo v17 `MergePullRequestForm`: **no JSON tags** on `Do`, `MergeTitleField`, `MergeMessageField`,
  `MergeCommitID` (Go encoding/json matches case-insensitively but **not** snake_case, so
  `merge_title_field`/`merge_message_field`/`merge_commit_id` are silently ignored); lowercase tags
  exist for `head_commit_id`, `force_merge`, `merge_when_checks_succeed`, `delete_branch_after_merge`
  (`delete_branch_after_merge` is a `bool`, not a pointer in Forgejo, vs pointer in Gitea).
- Safe adapter strategy: send the **capitalized** keys (`Do`, `MergeTitleField`, `MergeMessageField`,
  `MergeCommitID`) plus lowercase keys where needed, or branch by host/version; add contract tests for
  both field spellings. Sending only lowercase `do` etc. is accepted case-insensitively, but multiword
  snake_case keys are not safe on Forgejo.

Methods and styles:

| Host `do` value | Canonical mapping | Notes |
|---|---|---|
| `merge` | `merge` | — |
| `squash` | `squash` | — |
| `rebase` | `rebase` | canonical `rebase` can target `rebase`; host also has `rebase-merge` (not canonical) |
| `rebase-merge` | host-only | Could map canonical `rebase` to this by policy; spec decision |
| `fast-forward-only`, `manually-merged` | host-only | Not in canonical `MergePullRequestInput.method` |

Merge inputs: `merge_commit_id`/`head_commit_id` preconditions (`force_merge` available on both);
`merge_when_checks_succeed: true` schedules auto-merge when checks pass (201 response when newly
scheduled, 200 when merged immediately in handlers); `DELETE /pulls/{index}/merge` cancels it (204).
Canonical `MergePullRequestInput` has `commitMessage`, `method`, `deleteSourceBranch`, no auto-merge or
force-merge field. `commitMessage` maps to the host merge-message field; host also has a separate
`merge_title_field` and default title generation, so whether canonical `commitMessage` maps to message
only or both title+message is a spec decision. Host title/message handling: trimmed `MergeTitleField`
(generated default if empty), non-empty `MergeMessageField` appended after `\n\n`; `MergeCommitID` is
used for manually merged style.

Statuses and conflicts (from merge handlers/schemas): immediate merge `200`; newly scheduled auto-merge
`201`; closed/not-found `404`; disallowed/already merged/WIP/not mergeable/conflict style/signing check
`405`; merge conflicts/rebase conflicts/unrelated histories `409` with concrete conflict structs in
addition to generic `APIError`; archived repo `423`; server errors `500`; Forgejo may add `413` quota.
Canonical merge result needs to map both 200 and 201 outcomes and preserve conflict details in `raw`.
`pullRequests.mergeQueue` has no queue endpoint in either schema; `merge_when_checks_succeed` is
auto-merge, not a queue. Proposed capability: unsupported (on both) unless spec treats auto-merge as a
partial merge-queue equivalent.

---

## 4. Issues (and milestones as canonical values)

### 4.1 Endpoints, query parameters, and write mapping

Both products share the issue core (`GET/POST /repos/{owner}/{repo}/issues`,
`GET/PATCH /issues/{index}`), lock (`PUT/DELETE /issues/{index}/lock`, 204), issue config
(`GET /issue_config`, `/issue_config/validate`), dependencies/blocks, timeline, pins, reactions, and
time-tracking endpoints (all host-only unless listed in §8). Issue list returns issues; `type` filters
`issues|pulls` and `q` searches; default `type` behavior when omitted was not exercised in this pass
(**UNVERIFIED** whether PRs are included by default). Both issue and PR rows share the same `index`
counter.

| Operation | Gitea v28 | Forgejo v17 | Gap |
|---|---|---|---|
| List | `GET /issues`: `state` (`open|closed|all`), `labels` (comma-separated names), `q`, `type`, `milestones` (names/IDs), `since`, `before`, `created_by`, `assigned_by`, `mentioned_by`, `page`, `limit`; handler hardcodes sort `created desc` (no `sort` query in schema) | Same params plus `sort` (`relevance|latest|oldest|recentupdate|leastupdate|mostcomment|leastcomment|nearduedate|farduedate`) | Canonical `IssueListOptions.assignee` maps to `assigned_by`; `author` likely `created_by`; `search` maps to `q`; `state`, `labels`, `since` map. Gitea cannot sort by updated/etc. and ignores canonical `order`; Forgejo supports a limited sort enum. Canonical `labels` string selectors can pass names to issue list but `milestones` accepts names/IDs and semantics need normalization |
| Get | `GET /issues/{index}` | Same | `number` vs global `id`: route by repo-local index |
| Create | `POST /issues`, `CreateIssueOption` requires `title`; fields `body`, `ref`, `assignee` (deprecated), `assignees`, `due_date` (RFC3339 timestamp), `milestone` (int64 ID), `labels` (int64[]), `closed`; Gitea adds `projects` | Same without `projects` | Canonical `labels` are names (`LabelSelector`), host create requires numeric IDs → resolve names to repo/org label IDs first. `assignees` are usernames. Milestone selector must resolve to ID. `dueOn` date must convert to RFC3339 (see below) |
| Update | `PATCH /issues/{index}` 201 with `EditIssueOption`: `title`, `body`, `ref`, `assignee`, `assignees`, `due_date`, `milestone` (`*int64`; `0` clears), `state` (`open|closed`), `unset_due_date`; Gitea adds `projects`, `content_version`; Forgejo adds `updated_at` | Same core; Forgejo has `updated_at` not `content_version` | State open/closed only (no close reason). Gitea optimistic-lock `content_version` 409; Forgejo accepts `updated_at` (stale conflict behavior differs). `milestone` `0` clears on issue PATCH. Labels only on create/edit as int IDs; separate issue-label endpoints support names/IDs |
| Close / reopen | PATCH `state: closed|open`; closing with open dependencies returns 412 | Same | No separate close endpoint; `issues.closeReason` unsupported |
| Lock / unlock | `PUT/DELETE /issues/{index}/lock` (204); body schema Gitea `LockIssueOption{lock_reason}`, Forgejo `IssueLockOption{reason}` | Same paths; field key differs (`lock_reason` vs `reason`) | Lock reason is a free string in both handlers (no enum validation). Adapter must branch request JSON by host. Already-locked/unlocked is handled by host (idempotent/no-op per handler semantics; confirm exact status if needed) |
| Issue config | `GET /issue_config`, `POST?` validate path; `IssueConfig{blank_issues_enabled, contact_links}` | Same | No issue types, priorities, weights, or close reasons |

Issue list handler details and hardcoded sort: [Gitea issue handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/issue.go),
[Forgejo issue handler](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/issue.go).
Issue option schemas: [Gitea Swagger v28](https://docs.gitea.com/swagger-28.json),
[Forgejo live Swagger](https://codeberg.org/swagger.v1.json). Issue create/update return 201 on both;
Gitea PATCH schema also lists 409 and 423 (archived repo), Forgejo PATCH lists 412 but not 409/423 in
the inspected schema. Guard errors should be mapped by status + message.

### 4.2 `Issue` canonical field mapping

| Canonical field | Host field / derivation | Gap |
|---|---|---|
| `id`, `uid`, `host`, `repo`, `number` | `id` global DB id; `number` repo-local index; canonical uid per convention | Keep id and number distinct |
| `title`, `body` | `title`, `body` | Normalize empty/null |
| `state` | `state: open|closed`; PR rows also have `pull_request` meta | No `merged` state for issues; PR detection via `pull_request` field |
| `stateReason` | No field; only open/closed | `issues.closeReason` **unsupported** (`Issue.stateReason` unrepresentable); no close-reason write |
| `author` | `user` | Actor mapping |
| `assignees` | `assignees` array (plus deprecated `assignee`) | Assignee changes via create/edit or `/assignees` endpoints |
| `labels` | `labels: Label[]` objects | Mapping via §6; writes use IDs on create/edit, names/ids on issue label endpoints |
| `milestone` | `milestone: Milestone \| null` | MilestoneRef needs id/title/state/dueOn; host has no milestone number (see §4.4) |
| `createdAt`, `updatedAt`, `closedAt` | `created_at`, `updated_at`, `closed_at` | — |
| `closedBy` | Not a top-level issue field; PR `merged_by` exists; issue timeline/events are separate | Canonical `closedBy` (if present) cannot be filled from the Issue payload; **UNVERIFIED** whether timeline is needed or field is optional/null |
| `url` | `html_url` | Host `url` is API endpoint |
| `commentsCount` | `comments` (number) | The host issue comment list filters ordinary comments only; count may include all comments? **UNVERIFIED** exact counting semantics; do not assume equality with list length |
| `locked` | `is_locked` | Lock endpoints above |
| `dueOn` | Host `due_date` is an RFC3339 timestamp (`*time.Time`), not a date-only string; dedicated `POST /issues/{index}/deadline` body `EditDeadlineOption{due_date *time.Time}` → 201 `IssueDeadline{due_date}`; issue PATCH supports `unset_due_date: true` | Canonical `Issue.dueOn` is `YYYY-MM-DD \| null` (HEAD code/amendment 41). Host stores a timestamp (handlers convert deadlines to end-of-day local time for some paths); read must extract a calendar date in a defined timezone, write must construct RFC3339. Timezone/DST policy and whether to use issue PATCH vs deadline endpoint are spec decisions. No due-date filter on issue list |
| `isInternal` | No field on Issue or create/edit options | `issues.internal` **unsupported** (`Issue.isInternal` unrepresentable; always false; writing `true` should reject/drop per spec amendment 30 behavior) |
| `raw` | Host object | Includes `ref`, `pin_order`, `projects` (Gitea), `time_estimate` (Gitea), assets, etc. |

### 4.3 Issue features with no canonical support

- **Dependencies / blocks**: both have `/issues/{index}/dependencies` and `/blocks` (and `blocked_by`-style
  metadata) but no canonical relation field/capability; host-only via `raw`/direct API.
- **Sub-issues / issue types / priorities / weights**: no sub-issue API, no issue type field, no
  priority/weight fields in v28/v17 issue options or issue responses. `issue_config` only controls blank
  issues/contact links.
- **Issue transfer**: no issue transfer endpoint exists in either inspected schema; only repository
  transfer exists (`POST /repos/{owner}/{repo}/transfer`). `issues.transfer` is unsupported.
- **Pins, reactions, timeline, stopwatch/time tracking, projects (Gitea), subscriptions**: host-only
  endpoints; no canonical fields.
- **Attachments/assets**: comments and issues carry an `assets` array; no canonical attachment model;
  preserve in `raw`.

### 4.4 Milestones (canonical `MilestoneRef`, not a first-class canonical entity)

Endpoints (both): `GET/POST /repos/{owner}/{repo}/milestones`; `GET/PATCH/DELETE
/repos/{owner}/{repo}/milestones/{id}`; list accepts `state`, `name`, `page`, `limit` (Gitea/Forgejo
schemas).

Host `Milestone` fields: `id`, `title`, `description`, `due_on`, `state` (`open|closed`), `created_at`,
`updated_at`, `closed_at`, `closed_issues`, `open_issues`. **There is no `number` field**, only the
database `id` ([Gitea v28](https://docs.gitea.com/swagger-28.json),
[Forgejo live](https://codeberg.org/swagger.v1.json)). Create/edit options expose `title`, `description`,
`due_on`, `state`; Gitea's `EditMilestoneOption` documents that `due_on` can be cleared with null/empty
string. Canonical `MilestoneRef` is `{id, uid, title, description, dueOn, state}`; spec v1 examples use
`owner/name#milestones/<number>` for the UID, but the host has no number — the adapter must either
synthesize a numeric component from `id` (changing UID semantics) or extend the mapping contract.
`milestones.set` can resolve `MilestoneSelector{id,number,title}` only by fetching milestones and matching
what the host exposes; `number` selectors are not directly verifiable on Gitea/Forgejo. No milestone CRUD
capabilities exist in the 55-id union beyond `milestones.set`.

---

## 5. Comments and review comments

### 5.1 Issue/PR comments

| Operation | Gitea | Forgejo | Gap |
|---|---|---|---|
| List for one issue/PR | `GET /repos/{owner}/{repo}/issues/{index}/comments` (`since`, `before` only) | Same | Handler loads all matching ordinary comments (`CommentTypeComment` only) and returns them with a total-count header; there is **no page/limit slicing** on this endpoint ([Gitea handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/issue_comment.go), [Forgejo handler](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/issue_comment.go)). Canonical pagination (`limit`, `cursor`) must client-slice or use repo-wide endpoint |
| Repo-wide list | `GET /repos/{owner}/{repo}/issues/comments` (`since`, `before`, `page`, `limit`) | Same | Supports server pagination |
| Get | `GET /repos/{owner}/{repo}/issues/comments/{id}` | Same | Comment ID is global comment ID; path accepts repo scope |
| Create | `POST /repos/{owner}/{repo}/issues/{index}/comments` body `CreateIssueCommentOption{body required}` → 201 `Comment` | Same | Body only; no internal/reply fields |
| Update | `PATCH /repos/{owner}/{repo}/issues/{index}/comments/{id}` body `EditIssueCommentOption{body required}` → 200; Gitea notes `{index}` ignored; Forgejo adds optional `updated_at` override | Same core | No internal field; update path requires issue index though Gitea ignores it; adapter must resolve issue number for a comment id or use repo-wide? There is no repo-wide comment PATCH path in schema (check before designing `comments.update`) |
| Delete | `DELETE /repos/{owner}/{repo}/issues/comments/{id}` (repo-scoped; schema) | Same | Returns 204 (confirm handler if needed) |

Comment payloads include `id`, `html_url`, `issue_url`, `pull_request_url`, `user`, `body`, `assets`,
`created_at`, `updated_at` (Forgejo also exposes original author fields). The `issue_url` and
`pull_request_url` values are **HTML/web URLs, not API URLs**, despite Swagger prose describing API URLs;
the source `Comment` converters build them from issue HTML URLs, setting one empty and the other populated
depending on whether the parent is an issue or PR
([Gitea models/issues/comment.go](https://github.com/go-gitea/gitea/blob/v28.5.0/models/issues/comment.go),
[Forgejo models/issues/comment.go](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/models/issues/comment.go)).
`html_url` is the web comment URL with a `#issuecomment-<id>`-style fragment for ordinary comments.

### 5.2 `Comment` canonical mapping and gaps

| Canonical field | Host | Gap |
|---|---|---|
| `id`, `uid`, `host`, `repo` | `id`; uid per canonical convention; repo from request context | — |
| `parent` (`{kind:'issue'|'pull_request', number, uid}`) | Host comment DTO has **no numeric issue/PR number fields**; only `issue_url`/`pull_request_url` HTML URLs (and which one is populated distinguishes kind for issue vs PR). For list under a known issue/PR, parent is known from the route; for `comments.get` by comment ID, adapter must parse the URL or perform an extra lookup | Hard gap: derive kind + number from HTML URL (fragile under custom routing) or require parent context; URL shapes/route bases **UNVERIFIED** for subpath installs |
| `author` | `user` | Actor mapping |
| `body` | `body` | — |
| `createdAt`, `updatedAt` | `created_at`, `updated_at` | — |
| `url` | `html_url` | Web URL; host has separate API URL not in Comment response |
| `isSystem` | Issue comment list filters only `CommentTypeComment`; system/timeline events are not returned as ordinary comments (timeline endpoint is separate) | Emit `false` for comments returned by these endpoints; system timeline comments would be host-only |
| `isInternal` | No internal comment field or option | Emit `false`; `comments.internal` **unsupported** (`Comment.isInternal` unrepresentable) |
| `inReplyToId` | No reply linkage in comment payloads or options | Emit `null`; `comments.replies` **unsupported** (`Comment.inReplyToId`), matching GitLab precedent |
| `raw` | Host object including `assets`, original author fields | — |

No flat comment threads or reply-create endpoint exist in the inspected v28/v17 paths. The comment list
returns only ordinary comments; attachments are host-only.

### 5.3 Review comments / pull request reviews (host-only)

Both products have a review API separate from issue comments:

- Both: `GET/POST /pulls/{index}/reviews`; `GET/POST/DELETE /pulls/{index}/reviews/{id}`;
  `GET /pulls/{index}/reviews/{id}/comments` (Forgejo adds `POST` to create a review comment? see below);
  `POST /pulls/{index}/reviews/{id}/dismissals` and `/undismissals`;
  `POST/DELETE /pulls/{index}/requested_reviewers`.
- Gitea v28: `POST /pulls/comments/{id}/resolve` and `/unresolve` (thread resolution).
- Forgejo v17: `POST /pulls/{index}/reviews/{id}/comments` and
  `GET/DELETE /pulls/{index}/reviews/{id}/comments/{comment}` for review-comment create/delete (in
  addition to review creation with inline comments); no resolve/unresolve paths in the inspected live
  schema.
- Schemas: `PullReview{id,state,body,comments_count,dismissed,official,stale,commit_id,html_url,
  pull_request_url,submitted_at,updated_at,team,user}`; `PullReviewComment{id,path,position,old_position,
  original_commit_id,diff_hunk,resolver,user,...}` (Forgejo adds `extra_lines_count`); review states
  `APPROVED|PENDING|COMMENT|REQUEST_CHANGES|REQUEST_REVIEW`; submission via
  `SubmitPullReviewOptions{body,event}`, dismissal via `DismissPullReviewOptions{message,priors}`, inline
  comment options `CreatePullReviewComment{path,body,new_position,old_position}` (Gitea marks `path`
  required; Forgejo does not).
  ([Gitea v28 schema](https://docs.gitea.com/swagger-28.json),
  [Forgejo live schema](https://codeberg.org/swagger.v1.json),
  [Gitea pull handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/pull.go),
  [Forgejo pull handler](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/pull.go))

Canonical model has no review object or review state, and both existing host adapters already mark
`comments.review` **unsupported** with the rationale "diff-anchored review comments are host-specific;
use raw". Gitea/Forgejo should follow that precedent: `comments.review` unsupported; review APIs are
available only through `raw`/direct host access. If the spec later adds a review entity, the review
payloads are capable enough, but the endpoints differ by host (resolve/unresolve vs direct comment
CRUD) and team reviewers have no canonical slot.

---

## 6. Labels

### 6.1 Endpoints and schema

Both products expose repo-scoped label CRUD and org-scoped label CRUD:

- `GET/POST /repos/{owner}/{repo}/labels`; `GET/PATCH/DELETE /repos/{owner}/{repo}/labels/{id}`.
- `GET/POST /orgs/{org}/labels`; `GET/PATCH/DELETE /orgs/{org}/labels/{id}`.
- List query: `page`, `limit`; Forgejo adds `sort` (`mostissues|leastissues|reversealphabetically`);
  Gitea's inspected label list has no documented sort query.
- `CreateLabelOption`: `name` required, `color` required, optional `exclusive`, `description`,
  `is_archived`. `EditLabelOption`: pointer fields `name`, `exclusive`, `color`, `description`,
  `is_archived`. `Label` response: `id`, `name`, `color`, `description`, `exclusive`, `is_archived`,
  `url` ([schemas](https://docs.gitea.com/swagger-28.json), [Forgejo](https://codeberg.org/swagger.v1.json)).
- Colors: handlers normalize input via label color normalization and the API converter strips a leading
  `#`; writes accept `#`/bare 3- or 6-hex forms, response is expected to be a bare hex color. Canonical
  `Label.color` is nullable 6-hex without `#`; adapter must validate/normalize and decide what to do if a
  legacy label has empty/null color (host create requires `color`).
- Label creation requires a `color` even though canonical `CreateLabelInput.color` is optional; adapter
  must choose a default or reject — spec decision.
- Labels are resolved on issue label endpoints by name or ID; repo labels are checked before org labels and
  a repo label with a duplicate name wins ([issue-label handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/issue_label.go),
  [Forgejo issue-label handler](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/issue_label.go)).

### 6.2 `Label` canonical mapping

| Canonical field | Host | Gap |
|---|---|---|
| `id`, `uid`, `name` | `id`, `name` | `uid` convention needs mapping (host has no UUID) |
| `color` | `color` string (normalized, `#` stripped by converter) | Make nullable/validate; bare 6-hex contract; case normalization needs a test; creation requires color |
| `description` | `description` | — |
| `default` | **No `default` flag on Label** | Canonical `Label.default` / `CreateLabelInput.default` (HEAD amendment 42) unrepresentable. The only "default" concept is repo creation `issue_labels` selecting a default label set; it does not mark labels on an existing repo. `labels.default` capability **unsupported** (`Label.default`); write `default` must reject/drop per spec behavior |
| *(host extra)* `exclusive`, `is_archived` | Returned/writable on host; `exclusive` scopes label exclusivity, archived labels are hidden/archived (`exclusive`, `is_archived` in schema/structs) | No canonical fields; preserve in `raw`, do not drop on round-trip writes unless spec says |

### 6.3 Setting labels on issues/PRs

Issue-scoped endpoints exist in both:

- `GET /issues/{index}/labels` → `Label[]`.
- `POST /issues/{index}/labels` (add) and `PUT /issues/{index}/labels` (replace) with
  `IssueLabelsOption{labels: []any}`: entries are numeric IDs or names; **mixing IDs and names is
  rejected (400)** ([Gitea handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/issue_label.go),
  [Forgejo](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4/routers/api/v1/repo/issue_label.go)).
- `DELETE /issues/{index}/labels` clears all labels; Gitea takes no body; Forgejo requires/uses
  `DeleteLabelsOption{updated_at}` on clear.
- Removing one label differs:
  - Gitea: `DELETE /issues/{index}/labels/{id}` where `{id}` is numeric; no body; 204; foreign/nonexistent
    label IDs rejected.
  - Forgejo: `DELETE /issues/{index}/labels/{identifier}` where identifier may be a name or numeric id;
    requires `DeleteLabelsOption{updated_at}` body (admin/repo-owner override); older/newer Forgejo
    behavior may vary (**UNVERIFIED** across versions).
- PR label writes on `PATCH /pulls/{index}` accept `labels` as **numeric IDs only** (empty array clears);
  canonical `UpdatePullRequestInput.labels` are `LabelSelector` strings, so the adapter must resolve names
  to IDs before sending. PR label writes via issue endpoints may work on PR indices since PRs share the
  issue table, but this is not documented as canonical and should be verified before relying on it
  (**UNVERIFIED** for Gitea/Forgejo across versions).
- Issue create/edit `labels` fields also require numeric label IDs; issue list `labels` query takes
  comma-separated names; issue label endpoints accept names or IDs. Adapter needs a label-name→ID
  resolver cache (invalidated on label mutations).

---

## 7. Pagination, rate limits, errors, filtering, and sorting

### 7.1 Pagination and page limits

| Fact | Gitea v28 | Forgejo v17 |
|---|---|---|
| Query params | `page`, `limit` (not `per_page`) on list endpoints | Same |
| Response headers | `Link` with `rel="next"`, `rel="prev"`, `rel="last"` where applicable; `x-total-count`; Swagger also documents `X-Page`, `X-PerPage`, `X-Total-Count`, `X-PageCount`, `X-HasMore` on some responses | `Link`; `x-total-count`; same page/limit model |
| Settings / defaults | `GET /settings/api` → `{max_response_items, default_paging_num, default_git_trees_per_page, default_max_blob_size, default_max_response_size}`; source defaults `MaxResponseItems: 50`, `DefaultPagingNum: 30`, `DefaultMaxBlobSize: 10485760`, `DefaultMaxResponseSize: 104857600` ([Gitea settings handler/modules](https://github.com/go-gitea/gitea/blob/v28.5.0/modules/setting/api.go)) | Same `/settings/api` schema except **no `default_max_response_size`**; defaults `MaxResponseItems: 50`, `DefaultPagingNum: 30`, `DefaultMaxBlobSize: 10485760`; `GeneralRepoSettings` adds `forks_disabled` relative to Gitea |
| Cursor pagination | None; page-based | None; page-based | Canonical `cursor` must be synthesized from next-page URLs/Link headers or documented as unsupported; page tokens are opaque/versioned |
| Per-issue comments list | Only `since`/`before`; loads all matching ordinary comments in handler with total-count header, no page/limit slicing ([handler](https://github.com/go-gitea/gitea/blob/v28.5.0/routers/api/v1/repo/issue_comment.go)) | Same handler behavior | Adapter must client-slice or use repo-wide comments list; cannot rely on host paging here |
| Notes | Some list endpoints have no pagination parameters (e.g. label list still only page/limit; per-issue comments no page/limit); `GET /pulls/{index}/reviews` etc. lists need handler check before assuming pagination | Same | Verify each new endpoint against its handler before enabling cursor support |
| Content size limits | `default_max_blob_size` 10 MiB / response size 100 MiB defaults | blob size 10 MiB; no `default_max_response_size` | Large README/contents reads can hit limits; `ProviderOptions.timeoutMs` only controls client time, not server limits |

Sources: settings schemas and `modules/setting/api.go`, `app.example.ini` in both source trees; Gitea
usage docs ([Gitea](https://docs.gitea.com/development/api-usage/)); Forgejo usage docs
([Forgejo](https://forgejo.org/docs/latest/user/api/usage/)). Exact header presence varies by endpoint;
treat `Link`/`x-total-count` as best-effort and always parse both.

### 7.2 Rate limits

- No built-in API request-rate-limit configuration, middleware, or rate-limit response headers were found
  in the inspected v28/v17 source, sample `app.example.ini`, or Swagger schemas; the schemas contain no
  `429` response and no `x-ratelimit`/`retry-after` definitions (source trees
  [Gitea v28.5.0](https://github.com/go-gitea/gitea/tree/v28.5.0),
  [Forgejo v17.0.4](https://codeberg.org/forgejo/forgejo/src/tag/v17.0.4)).
- Forgejo has resource **quotas** (`quotaExceeded` / `413` with `message`, `userId`, `username` in live
  schema; quota endpoints exist under `/admin` in the inspected schema), which are not request-rate
  limits. Gitea may impose instance/proxy limits outside the app; that is **UNVERIFIED**.
- Hosted instances behind reverse proxies may return `429` or `Retry-After` even though the application
  does not emit them; adapter should pass through status/headers and report rate-limit metadata only when
  observed. `Provider.rateLimit()` cannot promise host quotas/limits from these APIs.

### 7.3 Error shapes and statuses

- Generic error body: Gitea `APIError{message,url}`; Forgejo defines typed shapes
  `APIError`, `APIUnauthorizedError`, `APIForbiddenError`, `APIInternalServerError`, `APIValidationError`,
  all with optional `message`/`url` fields
  ([Gitea v28](https://docs.gitea.com/swagger-28.json), [Forgejo live](https://codeberg.org/swagger.v1.json)).
  There is no machine-readable error code field; mapping must rely on HTTP status plus `message`.
- Generic documented responses across handlers: `400`, `401`, `403`, `404`, `405`, `409`, `412`, `413`,
  `422`, `423`, `500` (availability varies per endpoint). No `429` documented.
- Specialized errors:
  - Topic validation: `422` with `invalidTopics` + `message` (Gitea's Swagger models it as response
    headers/invalid-topics error; Forgejo defines `APIInvalidTopicsError{invalidTopics?,message?}` body).
  - Archived repo: `423` in merge/archive-sensitive paths and Gitea issue PATCH schema (`repoArchivedError`
    response header shape; Gitea may represent the body as `{message,url}`); Forgejo live schema adds
    `APIRepoArchivedError` and may use `423` on merge.
  - Merge conflicts: `409` with concrete conflict structs (merge conflicts, rebase conflicts, unrelated
    histories) in addition to push/head conflicts and generic `APIError`; preserve body in `raw`/conflict
    details rather than flattening to message.
  - Forgejo quota exceeded: `413` `quotaExceeded` with `message` and user identifiers.
  - Invalid `order_by` on Forgejo user-repos list: `422`.
- Success status nuances to capture: repo/issue/PR PATCH **201** on Gitea and Forgejo (`PATCH` returns
  resource with 201, not 200); issue/PR create 201; delete 204; merge 200 vs auto-merge 201; lock 204;
  ack/create comment 201; comment update 200. Canonical adapter must accept host-specific 2xx codes rather
  than assume 200 everywhere.

### 7.4 Filtering and sorting summary

| Endpoint | Gitea v28 | Forgejo v17 | Canonical consequence |
|---|---|---|---|
| Issue list | `state`, `labels` names, `q`, `type`, `milestones`, `since`, `before`, `created_by`, `assigned_by`, `mentioned_by`, `page`, `limit`; always created desc | Same plus `sort` enum; no `base` | Map canonical `assignee`→`assigned_by`, likely `author`→`created_by`, `search`→`q`; canonical order unsupported on Gitea, partial on Forgejo |
| PR list | `state`, `base_branch`, `sort`, `milestone` (ID), `labels` (IDs), `poster`, `page`, `limit` | `state`, `base`, `head`, `sort`, `milestone`, `labels`, `poster`, `page`, `limit` | Head/base filters branch by host; labels require name→ID resolution; draft/order filters client-side |
| Repo list | `/user/repos` page/limit only; `/repos/search` has sort/order | `/user/repos` adds `order_by` | Owned-only vs canonical scope; search separate |
| Label list | page/limit | page/limit + `sort` | Client-side sort for Gitea |
| Milestone list | `state`, `name`, page/limit | same | — |
| Issue comments | per-issue `since`/`before` only; repo-wide page/limit + since/before | same | Client-side slice for per-issue |
| Repository feature flags | `has_issues`, `has_pull_requests`, `has_wiki`, `has_projects`, etc. on GET repo | same plus Forgejo wiki fields | Repository capability snapshot needs GET repo; cache and refresh |

---

## 8. Canonical mapping gaps and capability matrix

HEAD has **55** `CapabilityId`s in `packages/core/src/provider/capabilities.ts` (source of truth; do not
use the older 40-id prose in stale section text). `HostId` at HEAD is only `'github' | 'gitlab'`
(`packages/core/src/model/raw-envelope.ts`), so adding Gitea/Forgejo requires extending `HostId` and adding
host capability descriptors. Below is a **proposed adapter assessment** for both Gitea 28.5 and Forgejo 17;
statuses are recommendations for the capability matrix, not claims that the spec has already accepted them.
"partial" means a significant part of the canonical operation cannot be honored without emulation or
field loss.

| Capability id | Proposed Gitea / Forgejo | Evidence / gap |
|---|---|---|
| `repos.list` | supported (with scope caveat) | `/user/repos` owned-only; `/users/...`, `/orgs/...`, `/repos/search` cover other scopes, not one canonical call |
| `repos.get` | supported | GET repo; feature flags included |
| `repos.create` | supported (public/private only) | `private` only; no internal visibility |
| `repos.update` | supported (public/private only) | PATCH; no internal; topics separate PUT; source/force-private guards may 422 |
| `repos.archive`, `repos.unarchive` | supported | PATCH `archived` |
| `repos.delete` | supported | DELETE 204 |
| `repos.readme` | **decision: unsupported or partial** | No `/readme` endpoint; contents/raw can emulate; GitLab precedent is unsupported because no canonical README operation |
| `repos.internalVisibility` | partial (proposed `Visibility.internal`) | Read `internal` boolean; no create/update selector; force-private 422. Read-vs-write fallback policy TBD |
| `pullRequests.list` | supported (filters partial) | PR list endpoint; base/head param divergence; no draft/order filters; PR label filter IDs only |
| `pullRequests.get` | supported | GET PR |
| `pullRequests.create` | supported (draft partial) | POST PR; Forgejo cannot set reviewers at create; labels/milestone IDs |
| `pullRequests.update` | supported (draft partial, milestone clear gap) | PATCH PR 201; title prefix draft emulation; milestone `0` not honored on PR PATCH; labels IDs only |
| `pullRequests.merge` | supported | POST merge; `merge_when_checks_succeed` auto-merge extra; JSON key divergence |
| `pullRequests.mergeSquash` | supported | `do: squash` |
| `pullRequests.mergeRebase` | supported | `do: rebase`; `rebase-merge` also host-only option |
| `pullRequests.close` | supported | PATCH `state: closed`; merged PR rejected |
| `pullRequests.reopen` | supported | PATCH `state: open`; merged PR not reopenable |
| `pullRequests.requestReviewers` | supported (users) | POST/DELETE requested_reviewers; team_reviewers no canonical slot; Forgejo create lacks reviewers |
| `pullRequests.draft` | partial | Derived from title WIP prefix; custom prefixes not discoverable; isDraft writes rewrite title |
| `pullRequests.setTargetBranch` | supported | PATCH `base`; branch existence/conflict errors |
| `pullRequests.mergeQueue` | unsupported (proposed) | No queue API; auto-merge `merge_when_checks_succeed` is not a queue. If spec treats auto-merge as equivalent, mark partial instead |
| `issues.list` | supported (sort partial) | Filters map with `assignee`→`assigned_by`; Gitea sort fixed; Forgejo limited sort; q search |
| `issues.get` | supported | GET issue |
| `issues.create` | supported | Labels/milestone IDs; due date timestamp conversion; no internal/types/priority/weight |
| `issues.update` | supported (due date partial) | PATCH issue 201; `milestone:0` clears; dueOn conversion; content_version/updated_at divergence |
| `issues.close` | supported | PATCH state closed; open dependencies 412 |
| `issues.reopen` | supported | PATCH state open |
| `issues.lock` | supported | PUT/DELETE lock 204; body key `lock_reason` vs `reason`; no reason enum |
| `issues.transfer` | **unsupported** | No issue transfer endpoint; repo transfer exists but is different |
| `issues.closeReason` | **unsupported** | Issue state is open/closed only; `Issue.stateReason` unrepresentable |
| `issues.dueDate` | partial | Host timestamp/RFC3339 vs canonical `YYYY-MM-DD`; end-of-day/timezone policy; `unset_due_date`; deadline endpoint; no due-date filter |
| `issues.internal` | **unsupported** | No internal field/option; `Issue.isInternal` unrepresentable |
| `issues.types` | **unsupported** | No issue types in schema; `issue_config` only blank/contact links |
| `issues.priority` | **unsupported** | No priority field |
| `issues.weight` | **unsupported** | No weight field |
| `comments.list` | supported | Per-issue lacks page/limit; repo-wide has page/limit; only ordinary comments |
| `comments.get` | supported (parent derivation gap) | GET comment; parent kind/number requires URL parsing or context |
| `comments.create` | supported | Issue comment POST body only; no internal/reply |
| `comments.update` | supported | PATCH needs issue index (Gitea ignores it; Forgejo has updated_at override); verify path construction |
| `comments.delete` | supported | DELETE comment |
| `comments.replies` | **unsupported** | No reply linkage or reply endpoint; `Comment.inReplyToId` unrepresentable |
| `comments.internal` | **unsupported** | No internal comments; `Comment.isInternal` unrepresentable |
| `comments.review` | **unsupported** | Diff review APIs are host-only and divergent (resolve/unresolve vs direct review-comment CRUD); follow GitHub/GitLab precedent, use raw |
| `labels.list` | supported | Repo/org labels; Forgejo sort extra; Gitea no sort |
| `labels.get` | supported | GET label |
| `labels.create` | supported (color/default constraints) | Host requires color; default flag impossible |
| `labels.update` | supported | PATCH label; no default |
| `labels.delete` | supported | Delete label; issue-label removal divergence handled under setOnItem |
| `labels.description` | supported | `description` on Label and options |
| `labels.default` | **unsupported** | No `default` flag on Label; repo create `issue_labels` is not a label default marker; `Label.default` unrepresentable; drop/reject `CreateLabelInput.default` |
| `labels.setOnItem` | supported | Issue labels endpoints add/replace/clear remove; Gitea numeric id removal vs Forgejo name-or-id + `DeleteLabelsOption{updated_at}`; PR PATCH uses IDs |
| `assignees.set` | supported | Issue/PR assignees options and issue assignee endpoints; usernames; invalid assignees 422 |
| `milestones.set` | supported | Issue/PR milestone selector resolves to numeric ID; PR PATCH cannot clear (`0` ignored); host Milestone has no `number` for `MilestoneRef.uid` |
| `hostSideSearch` | partial (proposed) | `/repos/search` and issue `q` search; no canonical global/semantic search; Forgejo/Gitea sort/ordering differences; issue list default type unknown |

### 8.1 Canonical entities that cannot be named or fully filled

- **Host identity**: `HostId` lacks Gitea and Forgejo; choose one id per product (recommended, since
  semantics diverge) or a shared id plus vendor/version metadata. Capability descriptors and repository
  feature maps must be added for both.
- **`Repo`**: missing `pushedAt`, `isDisabled`, `license` object (Gitea only a name array; Forgejo no
  license field), and `defaultBranchProtected` (requires branch-protection call or null). `RepoRef.url`
  from PR branch `head.repo.html_url`; deleted-fork behavior unverified.
- **Milestone value**: no milestone `number`; canonical UID number component cannot be sourced. No
  milestone create/update/delete capability in the 55-id union (only `milestones.set`).
- **`Comment`**: no numeric parent number in payload; parent derives from HTML URLs or context. No
  `isSystem`, `isInternal`, or reply fields; host review comments are not canonical.
- **`Issue`**: no `dueOn` date-only value (timestamp conversion + timezone), no `stateReason`, no
  `isInternal`, no issue types/priority/weight, no dependencies/blocks/sub-issues/transfer, no close-by or
  pin/project/timeline/reactions/time-tracking canonical fields.
- **`PullRequest`**: draft is title-prefix derived and custom prefixes are not exposed; merge queue absent;
  reviewers teams absent; host merge styles extra; PR PATCH milestone-clear gap; `commentsCount` source
  ambiguity (`comments` vs `review_comments`); `merge_when_checks_succeed` auto-merge not canonical.
- **`Label`**: host `default` absent; `exclusive`/`is_archived` present on host but absent canonically;
  color nullable/required mismatch; server color normalization must be tested.
- **Host-only surfaces not in the capability union**: issue dependencies/blocks, pins, timeline,
  reactions, time tracking/stopwatch, issue config, projects (Gitea), attachments/assets, wiki content
  endpoints, repo flags, deploy keys, repo transfer/merge-upstream/sync-fork/convert, PR review APIs and
  review comments, org/repo blocks, quota/admin token endpoints, repo licenses list. These require `raw`
  or future canonical ids; do not invent canonical entities for them in v1.

---

## 9. Gitea vs Forgejo differences and version sensitivity

### 9.1 Verified v28.5.0 vs v17 differences

| Area | Gitea v28.5.0 | Forgejo v17 | Adapter impact |
|---|---|---|---|
| PR list branch filters | `base_branch` (no `head` filter) | `base` and `head` | Branch request params; canonical head/base filter partially supported per host |
| Issue list sort | No `sort` query; hardcoded created desc | `sort` enum supported | Gitea client-side or fixed order |
| Repository `order_by` | Absent on `/user/repos` | Enum present; invalid → 422 | Pass only on Forgejo |
| Label list sort | No documented sort | `sort` enum | Forgejo extra |
| PR create options | `reviewers`, `team_reviewers`, `allow_maintainer_edit` accepted | Those fields absent; set reviewers via follow-up endpoint | Branch create flow / two calls on Forgejo |
| Merge request JSON | Lowercase tags + custom unmarshal accepting capitalized variants | Untagged `Do`/`MergeTitleField`/`MergeMessageField`/`MergeCommitID`; snake_case keys ignored; `delete_branch_after_merge` is `bool` vs Gitea `*bool` | Send capitalized keys or version-specific payloads; contract tests |
| Lock body key | `lock_reason` (`LockIssueOption`) | `reason` (`IssueLockOption`) | Version/host-specific JSON |
| PR review comments | Resolve/unresolve endpoints `/pulls/comments/{id}/resolve|unresolve`; review creation with inline comments | Direct review-comment create/delete under `/pulls/{index}/reviews/{id}/comments`; no resolve in live schema | Host-only; `comments.review` unsupported both |
| Label removal/clear | `DELETE /issues/{index}/labels/{id}` numeric, no body; clear no body | `DELETE /issues/{index}/labels/{identifier}` name-or-id with `DeleteLabelsOption{updated_at}` body; clear uses options | Branch path/body; name resolution |
| Issue config / options | Gitea `EditIssueOption` has `projects`, `content_version`; `CreateIssueOption` has `projects` | Forgejo has `updated_at` override instead | Ignore/route version-specific fields; optimistic concurrency differs |
| Repo fields/options | `has_code`, `projects_mode`, `allow_merge_update`, mirror username/token/secret fields; `Repository.licenses` array | Adds `globally_editable_wiki`, `wiki_branch`, wiki content fields, `has_wiki_contents`, `forks_disabled` setting; no `projects_mode`/`has_code`/mirror username in schema; no `Repository.licenses` | Do not assume Gitea fields exist; license mapping host-specific |
| Error/quota | `APIError`; archived/topic errors; no quota schema found | Typed `APIError*`, `APIQuotaExceeded`, `413` quotaExceeded; admin quota endpoints | Handle 413/403 quota distinctly; don't map as rate limit |
| Token endpoints | `/token` current token; repo key token endpoint | Admin token endpoints; no `/token` path | Token management is host-only/out of canonical |
| Repo deletion | `DELETE /orgs/{org}/repos` bulk | Not in inspected live schema | Host-only |
| Wiki/merge settings defaults | `default_merge_style` limited common enum; `allow_merge_update` etc. | Additional merge strategies allowed by binding | Validate enum per host if exposing host-only settings |
| Comments/PR review comments `extra_lines_count` | Not on Gitea `PullReviewComment` | Present on Forgejo `PullReviewComment` and comment option | Preserve in `raw` only |

### 9.2 Version and product-skew notes

- Snapshot versions inspected: Gitea v28.5.0 docs/schema and source tag; Forgejo live 17.0.0-178 and
  v17.0.4 source tag. Latest Gitea main seen at gitea.com was 29-dev; latest Forgejo main docs describe
  major-version compatibility, with `X.Y.Z+gitea-A.B.C` version encoding. Gitea v28 and Forgejo v17 are
  **not** one-for-one equivalent schemas despite shared Gitea-compat numbering.
- Gitea 29-dev/live schema has more paths (e.g. newer review/comment endpoints) than v28; exact 28→29
  additions were not exhaustively catalogued in this pass (**UNVERIFIED** for the full delta). Forgejo
  versions before 17 (including LTS lines) may differ further; the Forgejo docs guarantee within-major
  API compatibility, not cross-product identity. Adapter feature detection must be based on version and
  endpoint probing, not a single static endpoint table.
- Shared `/api/v1/version` is the reliable starting point; distinguish Forgejo by `+gitea-` suffix or
  `/api/forgejo/v1/version` (Forgejo 7+). Treat `swagger.v1.json` availability as optional (API can be
  disabled; swagger may be disabled).
- No tested guarantee was made here for custom `ROOT_URL` subpath installs, custom WIP prefixes, or
  reverse-proxy rate limits; mark those **UNVERIFIED** in implementation/runbooks until tested.

---

## 10. Testing implications and OpenAPI fixtures

1. **Pin schemas per release.** Store a Gitea v28.5.0 Swagger 2 fixture, a Forgejo v17 schema fixture
   (e.g. Codeberg live or v17.0.4-generated), and optionally a Forgejo LTS baseline; diff path sets and
   key definitions in CI. Do not download live schemas at test time or assume one fixture covers both
   products ([Gitea schema](https://docs.gitea.com/swagger-28.json),
   [Forgejo live schema](https://codeberg.org/swagger.v1.json)).
2. **Contract tests / mock server.** Build fixtures for both products covering:
   - auth: Basic, `Authorization: token`, `Bearer`, `X-Gitea-OTP` vs `X-Forgejo-OTP`, `sudo`/`Sudo`,
     query-token rejection policy, token creation body `{name, scopes}` and one-time secret handling;
   - repo create/update with `private` vs attempted `internal`; `issue_labels`; `auto_init`; topics
     separate PUT; archive PATCH; feature flags `has_issues`/`has_pull_requests`/`has_wiki`;
   - PR list `base_branch` (Gitea) vs `base`/`head` (Forgejo); PR create reviewers (Gitea vs Forgejo
     follow-up); draft title prefix create/edit/read; merge methods and merge-form JSON (`Do`,
     `MergeTitleField`, `MergeMessageField`, `MergeCommitID` vs snake_case); auto-merge 201/200 and DELETE
     cancel; PR milestone clearing gap; PR `merged` state derivation;
   - issue list filters/sorts (`assigned_by`, `q`, `type`, `labels`, `milestones`), issue create/edit
     label-ID resolution, milestone ID resolution/clear, due date timestamp↔`YYYY-MM-DD` timezone cases,
     `unset_due_date`, deadline endpoint, lock `lock_reason` vs `reason`;
   - comments per-issue no page/limit behavior, repo-wide pagination, comment update path requiring issue
     index, parent derivation from `issue_url`/`pull_request_url` (issue and PR cases), no internal/reply
     fields; review endpoints host divergence;
   - labels create/update with required color and color normalization, repo-vs-org name collision, issue
     label add/replace/clear with mixed ID/name 400, Gitea numeric single removal vs Forgejo identifier +
     `DeleteLabelsOption{updated_at}`, PR PATCH labels numeric IDs;
   - pagination `page`/`limit`, `Link`, `x-total-count`, max limits/settings, cursor synthesis; `PATCH`
     201 success acceptance; error bodies 400/401/403/404/405/409/412/413/422/423/500; conflict structs;
     Forgejo quota 413; topic 422 `invalidTopics`; archived 423.
3. **Capability tests.** Assert the exact 55 `CapabilityId`s exist for both hosts, with descriptors
   consistent with this matrix; test `repositoryCapabilities()` from a mocked repo (`has_issues`,
   `has_pull_requests`, `has_wiki`, no discussions, labels/milestones always true, unavailable reasons).
   Add repository fixtures where features are false to verify degradation/error behavior.
4. **Timezone/date tests.** Read `due_date` at UTC boundaries and end-of-day local values; write
   `dueOn` dates in multiple timezones; verify `YYYY-MM-DD` round-trip and clearing (`unset_due_date`);
   test milestone `due_on` similarly.
5. **Draft tests.** Default WIP prefixes (`WIP:`, `[WIP]`) case-insensitive read; create/update draft
   title rewrite; verify returned `draft` from host after write. A custom prefix cannot be discovered
   through settings APIs; either test a known instance config or mark custom prefixes **UNVERIFIED** at
   runtime (do not silently strip an unknown prefix).
6. **Integration matrix.** Run against real containers/instances for at least Gitea v28.5.0 and Forgejo
   v17.0.4 (and one Forgejo LTS/older major if deployed), plus one live/29-dev Gitea smoke test. These
   runs were not performed for this brief (research-only); record the actual versions in test output.
7. **Schema drift alarms.** CI should fail when a host adds/changes a consumed field or response code
   (`201` on PATCH, merge 200/201, `413` quota), and should explicitly classify new paths as host-only or
   candidate canonical additions rather than silently exposing them.

---

## 11. Open spec decisions / TBDs for the lead

1. Extend `HostId` for Gitea and Forgejo — separate ids (recommended) vs one shared id with vendor
   metadata; add `GITEA_CAPABILITIES` and `FORGEJO_CAPABILITIES` descriptors.
2. Decide capability statuses in §8 (especially `repos.readme`: unsupported like GitLab vs emulate via
   contents; `repos.internalVisibility`: partial vs unsupported; `pullRequests.mergeQueue`: unsupported vs
   auto-merge partial; `pullRequests.draft` partial; `Issue.dueDate` partial; `hostSideSearch` partial).
3. Decide canonical Repo fields with no host source: `pushedAt` null, `isDisabled` false vs null,
   `license` mapping or null, `defaultBranchProtected` extra call vs null, `openIssues` PR-count semantics.
4. Decide canonical `MilestoneRef.uid` when host has no milestone number; and whether milestone CRUD is
   needed later (only `milestones.set` exists now).
5. Decide how `Comment.parent` is populated for `comments.get` when only HTML URLs and request context are
   available, and whether comments on PRs need a `pull_request` discriminator beyond URL parsing.
6. Decide `Issue.dueOn` timezone conversion and clearing path (issue PATCH vs deadline endpoint), and
   write behavior for unrepresentable fields (`Issue.isInternal:true`, `Visibility.internal`,
   `Label.default`, `stateReason`) under spec amendment 30.
7. Decide `Label.color` default when host create requires color but canonical input is optional; whether
   to surface host `exclusive`/`is_archived` only in raw.
8. Decide PR label selector resolution strategy (fetch repo/org labels, resolve names→IDs) and handling of
   PR milestone clearing (host PATCH ignores `milestone: 0`).
9. Decide merge semantics: mapping canonical `commitMessage` to host title/message fields, `rebase` →
   `rebase` vs `rebase-merge`, whether `merge_when_checks_succeed` is exposed at all, and how to represent
   200 vs 201 + conflict 409 bodies.
10. Decide auth token header (`Authorization: token` vs `Bearer`), whether Gitea/Forgejo-specific OTP
    headers are configurable, and whether token-minting endpoints belong outside the Provider.
11. Decide whether `comments.review` stays unsupported (GitHub/GitLab precedent) or a future review
    entity is introduced; host review APIs differ materially.
12. Add tests/fixtures per §10 and document custom WIP prefixes, subpath installs, and proxy rate limits as
    `UNVERIFIED` deployment constraints until exercised.
