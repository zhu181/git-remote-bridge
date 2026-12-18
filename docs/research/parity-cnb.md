# API parity brief: CNB (`cnb.cool` OpenAPI)

## Purpose

This brief maps the CNB (Cloud Native Build, Tencent Cloud) OpenAPI surface onto the
bridge's canonical provider model so the spec can decide whether and how to add a CNB
provider. It covers host basics, repositories, pull requests, issues, comments, labels,
pagination/errors, canonical mapping gaps, and test implications.

All facts below were checked against primary sources on **2026-12-18**. Anything marked
**UNVERIFIED** was not confirmed from a primary source (or is explicitly contradicted by
another part of the source).

## Sources read for this brief

- Official OpenAPI landing page: [openapi-doc] — states the API service and API docs are both
  served at `https://api.cnb.cool`, and links the docs UI and Swagger JSON.
- Swagger/OpenAPI document: [swagger] (Swagger 2.0, `info.title = "CNB OPENAPI"`,
  `info.version = "1.0"`, 214 paths, 340 definitions, fetched unauthenticated). All endpoint
  paths, parameters, scopes, and schema statements below come from this document unless
  another source is linked. API docs UI: [api-docs].
- Official docs: [access-token], [git-access], [roles], [oauth], [cli], [env], [skills-doc],
  [repo-intro], [label-doc], [issue-template], [secret-repo], [enterprise], [migration],
  [openapi-doc]. A full docs snapshot ([llms-full], ~896 KB) was searched for
  rate-limit/version/deprecation content; results are recorded below.
- Official Skills repository [skills-repo] (cloned read-only): `skills/cnb-api/SKILL.md`
  (command/URL conventions), `skills/cnb-code-review/SKILL.md` (review payload conventions),
  `skills/cnb-tapd-resource-fetcher/SKILL.md` (headers and error guidance), and
  `skills/cnb-pipeline/scripts/expand-cnb-yml.test.mjs` (private-deployment API host mapping).
- Official CNB CLI package `@cnbcool/cnb-cli@1.26.19` (npm tarball inspected locally); it
  bundles an OpenAPI operation spec and exposes the API via `cnb` commands.
- Unauthenticated probe: `GET https://api.cnb.cool/cnb/sdk/api/-/git/contents?ref=main`
  returned HTTP **401** with body
  `{"errcode":16,"errmsg":"The task will not run because the user is not logged in."}`.
  `GET https://api.cnb.cool/swagger.json` returned 200; `/swagger-ui/swagger.json` returned
  401; the `https://cnb.cool/cnb/sdk/api` web page returned 404 and the repository was not
  publicly cloneable, so its contents are not used as evidence.

Path conventions used below: API base `https://api.cnb.cool`; `{repo}` is the full
`owner/name` repository slug (no `.git` suffix); `{slug}` is an organization/group slug.
Web UI paths use `/-/` between the slug and resource (e.g. `/<slug>/-/issues/<number>`,
`/<slug>/-/pulls/<number>`), as documented in [skills-repo] `skills/cnb-api/SKILL.md`.

---

## 1. Host basics

### 1.1 Base URL, API version, deployments

| Aspect | Findings | Source / gap |
| --- | --- | --- |
| API base | `https://api.cnb.cool`; docs site and API docs UI are also served from `https://api.cnb.cool`. | [openapi-doc], [api-docs] |
| Swagger JSON | `https://api.cnb.cool/swagger.json` (Swagger 2.0, title `CNB OPENAPI`, version `1.0`). | [swagger] |
| Versioning | Paths are unversioned (`/{repo}/-/issues`, …); no API version path/header is documented. Swagger declares `info.version: "1.0"`. | [swagger]; no version policy found in [llms-full] |
| Content negotiation | Swagger operations declare `produces: ["application/vnd.cnb.api+json"]`. Official Skills examples send `Accept: application/vnd.cnb.api+json` and `Authorization: Bearer $CNB_TOKEN`. | [swagger], [skills-repo] `skills/cnb-tapd-resource-fetcher/SKILL.md` |
| Private/enterprise deployment | Separate deployments exist (community `cnb.cool`, enterprise VPC, self-hosted hosts). Built-in env `CNB_API_ENDPOINT` is the API endpoint; default is `https://api.cnb.cool`. Official Skills test fixtures map a web host such as `cnb.woa.com` to `https://api.cnb.woa.com` (`api.` prefix). CLI host precedence: `--host` > git remote host > `CNB_API_ENDPOINT` host > default `cnb.cool`; hosts may include a port. | [env], [cli], [enterprise], [skills-repo] |
| Additional API hosts | `https://api.cnb.cool` serves OpenAPI; git clone URLs use the web host (`https://cnb.cool/<slug>`). | [git-access] |

### 1.2 Auth

| Aspect | Findings | Source / gap |
| --- | --- | --- |
| OpenAPI credential | Personal access token sent as `Authorization: Bearer <token>`; Swagger security definition `BearerAuth` is an `apiKey` in header `Authorization`. Also send `Accept: application/vnd.cnb.api+json`. | [swagger], [access-token], [skills-repo] |
| Token creation | Personal Settings → Access Token (`/profile/token`): name, expiry, scope of use (repository types), authorization scopes. Defaults: read-only access to public organizations/repos/registries/missions; **no access to private repos/registries and no account permissions** unless scopes are granted. | [access-token] |
| Fine-grained scopes | Swagger operation descriptions end with the required token scope. Relevant scopes observed: `repo-basic-info`, `repo-code`, `repo-manage`, `repo-delete`, `repo-issue`, `repo-pr`, `repo-notes`, `repo-release`, `repo-commit-status`, `repo-security`, `account-engage`, `account-profile`, `group-resource`, `group-manage`, `group-delete`. Read vs write variants (`:r` / `:rw`) are listed per operation. | [swagger], [oauth] |
| Scope quirks that affect adapters | Label definition CRUD requires `repo-notes` (`ListLabels`/`PostLabel`/`PatchLabel`/`DeleteLabel`), while applying labels to issues/pulls requires `repo-issue`/`repo-pr`. Issue comments and pull comments/reviews also use `repo-notes`. Repo description/settings require `repo-manage`; archive requires `repo-manage:rw` **and** `repo-code:rw`; repo delete requires `repo-delete:rw`. | [swagger] |
| Token probing | `GET /user/whoami` exists; `GET /user/token/introspect` is marked deprecated (“已废弃”) in Swagger. | [swagger] |
| CI temporary token | Pipelines receive `CNB_TOKEN`, auto-destroyed after the build; built-in env docs describe it as the token for OpenAPI calls. | [access-token], [env] |
| OAuth 2.0 (apps) | App registration requires CNB operations admin approval. Authorization code flow: `GET https://<CNB_HOST>/oauth2/auth?client_id&redirect_uri&response_type=code&state` → 302 with `code` (valid 10 min, single-use); `POST https://<CNB_HOST>/oauth2/token` with form `grant_type=authorization_code&code&redirect_uri` and client auth (default `client_secret_basic`; also `client_secret_post`, `private_key_jwt`, `none`). Response: `access_token` (8 h), `token_type` (documented as `bearer|mac`; example shows `bearer` — inconsistency **UNVERIFIED**), `expires_in`, `refresh_token` (180 days), `scope`. Refresh via `grant_type=refresh_token`; revoke `POST /oauth2/revoke` (RFC 7009). Local CLI login uses OAuth2 device authorization (RFC 8628). | [oauth], [cli] |
| Git HTTPS auth | HTTPS git operations use username `cnb` and the access token as password. SSH access is not documented in [git-access]; clone via HTTPS. | [git-access], [swagger] |
| Permission roles | Five repo roles: 访客/Guest, 助手/Assistant, 开发者/Developer, 管理员/Master, 负责人/Owner; public repos also allow anonymous reads and non-member `创建者` actions (PR/issue/comments). Group-level repo creation is Owner/Master only; repo deletion/transfer is Owner only; repo settings incl. archive are Owner/Master. Secret-repo issue/PR access is Owner/Master only. | [roles], [secret-repo] |

### 1.3 Errors

| Aspect | Findings | Source / gap |
| --- | --- | --- |
| HTTP status | Operations declare 4xx/5xx responses; writes commonly declare 403/404/500, reads 404/500. 401 is returned for a missing/invalid token (empirical probe above). Success codes vary: 200, 201 on creates, 204 on delete-all / assignability check. | [swagger], empirical probe |
| Error body schema | Swagger error model is `die.WebError` (`errcode` integer, `errmsg` string, `errparam` object). Probe 401 returned `{ "errcode": 16, "errmsg": "The task will not run because the user is not logged in." }`. | [swagger], empirical probe |
| Error guidance | Official Skills error table treats HTTP non-2xx as primary and `errcode` as the business code; both may coexist — prefer the `errcode` hint and include the trace identifier in diagnostics. Known samples: 401 = not logged in; 403/404 = no permission or resource not found; TAPD-specific 2000073–2000076. The schema does not define a trace field, so where trace comes from is **UNVERIFIED**. | [skills-repo] `skills/cnb-tapd-resource-fetcher/SKILL.md` |
| Conflict / state errors | Merge and other write operations do not document 409/422 semantics beyond generic errors; merge failures may be reported in a 200 body (`merged: false`, `message`) — inspect body, do not rely on non-2xx alone. Exact failure matrix is **UNVERIFIED**. | [swagger] |
| Identity ticket (repo delete) | `DELETE /{repo}` requires header `x-cnb-identity-ticket` (“WeChat identity verification ticket”); the first request without a ticket reportedly returns a new ticket. Exact handshake, response shape, and expiry are **UNVERIFIED**. | [swagger] |

### 1.4 Pagination, filtering, sorting, rate limits

| Aspect | Findings | Source / gap |
| --- | --- | --- |
| Paging model | Offset paging with query `page` and `page_size`. Most list endpoints document `page` default 1, `page_size` default 10. Issue list explicitly documents clamping: `page < 1` → 1; `page_size < 0` → 10, `> 100` → 100. Clamping for other lists is **UNVERIFIED** (presumably server-side bounds only). | [swagger] |
| Response envelope | List endpoints return a bare JSON array (e.g. `[]api.Issue`, `[]api.PullRequest`, `[]api.Label`) with **no total count, cursor, or next link declared** in the schema. Some write responses also return a bare list-shaped model. | [swagger] |
| Cursors | No cursor-based paging or `Link` header documented. Canonical `RepoListOptions.cursor` has no CNB equivalent. | [swagger] |
| Rate limits | No rate-limit documentation found: Swagger has no rate-limit headers or 429-specific documentation, and the full docs snapshot contains no rate/quota page. The only `限流` occurrence is a frequency-control mention in legal/terms context. Concrete limits, retry headers, 429 semantics, and secondary limits are **UNVERIFIED**. | [swagger], [llms-full] |
| Filters/sort style | Entity list endpoints expose explicit query filters (state, authors, assignees, labels, label operator, date ranges, keyword for issues/labels, order_by/desc). Exact per-entity parameters are in sections 2–6. | [swagger] |

### 1.5 Edition, version, and deprecation differences

- **Community vs enterprise deployment:** enterprise can be deployed in the customer's Tencent Cloud VPC; the API host follows the deployment (`api.<host>` convention, or `CNB_API_ENDPOINT`). Enterprise features (NPC, knowledge base, Wiki, AI review/summaries, TAPD integration) require extra configuration, but no separate API edition/schema is documented. Whether all OpenAPI operations are enabled per edition is **UNVERIFIED**. Source: [enterprise], [cli], [env], [skills-repo].
- **License expiry:** on enterprise, an expired license blocks **all write operations**. Plan for write failures beyond HTTP 403 role errors. Source: [enterprise].
- **Versioning/deprecation policy:** no API versioning scheme, changelog, or deprecation policy found in [llms-full]; Swagger reports `info.version "1.0"` for an unversioned path set. One operation, `/user/token/introspect`, is marked deprecated. Source: [swagger], [llms-full].
- **Migration tooling:** official tools import repositories from GitHub/GitLab/Gitee (code import and git mirror); collaboration-data migration documented only for CODING → TAPD/CNB, with no GitHub/GitLab issue/PR migration tool. This matters for fixture seeding and migration stories. Source: [migration].

---

## 2. Repositories

### 2.1 Capability comparison

| Canonical capability | CNB support | Evidence / gap |
| --- | --- | --- |
| `repos.readme` | **Unsupported** | No README endpoint in Swagger. Contents endpoints (`GET /{repo}/-/git/contents`, `GET /{repo}/-/git/contents/{file_path}`) return `api.Content` with `content` (base64), `encoding` (`base64` for blobs), `name`, `path`, `sha`, `size`, `type`, plus directory `entries`; no `htmlUrl`, README path resolution, or README metadata. Canonical `RepoReadme` requires `htmlUrl`; adapter should report unsupported rather than fabricate it. Source: [swagger]. |
| `repos.internalVisibility` | **Unsupported / host-only `secret`** | Repo visibility enum is `Public|Private|Secret`; no `internal`/org-only visibility. `Secret` is a separate kind of repository (密钥仓库: cannot clone locally, web-only edit, strong ACL, issue/PR read only Owner/Master), not a third visibility level equivalent to GitLab internal. Canonical `Visibility` admits only `public|private|internal`. Source: [swagger], [secret-repo], [roles]. |
| `repos.delete` | **Supported (with caveat)** | `DELETE /{repo}`, scope `repo-delete:rw`, returns 200. Requires `x-cnb-identity-ticket` header; first call without it reportedly returns a new ticket. Owner role required. No documented archive-first option for this host; canonical delete-degrade rule is GitLab-specific. Source: [swagger], [roles]. |
| `repos.create` | **Partial** | `POST /{slug}/-/repos` (org slug; body `dto.CreateRepoReq {name, description, visibility public|private|secret (default public)}`) returns **201 with no body**. No user-namespace create endpoint documented. Group Owner/Master required. No `isTemplate`, no `initializeWithReadme`, no README init, no default-branch input. Must GET repo after creation. Source: [swagger], [roles]. |
| `repos.list` | **Partial** | `GET /user/repos` (current user's repos at ≥ role, default `role=owner`; returns `[]dto.Repos4UserWithCount`), `GET /users/{username}/repos` (public/guest-visible repos), `GET /{slug}/-/repos` (group repos). Filters: `page`, `page_size`, `search`, `filter_type`, `role`, `flags`, `flags_match`, `status`, `order_by`, `desc`; group list adds `descendant`. Account scoping uses separate endpoints rather than one `account` query parameter; paging is offset, no cursor. Source: [swagger]. |
| `repos.get` | **Supported** | `GET /{repo}`, scope `repo-basic-info:r`, returns `dto.Repos4User`. Default branch and its protection flag require an extra call to `GET /{repo}/-/git/head` (scope `repo-code:r`), returning `openapi.HeadRef {name, protected}` described as the default branch (HEAD). Source: [swagger]. |
| `repos.update` | **Partial** | `PATCH /{repo}`, scope `repo-manage:rw`, body `dto.RepoPatch {description, license, site, topics: string[]}`; returns 200 with no body (re-fetch). No `name`, `visibility`, `defaultBranch`, `homepage` alias (use `site`), or `isTemplate` input. Canonical `UpdateRepoInput.visibility` and `defaultBranch` therefore have no update path. Source: [swagger]. |
| `repos.archive` / `repos.unarchive` | **Supported** | `POST /{slug}/-/settings/archive` and `POST /{slug}/-/settings/unarchive`, scopes `repo-manage:rw` + `repo-code:rw`, path parameter described as repo path, 200 OK. Archived repos report `status = 1` (`constant.RepoStatus`: 0 OK, 1 Archived, 2 Forking) and become read-only. Owner/Master role required. Source: [swagger], [roles]. |
| Fork creation | **Absent** | No POST fork endpoint in Swagger. `GET /{repo}/-/forks` (scope `repo-basic-info:r`; paging `start_from_root`, `page`, `page_size`) lists forks only. Source: [swagger]. |
| Repo transfer | **Host-only** | `POST /{repo}/-/transfer`, body `dto.TransferSlugReq {source, target}`, scopes `repo-manage:rw` + `repo-code:rw`, 200 OK; Owner only. Not among the current 55 canonical capabilities. Source: [swagger], [roles]. |

### 2.2 Canonical `Repo` field mapping

| Canonical field | CNB source | Mapping / gap |
| --- | --- | --- |
| `id` | `dto.Repos4User.id` (string) | Direct decimal string. Source: [swagger]. |
| `uid` | `path` or `name` + slug prefix | `path` is the full slug (`org/repo`); build `owner/name`. Source: [swagger]. |
| `host` | deployment host | `HostId` in v1 only allows `'github'|'gitlab'`; adding CNB requires a new host discriminant. Source: `02-canonical-model.md`. |
| `name` | `name` | Direct. |
| `fullName` | `path` | Direct. |
| `owner` | No owner object in `dto.Repos4User`; derive slug prefix, then resolve actor via `/users/{username}` | Embedded `api.UserInfo` (used elsewhere) has only `{avatar,email,freeze,is_npc,nickname,username}` — **no id, no url, no type**. `GET /users/{username}` → `dto.UsersResult` adds `id` and a `type` ref (enum not inspected), but no profile web URL field. `Actor.id` requires extra lookup; `Actor.url` may have to be constructed or null; `kind` mapping from `is_npc` / user type is **UNVERIFIED**. Source: [swagger]. |
| `description` | `description` | Direct; nullable. |
| `visibility` | `visibility_level` (`Public|Private|Secret`) | `Public`→`public`, `Private`→`private`. `Secret` has **no canonical representation** (cannot be honestly mapped to `private`; adapter must error or add a host-only extension). Source: [swagger], [secret-repo]. |
| `defaultBranch` | None on repo payload; `GET /{repo}/-/git/head` → `openapi.HeadRef.name` | Extra API call, scope `repo-code:r`. Source: [swagger]. |
| `defaultBranchProtected` | `GET /{repo}/-/git/head` → `openapi.HeadRef.protected` | Same extra call; boolean. Source: [swagger]. |
| `isFork` | No boolean; `forked_from_repo` is marked “预留/reserved” (`dto.Slugs`), not a fork relation | Cannot determine reliably from repo DTO; `false` would be invented unless another source exists. **UNVERIFIED** whether any fork relation field is populated. Source: [swagger]. |
| `isArchived` | `status === 1` | Enum 0 OK / 1 Archived / 2 Forking. For `status = 2` (forking in progress), archived is false but repo is transient — host-only state in raw. Source: [swagger]. |
| `isDisabled` | No field | Map `false` (or null if spec allows); disabled state only appears in event payloads (`ForkEvent` sample), not repo DTO. Source: [swagger]. |
| `isTemplate` | No field | Map `false`; templates are not first-class in repo DTO. Source: [swagger]. |
| `url` | `web_url` | Direct. |
| `homepage` | `site` | Direct semantic match; field name differs. |
| `cloneUrl` | `web_url` (HTTPS clone URL) | Git docs: HTTPS git address uses repo web host; auth username `cnb`, token as password. Source: [git-access]. |
| `sshUrl` | No SSH address documented | Map `null`; SSH support not documented in [git-access]. **UNVERIFIED**. |
| `language` | `language` (marked 预留/reserved) and `languages` map (`RepoLanguage {color, language}`), `second_languages` | Primary-language field is reserved; deriving one from the map would be adapter inference. Null/raw or documented inference decision needed. Source: [swagger]. |
| `topics` | `topics` on response is a **string**; write `dto.RepoPatch.topics` is `[]string` | Response delimiter/format not documented (likely comma-separated) — **UNVERIFIED**. Must not assume JSON array on read. Source: [swagger]. |
| `stars` | `star_count` | Direct. |
| `forks` | `fork_count` | Direct. |
| `watchers` | `mark_count` (“mark count”) | Whether `mark_count` means watchers/subscriptions is **UNVERIFIED**; likely map null unless confirmed. Source: [swagger]. |
| `openIssues` | `open_issue_count` | Whether this includes open PRs is **UNVERIFIED**. |
| `license` | `license` (string) | CNB exposes only a free-form string; canonical `license` is `{key,name,spdxId}|null` with no SPDX mapping documented. Shape mismatch. Source: [swagger]. |
| `createdAt` / `updatedAt` | `created_at` / `updated_at` | Convert to ISO 8601 UTC. `updated_at` is repo metadata update; `last_updated_at` + `last_update_username` is “latest code update” candidate for `pushedAt`. |
| `pushedAt` | `last_updated_at` (with `last_update_username`/`nickname`) | Exact semantics (code push vs last commit update) not confirmed — **UNVERIFIED**; if not mapped, use `null` rather than `updated_at`. Source: [swagger]. |
| `raw` | Full `dto.Repos4User` | Keep host-only fields in opt-in raw: `access` (`constant.AccessRole`: Unknown/Guest/Reporter/Developer/Master/Owner, incl. Anonymous), `flags` (comma-separated `Unknown|KnowledgeBase|NPC|Skills|Wiki`), `languages`, `second_languages`, `visibility_change_lock`, `skill_scan_status`, `tags`, `npc_*` counts, `display_module`, `mark_count`, `freeze`, `pinned/stared` visitor fields, `last_update_username`, totals from `Repos4UserWithCount` (`issue_count`, `pr_count`). Source: [swagger]. |

### 2.3 Create/update/list behavior and host-only notes

- **Create is async-shaped and body-less:** `POST /{slug}/-/repos` returns 201 with no schema; follow with `GET /{repo}`. It accepts only name/description/visibility; canonical fields `owner`, `isTemplate`, `initializeWithReadme` have no CNB inputs. Whether the group slug can be a user namespace or only an org/group is **UNVERIFIED**. Source: [swagger], [roles].
- **Update cannot change visibility, default branch, or name:** `PATCH /{repo}` only accepts description/license/site/topics and returns no body. Source: [swagger].
- **Visibility change lock:** `visibility_change_lock` exists as a read field on `dto.Repos4User`, but no write endpoint was found; its meaning is **UNVERIFIED**. Source: [swagger].
- **Custom properties for issues:** `GET /{repo}/-/property` (scope `repo-issue:r`) returns visible property definitions `[]api.RepoProperty {key, name, type string|date|number, visible}`; `GET /{repo}/-/property/invisible` is paginated. No endpoint to define/update/delete custom properties was found. Source: [swagger].

### 2.4 Repository-level feature availability

- Repo DTO has no `has_issues`/`has_wiki` feature booleans. `flags` is a comma-separated enum combination (`Unknown`, `KnowledgeBase`, `NPC`, `Skills`, `Wiki`) describing repo characteristics, not canonical feature toggles. Source: [swagger].
- Product docs describe issues, PR review, labels, branch protection; there is no milestone or wiki API surface in Swagger. Canonical `RepositoryCapabilities` requires booleans for `issues`, `pullRequests`, `labels`, `milestones`, `discussions`, `wiki`. For CNB: issues/pullRequests/labels are expected available (secret-repo and role restrictions still apply); milestones/discussions unsupported; wiki cannot be resolved from the repo payload (`Wiki` is a flag, and no wiki endpoints are present) — **UNVERIFIED** whether API-side wiki exists. Source: [repo-intro], [swagger], [secret-repo].

---

## 3. Pull requests

### 3.1 Capability comparison

| Canonical capability | CNB support | Evidence / gap |
| --- | --- | --- |
| `pullRequests.list` | **Supported** | `GET /{repo}/-/pulls` (scope `repo-pr:r`) → `[]api.PullRequest`; filters in §3.4. Response omits `reviewers` (present only on detail and batch item `api.PullRequestInfo`). Source: [swagger]. |
| `pullRequests.get` | **Supported** | `GET /{repo}/-/pulls/{number}` → `api.Pull` (detail). Batch read `GET /{repo}/-/pull-in-batch?n=` → `[]api.PullRequestInfo`. Source: [swagger]. |
| `pullRequests.create` | **Partial** | `POST /{repo}/-/pulls` body `api.PullCreationForm {base, body, head, head_repo (owner/repo), title}` → 201 `api.Pull`. No draft/reviewer/label/assignee/milestone fields. Operation prose mentions optional labels/assignees but schema does not carry them (schema/doc mismatch); separate follow-up calls are required (non-atomic). Source: [swagger]. |
| `pullRequests.update` | **Partial** | `PATCH /{repo}/-/pulls/{number}` body `api.PatchPullRequest {body, state open|closed, title}` → 200 `api.Pull`. No title/body-ignoring partial semantics documented; no base/target change, no draft change. To change target branch, use separate? **No target-branch endpoint found** (no base/target update in Swagger) → unsupported. Source: [swagger]. |
| `pullRequests.merge` | **Supported** | `PUT /{repo}/-/pulls/{number}/merge` (scope `repo-pr:rw`) body `api.MergePullRequest {commit_message, commit_title, force (owner/admin only), merge_style merge|squash|rebase|fast_forward}` → 200 `api.MergePullResponse {merged, message, sha}`. `fast_forward` is host-only extra. No delete-source-branch flag, no expected-head-sha guard. Source: [swagger]. |
| `pullRequests.mergeSquash` | **Supported** | Via `merge_style: "squash"`; subject to repo setting `allow_squash_merge`. Commit message style settings: `default|pull_request_title|pull_request_title_with_body`. Source: [swagger]. |
| `pullRequests.mergeRebase` | **Supported** | Via `merge_style: "rebase"`; subject to repo setting `allow_rebase_merge`. Note canonical currently has GitLab rebase unsupported, but CNB exposes it. Source: [swagger]. |
| `pullRequests.close` / `reopen` | **Supported** | `PATCH /{repo}/-/pulls/{number}` with `state: "closed"` / `"open"`; response `api.Pull`. Source: [swagger]. |
| `pullRequests.requestReviewers` | **Partial** | `POST /{repo}/-/pulls/{number}/reviewers` (add) and `DELETE .../reviewers` (remove), body `{reviewers: string[]}` max 16 → 201/200 `api.Pull`. No replace, no dedicated GET reviewer endpoint; detail’s `reviewers[]` carries `UserInfo` + `review_state pending|commented|approved|changes_requested|dismissed`. Repo setting `master_auto_as_reviewer` may add admins implicitly. Source: [swagger]. |
| `pullRequests.draft` | **Unsupported (write); read-only flag** | Create/update schemas have no draft field. Detail `is_wip` (“草稿阶段”) is read-only. Product docs define WIP via PR title prefix `[WIP]` (`skip_on_wip`, env `CNB_PULL_REQUEST_IS_WIP`), so a title convention exists but API write semantics for setting draft are **UNVERIFIED/unsupported**. Source: [swagger], [llms-full]. |
| `pullRequests.setTargetBranch` | **Unsupported** | No endpoint or field to change base branch after creation. Source: [swagger]. |
| `pullRequests.mergeQueue` | **Unsupported** | No merge-queue endpoints/fields in Swagger or docs snapshot. Source: [swagger], [llms-full]. |
| Review submission / list, review comments, replies | **Host-only (not a canonical Provider surface)** | Reviews: `GET/POST /{repo}/-/pulls/{n}/reviews`, `PATCH /reviews/{review_id}`; review comments `GET/PATCH .../reviews/{review_id}/comments[...]`; replies `POST .../reviews/{review_id}/replies` (`api.PostPullRequestReviewReplyForm {body, reply_to_comment_id, work_mode}`) → 201 `api.PullReviewComment`. `api.PullReview` states: `approved|changes_requested|commented|dismissed|pending`. Scopes are `repo-notes` for most, with two PATCH operations anomalously declared `repo-pr:r`. Canonical `Comments.review` is explicitly not exposed by the Provider; keep these raw-only. Source: [swagger]. |
| Flattened PR comments | **Partial** | `GET/POST /{repo}/-/pulls/{n}/comments`, `GET/PATCH .../comments/{comment_id}`; no DELETE, no reply endpoint. See §5. Source: [swagger]. |
| Labels, assignees | **Supported as sub-resources** | Assignees: `GET/POST/DELETE .../pulls/{number}/assignees`, assignability check `GET .../assignees/{assignee}` → 204; max 8. Labels: `GET .../labels`, `PUT` replace, `POST` add, `DELETE` all, `DELETE .../labels/{name}`; no documented max count. See §§4/6. Source: [swagger]. |
| `pullRequests` reviewers/labels/assignees on create | **Not atomic** | Create form lacks them (above); follow-up calls needed. Source: [swagger]. |

### 3.2 Endpoints and write behavior (pull requests)

- **List:** `GET /{repo}/-/pulls` (scope `repo-pr:r`): `page`, `page_size` (default 10), `state=open|closed|all` (default `open`), `authors`, `reviewers` (`-` = none), `reviewers_operator=contains_any|contains_all`, `assignees` (`-`), `assignees_operator`, `labels` (CSV, `-` = none), `labels_operator`, `base_ref`, `updated_time_begin/end`, `created_time_begin/end`, `order_by=created_at|-created_at|-updated_at` (default `-created_at`). Response `[]api.PullRequest`. No text `keyword` search. Source: [swagger].
- **Detail:** `GET /{repo}/-/pulls/{number}` → `api.Pull`; number is integer in path, string in response models. Source: [swagger].
- **Create:** `POST /{repo}/-/pulls` body `api.PullCreationForm {base, body, head, head_repo, title}`; `base`, `head`, `title` required. `head_repo` is `owner/repo` for cross-repo PRs. Returns 201 `api.Pull`. No labels/assignees/reviewers/draft inputs in the schema. Source: [swagger].
- **Update/close/reopen:** `PATCH /{repo}/-/pulls/{number}` body `api.PatchPullRequest {body, state: open|closed, title}` → 200 `api.Pull`. Source: [swagger].
- **Merge:** `PUT /{repo}/-/pulls/{number}/merge` body `api.MergePullRequest {commit_message, commit_title, force, merge_style: merge|squash|rebase|fast_forward}` → 200 `api.MergePullResponse {merged, message, sha}`. `force` limited to repo Owner/Master. No `delete_source_branch` parameter, no expected-head SHA. Merge capability flags live in repo settings: `GET/PUT /{repo}/-/settings/pull-request` with `api.PullRequestSettings {allow_merge_commit_merge, allow_rebase_merge, allow_squash_merge, master_auto_as_reviewer, merge_commit_message_style, squash_commit_message_style}`. The PUT prose mentions linear-history/auto-delete-source-branch support, but its request schema has **no such fields** — contradiction **UNVERIFIED**. Source: [swagger].
- **Changing target branch:** no operation found; treat `pullRequests.setTargetBranch` as unsupported. Source: [swagger].
- **Draft:** no write field; `is_wip` read-only; product docs describe `[WIP]` title convention for skipping reviewers/merges, not an API draft switch. Source: [swagger], [llms-full].
- **Reviews:** `GET /{repo}/-/pulls/{number}/reviews` (paginated, `repo-notes:r`) → `[]api.PullReview`; `POST .../reviews` (`repo-notes:rw`) body `api.PullReviewCreationForm {body, comments[], event: approve|comment|request_changes|pending, work_mode}` → 201 no schema; `PATCH .../reviews/{review_id}` body `api.PatchPullReviewForm` (declared `repo-pr:r` — inconsistency) → 200 `api.PullReview`. Review comments and replies as listed in §3.1. Source: [swagger].
- **Read-only extras:** `GET .../pulls/{n}/commit-statuses` → `api.CommitStatuses`; `/commits` (paginated `[]api.Commit`); `/files` → `[]api.PullFile`. Source: [swagger].

### 3.3 Canonical `PullRequest` field mapping

| Canonical field | CNB source | Mapping / gap |
| --- | --- | --- |
| `id` | **Not present** in `api.Pull` / `api.PullRequest` / `api.PullRequestInfo` (only `number` string and `repo` ref) | **Schema gap.** No host-native numeric PR id is exposed. Options: synthetic id (violates host-native requirement/I2), use `number`, or treat as blocking gap. Hidden fields in actual responses are possible but **UNVERIFIED**. Source: [swagger]. |
| `uid` | slug + `number` | `"<owner>/<name>#<number>"`. PR and issue numbers appear to be separate sequences (URLs `/-/pulls/<n>` vs `/-/issues/<n>`), but whether numbers collide or share a namespace is **UNVERIFIED**. Source: [skills-repo], [swagger]. |
| `host` / `repo` | deployment host; `api.Repo {id,name,path,web_url}` on list/batch | Detail `api.Pull` has base/head `PullRef.repo` but no top-level repo ref; adapter already knows request repo. |
| `number` | `number` (string in response, integer in path) | Parse to number. Source: [swagger]. |
| `title`, `body` | `title`, `body` | Direct; list item includes body too. |
| `state` | `state: open|closed|merged`; list filter uses `state=open|closed|all` | Direct map to canonical `open|closed|merged`. Filter semantics for `closed` (includes merged?) and `all` are **UNVERIFIED**. Source: [swagger]. |
| `isDraft` | `is_wip` boolean (detail/list/batch; check list models) | Read-only. Write unavailable; mapping WIP via `[WIP]` title prefix is a host convention, not confirmed as `is_wip` sync. Mark write unsupported. |
| `author` | `author: api.UserInfo` | No id/url/type in `UserInfo`; actor mapping issue (same as §2.2). |
| `assignees` | list/batch `assignees: UserInfo[]`; detail `api.Pull` may omit assignees (schema asymmetry); separate assignee endpoints | Need verify actual detail payload; `api.Pull` schema lists no assignees. Source: [swagger]. |
| `reviewers` | detail `reviewers: PullReviewer[] {review_state, user}`; batch `reviewers`; list item **no reviewers field** | Fetch detail (or batch) to populate; `review_state` is host-only. |
| `labels` | list `Label[]`; detail `LabelInfo[]` (`Label` + creator/applied_by) | Map name/color/description; `default` always false (CNB has no default flag). |
| `milestone` | No milestone anywhere in Swagger | Always `null`; canonical create/update `milestone` unsupported. |
| `sourceRef` / `targetRef` | `head.ref` / `base.ref` (example `refs/heads/main`) | CNB refs may include `refs/heads/` prefix; canonical expects branch name. Strip prefix **if** that is the actual format (example suggests full ref) — normalization rule needed; **actual format UNVERIFIED** beyond example. |
| `sourceSha` / `targetSha` | `head.sha` / `base.sha` | Direct. |
| `sourceRepo` | `head.repo` (`api.Repo {id,name,path,web_url}`) | Build `RepoRef`; CNB `api.Repo.id` string. |
| `createdAt` / `updatedAt` | list/batch `created_at`, `updated_at` | **Detail `api.Pull` schema does not list `created_at`/`updated_at`**; list models do. Verify runtime; potential schema omission. Source: [swagger]. |
| `closedAt` | list/batch `closed_at`; detail `closed_at` (described as close **or merge** time) | Detail `closed_at` conflates close and merge timestamps. Canonical separates `closedAt` and `mergedAt`. If merged, decide whether to also populate `closedAt`; spec says “closed, or null while open” so populating close time on merge may be acceptable, but mergedAt must come from elsewhere (`closed_at` when `is_merged`? **UNVERIFIED**). |
| `mergedAt` | No `merged_at` field in `api.Pull`/`PullRequest`/`PullRequestInfo`; detail `closed_at` description says “关闭或合并时间”, `is_merged` boolean exists | **Schema gap.** Only candidate is `closed_at` conditioned on `is_merged` / state `merged`. Exact semantics **UNVERIFIED**. Source: [swagger]. |
| `mergedBy` | `merged_by: UserInfo` | Map actor; no id/url. |
| `mergeCommitSha` | `api.MergePullResponse.sha` on merge call; detail/list have no merge SHA field (may follow-up unavailable) | **Schema gap on read.** Adapter can capture `sha` from the merge response for immediate return, but cannot confirm later without another source. |
| `url` | Not in `api.Pull`/`PullRequest` (only `repo.web_url` / composition) | Construct `<web_url>/-/pulls/<number>` per official Skills URL convention, or leave unavailable? Canonical `url` is required — construction rule needed. Source: [skills-repo]. |
| `commentsCount` | list/batch `comment_count`; detail `api.Pull` schema has no comment_count | Populate from list/batch item; detail-only call may need list lookup. **Runtime detail shape UNVERIFIED**. |
| `locked` | No lock field/endpoint | Always `false`; canonical create/update lock not supported. Source: [swagger]. |
| `raw` | Full payload including `mergeable_state` (`checking|mergeable|merging|merged|conflict|no-merge-base`), `blocked_on` (`no_merge_base|internal_error|code_conflict|status_check|waiting_review`), `is_force_merged`, `ban`, `statuses`, `review_count`, `last_acted_at` | Host-only; preserve in raw. Mergeability is exposed via `mergeable_state`/`blocked_on` and could inform a future capability, but current capabilities have no mergeability operation. |

### 3.4 Other PR observations

- **List/detail/batch schema asymmetry:** `api.PullRequest` (list) has `created_at`, `updated_at`, `comment_count`, `assignees`, `labels`, `repo` but no `reviewers`; `api.PullRequestInfo` (batch) has `reviewers` and `created_at` but omits `body`/`updated_at`? (schema lists differ); `api.Pull` (detail) has `reviewers`, `blocked_on`, `mergeable_state`, `is_wip` but omits top-level `id`, `created_at`, `updated_at`, `comment_count`, `assignees`, `merged_at`, `merge_commit_sha`. Treat as published schema, verify actual responses. Source: [swagger].
- **Mergeability:** `mergeable_state` and `blocked_on` are read fields; no dedicated mergeability capability exists among the 55 IDs. Merge failures documented only via generic 403/404/500 plus response `merged`/`message`. Source: [swagger].
- **PR/issue numbering:** URLs use independent paths (`/-/pulls/<n>` vs `/-/issues/<n>`); whether the numeric sequences share a counter is **UNVERIFIED**. Source: [skills-repo], [swagger].

---

## 4. Issues

### 4.1 Capability comparison

| Canonical capability | CNB support | Evidence / gap |
| --- | --- | --- |
| `issues.list` | **Supported** | `GET /{repo}/-/issues` (scope `repo-issue:r`) → `[]api.Issue`; filters §4.4. Response list items omit `body` (only `IssueDetail` has body). Source: [swagger]. |
| `issues.get` | **Supported** | `GET /{repo}/-/issues/{number}` → `api.IssueDetail`. Source: [swagger]. |
| `issues.create` | **Partial** | `POST /{repo}/-/issues` body `api.PostIssueForm {title, body, assignees[] max 8 (Reporter+), labels[] max 10 (Reporter+), invisible, priority, start_date, end_date (YYYY-MM-DD; Reporter+; secret repo Master+), work_mode bool}` → 201 `api.IssueDetail`. No milestone, no issue type, no parent/sub-issue, no due-date field named `due_on` (use `end_date`), no `closed_by`. Source: [swagger]. |
| `issues.update` | **Partial** | `PATCH /{repo}/-/issues/{number}` body `api.PatchIssueForm {title, body, start_date, end_date, invisible, priority, state open|closed, state_reason completed|not_planned|reopened}` → 200 `api.IssueDetail`. No assignees/labels/milestone/type in this form; use separate sub-resource endpoints. Source: [swagger]. |
| `issues.close` / `reopen` | **Supported** | `PATCH` with `state: open|closed`; response `IssueDetail`. Source: [swagger]. |
| `issues.closeReason` | **Supported** | `state_reason: completed|not_planned|reopened` on PATCH; read `api.Issue.state_reason` enum `open|completed|not_planned|reopened`. Map read `open` → undefined when open. Source: [swagger]. |
| `issues.lock` | **Unsupported** | No lock field, endpoint, or docs describing issue locking. Source: [swagger], [llms-full]. |
| `issues.transfer` | **Unsupported** | No issue transfer/move endpoint in Swagger. Source: [swagger]. |
| `issues.dueDate` | **Partial (write supported, read gap)** | Write via `start_date`/`end_date` (`YYYY-MM-DD`, Reporter+; secret repo Master+); read response has `started_at`/`ended_at` dates. However canonical `Issue` interface currently has **no `dueOn` field** (it appears only on `MilestoneRef` and in create/update inputs per 02), so the read side cannot be represented without a spec change. Source: [swagger]; `docs/spec/sections/02-canonical-model.md`. |
| `issues.internal` | **Partial (write/read, canonical `Issue` lacks field)** | `invisible: bool` (“私密 issue”) exists on `PostIssueForm`, `PatchIssueForm`, and `api.Issue`. Canonical `CreateIssueInput`/`UpdateIssueInput` have `isInternal?` and `04-provider-interface.md` references `Issue.isInternal`, **but the canonical `Issue` interface defines no `isInternal` field**. Also `04` lists `isInternal` under unrepresentable fields. Adapter can map `invisible` ↔ `isInternal` on writes; read side needs spec resolution. `work_mode` is separate (NPC autonomous work mode, host-only). Source: [swagger], [llms-full] `/zh/build/npc.md`, spec files. |
| `issues.types` | **Unsupported** | No issue type field/endpoint in Swagger; product intro mentions Bug/requirement/discussion wording only as usage, not typed issue API. Source: [swagger], [repo-intro]. |
| `issues.priority` | **Host-only extra** | `priority` enum `-2P|-1P|P0|P1|P2|P3` on Post/Patch and Issue read; also list filter. No canonical `Issue` field or capability; keep in raw unless spec adds support. Source: [swagger]. |
| `issues.weight` | **Unsupported** | No weight field/endpoint. Source: [swagger]. |
| Issue assignees | **Supported as sub-resource** | `GET/POST/DELETE/PATCH /{repo}/-/issues/{number}/assignees`; PATCH replaces; max 8 usernames; `GET .../assignees/{assignee}` → 204 if assignable. Source: [swagger]. |
| Issue labels | **Supported as sub-resource** | `GET` paginated; `PUT` replace (max 10 labels); `POST` add; `DELETE` all → 204; `DELETE .../labels/{name}` → 200. See §6. Source: [swagger]. |
| Issue custom properties | **Host-only** | `GET /{repo}/-/property` visible defs; `GET/PATCH /{repo}/-/issues/{number}/property` (query `key`; PATCH body `openapi.IssuePropertiesForm` exact key match; partial success `api.IssuePropertyUpdateResult {success_count, failed_count, failed_keys}`); `GET /{repo}/-/property/invisible` paginated hidden defs. No definition write endpoint found. Not a canonical capability. Source: [swagger]. |
| Issue milestones | **Unsupported** | No milestone endpoints/fields anywhere in Swagger. `Issue.milestone` must be `null`; create/update milestone unsupported. Source: [swagger]. |
| Issue activities / body revisions | **Host-only reads** | `GET .../issues/{number}/activities` (paginated `[]api.IssueActivity`), `.../activities/latest/{id}`, `.../revisions`, `.../revisions/{revision_id}` → `api.BodyRevision`/`BodyRevisionDetail`. Not canonical. Source: [swagger]. |

### 4.2 Write and read details (issues)

- **Batch/cross-repo:** `GET /{repo}/-/issues/batch?numbers=1,2,3` (max 100 numbers) → `[]api.Issue`; `GET /user/issues` (scope `repo-issue:r`; `filter=created|assigned` default assigned, `state` default open, priority, labels/labels_operator, date ranges, `order_by` default `-created_at`) → `[]api.UserIssue`. No host-wide issue search endpoint. Source: [swagger].
- **Separate assignee/label writes:** `PostIssueForm`/`PatchIssueForm` lack assignee/label changes for PATCH; follow-up calls required. Create accepts both with max 8 assignees / 10 labels. Source: [swagger].
- **Reporter+ restrictions:** `start_date`/`end_date` require Reporter+; secret repos require Master+; inspect error mapping for role failures. Source: [swagger].
- **Issue templates (product only):** `.cnb/ISSUE_TEMPLATE` on default branch, YAML/Markdown, max 256 KB, up to 10 templates, `config.yml` (`blank_issues_enabled`, `contact_links`); template fields include name/description/title/labels/assignees/body. No API to list/read/apply templates was found in Swagger. Source: [issue-template], [swagger].

### 4.3 Canonical `Issue` field mapping

| Canonical field | CNB source | Mapping / gap |
| --- | --- | --- |
| `id` | **Not present** in `api.Issue` / `api.IssueDetail` (only `number` string) | **Schema gap** (same as PR). No host-native numeric issue id exposed; canonical requires `id` decimal string. Hidden runtime field **UNVERIFIED**. Source: [swagger]. |
| `uid` | slug + `number` | `"<owner>/<name>#<number>"`. |
| `host`, `repo` | deployment; request repo / `api.Repo` embedded in some forms | Detail/list may not carry full `repo`; adapter context fills `RepoRef`. |
| `number` | `number` string in response, integer in path | Parse to number. |
| `title`, `body` | `title`; `body` only on `IssueDetail` | List items lack body; a list call cannot populate canonical `body` without N detail calls. Note as performance/behavior gap. |
| `state` | `state: open|closed` | Direct. |
| `stateReason` | `state_reason: open|completed|not_planned|reopened` | Map `completed`/`not_planned`/`reopened` directly; `open` on an open issue → `undefined`. |
| `author` | `author: api.UserInfo` | No id/url/type; same actor gap as §2.2. |
| `assignees` | `assignees: UserInfo[]` (max 8) | Actors lack id/url. |
| `labels` | `Label[]` on `Issue`; `LabelInfo[]` (`Label` + creator/applied_by) on detail | Map `id/name/color/description`; `default` always `false`. |
| `milestone` | No field | Always `null`. |
| `createdAt` / `updatedAt` | `created_at` / `updated_at`; also `last_acted_at` | ISO conversion. `last_acted_at` host-only raw. |
| `closedAt` | `closed_at` | Direct; null while open. |
| `closedBy` | No `closed_by` field on Issue/IssueDetail | Always `null`/undefined on read; not recorded in Swagger. **UNVERIFIED** whether detail returns it. |
| `url` | Not in `api.Issue`/`IssueDetail` (no html_url field; embedded `api.Repo.web_url` may exist on some shapes) | Construct `<repo.web_url>/-/issues/<number>` per Skills URL convention. Source: [skills-repo], [swagger]. |
| `commentsCount` | `comment_count` int on `api.Issue`; verify IssueDetail | Populate from count when present, else null. Source: [swagger]. |
| `locked` | No field | Always `false`; no lock API. |
| `dueOn` | Write `start_date`/`end_date`; read `started_at`/`ended_at` (dates `YYYY-MM-DD`) | **Canonical model gap:** `Issue` has no `dueOn` read field although inputs/§7.2 mention `dueOn`; mapping `end_date` ↔ `dueOn` on writes works, reads cannot represent it. |
| `isInternal` | `invisible` boolean (“private issue”); `work_mode` is NPC work mode | **Canonical model gap:** `Issue` interface lacks `isInternal` while create/update inputs and `04` matrix reference it. Map `invisible` on writes; `work_mode` stays host-only raw. |
| `raw` | Full payload: `priority`, `started_at`, `ended_at`, `invisible`, `ban`, `properties[]`, `statuses` map, `last_acted_at` | Preserve all host-only fields in opt-in raw. |

### 4.4 Issue list filters and host-only behavior

`GET /{repo}/-/issues` (scope `repo-issue:r`): `page` (default 1), `page_size` (default 10; clamp `<0`→10, `>100`→100), `state=open|closed` (no documented default — **UNVERIFIED** whether default is open/all), `keyword` (fuzzy title+body), `priority` (`-2P,-1P,P0,P1,P2,P3`), `labels` (CSV; `-` = no labels), `labels_operator=contains_any|contains_all` (default `contains_any`), `authors`, `assignees` (`-` = unassigned), `closers` (requires `state=closed`), `updated_time_begin/end`, `close_time_begin/end`, `created_time_begin/end` (`YYYY-MM-DD`), `order_by=created_at|-created_at|-updated_at|-last_acted_at`. Response `[]api.Issue` (no body). Source: [swagger].

No milestone filter, no issue-type filter, no priority capability in canonical model, and no global issue search. Source: [swagger].

---

## 5. Comments

### 5.1 Capability comparison

| Canonical capability | CNB support | Evidence / gap |
| --- | --- | --- |
| `comments.list` | **Supported** | Issue comments: `GET /{repo}/-/issues/{number}/comments` (scope `repo-notes:r`; `sort=created|-created|updated|-updated` default `created`, `page`, `page_size` default 10) → `[]api.IssueComment`. PR flattened comments: `GET /{repo}/-/pulls/{number}/comments` (paginated) → `[]api.PullRequestComment`. Review comments live on a separate `comments.review` surface (not exposed by Provider). Single comment: `GET .../comments/{comment_id}` on both. Source: [swagger]. |
| `comments.get` | **Supported** | `GET /{repo}/-/issues/{number}/comments/{comment_id}` and `GET /{repo}/-/pulls/{number}/comments/{comment_id}`. Source: [swagger]. |
| `comments.create` | **Supported** | `POST .../comments` body `api.PostIssueCommentForm {body, work_mode}` (issue) or `api.PullCommentCreationForm {body, work_mode}` (PR) → 201. `work_mode` is NPC work mode (host-only), not visibility/internal. Source: [swagger]. |
| `comments.update` | **Supported** | `PATCH .../comments/{comment_id}` body `api.PatchIssueCommentForm {body}` / `api.PatchPullCommentForm {body}`. Source: [swagger]. |
| `comments.delete` | **Unsupported** | No DELETE operation for issue comments, PR comments, or review comments in Swagger. Source: [swagger]. |
| `comments.replies` | **Unsupported for flattened comments** | Issue comments and flattened PR comments have no reply endpoint or `reply_to` field. Replies exist only for diff review comments: `POST .../reviews/{review_id}/replies` body `{body, reply_to_comment_id, work_mode}` → 201 `api.PullReviewComment`, which is the separate review surface. Source: [swagger]. |
| `comments.internal` | **Unsupported** | No internal/confidential comment flag; `work_mode` is unrelated. Source: [swagger], [llms-full]. |
| `comments.review` | **Host-only reviews surface** | Reviews + diff comments + replies exist (`api.PullReview` / `api.PullReviewComment`), but canonical `Comments.review` is explicitly not exposed by the Provider; keep raw-only. `api.PullReviewComment` fields: `id` string, `author`, `body`, `commit_hash`, `created_at`, `updated_at`, `diff_hunk[]`, `path`, `start_line`, `end_line`, `start_side`/`end_side` (`left|right`), `subject_type` (`line|file`), `reply_to_comment_id`, `review_id`, `review_state`, `reactions[]`, `statuses`. Source: [swagger], `02-canonical-model.md`. |

### 5.2 Comment models and behavior

- `api.IssueComment` and flattened `api.PullRequestComment`: `{id string, author UserInfo, body, created_at, updated_at, reactions[], statuses map}`. No `url`, no system/internal marker, no parent/reply field, no `is_editable`/resolved fields in schema. Source: [swagger].
- Comments use scope `repo-notes:r` / `repo-notes:rw`, distinct from issue/PR scopes. To edit/delete comments, a token needs `repo-notes:rw`. Source: [swagger].
- Asset upload helpers exist (`GET /{repo}/-/files/issues/{file_path}`, `/imgs/issues/{img_path}`, corresponding pulls paths; `POST` asset-group/upload-url endpoints). Review `api.PullReviewCreationForm.comments[]` carries line-anchored comment inputs (`path`, `subject_type=line|file`, `start_line`, `end_line`, `start_side/end_side=right|left`, `body`), as also used in the official code-review Skill command. Source: [swagger], [skills-repo] `skills/cnb-code-review/SKILL.md`.

### 5.3 Canonical `Comment` field mapping

| Canonical field | CNB source | Mapping / gap |
| --- | --- | --- |
| `id` | `id` (string) | Direct. |
| `uid` | compose `<owner>/<name>#<parentNumber>/comments/<id>` | Parent kind comes from route (`issues`/`pulls`). |
| `host`, `repo` | adapter context | No repo field on comment model. |
| `parent` | route context (`kind: issue|pull_request`, `number`) | Map from the endpoint used; no explicit parent field on comment model. |
| `author` | `author: UserInfo` | No id/url/type; actor gap. |
| `body` | `body` | Direct. |
| `createdAt`, `updatedAt` | `created_at`, `updated_at` | ISO conversion. |
| `url` | Not in schema | Construct from parent web URL + comment anchor if anchor scheme exists; anchor format is **UNVERIFIED**, so `null` or a documented constructed URL decision is needed. |
| `isSystem` | Not in schema | `false` (or `UNVERIFIED`); system events are represented in issue activities, not comments. |
| `isInternal` | Not in schema | `false`; no internal comments. |
| `inReplyToId` | Not in schema for flattened comments; review reply model has `reply_to_comment_id` only on the review surface | `null` for exposed comments. |
| `raw` | Full comment payload including `reactions[]`, `statuses` | Opt-in raw. |

---

## 6. Labels

### 6.1 Capability comparison

| Canonical capability | CNB support | Evidence / gap |
| --- | --- | --- |
| `labels.list` | **Supported** | `GET /{repo}/-/labels` (scope `repo-notes:r`; `page`, `page_size` default 10, `keyword` fuzzy) → `[]api.Label`. No GET single label endpoint. Source: [swagger]. |
| `labels.get` | **Partial** | `GET /{repo}/-/labels/{name}` does **not exist**; only PATCH and DELETE. Adapter must list+match/filter by name (keyword search is fuzzy, not exact) or keep a cache. Source: [swagger]. |
| `labels.create` | **Supported** | `POST /{repo}/-/labels` (scope `repo-notes:rw`) body `api.PostLabelForm {name, color, description}` → 201 `api.Label`. Color examples `ff0000`, `00ff00`, `0000ff`, `ffffff` (bare hex, no `#`); no explicit pattern/validation documented; no default flag. Source: [swagger]. |
| `labels.update` | **Supported** | `PATCH /{repo}/-/labels/{name}` (scope `repo-notes:rw`) body `api.PatchLabelForm {new_name, color, description}`; supports rename via `new_name`. → 200 `api.Label`. Source: [swagger]. |
| `labels.delete` | **Supported** | `DELETE /{repo}/-/labels/{name}` → 204; docs say deletion removes label associations from issues/PRs. Source: [swagger]. |
| `labels.description` | **Supported** | `description` on Post/Patch/Label. |
| `labels.default` | **Unsupported** | No default-label flag on `api.Label`/forms, no endpoint. Always `false`; canonical `Label.default` write unsupported. Source: [swagger]. |
| `labels.setOnItem` | **Supported as sub-resource** | Issues: `GET/PUT/POST/DELETE /{repo}/-/issues/{number}/labels` + `DELETE .../labels/{name}`. Pulls: same on `pulls/{number}`. Read via paginated GET. Replace via PUT, add via POST, remove-all via DELETE collection, remove-one via DELETE by name. Issue label count max 10 (`PutIssueLabelsForm`); PR max **UNVERIFIED** (not documented). Scopes: `repo-issue:r/rw` or `repo-pr:r/rw`. Source: [swagger]. |

### 6.2 Endpoints, models, and schema anomalies

- **`api.Label`:** `{id string, name, color, description}` — no `default` boolean. `api.LabelInfo` adds `creator` and `applied_by` (used on issue details and PR detail labels). Label docs: labels apply to Issues and PRs, repository-scoped, created manually or incrementally imported from a public CNB repo by URL; no mention of default/color constraints/description semantics. Source: [swagger], [label-doc].
- **Set-on-item response anomaly:** `PutIssueLabels`, `PostIssueLabels`, `DeleteIssueLabel`, and their pull equivalents declare a `200` response of singular `api.Label` even though the operations replace/add/remove a label list or one label. Treat as likely generator/doc anomaly (**runtime shape UNVERIFIED**); adapter should re-fetch `GET .../labels` after writes instead of trusting the returned shape. Source: [swagger].
- **Delete-all semantics:** `DELETE /{repo}/-/issues/{number}/labels` and `DELETE .../pulls/{number}/labels` return 204 and remove all labels from the item (not delete label definitions). `DELETE .../labels/{name}` removes one association and returns 200 `api.Label`. Source: [swagger].
- **Issue label limit:** `PutIssueLabelsForm`/`PostIssueLabelsForm` labels[] max 10 on issues; the forms are named separately for issues and pulls (`PutPullLabelsForm`, `PostPullLabelsForm`); no PR max documented. Source: [swagger].
- **Permission split:** defining labels requires `repo-notes:r`/`repo-notes:rw`; attaching labels to issues requires `repo-issue:*`; to pulls requires `repo-pr:*`. A token must hold both scope families for a typical “create label + apply it” flow. Source: [swagger].

### 6.3 Canonical `Label` field mapping

| Canonical field | CNB source | Mapping / gap |
| --- | --- | --- |
| `id` | `id` string | Direct. |
| `uid` | compose `"<owner>/<name>#labels/<name>"` | Label is repo-scoped; CNB has no UID field. |
| `name` | `name` (response), `new_name` (rename on PATCH) | Canonical says no leading `#`; CNB example names not documented beyond form; pass through. |
| `color` | `color` string | CNB examples are bare hex `ff0000` with no `#` — matches canonical bare hex. No pattern documented; normalize/validate on adapter (e.g. lowercase?) required? canonical says bare hex; preserve or normalize to lowercase; spec decision. |
| `description` | `description` | Direct; nullable/empty semantics undocumented (empty string vs null). |
| `default` | No field | Always `false`; `labels.default` capability unsupported (error or degrade per spec). |

---

## 7. Search, cross-repo surfaces, and URLs

- **Host-side search capability (`hostSideSearch`):** CNB exposes only `GET /search/public-repos` (scope `repo-basic-info:r`; params `key`, `flags`, `flags_match`, `order_by`, `desc`, `topN` max 100 default 10) returning `[]dto.Repos4UserBase`. There is **no host-wide issue or PR search API**. Repo-scoped issue list has `keyword` (fuzzy title+body), and `GET /user/issues` has no keyword param; PR list has no keyword param. If `hostSideSearch` requires GitHub-like global issue/PR search, CNB cannot support it; if scoped to one repo for issues, server-side `keyword` covers titles/bodies while PR search would require client-side filtering. Map as unsupported or partial/degrade by spec decision. Source: [swagger].
- **Cross-repo reads:** `GET /user/repos`, `GET /users/{username}/repos`, `GET /{slug}/-/repos`, `GET /user/issues`; no global issue/PR feed beyond `/user/issues`. Source: [swagger].
- **Web URL conventions:** issues `<host>/<slug>/-/issues/<number>`; pulls `<host>/<slug>/-/pulls/<number>`; cross-repo references `<slug>#<number>`; attachments `.../-/imgs/<issues|pulls>/<numeric ID>/<key>/<filename>` and `/-/files/...`. Source: [skills-repo] `skills/cnb-api/SKILL.md`. Note that the attachment URL mentions a numeric ID not present in issue/PR list/detail schemas — likely an internal database id not exposed in returned JSON; **UNVERIFIED**.
- **Content negotiation:** send `Accept: application/vnd.cnb.api+json`; Swagger responses declare that media type. Source: [swagger], [skills-repo].

---

## 8. Coverage against the current 55 canonical capabilities

Status legend: **S** supported, **P** partial/degrade or schema mismatch, **U** unsupported/absent, **H** exists on host but outside the canonical capability surface (raw-only).
The list of ids is taken from `packages/core/src/provider/capabilities.ts` at HEAD (`CAPABILITY_IDS`, 55 ids) — the closed union there is the source of truth.

| CapabilityId | Status | Note |
| --- | --- | --- |
| `repos.list` | S/P | Supported; separate endpoints per account scope, offset paging, no cursor/total. |
| `repos.get` | S | Supported; default branch/protection needs extra `/git/head` call. |
| `repos.create` | P | Body-less 201 under org slug; no template/README inputs; re-fetch needed. |
| `repos.update` | P | Only description/license/site/topics; visibility/defaultBranch not writable. |
| `repos.archive` | S | `POST /{slug}/-/settings/archive`; status becomes Archived. |
| `repos.unarchive` | S | `POST /{slug}/-/settings/unarchive`. |
| `repos.delete` | S/P | Supported but requires `x-cnb-identity-ticket` handshake; no archive-first degrade path. |
| `repos.readme` | U | No README endpoint; contents API lacks htmlUrl/path resolution. |
| `repos.internalVisibility` | U | Only public/private/secret; `secret` is a distinct repo kind. |
| `pullRequests.list` | S | Supported; no keyword text search; opens default `state=open`; list lacks reviewers. |
| `pullRequests.get` | S | Supported; schema asymmetry vs list (missing created/updated/comment count etc. in `api.Pull`). |
| `pullRequests.create` | P | Basic fields only; labels/assignees/reviewers need follow-up calls; no draft. |
| `pullRequests.update` | P | Title/body/state only; no target-branch change, no draft, no replace semantics. |
| `pullRequests.merge` | S | `merge_style merge|squash|rebase|fast_forward`, title/message, `force` owner/admin; body reports merged/message/sha. |
| `pullRequests.mergeSquash` | S | `merge_style=squash`, subject to repo settings. |
| `pullRequests.mergeRebase` | S | `merge_style=rebase`, subject to repo settings (CNB differs from GitLab here). |
| `pullRequests.close` | S | PATCH state=closed. |
| `pullRequests.reopen` | S | PATCH state=open. |
| `pullRequests.requestReviewers` | P | Add/remove only (max 16), no replace/GET; reviewers only on detail/batch. |
| `pullRequests.draft` | U (read-only `is_wip`) | No write field; `[WIP]` title convention documented only for skip rules; write semantics unverified. |
| `pullRequests.setTargetBranch` | U | No base/target mutation operation. |
| `pullRequests.mergeQueue` | U | No merge queue in Swagger/docs. |
| `issues.list` | S | Supported with many filters; list omits body; state default undocumented. |
| `issues.get` | S | `IssueDetail` includes body/properties/statuses. |
| `issues.create` | P | No milestone/type/parent; priority/invisible/start/end/work_mode host extras; no host id in response? `number` only. |
| `issues.update` | P | No assignees/labels/milestone in PATCH; state/state_reason supported. |
| `issues.close` | S | PATCH state=closed. |
| `issues.reopen` | S | PATCH state=open. |
| `issues.lock` | U | No lock field/endpoint. |
| `issues.transfer` | U | No transfer endpoint. |
| `issues.closeReason` | S | `state_reason` completed/not_planned/reopened; read enum also `open`. |
| `issues.dueDate` | P | Writable via `start_date`/`end_date`; canonical `Issue` lacks `dueOn` read field. |
| `issues.internal` | P | `invisible` exists; canonical `Issue` lacks `isInternal` field; `work_mode` is unrelated NPC mode. |
| `issues.types` | U | No type field/endpoint. |
| `issues.priority` | H | Host priority enum exists; no canonical field/capability semantics. |
| `issues.weight` | U | No weight field/endpoint. |
| `comments.list` | S | Issue + flattened PR comments paginated/sortable. |
| `comments.get` | S | Single-comment GET exists. |
| `comments.create` | S | Issue/PR comment create; `work_mode` host-only. |
| `comments.update` | S | PATCH body. |
| `comments.delete` | U | No DELETE for any comment type. |
| `comments.replies` | U/P | No replies on flattened issue/PR comments; replies exist only on review comments (outside Provider surface). |
| `comments.internal` | U | No internal flag. |
| `comments.review` | H | Full reviews/diff comments/replies exist; canonical says Provider does not expose this (raw-only). |
| `labels.list` | S | Paginated with fuzzy keyword. |
| `labels.get` | P | No single GET; list + match. |
| `labels.create` | S | Name/color/description; no default flag. |
| `labels.update` | S | `new_name` supports rename; partial fields. |
| `labels.delete` | S | 204; removes associations from items. |
| `labels.description` | S | Supported. |
| `labels.default` | U | No default label concept in API. |
| `labels.setOnItem` | S | Replace/add/remove endpoints for issues and pulls; issues max 10; singular response schema anomaly. |
| `assignees.set` | S/P | Issue: PATCH replace + POST/DELETE; PR: POST/DELETE only (no replace); max 8; assignability check 204. |
| `milestones.set` | U | No milestone endpoints anywhere. |
| `hostSideSearch` | U/P | Only `/search/public-repos`; no host-wide issue/PR search; repo issue `keyword` title/body only. |

Additional host-only surfaces not nameable by the current 55 IDs: repo transfer
(`POST /{repo}/-/transfer`), forks listing (`GET /{repo}/-/forks`; no fork create),
issue custom properties, issue activities/revisions, issue/PR asset upload helpers,
commit statuses/commits/files on PRs, PR reviews/review comments/replies, repo
pull-request settings, branch protections/cloud-native-build settings, events API,
organization/member/release/git endpoints. See [swagger].

---

## 9. Design-relevant gaps and TBDs

1. **Host identity / deployment:** adding CNB requires a new `HostId` and configurable API base
   (`CNB_API_ENDPOINT`; community vs enterprise/self-hosted `api.<host>`). Decide whether one
   host adapter handles all deployments or multiple host IDs are needed. Source: [cli], [env].
2. **Missing numeric resource IDs:** issue and PR schemas expose only `number` (no `id`).
   Canonical `Issue.id`/`PullRequest.id` require host-native decimal strings; decide whether
   `number` is acceptable as `id` or whether this is a blocking canonical gap. Also verify
   runtime payloads (schema omissions possible). Source: [swagger].
3. **Actor completeness:** embedded `UserInfo` has no id, URL, or kind; `GET /users/{username}`
   adds id and a type ref but no profile URL. Decide lookup strategy, caching, and handling
   for deleted/frozen/NPC accounts; map `is_npc`/type to canonical `kind` only after verification.
   Source: [swagger].
4. **Visibility:** CNB has `Secret` repositories, which are not GitLab-style internal
   visibility. Map to `private`? reject? add host extension? Secret repositories also have
   restrictive ACLs (no local clone; issue/PR reads Owner/Master only) and cannot be treated
   as ordinary private repos. Source: [swagger], [secret-repo], [roles].
5. **Repo read completeness:** `defaultBranch` and `defaultBranchProtected` require an extra
   `/git/head` call; `license` is a string, not canonical `{key,name,spdxId}`; `language` is
   reserved with a separate `languages` map; `topics` is a string in responses vs `[]string`
   on write; no reliable `isFork`; `mark_count` semantics unverified. Decide null/derived
   values and extra-call cost. Source: [swagger].
6. **Repo write limits:** create returns no body and only accepts name/description/visibility
   under an org slug; update cannot change visibility/default branch/name; no
   `initializeWithReadme`/template; repo delete requires an undocumented identity-ticket
   handshake. Decide capability support levels and `whenUnsupported` messages. Source: [swagger].
7. **Canonical `Issue` fields missing from the interface:** `dueOn` and `isInternal` are used
   in canonical create/update inputs; `packages/core/src/provider/capabilities.ts` names
   `Issue.dueOn` and `Issue.isInternal` as unrepresentable fields on hosts that lack them,
   and `04-provider-interface.md` §7.2 maps `dueOn` — yet the `Issue` interface in
   `02-canonical-model.md` defines neither read field. CNB maps `end_date` → `dueOn` and
   `invisible` → `isInternal` on writes, but reads need the canonical model updated before
   parity can be complete. Also `closedBy` has no CNB read source and `body` is absent on list
   items. Source: spec files, `packages/core/src/provider/capabilities.ts`, [swagger].
8. **PR schema asymmetries:** detail omits fields present on list/batch (and vice versa);
   `mergedAt` and `mergeCommitSha` have no dedicated read fields (merge time conflated with
   `closed_at`; SHA only in merge response); list omits reviewers; no draft write, target
   branch change, delete-source-branch, expected-head-SHA, or merge queue. Decide whether
   `mergeCommitSha` is populated from the merge response only and what happens on later
   reads. Source: [swagger].
9. **State/filter semantics:** issue list `state` default and PR `state=closed` vs `merged`
   semantics are undocumented; issue/PR number sharing is unverified. Choose deterministic
   adapter behavior and document assumptions. Source: [swagger].
10. **Comments:** no delete, no internal, no system flag, no replies on flattened
    issue/PR comments; review surface exists but canonical `Comments.review` is explicitly
    not exposed by Provider. `work_mode` is host-only. Decide whether `comments.delete`
    is unsupported error/degrade. Source: [swagger], spec files.
11. **Labels:** no single-label GET, no default flag, singular `api.Label` response anomaly on
    item label writes, no documented color validation or PR max count. Decide read strategy
    (list+exact match) and re-fetch behavior after writes. Source: [swagger].
12. **Pagination/errors:** bare arrays with offset paging, no total/cursor/Link; no 429 or
    rate-limit docs; error body `die.WebError` (`errcode`/`errmsg`/`errparam`) plus HTTP status;
    repository delete identity ticket; possible 200 merge failures (`merged: false`). Decide
    canonical `Page` behavior (how to signal no total/next cursor) and retry/backoff policy
    without documented limits. Source: [swagger], [skills-repo].
13. **Permissions/scopes:** operation scope declarations mix `repo-basic-info`, `repo-code`,
    `repo-manage`, `repo-delete`, `repo-issue`, `repo-pr`, `repo-notes`, `account-engage`,
    `group-resource` (e.g., labels require `repo-notes` while applying labels requires
    `repo-issue`/`repo-pr`; archive needs both `repo-manage:rw` and `repo-code:rw`). Decide
    how scope failures surface and document required token scopes per capability. Source:
    [swagger], [access-token].
14. **Search:** `hostSideSearch` has no CNB equivalent beyond public repo search; issue list
    keyword is repo-scoped and excludes PRs. Decide unsupported vs repo-scoped degrade.
    Source: [swagger].

---

## 10. Testing implications

- **Schema-driven fixtures:** use examples/schemas from [swagger] (`api.Issue`,
  `api.IssueDetail`, `api.Pull`, `api.PullRequest`, `api.PullRequestInfo`,
  `api.IssueComment`, `api.PullReviewComment`, `api.Label`, `dto.Repos4User`,
  `dto.Repos4UserWithCount`, `dto.UsersResult`, `die.WebError`). Snapshot the schema version
  (`info.version` is `1.0` and unversioned paths mean contract drift is a real risk).
- **Schema/doc contradictions to cover explicitly:**
  - `PUT /{repo}/-/pulls/{number}/merge` response can be 200 with `merged: false` — test
    both merged and unmerged outcomes.
  - `PUT/POST/DELETE` item-label responses declare singular `api.Label`; adapter should
    re-fetch and tolerate list/singular shapes.
  - `PUT /settings/pull-request` prose mentions linear-history/auto-delete-source-branch
    fields absent from its schema — test only documented fields, and treat delete-source as
    unsupported.
  - `api.Pull` detail schema lacks some list fields; build tests from actual captured
    payloads and keep the raw fixture for regression.
  - Create PR form lacks labels/assignees/reviewers despite operation prose; test the
    follow-up-call flow and partial-failure behavior (non-atomic).
- **Error fixtures:** model `die.WebError` with HTTP 401/403/404/500 and `errcode`/`errmsg`
  (e.g., probe `{"errcode":16,"errmsg":"The task will not run because the user is not logged in."}`);
  test `x-cnb-identity-ticket` handshake for repo delete; test license-expired write failures
  as a deployment-level error if enterprise support is in scope.
- **Auth test matrix:** token missing/invalid (401), insufficient scope (403 from missing
  `repo-*` scope), role-restricted write (403, e.g., Reporter trying start/end date in secret
  repo), private/secret repo default-access denial, `Accept: application/vnd.cnb.api+json`
  content negotiation, bearer header. Do not rely on a shared token across scope families.
- **Pagination tests:** offset paging with default `page_size=10`; issue clamp boundaries
  (`page<1`, `page_size<0`, `>100`); bare-array empty page behavior (empty array vs 404);
  absence of total/cursor handling.
- **Rate-limit/backoff:** limits are undocumented — test conservative client behavior for
  unexpected 429/5xx without asserting specific headers/quotas (mark expectations as
  operational policy, not contract).
- **Live vs mock:** Swagger JSON is publicly fetchable without auth (`GET /swagger.json` 200),
  so contract tests can validate operation IDs/paths offline; authenticated API calls require
  a CNB token and private deployments require configurable base URL (`CNB_API_ENDPOINT`).
  `GET /swagger-ui/swagger.json` is not public (401) — fetch `/swagger.json`.
- **Migration/fixture note:** no documented GitHub/GitLab issue/PR migration importer exists
  (collaboration migration is CODING → TAPD/CNB only), so fixtures must be created via CNB
  API or repository templates. Source: [migration].

---

## UNVERIFIED items

- Actual rate limits, quota headers, 429 semantics, and backoff guidance (no primary source).
- Whether hidden/runtime response payloads include issue/PR numeric `id`, `created_at`,
  `updated_at`, `comment_count`, `assignees` on detail endpoints omitted by schemas.
- Exact semantics of `mergedAt` extraction from detail `closed_at`, and whether merge SHA is
  readable after the merge response.
- Whether issue and PR numbers share a namespace; state filter default and `closed` vs
  `merged` filtering semantics.
- `is_wip` synchronization with `[WIP]` title prefix and any API way to set/unset draft.
- `last_updated_at` vs push time; `open_issue_count` inclusion of PRs; `mark_count` meaning;
  `topics` response string delimiter; `forked_from_repo` population; `visibility_change_lock`
  semantics; SSH clone support.
- `Secret` repo mapping expectations and whether canonical visibility will gain a secret/tier.
- Actor `kind` mapping from `is_npc`/`dto.UsersResult.type`, actor URL construction/availability.
- Enterprise/private-deployment API schema differences, feature gating effects on OpenAPI,
  and full identity-ticket handshake for repo delete.
- OAuth response `token_type: mac` vs `bearer` inconsistency; whether trace IDs in error
  diagnostics come from response headers/body or CLI.
- Comment web URL anchor format; attachment URL numeric IDs; label color validation/PR
  label max; rename behavior for label names containing special characters.
- Whether the missing `Issue.dueOn`/`Issue.isInternal` read fields in `02-canonical-model.md`
  are intentional omissions or pending spec changes; this brief flags the mismatch.

---

## Where this brief meets the existing spec

- **Canonical model (`docs/spec/sections/02-canonical-model.md`):** CNB maps cleanly for
  repository basics, PR title/body/state/branches/merge style, issue title/body/state/
  stateReason, labels, and comments, but exposes no `Issue.milestone`/PR milestone, no
  README, no PR/issue host id, no actor id on embedded users, no watchers/default-branch
  fields on the repo payload, and introduces `Secret` visibility plus `invisible`/`priority`/
  `work_mode`/custom properties. The interface currently lacks read slots for `Issue.dueOn`
  and `Issue.isInternal` that `04-provider-interface.md` already anticipates.
- **Provider interface (`docs/spec/sections/04-provider-interface.md` and
  `packages/core/src/provider/capabilities.ts`):** the 55 `CapabilityId`s at HEAD still fit
  CNB as a `ProviderCapabilities` descriptor, with partial/error
  declarations for `repos.readme`, `repos.internalVisibility`, `pullRequests.draft`,
  `pullRequests.setTargetBranch`, `pullRequests.mergeQueue`, `issues.lock`,
  `issues.transfer`, `issues.types`, `issues.weight`, `comments.delete`,
  `comments.replies`, `comments.internal`, `labels.default`, `labels.get` (list-only),
  and `hostSideSearch`. CNB adds host-only extras (`reviews`, `priority`, custom properties,
  transfer/forks, identity-ticket handshake, `work_mode`, `secret` repos) that stay in raw
  or require new capability IDs if ever promoted.
- **Error/permission conventions:** operation-level scopes in [swagger] and the
  `die.WebError` shape (`errcode`/`errmsg`/`errparam`) map onto the bridge’s error model as
  HTTP status + host error code/context; token-scope and role failures need distinct
  guidance, and the repo-delete identity-ticket handshake needs an explicit unsupported or
  interactive-flow decision.
- **Research convention:** this brief follows `docs/research/api-parity.md`: primary-source
  citations per claim, explicit **UNVERIFIED** markers, capability tables with gaps, and
  actionable TBDs for spec decisions. Cross-host parity differences (e.g., CNB supports
  rebase and label deletion but lacks README,drafts, milestones, and PR/issue ids) should be
  carried into the subsequent spec comparison matrix.

[swagger]: https://api.cnb.cool/swagger.json
[api-docs]: https://api.cnb.cool
[openapi-doc]: https://docs.cnb.cool/zh/develops/openapi.html
[access-token]: https://docs.cnb.cool/zh/guide/access-token.html
[git-access]: https://docs.cnb.cool/zh/guide/git-access.html
[roles]: https://docs.cnb.cool/zh/guide/role-permissions.html
[oauth]: https://docs.cnb.cool/zh/oauth/developer.html
[cli]: https://docs.cnb.cool/zh/develops/cnb-cli.html
[env]: https://docs.cnb.cool/zh/build/build-in-env.html
[skills-doc]: https://docs.cnb.cool/zh/develops/skills.html
[skills-repo]: https://cnb.cool/cnb/skills/cnb-skill
[repo-intro]: https://docs.cnb.cool/zh/repo/intro.html
[label-doc]: https://docs.cnb.cool/zh/repo/label.html
[issue-template]: https://docs.cnb.cool/zh/repo/issue-template.html
[secret-repo]: https://docs.cnb.cool/zh/repo/secret.html
[enterprise]: https://docs.cnb.cool/zh/enterprise.html
[migration]: https://docs.cnb.cool/zh/guide/migration-tools.html
[llms-full]: https://docs.cnb.cool/zh/llms-full.txt
