# API parity brief: Gitee

**Status:** research complete · **Ticket:** #22 · **Branch:** `research/gitee`

## Purpose

Answer one question: **what does the Gitee OpenAPI v5 surface support across the full canonical Provider surface (repos, pull requests, issues, comments, labels, plus milestones/assignees and host-side search), and how does each host field map to the canonical model?**

This brief follows the convention of [`docs/research/api-parity.md`](api-parity.md) (GitHub vs GitLab). Every substantive claim below is traced to the primary source that owns it: the published Gitee v5 Swagger JSON `[v5-spec]`, Gitee's OAuth documentation `[v5-oauth]`, official Gitee help pages, or a live unauthenticated probe of `gitee.com` made on **2026-12-18**. Where a claim could not be verified it is marked **UNVERIFIED**.

**Important evidence caveat:** the v5 Swagger document and live responses disagree in several places (notably PR `head`/`base` and extra/missing fields). Treat `[v5-spec]` as an inventory of paths and parameters, **not** as a reliable response contract. See §10.

## Sources read for this brief

| Ref | Source | What it is |
|---|---|---|
| `[v5-spec]` | https://gitee.com/api/v5/doc_json | Gitee Open API Swagger 2.0 JSON; `info.title` "Gitee Open API", `info.version` **5.4.93**; host `gitee.com`, basePath `/api`; 177 paths, 83 definitions; no `securityDefinitions`; no error definitions. All paths are prefixed `/v5/...`, so the effective base is `https://gitee.com/api/v5`. |
| `[v5-swagger]` | https://gitee.com/api/v5/swagger | Gitee's interactive API reference (client-rendered; metadata confirms doc version 5.4.93). |
| `[v5-oauth]` | https://gitee.com/api/v5/oauth_doc | Gitee OAuth2 documentation page (client-rendered; text observed in `[gitee-i18n]`). |
| `[gitee-i18n]` | https://gitee.com/static/locales/zh-CN.js | Locale bundle behind Gitee's docs; source of the OAuth flow and scope prose. |
| `[pat-page]` | https://gitee.com/profile/personal_access_tokens | Gitee personal access token ("私人令牌") management page. |
| `[jenkins]` | https://help.gitee.com/devops/connect/Jenkins-Plugin | Official help page documenting Gitee token usage (cites `[pat-page]`). |
| `[sync]` | https://help.gitee.com/repository/settings/sync-between-gitee-github | Official help page describing personal access token setup. |
| `[v8-spec]` | https://gitee.com/api/v8/doc_json | Gitee Enterprise Open API Swagger 2.0 JSON; `info.version` **0.1.383**, host `api.gitee.com`, basePath `/enterprises`; 373 paths, 204 definitions (also served at `[v8-spec-alt]` https://api.gitee.com/enterprises/swagger_doc.json). |
| `[ent-mcp]` | https://help.gitee.com/enterprise/ai/mcp-server | Gitee Enterprise MCP server docs: default API base `https://api.gitee.com/enterprises`, override via `--api-base` / `GITEE_ENT_API_BASE`, separate enterprise token. |
| `[ent-blog]` | https://blog.gitee.com/2026/01/23/gitee-enterprise-mcp-server-launch-ai-in-enterprise-rd-management/ | Gitee Enterprise MCP launch post (enterprise-scoped token kinds/scopes). |
| `[ent-billing]` | https://help.gitee.com/enterprise/billing/service-package | Gitee Enterprise package comparison. |
| `[premium]` | https://gitee.cn/premium/professional | Gitee 专业版 / private deployment marketing page (claims OpenAPI + WebHook). |
| `[pro]` | https://gitee.cn/professional | Gitee 专业版 page (private deployment). |
| `[team-api]` | https://team.gitee.cn/docs/developer/openapi/core | Gitee Team (separate product) OpenAPI docs. |

Live unauthenticated probes (all sent `User-Agent: git-remote-bridge-research`; no token):

| Ref | Request URL | Observed |
|---|---|---|
| `[live-401]` | https://gitee.com/api/v5/user?access_token=invalid-token-xyz | HTTP 401, `{"message":"401 Unauthorized: Access token does not exist"}`. |
| `[live-404]` | https://gitee.com/api/v5/repos/oschina/this-repo-should-not-exist-zz9 | HTTP 404, `{"message":"Not Found Project"}`. |
| `[live-repo]` | https://gitee.com/api/v5/repos/oschina/git-osc | Project object; `id` 151, `full_name` `oschina/git-osc`, `name` `Gitee Feedback`, `path` `git-osc`, `namespace.type` `enterprise`, `private` false / `public` true / `internal` false, `html_url` ends in `.git`, `license` null. |
| `[live-issues-link]` | https://gitee.com/api/v5/repos/oschina/git-osc/issues?state=all&per_page=2 | Array of 2 issues; `number` values `"IL430Z"`, `"IL3N29"`; `Link` header with `rel='next'` and `rel='last'`; `X-RateLimit-Limit: 60`, `X-RateLimit-Remaining` observed. |
| `[live-issue-list]` | https://gitee.com/api/v5/repos/oschina/git-osc/issues?state=all&per_page=1 | Issue `number` `"IL430Z"`, `state` `closed`, `assignee` null, `collaborators` `[]`, `comments` 1, `finished_at` present, no `closed_at`. |
| `[live-pulls-list]` | https://gitee.com/api/v5/repos/oschina/git-osc/pulls?state=all&per_page=1 | PR 14, `state` `closed`, `head`/`base` are **objects** (`label,ref,sha,user,repo`), no `merged_by`/`merge_commit_sha`/`comments`; `Link` header present. |
| `[live-merged-list]` | https://gitee.com/api/v5/repos/oschina/git-osc/pulls?state=merged&per_page=1 | PR 11, `state` `merged`, `merged_at` non-null; `head.repo`/`base.repo` are full Project objects. |
| `[live-labels]` | https://gitee.com/api/v5/repos/oschina/git-osc/labels | 113 labels returned as a bare array; `color` is bare 6-hex (`767676`); `url` points to `/v5/enterprises/oschina/labels/{name}`; `repository_id` was 1 (not the repo id 151). |
| `[live-branch]` | https://gitee.com/api/v5/repos/oschina/git-osc/branches/master | Branch object with `protected: false`, `protection_url`, `commit`. |
| `[live-milestones]` | https://gitee.com/api/v5/repos/oschina/git-osc/milestones?state=all&per_page=1 | Milestone with `id` 8259, `number` 8259, `repository_id` 151, `state` `closed`, `due_on` null. |
| `[live-readme]` | https://gitee.com/api/v5/repos/oschina/git-osc/readme | `type: file`, `encoding: base64`, `size` `"1299"` (string), `name/path` `README.md`, `sha`, `html_url`, `download_url`, `content`. |
| `[live-issue-comments]` | https://gitee.com/api/v5/repos/oschina/git-osc/issues/IL430Z/comments?per_page=1 | Array of Note objects; keys observed `{id, body, user, source, target, created_at, updated_at}` (no `body_html`/`in_reply_to_id` in that sample). |

Snapshot files were also inspected locally: `doc_json.json` (v5, 339,801 bytes) and `doc_json_v8.json` (v8, 718,966 bytes).

---

## 1. Host basics

### 1.1 URLs, version, and protocol

| Property | Gitee.com | Source |
|---|---|---|
| API base URL | `https://gitee.com/api/v5` (spec host `gitee.com`, basePath `/api`, every path prefixed `/v5/`) | `[v5-spec]` |
| API version reported by spec | `5.4.93` (`info.version`) | `[v5-spec]` |
| Spec format | Swagger 2.0; `produces: application/json`; schemes `https`, `http` | `[v5-spec]` |
| Interactive reference | `https://gitee.com/api/v5/swagger` | `[v5-swagger]` |
| Version selector in request | None found (no version header or `Accept` versioning); version is pinned in the path `/api/v5` | `[v5-spec]` |
| Response content type | JSON (`application/json`) for all sampled endpoints; observed headers also include `X-Request-Id`, `X-Runtime` | `[v5-spec]`, live probes |

### 1.2 Authentication and tokens

Gitee v5 has **no `securityDefinitions`** in its Swagger document. Authentication is modelled as an `access_token` parameter on each operation: 196 query occurrences and 70 `formData` occurrences, **all declared `required: false`** in the spec `[v5-spec]`. In practice protected operations require a valid token.

Token kinds documented by Gitee:

| Token kind | How it is obtained / used | Source |
|---|---|---|
| Personal access token ("私人令牌", private token) | Created at Gitee personal settings (`https://gitee.com/profile/personal_access_tokens`); passed as `access_token` query parameter (GET) or form field (writes). Gitee's help recommends a personal token over a password for integrations. | `[pat-page]`, `[jenkins]`, `[sync]` |
| OAuth2 access token (authorization code grant) | Step 1: `GET https://gitee.com/oauth/authorize?client_id={client_id}&redirect_uri={redirect_uri}&response_type=code` (add `scope=...` if scopes were not previously granted). Step 2: `POST https://gitee.com/oauth/token?grant_type=authorization_code&code={code}&client_id={client_id}&redirect_uri={redirect_uri}&client_secret={client_secret}` (`client_secret` recommended in the body). Access token validity is documented as one day ("有效期为一天"). | `[v5-oauth]`, `[gitee-i18n]` |
| OAuth2 refresh token | `POST https://gitee.com/oauth/token?grant_type=refresh_token&refresh_token={refresh_token}` | `[v5-oauth]`, `[gitee-i18n]` |
| Password grant (legacy) | `POST https://gitee.com/oauth/token` with `Content-Type: application/x-www-form-urlencoded` and `grant_type=password`, `username`, `password`, `scope`; scopes are space-separated. | `[v5-oauth]`, `[gitee-i18n]` |
| Enterprise MCP token | Separate "MCP 企业令牌" for the Enterprise MCP server; not a v5 personal/OAuth token. | `[ent-mcp]`, `[ent-blog]` |

Documented OAuth scope names observed in the Gitee docs include `user_info`, `projects`, `pull_requests`, `issues`, `notes` `[v5-oauth]`, `[gitee-i18n]`. The complete scope catalogue and whether every v5 endpoint enforces a specific scope is **UNVERIFIED**.

Transport details and caveats:

- **Token transport is query/form field, not a documented header.** GET operations take `?access_token=...`; formData writes take `access_token` in the form body. No `Authorization: Bearer`/`token` scheme is documented in `[v5-spec]`. Whether Gitee accepts an `Authorization` header is **UNVERIFIED**.
- **User-Agent:** the OAuth token documentation notes that a token-endpoint HTTP 403 can mean the request is missing `User-Agent` `[v5-oauth]`, `[gitee-i18n]`. Send a `User-Agent` on every request (including OAuth token exchange).
- **OAuth endpoint requests** use `application/x-www-form-urlencoded` (body) and query string for `/oauth/authorize`; normal v5 writes mostly use `formData` (`multipart/form-data` or `application/x-www-form-urlencoded` — the spec does not define `consumes`, so choose form-urlencoded in practice), except label-assignment endpoints which take a **JSON array body** (§6).
- Gitee's token-in-query design means tokens can leak via logs/proxies; adapters should redact `access_token` from all logs and error messages.

### 1.3 Required/expected headers

- `User-Agent`: required in practice for OAuth token exchange (403 otherwise per docs) `[v5-oauth]`.
- `Content-Type`: `application/x-www-form-urlencoded` for OAuth token endpoint; form encoding for spec `formData` writes; `application/json` for the JSON-array label set endpoints (`[v5-spec]` marks those as `in: body` array).
- `Accept: application/json` is appropriate; the spec produces only `application/json` `[v5-spec]`.
- No documented custom API-version header, `X-GitHub-*` equivalent, or mandatory `X-Request-Id` on requests. `X-Request-Id`/`X-Runtime` appear on responses.

---

## 2. Repositories

### 2.1 Endpoints

| Operation | HTTP method & path | Notes | Source |
|---|---|---|---|
| List user repos | `GET /v5/user/repos` | `visibility=private\|public\|all`, `affiliation=owner\|collaborator\|organization_member\|enterprise_member\|admin`, `type=all\|owner\|personal\|member\|public\|private` (spec says `type` is mutually exclusive with `visibility`/`affiliation`, otherwise 422), `sort=created\|updated\|pushed\|full_name`, `direction`, `q`, `page`, `per_page`. Returns array of Project. | `[v5-spec]` |
| Create user repo | `POST /v5/user/repos` | formData; required `name`; optional `description`, `homepage`, `has_issues` (true), `has_wiki` (true), `can_comment` (true), `auto_init`, `gitignore_template`, `license_template`, `path`, `namespace`, `public` (`0` private / `1` 外部开源 / `2` 内部开源), `private` (mutually exclusive; `public` wins if both), `outsourced`, `project_creator`, `members`, `template_apply_scope`, `model`, `enterprise`. 201 Project. | `[v5-spec]` |
| List org repos | `GET /v5/orgs/{org}/repos` | `type=all\|public\|private`, `page`, `per_page`. | `[v5-spec]` |
| Create org repo | `POST /v5/orgs/{org}/repos` | formData; required `name`; `public`/`private`, etc.; 201. | `[v5-spec]` |
| List user's public repos | `GET /v5/users/{username}/repos` | `type=all\|owner\|personal\|member`, sort/direction/pagination. | `[v5-spec]` |
| List enterprise repos | `GET /v5/enterprises/{enterprise}/repos` | `search`, `type=all\|public\|internal\|private`, `direct` bool, page/per_page. | `[v5-spec]` |
| Create enterprise repo | `POST /v5/enterprises/{enterprise}/repos` | formData; required `name`; `public`/`private` (`0/1/2`), 201. | `[v5-spec]` |
| Get repo | `GET /v5/repos/{owner}/{repo}` | Returns Project. | `[v5-spec]` |
| Update repo | `PATCH /v5/repos/{owner}/{repo}` | formData; **`name` is required** (so this is a non-partial update); `description`, `homepage`, `has_issues`, `has_wiki`, `can_comment`, `issue_comment`, `security_hole_enabled`, `private`, `path`, `default_branch`, `pull_requests_enabled`, `online_edit_enabled`, `lightweight_pr_enabled`, `merge_enabled`, `squash_enabled`, `rebase_enabled`, `default_merge_method=merge\|squash\|rebase`, `issue_template_source=project\|enterprise`. No `public`/`internal` field on PATCH. | `[v5-spec]` |
| Delete repo | `DELETE /v5/repos/{owner}/{repo}` | 204. Destructive. | `[v5-spec]` |
| Get README | `GET /v5/repos/{owner}/{repo}/readme` | Optional `ref`; returns `Content` object (`type`, `encoding`, `size`, `name`, `path`, `content`, `sha`, `url`, `html_url`, `download_url`, `_links`). Live response has `encoding: base64` `[live-readme]`. | `[v5-spec]`, `[live-readme]` |
| Get license file | `GET /v5/repos/{owner}/{repo}/license` | 200 (untyped in spec) / 404. | `[v5-spec]` |
| Branch protection | `PUT|DELETE /v5/repos/{owner}/{repo}/branches/{branch}/protection`; `PUT|DELETE .../branches/{wildcard}/setting`; `PUT .../branches/setting/new` | Write/delete settings; **no dedicated GET** protection endpoint. `GET /v5/repos/{o}/{r}/branches/{branch}` returns `Branch` with `protected` + `protection_url` `[v5-spec]`; live `protected:false` `[live-branch]`. | `[v5-spec]`, `[live-branch]` |
| Archive / unarchive | — | **No archive/unarchive endpoint or `archived` field exists in v5**; path search over `[v5-spec]` finds none. | `[v5-spec]` |
| Transfer repo | — | Not present in v5 path list (and not a v1 canonical capability). | `[v5-spec]` |

Other repo endpoints present but outside canonical v1: branches, commits, contents (`/{path}`), forks (`POST /forks`, `PUT /clear`, `GET /forks`), collaborators (`GET/PUT/DELETE`), subscribers, subscription (`GET/PUT/DELETE /v5/user/subscriptions/{owner}/{repo}`), releases/attach_files, hooks/webhooks, check-runs, project_labels, milestones, labels `[v5-spec]`.

### 2.2 Canonical `Repo` mapping

Source payload: Project from `GET /v5/repos/{owner}/{repo}` `[v5-spec]`, `[live-repo]`.

| Canonical field | Gitee Project field / derivation | Notes / gap |
|---|---|---|
| `id` | `id` | stringify. |
| `uid` | `full_name` (`oschina/git-osc`) | Use `full_name`, not `human_name`. |
| `host` | adapter constant | Needs canonical `HostId` to gain `'gitee'` (currently `'github' \| 'gitlab'`). |
| `name` | **`path`** | Gitee `name` is the display title (`"Gitee Feedback"`), while `path` is the slug (`"git-osc"`). Use `path`, like GitLab's slug rule. |
| `fullName` | `full_name` | |
| `owner` | `namespace` (+ `owner`) | `namespace` = `{id, type (observed "enterprise"), name, path, enterprise_id, html_url, parent}`; `full_name` prefix is `namespace.path` (`oschina`), while `owner.login` observed `oschina-org`. Decide whether canonical owner uses namespace identity or owner user; map `namespace.type` to Actor.kind (canonical Actor.kind has no `enterprise`; map to organization/group or extend). Exact `UserBasic.type` enum mapping is **UNVERIFIED**. |
| `description` | `description` | null when empty. |
| `visibility` | booleans: `public` / `private` / `internal` | `public:true` → `public`; `private:true` → `private`; `internal:true` → `internal` (live repo was public/private=false/internal=false). Creation uses integer `public` `0/1/2`; PATCH only exposes `private` (no `public`/`internal` write) → internal visibility change on update is unsupported/UNVERIFIED. |
| `defaultBranch` | `default_branch` | null when empty. |
| `isFork` | `fork` | |
| `isArchived` | — | **Not represented**; no archived field or endpoint → `false`/unsupported. |
| `isDisabled` | — | No disabled field → `false` (like GitLab). |
| `isTemplate` | — | No template flag → `false`. `template_apply_scope` exists on create, not a returned template flag. |
| `url` | derive web URL from `full_name` (`https://gitee.com/{full_name}`) or strip `.git` from `html_url` | Live `html_url` is `https://gitee.com/oschina/git-osc.git` (clone-style), not the browser page; `human_name` is display title. Flag this as a mapping decision. |
| `homepage` | `homepage` | |
| `cloneUrl` | `html_url` (HTTPS, ends `.git` live) | Live `html_url` behaves as HTTPS clone URL; `ssh_url` is SSH clone URL. |
| `sshUrl` | `ssh_url` | |
| `language` | `language` | |
| `topics` | — | No `topics` field in Project. `project_labels[]` (`{id,name,ident}`) exists and has separate endpoints, but whether it is repo-topic-like is **UNVERIFIED**; likely unsupported/[] or raw. |
| `stars` | `stargazers_count` | |
| `forks` | `forks_count` | |
| `watchers` | `watchers_count` | Live field present; Project schema also lists `watched` (not present in live sample). |
| `openIssues` | `open_issues_count` | Whether PRs are included was not verified → **UNVERIFIED** (do not assume GitHub-style counting). |
| `license` | `license` (string or null) | Gitee returns a license **string** (`"MIT"` style; live null) or null, not `{key,name,spdxId}`. Synthesizing the canonical object requires a decision; SPDX id is not separately exposed → partial/unrepresentable. |
| `createdAt` / `updatedAt` / `pushedAt` | `created_at` / `updated_at` / `pushed_at` | Gitee timestamps are ISO 8601 with `+08:00` (live); canonical requires UTC `Z` strings → normalize. |
| `defaultBranchProtected` | extra call `GET /v5/repos/{o}/{r}/branches/{default_branch}` → `protected` | `Branch` schema has `protected` and `protection_url`; live `protected:false` `[live-branch]`. Representable as bool (extra call), not in Project payload. |
| `raw` | whole Project payload | |

Observed schema drift for Project (live `[live-repo]` vs `[v5-spec]`): live has extra fields not in the schema (`blobs_url`, `branches_url`, `gvp`, `paas`, `tags_url`, `recommend`, URL templates, etc.) and omits schema-listed fields such as `watched`, `stared`, `permission`, `relation`. `merge_enabled`/`squash_enabled`/`rebase_enabled`/`default_merge_method` are accepted by PATCH but were **absent** from the live Project response (write-only or not exposed) — so a client cannot read the repo's enabled merge methods from Project.

### 2.3 Repository-scoped feature availability

| Canonical `RepositoryFeatureId` | Gitee field | Notes |
|---|---|---|
| `issues` | `has_issues` | Boolean in Project. |
| `pullRequests` | `pull_requests_enabled` | Boolean in Project. |
| `labels` | no flag | Labels API exists; existing spec treats labels as always available; Gitee behavior when issues are disabled is **UNVERIFIED**. |
| `milestones` | no flag | Milestones API exists; same caveat. |
| `wiki` | `has_wiki` | Boolean. |
| `discussions` | — | No discussions concept in v5 → false/unsupported. |

Other feature/behavior flags in Project: `issue_comment` (allow comments on closed issues, default false), `can_comment`, `has_page`, `security_hole_enabled`/`issue_template_source` (write/setting), `pull_requests_enabled`. `issue_comment` matters for comment-create capability on closed issues.

---

## 3. Pull requests

### 3.1 Endpoints and write parameters

All under `/v5/repos/{owner}/{repo}/...`; `{number}` is the repo-local PR sequence (integer); write parameters are `formData` unless noted `[v5-spec]`.

| Operation | Method & path | Request / response |
|---|---|---|
| List | `GET /pulls` | Query: `state=open\|closed\|merged\|all` (default open), `head` (branch or `username:branch`), `base`, `sort=created\|updated\|popularity\|long-running`, `direction`, `since`, `milestone_number`, `labels` (comma names), `author`, `assignee` (spec describes this as reviewer username), `tester`, `page`, `per_page`. Array of PullRequest. |
| Get | `GET /pulls/{number}` | PullRequest. |
| Create | `POST /pulls` | formData: required `title`, `head` (branch or `path_with_namespace:branch`), `base`; optional `body`, `milestone_number`, `labels` (comma names, 2-20 chars, no special characters), `issue` (string issue id to auto-fill title/body), `assignees` (审查人员 usernames comma; ignored if the repo uses the "指派审查人员" setting), `testers` (测试人员 usernames comma), `assignees_number` (minimum reviewers), `testers_number` (minimum testers), `ref_pull_request_numbers`, `prune_source_branch` (false), `close_related_issue`, `draft`, `squash`, `security_hole` (private PR). 201 PullRequest. |
| Update | `PATCH /pulls/{number}` | formData: `title`, `body`, `state=closed\|open`, `milestone_number`, `labels` (comma names), `assignees_number`, `testers_number`, `ref_pull_request_numbers`, `close_related_issue`, `draft`, `squash`, `security_hole`. **No reviewers/assignees/testers field here**, **no `base`/target-branch field**. 200 PullRequest. |
| Merge status | `GET /pulls/{number}/merge` | 204 if merged; 404 if not merged/not found (no body documented). |
| Merge | `PUT /pulls/{number}/merge` | formData: `merge_method=merge\|squash\|rebase` (default merge), `prune_source_branch` (default false), `close_related_issue` (default false), `title` (merge title; default PR title), `description` (default "Merge pull request !{pr_id} from {author}/{source_branch}"). 200 (untyped body). **No SHA guard parameter documented.** |
| Reviewers (审查人员) | `POST/PATCH/DELETE /pulls/{number}/assignees` | POST formData `assignees` (comma usernames, required) → 201 PR; PATCH formData `reset_all` bool (admin only) → 200 PR; DELETE query `assignees` (required) → 200 PR. |
| Testers (测试人员) | `POST/PATCH/DELETE /pulls/{number}/testers` | Analogous to assignees; host-specific concept. |
| Review/test decisions | `POST /pulls/{number}/review`; `POST /pulls/{number}/test` | formData `force` bool (admin); 201. Gitee approval/test processing; no canonical review body. |
| Labels | `GET/POST/PUT /pulls/{number}/labels`; `DELETE /pulls/{number}/labels`; `DELETE /pulls/{number}/labels/{name}` | POST/PUT take **JSON body array of label-name strings** (201/200); GET array of Labels; DELETE clears/removes. |
| Comments | `GET/POST /pulls/{number}/comments`; `GET/PATCH/DELETE /pulls/comments/{id}`; `PUT /pulls/comments/{id}/resolve` and `/unresolve` | See §5. |
| Linkage/aux | `GET /pulls/{number}/files`, `/commits`, `/issues`, `/operate_logs`; `GET /issues/{number}/pull_requests?repo=` | Files, commits, linked issues, operation logs. |

### 3.2 Semantics and gaps

- **State:** list query accepts `open|closed|merged|all`; live payloads show `state:"closed"` and `state:"merged"`; open PRs presumably `"open"` `[live-pulls-list]`, `[live-merged-list]`. Canonical `PullRequestState = open|closed|merged` maps directly. PATCH can only set `closed|open` (merge goes through `/merge`).
- **Head/base response drift:** `[v5-spec]` defines `PullRequest.head` and `base` as **strings**, but live responses return **objects** with `{label, ref, sha, user, repo}` where `repo` is a full Project `[live-pulls-list]`, `[live-merged-list]`. Adapter must parse the live object shape; tests built from the schema alone will fail.
- **No merge provenance:** PullRequest payload contains no `merged_by`, `merge_commit_sha`, `sha`, `comments` count, or detailed `mergeable_state` (checked `[v5-spec]` schema and live payloads). Mergeability is exposed only as `mergeable` bool and `can_merge_check` bool. `GET /pulls/{number}/merge` is a boolean probe (204/404) only. Therefore canonical `mergedBy` and `mergeCommitSha` are **unrepresentable** from v5 (possible derivation from commit endpoints is not documented → UNVERIFIED).
- **Assignees vs reviewers:** Gitee's PR `assignees` are semantically **审查人员 (reviewers)**, not assignee/owners; `testers` is an extra Gitee-only role; `api_reviewers`/`api_reviewers_number` appear in the schema but were absent from the live PR payload. Canonical `PullRequest.reviewers` maps from `assignees` (plus reviewer writes via `/assignees`); canonical `PullRequest.assignees` has no distinct Gitee counterpart (author is `user`). On create, `assignees` may be ignored when the repo setting "指派审查人员" is on; PATCH `/pulls/{number}` cannot set reviewers/assignees/testers, so dedicated endpoints are mandatory. `reset_all` requires admin.
- **Retargeting:** `PATCH /pulls/{number}` has **no `base` field** and create takes `base` only at creation → `pullRequests.setTargetBranch` is unsupported (or UNVERIFIED if another endpoint exists; none found in `[v5-spec]`).
- **Draft:** `draft` is a boolean on create and PATCH; no separate publish/draft endpoint needed. `pullRequests.draft` supported.
- **Merge methods:** API supports `merge`, `squash`, `rebase` via `merge_method` and repo-level enable/default settings exist on PATCH `/repos/{o}/{r}`; however those flags were not returned in live Project, so runtime per-repo merge-method availability cannot be read from the Project payload (`merge_enabled` etc. are write-only/absent) → **UNVERIFIED** how disabled methods surface (likely API error). `pullRequests.merge`/`mergeSquash`/`mergeRebase` supported at host level.
- **Merge queue:** no merge-queue concept/endpoint → `pullRequests.mergeQueue` unsupported.
- **Close/reopen:** via PATCH `state=closed|open`; no dedicated close/reopen endpoints, no state reason; reopen behavior on merged PRs is **UNVERIFIED**.
- **Commit message:** canonical `MergePullRequestInput.commitMessage` maps to Gitee `title` + `description` split (Gitee has two fields, no single commit message field); `deleteSourceBranch` maps to `prune_source_branch`; `close_related_issue` exists. No SHA guard (merge races possible).
- **Issue auto-fill / dependencies:** `issue` auto-fills PR title/body from an issue; `ref_pull_requests` / `ref_pull_request_numbers` model PR dependencies (host-only, raw). `security_hole` creates a private PR (host-only). `close_related_issue` and `prune_branch` are host-only behaviors.
- **PR list filters vs canonical:** canonical supports `state`, `head`, `base`, `labels`, `author`, `draft`, order/limit/cursor. Gitee supports all except `draft` (no draft filter parameter in `GET /pulls`); client-side filtering would be needed for `draft` (or mark unsupported). `order` maps to Gitee `sort`+`direction` (sort values are Gitee-specific). `pullRequests.list` response has `Link` pagination but no total count.

### 3.3 Canonical `PullRequest` mapping

| Canonical field | Gitee PR field / derivation | Gap |
|---|---|---|
| `id` | `id` | stringify. |
| `uid` | decide: Gitee-native `owner/name!{number}` vs canonical `owner/name#{number}` | **Spec decision needed.** Gitee UI/default merge text uses `!{number}` (e.g. "Merge pull request !14"); canonical `PullRequest.uid` table currently uses `#` for GitHub and `!` for GitLab. |
| `host` | constant | add `gitee` to HostId. |
| `repo` | parent repo context or `base.repo` | `base.repo` is a full Project in live payload. |
| `number` | `number` | integer, separate from issue numbers. |
| `title` / `body` | `title` / `body` | `body_html` is host-only. |
| `state` | `state` | live `closed`/`merged`; canonical open/closed/merged direct. |
| `isDraft` | `draft` | direct. |
| `author` | `user` | UserBasic → Actor. |
| `assignees` | — | **No distinct PR assignee field.** Gitee `assignees[]` means reviewers; `testers[]` is extra. Canonical assignees likely `[]`/unrepresentable; do not silently map reviewers into assignees. |
| `reviewers` | `assignees[]` (UserAssignee) | Semantic mismatch: Gitee labels them 审查人员/assignees. `testers[]` has no canonical slot → raw. `api_reviewers` schema field absent live. |
| `labels` | `labels[]` (Label objects) | Inline objects, same shape as label endpoint. |
| `milestone` | `milestone` (Milestone object) | Map to MilestoneRef; PR writes use `milestone_number` (int), unlike issue writes (`milestone`). |
| `sourceRef` | `head.ref` | live object (schema says string!). |
| `sourceSha` | `head.sha` | live object; schema drift. |
| `sourceRepo` | `head.repo` (full Project) | live object; for deleted forks null/absent handling **UNVERIFIED**. |
| `targetRef` | `base.ref` | live object. |
| `targetSha` | `base.sha` | live object. |
| `createdAt` / `updatedAt` / `closedAt` / `mergedAt` | `created_at` / `updated_at` / `closed_at` / `merged_at` | +08:00 → UTC normalization. |
| `mergedBy` | — | **Not exposed** → null/unrepresentable. |
| `mergeCommitSha` | — | **Not exposed** → null/unrepresentable; merge response is untyped. |
| `url` | `html_url` | Browser URL. |
| `commentsCount` | — | No count field on PR; canonical nullable. Could be derived by paginating PR comments, but that includes diff comments unless filtered → expensive and UNVERIFIED; recommend null. |
| `locked` | `locked` | bool. |
| `raw` | whole PR payload | Includes `diff_url`, `patch_url`, `issue_url`, `commits_url`, `review_comments_url`, `comments_url`, `close_related_issue`, `prune_branch`, `assignees_number`, `testers_number`, `testers`, `ref_pull_requests`, `security_hole`, `mergeable`, `can_merge_check`, `_links`, etc. |

Also notice live `PullRequest` payload **omits** `api_reviewers` / `api_reviewers_number` listed in the schema and has no `comments` count; use live shape for fixtures.

---

## 4. Issues

### 4.1 Endpoints and write parameters

| Operation | Method & path | Request / response `[v5-spec]` |
|---|---|---|
| List repo issues | `GET /v5/repos/{owner}/{repo}/issues` | Query: `state=open\|progressing\|closed\|rejected\|all` (default open), `labels` comma, `sort=created\|updated`, `direction=asc\|desc`, `since` ISO8601, `page`, `per_page`, `schedule`/`deadline`/`created_at`/`finished_at` date-range filters, `milestone` (title or `none`/`*`), `assignee` (username or `none`/`*`), `creator`, `program`, `q`, `security_hole`. Array of Issue. |
| Get issue | `GET /v5/repos/{owner}/{repo}/issues/{number}` | `{number}` is a **string**, case-sensitive, no `#` prefix (live e.g. `IL430Z`). Issue. |
| Create issue | `POST /v5/repos/{owner}/issues` | **Path is owner-only** (not `/repos/{owner}/{repo}`); formData `repo` (optional per spec) + required `title`; optional `issue_type`, `body`, `assignee` (single 负责人 personal path), `collaborators` (协助者 comma), `milestone` (int sequence), `labels` (comma names 2-20 chars), `program`, `security_hole` (private issue), `cve_id`, `parent_id` (parent task id), `branch`. 201 Issue. |
| Update issue | `PATCH /v5/repos/{owner}/issues/{number}` | **Owner-only path**; formData `repo` (optional per spec) + `title`, `state=open\|progressing\|closed`, `body`, `assignee`, `collaborators`, `milestone` (int), `labels` (comma), `program`, `security_hole`, `cve_id`, `parent_id`, `branch`. 200 Issue. No `rejected` in PATCH enum. |
| Set labels | `GET/POST/PUT/DELETE /v5/repos/{owner}/{repo}/issues/{number}/labels`; `DELETE .../labels/{name}` | POST/PUT take **JSON body array of label-name strings** (201/200); GET array of Label; DELETE clears all; DELETE by `{name}` allows comma-separated names; 204. |
| Linkage | `GET /v5/repos/{owner}/issues/{number}/pull_requests?repo=`; `GET /v5/repos/{o}/{r}/pulls/{number}/issues`; `GET /v5/repos/{owner}/issues/{number}/operate_logs` | Linked PRs, linked issues, operation logs. |
| Cross-repo lists | `GET /v5/user/issues`, `/v5/orgs/{org}/issues`, `/v5/issues`, `/v5/enterprises/{enterprise}/issues` | Exist in spec; enterprise get/patch: `GET/PATCH /v5/enterprises/{enterprise}/issues/{number}`; enterprise comments/labels/PR lists exist. Details beyond paths **UNVERIFIED**. |
| Lock / transfer / close reason / due date / priority / issue types / weight | — | **No lock endpoint/field; no transfer endpoint; no close-reason field; no dueDate/deadline write param; no priority write param; no update of `issue_type`; no weight field/endpoint; no issue-types listing endpoint in v5 repo API.** All are absent from the POST/PATCH parameter lists and path list `[v5-spec]`. |

### 4.2 Observed issue shape and critical number-type finding

Live response `[live-issue-list]`, `[live-issues-link]`, `[live-issue-comments]`:

- `number` is a **string code**, not a number: observed `"IL430Z"` and `"IL3N29"` (older Gitee issue numbers are also `I...`-style codes). Canonical `Issue.number: number`, `Comment.parent.number: number`, and `uid` templates assume numeric sequences. This is a **breaking canonical-model gap**: either widen `Issue.number`/`Comment.parent.number` to `string` (recommended) or add a separate host-number field; all path/selector handling must accept alphanumeric strings case-sensitively. Issue numbers and PR numbers are **separate namespaces** (issues: string code; PRs: integer sequence).
- Issue fields observed/spec: `id` (int), `repository_url`, `labels_url`, `comments_url`, `html_url`, `parent_url`, `number` (string), `parent_id`, `depth`, `state` (string), `title`, `body`, `body_html`, `user`, `labels[]` (Label objects), **`assignee` single UserBasic** (not array), **`collaborators[]`** (UserBasic; "协助者" ≠ assignees), `repository` (Project), `milestone`, `created_at`, `updated_at`, `plan_started_at`, `deadline`, `finished_at`, `scheduled_time` (estimated duration int), `comments` (count int), `priority` (0-4: 0 unspecified, 1 unimportant, 2 minor, 3 major, 4 severe), `issue_type`/`issue_type_detail` (IssueType: `{id,title,template,ident,color,is_system,created_at,updated_at}`), `issue_state`/`issue_state_detail` (IssueState: `{id,title,color,icon,command,serial,created_at,updated_at}`), `program`, `security_hole` (bool: private issue), `cve_id`, `branch`, `issue_state_detail`. Live sample also includes both `issue_type` and `issue_type_detail`, `issue_state` and `issue_state_detail` (schema lists only `issue_type_detail`/`issue_state_detail` for some).
- `GET /issues/{number}` path param is documented as string, case-sensitive, no `#` `[v5-spec]`.
- `POST`/`PATCH` owner-only paths with optional `repo` form field are a route quirk: a client that follows canonical `/repos/{owner}/{repo}/issues` for writes will get 404/method errors; and omitting `repo` when the owner has multiple repos is likely invalid (spec marks `repo` optional, behavior not documented → **UNVERIFIED**).

### 4.3 State, close, and lifecycle mapping

| Gitee state (read/query) | Gitee PATCH | Canonical mapping (proposed) | Notes |
|---|---|---|---|
| `open` | `open` | `open` | direct. |
| `progressing` | `progressing` | `open` | Gitee workflow "进行中"; canonical has no progressing state → collapse to open, preserve raw; **UNVERIFIED** exact semantics/enterprise-only? |
| `closed` | `closed` | `closed` | direct; `finished_at` may serve as closed time but is documented as completion time; **UNVERIFIED** whether it is always close timestamp. |
| `rejected` | not writable via PATCH (query only) | `closed` (stateReason unavailable) | Rejected is a Gitee workflow outcome; canonical `StateReason` has no rejected value. |
| `all` | — | list filter only | Canonical `IssueListOptions.state: 'open'` will not match `progressing` if sent as Gitee `state=open`; adapter must map/filter carefully or use multiple queries; spec decision needed. |

- `Issue.stateReason` (`completed|not_planned|reopened`) is **unrepresentable**; Gitee has no `state_reason` field. `issue_state_detail` is a custom workflow state and must stay in `raw`.
- `Issue.closedAt`: Gitee Issue has no `closed_at` field; `finished_at` exists (live closed issue had it, value equal to `updated_at` in sample). Mapping `finished_at` → `closedAt` is plausible for completed/closed issues but its semantics are **UNVERIFIED**; safest is null unless confirmed.
- `Issue.closedBy`: no field → null/undefined.
- `Issue.locked`: no lock field/endpoint; canonical always `false` (but cannot report locked).
- `Issue.commentsCount`: `comments` int (live 1) → direct.
- `Issue.assignees`: Gitee has one `assignee` (UserBasic or null) plus `collaborators[]`. Canonical `assignees: Actor[]` can represent 0 or 1 assignee only; multi-assignee is unrepresentable. `collaborators` is a distinct role → raw/host-only. Creates/updates take `assignee` single path; `collaborators` comma paths.
- `Issue.url`: `html_url`; `author`: `user`; `repo`: `repository` Project or URL context; labels: inline Label objects; milestone: Milestone object.
- `Issue.stateReason`, `Issue.closedBy`, `Issue.locked` are absent/unrepresentable as above; `Issue.isInternal` appears in 04 §6.1 but not in 02 §2.9's interface (spec inconsistency — see §8.3).

### 4.4 Capability-specific issue operations

| Capability | Gitee support | Details |
|---|---|---|
| `issues.list` / `.get` / `.create` / `.update` | supported (with caveats) | Owner-only create/update paths + repo form field; issue number is a string; no `rejected` PATCH; API state/host fields beyond canonical. |
| `issues.close` / `.reopen` | supported (partial semantics) | PATCH `state=closed` / `state=open`; `progressing`/`rejected` workflow states collapse; no close reason. |
| `issues.lock` | **unsupported** | No lock endpoint or field. |
| `issues.transfer` | **unsupported** | No transfer endpoint in v5. |
| `issues.closeReason` | **unsupported** | No state-reason field; `rejected` is a workflow state, not canonical reason. |
| `issues.dueDate` | **partial/read-only** | Read `deadline` (+ `plan_started_at`, `scheduled_time`, `finished_at`); **no create/update write parameter** in v5 → cannot set due date through API. Canonical `CreateIssueInput.dueOn`/`UpdateIssueInput.dueOn` cannot be honored. |
| `issues.internal` | partial/analogous | `security_hole` bool = private issue (私有 issue) on create/PATCH; repo setting `security_hole_enabled`. It is a security/private flag, not a general confidential-issue flag; no internal comments. Canonical `Issue.isInternal` is not in the 02 interface; map `security_hole` to capability/raw with a spec decision. |
| `issues.types` | partial | `issue_type` accepted on **create** only; read via `issue_type_detail`; **no update** of type and **no v5 repo issue-types listing endpoint** (enterprise API v8 has issue_types). Canonical type field absent; host-only/raw with degrade. |
| `issues.priority` | read-only | `priority` 0-4 read; **no create/update parameter** in v5. Canonical `issues.priority` write unsupported/read-only raw. |
| `issues.weight` | **unsupported** | No field/endpoint. |

---

## 5. Comments

### 5.1 Issue comments

| Operation | Method & path | Details `[v5-spec]` |
|---|---|---|
| List on issue | `GET /v5/repos/{o}/{r}/issues/{number}/comments` | Query `since`, `page`, `per_page`, `order=asc\|desc` (default asc); response `Note[]`; 404 documented possible. |
| Create on issue | `POST /v5/repos/{o}/{r}/issues/{number}/comments` | formData `body` required; 201 `Note`. |
| Get / update / delete | `GET/PATCH/DELETE /v5/repos/{o}/{r}/issues/comments/{id}` | PATCH formData `body` required (200 Note); DELETE 204. |
| Repo-wide comments | `GET /v5/repos/{o}/{r}/issues/comments` | `sort=created\|updated`, `direction`, `since`, page/per_page; array of Note. |
| Enterprise issue comments | `GET /v5/enterprises/{enterprise}/issues/{number}/comments` | Read-only path exists in v5 spec; details **UNVERIFIED**. |

`Note` schema (`[v5-spec]`): `id`, `body`, `body_html`, `user` (UserBasic), `source` (string), `target` (object), `created_at`, `updated_at`, `in_reply_to_id`, `in_reply_to_user` (UserBasic). Live issue comment sample had keys `{id, body, user, source, target, created_at, updated_at}` (did not include `body_html` or reply fields) `[live-issue-comments]`. `source`/`target` semantics are undocumented; keep in raw.

### 5.2 Pull request comments / review comments

| Operation | Method & path | Details `[v5-spec]` |
|---|---|---|
| List PR comments | `GET /v5/repos/{o}/{r}/pulls/{number}/comments` | Query `page`, `per_page`, `direction=asc\|desc`, `comment_type=diff_comment\|pr_comment` (代码行评论 / PR 普通评论), `resolved` bool (when supplied, returns only diff comments; filter by resolved state). |
| Create PR comment | `POST /v5/repos/{o}/{r}/pulls/{number}/comments` | formData `body` required; optional `commit_id`, `path`, `position` (diff-position anchor → 代码行评论). Response schema `PullRequestComments`, 201. |
| Get / update / delete PR comment | `GET/PATCH/DELETE /v5/repos/{o}/{r}/pulls/comments/{id}` | PATCH formData `body` required; GET/PATCH return `PullRequestComments`; DELETE 204. |
| Resolve / unresolve diff comment | `PUT /v5/repos/{o}/{r}/pulls/comments/{id}/resolve`; `.../unresolve` | 200; only diff-anchored comments. |
| Also present (not canonical) | commit comments `GET/PATCH/DELETE /v5/repos/{o}/{r}/comments/{id}`, `GET/POST /commits/{sha}/comments`, `GET /repos/{o}/{r}/comments` | Commit-level comment APIs exist; out of scope. |

`PullRequestComments` schema (`[v5-spec]`): `url`, `id`, `path`, `position`, `original_position`, `new_line`, `commit_id`, `original_commit_id`, `user`, `created_at`, `updated_at`, `body`, `html_url`, `pull_request_url`, `_links`, `comment_type`, `diff_position_id` (null for normal comments), `resolved` (null for normal comments), `in_reply_to_id`. This is a different schema from `Note`: it carries `html_url` and diff anchors but no `body_html`.

### 5.3 Canonical `Comment` mapping and gaps

Canonical `Comment` covers **discussion comments only**; diff-anchored review comments are a distinct host concept and the v1 spec currently marks `comments.review` unsupported on GitHub and GitLab, reachable only via `raw` (`02` §5.4, `04` §4.4). For Gitee:

| Canonical field | Gitee mapping | Gap |
|---|---|---|
| `id` | `id` | stringify. |
| `uid` | `<repo>#<parent-number>/comments/<id>` | Works with PR int number, but issue `parent-number` is a string code (IL430Z); template allows it. |
| `host` | constant | add `gitee`. |
| `repo` | URL/context repository | |
| `parent.kind` | `issue` for issue endpoints; `pull_request` for PR endpoints with `comment_type=pr_comment` | For PR comment lists, filter `comment_type=pr_comment` to exclude diff comments from canonical Comment. |
| `parent.number` | issue string number / PR integer | Canonical currently typed `number`; issue side breaks (§4.2). |
| `parent.uid` | derived | |
| `author` | `user` (UserBasic) | |
| `body` | `body` | `body_html` host-only; live issue comment has no `body_html` in sample. |
| `createdAt` / `updatedAt` | `created_at` / `updated_at` | normalize +08:00 → UTC. |
| `url` | issue Note: **no URL field**; PR comments: `html_url` (or construct) | Issue comment URL is absent from Note/target sample; canonical allows null; constructing `.../issues/<number>#note-<id>` is **UNVERIFIED** in Gitee UI and not documented. Use `html_url` where present (PR comments), otherwise null or verified anchor. |
| `isSystem` | — (no field; system events are separate operate_logs) | Canonical `false`; if Gitee ever returns system notes in comment lists (UNVERIFIED), they would be misclassified; `isSystem` unrepresentable. |
| `isInternal` | — (no confidential comment flag) | Always `false`; `comments.internal` unsupported. Private issues/PRs exist via `security_hole`, but that is parent-level, not comment-level. |
| `inReplyToId` | schema has `in_reply_to_id` (Note and PullRequestComments) + `in_reply_to_user` | Read field potentially representable; **no create parameter** documents how to set a reply (`POST .../comments` only takes body/diff anchor) → reply creation is **UNVERIFIED/unsupported**; live issue comment sample had no reply field. `comments.replies` should be partial/unsupported (degrade to top-level) pending verification. |
| `raw` | whole Note / PullRequestComments payload | includes `source`, `target`, `body_html`, diff fields, `resolved`, `diff_position_id`, etc. |

Other comment gaps:

- **PR diff comments / review comments** are supported by Gitee (`comment_type=diff_comment`, `commit_id`/`path`/`position`, resolve/unresolve) and are available through raw, but they are not canonical `Comment`s and `comments.review` is `unsupported` by the current canonical capability matrix (though Gitee exposes the underlying functions). If the spec later admits review comments, Gitee can map them; until then, exclude them from canonical lists or expose via raw.
- **Issue comment write restrictions:** repo `issue_comment` (default false; allow comments on closed issues) and `can_comment` affect whether a closed issue accepts comments; adapter should feature-detect/respect these (`[v5-spec]` Project fields).
- **Counts:** Issue has `comments` count; PR has none. Canonical `PullRequest.commentsCount` is nullable and should be null (or computed via paginated pr_comment list, expensive/UNVERIFIED).
- **Edit/delete:** Both issue comments (`/issues/comments/{id}`) and PR comments (`/pulls/comments/{id}`) support PATCH body and DELETE 204; update/delete are destructive operations requiring permissions. Delete responses are 204 with no body.
- **Sorting:** Issue comments support `order=asc|desc` (default asc) and `since`; PR comments support `direction` (no `since` documented); ordering defaults differ between issue and PR endpoints — verify when merging lists.

---

## 6. Labels

### 6.1 Endpoints and fields

| Operation | Method & path | Details `[v5-spec]` |
|---|---|---|
| List repo labels | `GET /v5/repos/{o}/{r}/labels` | Returns **all** labels as array of Label; **no `page`/`per_page` parameters in the spec**, and live `?per_page=2` still returned all 113 labels `[live-labels]`. |
| Create label | `POST /v5/repos/{o}/{r}/labels` | formData required `name`, `color` (6-digit hex, e.g. `000000`); 201. |
| Get label | `GET /v5/repos/{o}/{r}/labels/{name}` | 200 Label. |
| Update label | `PATCH /v5/repos/{o}/{r}/labels/{original_name}` | formData optional `name` (new name), `color` (new color); 200. |
| Delete label | `DELETE /v5/repos/{o}/{r}/labels/{name}` | 204. |
| Set labels on issue | `GET/POST/PUT/DELETE /v5/repos/{o}/{r}/issues/{number}/labels`; `DELETE .../labels/{name}` | POST/PUT use **JSON array body** of label-name strings (e.g. `["feat","bug"]`); POST adds (201), PUT replaces all (200), DELETE clears all (204), DELETE `{name}` removes one or comma-separated names (204). |
| Set labels on PR | `GET/POST/PUT /v5/repos/{o}/{r}/pulls/{number}/labels`; `DELETE /pull/{number}/labels`; `DELETE /pulls/{number}/labels/{name}` | Same JSON-array body semantics as issue labels. |
| Project labels | `GET/POST/PUT/DELETE /v5/repos/{o}/{r}/project_labels` | Separate resource (`ProjectLabel {id,name,ident}`); not issue labels; relation to canonical `topics` **UNVERIFIED**. |
| Enterprise labels | `GET /v5/enterprises/{enterprise}/labels`; `GET .../labels/{name}` | Read endpoints in v5 spec; write paths were not found (repo paths may manage them). |

`Label` schema: `id`, `color`, `name`, `repository_id`, `url`, `created_at`, `updated_at` `[v5-spec]`. There is **no `description` and no `default`/`is_default` field**. Live label: `color` is bare 6-hex (`"767676"`), `name` can be Unicode/numeric, `url` is `https://gitee.com/api/v5/enterprises/oschina/labels/<name>`, and `repository_id` was `1` for a repo with id `151` `[live-labels]` — suggesting **labels in an enterprise-owned repo are enterprise/namespace-scoped**, not repo-scoped (label URL uses `/enterprises/oschina/labels/...`). The exact label ownership model for personal vs enterprise repos is **UNVERIFIED**; do not assume `repository_id` equals the Project id. Also note `GET /repos/{o}/{r}/labels` is unpaginated in practice.

### 6.2 Canonical `Label` mapping

| Canonical field | Gitee label field | Gap |
|---|---|---|
| `id` | `id` | stringify; live id e.g. `296173297` (enterprise-scoped label id?). Numeric ids are not sufficient to address labels; API addresses by **name**. |
| `uid` | `<repo>#labels/<name>` (name URL-encoded) | If labels are enterprise-shared, uid repo prefix may be misleading; flag label-scope decision. |
| `name` | `name` | name is the address (path segment); rename changes address; issue/PR label writes require names 2-20 chars and non-special characters (spec description). |
| `color` | `color` | bare 6-hex, matches canonical (strip `#` defensively). |
| `description` | — | **Unrepresentable**; Label schema/endpoints have no description. `labels.description` unsupported (or degrade by dropping on write; read `null`). Note canonical `CreateLabelInput.color` is optional but Gitee create **requires `color`** → adapter must supply a default or fail. |
| `default` | — | **Unrepresentable**; no default flag → always `false`; `labels.default` unsupported/degrade false. |
| `raw` | whole Label payload | includes `repository_id`, `url`, timestamps. |

Label resolution (§5.6) is not needed for Gitee because issue/PR payloads carry inline **Label objects** (live issue/PR labels arrays are objects when non-empty; schema `labels` is Label array) `[v5-spec]`, `[live-issue-list]`. Labels can still be unresolved/partial only if a payload returns strings (not observed).

Label capabilities summary:

- `labels.list` / `.get` / `.create` / `.update` / `.delete`: **supported**, with name-based addressing, required color on create, no pagination on list, and enterprise-scoped labels caveat.
- `labels.description`: **unsupported**.
- `labels.default`: **unsupported** (degrade → `default: false`).
- `labels.setOnItem`: **supported** via issue/PR label endpoints (JSON array body) and via `labels` comma field on issue/PR create/update. Clearing labels is possible (DELETE all). Setting by label **name** only; label ids not accepted.

Milestones (for `milestones.set` and `MilestoneRef`):

- `GET /v5/repos/{o}/{r}/milestones?state=open|closed|all&sort=due_on&direction=asc&page=&per_page=` → array of `Milestone`; `POST /v5/repos/{o}/{r}/milestones` formData required `title`, `due_on`; optional `state` (default open), `description`; 201. `GET/PATCH/DELETE /milestones/{number}`; PATCH requires `title` and `due_on` again (non-partial) `[v5-spec]`.
- Milestone schema: `url`, `html_url`, `number`, `repository_id`, `state`, `title`, `description`, `updated_at`, `created_at`, `open_issues`, `closed_issues`, `due_on`; live sample also had `id` = `number` = 8259 and `due_on` null `[live-milestones]`.
- `MilestoneRef`: `id` = milestone `number`/`id` (same in live), `uid = owner/name#milestones/<number>`, `title`, `description`, `dueOn` date-only (`due_on` is a timestamp/string when present; truncate to `YYYY-MM-DD` with timezone caution; null observed), `state` open/closed.
- **Clearing a milestone** on issue/PR: create/update writes take integer sequence (`milestone`/`milestone_number`); no documented "null/0 clears" semantics → **UNVERIFIED**; canonical `setMilestone(null)` may be unsupported.

---

## 7. Pagination, rate limits, errors, filtering/sorting

### 7.1 Pagination

- All standard list endpoints accept `page` (default 1) and `per_page` (default **20**, max **100**) `[v5-spec]`. Responses are **bare JSON arrays** — no `{items, total_count}` envelope and no total count field documented.
- Live issue and PR list responses include a standard `Link` header with `rel='next'` and `rel='last'` (URLs built by Gitee; they include server-added query params such as `owner`, `repo`, `sort`, `direction`) `[live-issues-link]`, `[live-pulls-list]`. No `X-Total-Count` header observed.
- Some list endpoints **ignore pagination** or have no `page`/`per_page` (notably `GET /repos/{o}/{r}/labels`; `?per_page=2` returned all 113 labels `[live-labels]`). The adapter's `Page<Label>` must therefore return a single page/all labels or document client-side slicing.
- Cursor mapping: canonical `Page`/`Cursor` can encode the numeric `page` (and/or the `Link` `rel=next` URL); there is no total count, so `hasNext` must come from `Link` or full-page heuristic. If `Link` is absent on endpoints that still support `page`, use page-length heuristic.
- Default `per_page` is 20 (canonical default may be 30 for some host adapters); adapters should set explicit `per_page` (max 100) and document clamping.

### 7.2 Rate limits

- Unauthenticated live probes returned `X-RateLimit-Limit: 60` and decrementing `X-RateLimit-Remaining` (observed 59, 49, 48 across requests); no `X-RateLimit-Reset`, `X-RateLimit-Used`, or `Retry-After` header was observed `[live-labels]`, `[live-issues-link]`, `[live-pulls-list]`.
- The authenticated quota (for personal tokens / OAuth tokens) is **UNVERIFIED**; Gitee's v5 Swagger/doc JSON publishes no numeric rate limit or rate-limit policy `[v5-spec]`.
- Behavior on quota exhaustion (HTTP 403 vs 429, body shape) and whether rate limits are per-IP vs per-token are **UNVERIFIED**. Gitee API guidance warns against excessive request frequency (observed in Gitee API docs; exact numeric threshold/citation not published in `[v5-spec]`); implement throttling/backoff and honor `X-RateLimit-Remaining`, but do not hardcode 60 as the authenticated limit.
- Live probes used no token; a production adapter must send a token and must not assume anonymous `60` applies.

### 7.3 Errors

- Observed error bodies are JSON objects with a single `message` string:
  - `401`: `{"message":"401 Unauthorized: Access token does not exist"}` `[live-401]`
  - `404`: `{"message":"Not Found Project"}` `[live-404]`
- Swagger responses mostly declare only success codes; no error schema/definitions exist, no error `code`/`errors[]` structure documented `[v5-spec]`. Some operations document 404/422 (e.g. repo list `type` conflict described as 422), but their body shapes are **UNVERIFIED**.
- OAuth token endpoint missing `User-Agent` is documented as a possible 403 `[v5-oauth]`. Rate-limit 403/429, 400/422 validation payloads, and 5xx bodies are **UNVERIFIED**.
- Canonical error mapping will have to fall back to `message` text and HTTP status; there is no Gitee error-code taxonomy to preserve. Token redaction in error bodies/logs is mandatory.

### 7.4 Filtering and sorting summary

| Resource list | Gitee filters/sorts | Canonical list-option gaps |
|---|---|---|
| Repos | `visibility`, `affiliation`, `type` (mutually exclusive warning), `sort=created\|updated\|pushed\|full_name`, `direction`, `q`, page/per_page; org/user/enterprise variants have `type`/`search` etc. | canonical `RepoListOptions.scope` (`all|owned|member`), `account`, `query`, `order`, limit/cursor map approximately; Gitee has extra `affiliation`/`type` conflicts. |
| PRs | `state`, `head`, `base`, `milestone_number`, `labels`, `author`, `assignee`, `tester`, `sort=created\|updated\|popularity\|long-running`, `since`, `direction`. | canonical `draft` filter absent; `order` needs Gitee sort mapping; extra filters host-only. |
| Issues | `state=open\|progressing\|closed\|rejected\|all`, `labels`, `sort=created\|updated`, `direction`, `since`, `milestone`, `assignee`, `creator`, `program`, `q`, `security_hole`, date-range fields. | canonical `state=open\|closed\|all` does not cleanly express `progressing`/`rejected`; `state=open` semantics need decision; canonical `search` maps to `q`; extras host-only. |
| Comments | Issue comments: `since`, `order=asc\|desc`; PR comments: `comment_type`, `resolved`, `direction`; both page/per_page. | PR diff comments must be filtered out of canonical discussion comments (`comment_type=pr_comment`); issue/PR ordering defaults differ. |
| Labels | No pagination/filter documented; list returns all labels. | `Page<Label>` limit/cursor not applicable; list all. |
| Milestones | `state`, `sort=due_on`, `direction`, page/per_page. | No canonical milestone-list capability (only `Milestones.set`). |

---

## 8. Canonical gaps and capability matrix

### 8.1 Full 40-CapabilityId matrix for Gitee

Legend: **S** supported · **P** partial (see note) · **U** unsupported. Rows follow the closed `CapabilityId` union in `04` §5.

| Capability | Gitee | Evidence / notes |
|---|---|---|
| `repos.list` | S | `/user/repos`, `/orgs/{org}/repos`, `/users/{username}/repos`, `/enterprises/{enterprise}/repos`, search repos `[v5-spec]`. |
| `repos.get` | S | `GET /v5/repos/{owner}/{repo}` `[v5-spec]`, `[live-repo]`. |
| `repos.create` | S | user/org/enterprise POST; required name; visibility via `public` 0/1/2 or `private`; personal create may only support private per spec description → caveat. |
| `repos.update` | P | PATCH requires `name` (non-partial); no `public`/`internal` fields (only `private`); merge flags accepted but not returned live; no archive. |
| `repos.archive` | U | No archived field/endpoint. |
| `repos.unarchive` | U | No endpoint/field. |
| `repos.delete` | S | `DELETE /v5/repos/{owner}/{repo}` → 204; destructive. |
| `repos.readme` | S | `GET /readme?ref=` → Content; live base64; maps to RepoReadme fields `[live-readme]`. |
| `repos.internalVisibility` | P | Create accepts `public=2` (内部开源); PATCH exposes only `private`, not `public/internal`; whether visibility transitions are allowed is UNVERIFIED. |
| `pullRequests.list` | S | `GET /pulls`; no `draft` filter; page/per_page; Link pagination. |
| `pullRequests.get` | S | `GET /pulls/{number}`. |
| `pullRequests.create` | S | `POST /pulls`; required title/head/base; draft/reviewers/labels/milestone etc.; caveat assignees setting. |
| `pullRequests.update` | P | PATCH title/body/state/milestone/labels/draft/squash/security_hole etc.; no target-branch change; no reviewer/assignee/testers on PATCH (dedicated endpoints); no milestone clear documented. |
| `pullRequests.merge` | S | `PUT /pulls/{number}/merge`; merge method default merge; no SHA guard; merge provenance absent. |
| `pullRequests.mergeSquash` | S | `merge_method=squash`; repo enable flag not readable from live Project. |
| `pullRequests.mergeRebase` | S | `merge_method=rebase`; repo enable flag not readable; merge availability per repo UNVERIFIED. |
| `pullRequests.close` | S | PATCH `state=closed`. |
| `pullRequests.reopen` | S | PATCH `state=open`; behavior on merged PRs UNVERIFIED. |
| `pullRequests.requestReviewers` | P | Dedicated `/pulls/{number}/assignees` endpoints (Gitee "审查人员"); create `assignees` may be ignored by repo setting; PATCH PR lacks reviewer field; `reset_all` admin only. |
| `pullRequests.draft` | S | `draft` on create/PATCH. |
| `pullRequests.setTargetBranch` | U | No `base`/target field on PATCH PR; only at create. |
| `pullRequests.mergeQueue` | U | No merge queue concept. |
| `issues.list` | S | Repo/owner/enterprise/user/org list endpoints; filters; `state=progressing/rejected` extras need mapping. |
| `issues.get` | S | String issue number path; case-sensitive. |
| `issues.create` | S | Owner-only path + `repo` form field; title required; issue_type on create; no dueDate/priority writes; single assignee. |
| `issues.update` | P | Title/body/state/milestone/labels/assignee/collaborators/etc.; no issue_type, priority, deadline, closeReason; `rejected` not writable. |
| `issues.close` | S | PATCH `state=closed`; no close reason. |
| `issues.reopen` | S | PATCH `state=open`. |
| `issues.lock` | U | No lock endpoint/field. |
| `issues.transfer` | U | No transfer endpoint. |
| `issues.closeReason` | U | No state-reason field; workflow `rejected` is not canonical reason. |
| `issues.dueDate` | P | Read `deadline`; no create/update parameter → write unsupported. |
| `issues.internal` | P | `security_hole` private-issue flag on create/PATCH; not general confidential; canonical Issue interface lacks `isInternal` (spec inconsistency). |
| `issues.types` | P | `issue_type` create-only; `issue_type_detail` read; no type update/list in v5 repo API; canonical no type field. |
| `issues.priority` | P | Read `priority` 0-4; no write parameter in v5; canonical no priority field. |
| `issues.weight` | U | No field/endpoint. |
| `comments.list` | S | Issue comments + PR comments; PR filter `comment_type=pr_comment` to exclude diff comments; page/per_page. |
| `comments.get` | S | Issue `/issues/comments/{id}`; PR `/pulls/comments/{id}`; schemas differ (Note vs PullRequestComments). |
| `comments.create` | S | Issue/PR POST formData `body`; PR optional diff anchor creates review comment; replies unclear. |
| `comments.update` | S | PATCH `body` required on both issue and PR comments. |
| `comments.delete` | S | DELETE both → 204; destructive. |
| `comments.replies` | P/U | `in_reply_to_id`/`in_reply_to_user` exist in schemas, but no documented create param for replies; reply write UNVERIFIED → degrade/unsupported pending verification. |
| `comments.internal` | U | No confidential/internal comment field. |
| `comments.review` | U (canonical) / raw available | Gitee supports diff comments (`comment_type=diff_comment`, commit_id/path/position, resolve/unresolve), but canonical §5.4/04 currently excludes review comments and marks capability unsupported for all hosts; reachable via raw only. |
| `labels.list` | S | All labels array, no pagination; enterprise-scope anomaly. |
| `labels.get` | S | By name. |
| `labels.create` | S | POST formData name + **required** color; description unavailable. |
| `labels.update` | S | PATCH `/labels/{original_name}`, optional new name/color; no description. |
| `labels.delete` | S | DELETE by name. |
| `labels.description` | U | No description field/param. |
| `labels.default` | U | No default flag; always false (degrade). |
| `labels.setOnItem` | S | Issue/PR label endpoints (JSON array body) + comma labels on create/update; names only; clearing supported. |
| `assignees.set` | P | Issue: single `assignee` only (no multi); PR: Gitee `assignees` means reviewers, not canonical assignees; PR testers extra. |
| `milestones.set` | S | Issue `milestone` int / PR `milestone_number` int; milestone CRUD endpoints; clear semantics UNVERIFIED. |
| `hostSideSearch` | S/P | `/v5/search/issues` (q, repo, label, state, author, assignee, language, sort/order), `/search/repositories`, `/search/users`; issue list also has `q`. No PR-specific search endpoint; scope limits vs canonical `hostSideSearch` need alignment. |

### 8.2 Field-level unrepresentable fields and host-only concepts

For Gitee, the following canonical requirements cannot be fully represented:

- **Issue identity is non-numeric:** canonical `Issue.number`/`Comment.parent.number` are `number`; Gitee issue numbers are string codes (`IL430Z`). Must change canonical model or add a host-number field. Also issue path selectors require case-sensitive strings, not numbers.
- **PullRequest:** `mergedBy`, `mergeCommitSha` unrepresentable; `commentsCount` no count; canonical `assignees` semantic hole (Gitee assignees = reviewers); no `mergeable_state`/detailed mergeability; no target-branch update; no SHA merge guard; `api_reviewers` schema field absent live.
- **Issue:** `stateReason`, `closedBy`, `locked`, `weight` unrepresentable; `dueDate` and `priority` read-only; multi-assignee unrepresentable (single assignee); `isInternal` only analogous via `security_hole`; `issue_type` create-only/no list; `closedAt` no `closed_at` (finished_at semantics UNVERIFIED).
- **Comment:** `isSystem` false, `isInternal` false; issue comment URL absent; reply create undocumented (`inReplyToId` read maybe); PR diff comments excluded from canonical Comment; PR comments use different schema (`PullRequestComments`) than issue `Note`.
- **Label:** `description` and `default` unrepresentable; no pagination; color required on create (canonical optional); label scope may be enterprise-level (live `url`/`repository_id` anomaly); no default-label concept documented.
- **Repo:** `isArchived`, `isDisabled`, `isTemplate`, structured `license` object, `topics` unrepresentable/unverified; `defaultBranchProtected` requires extra branch GET (representable read-only); `visibility` update limited to `private`; `watchers` available via `watchers_count`; `openIssues` counting semantics UNVERIFIED; `name` vs `path` and `owner` namespace-vs-user, `html_url` clone-style need mapping decisions.
- **Host-only Gitee concepts (raw):** `testers`/`testers_number`, `api_reviewers` semantics, `ref_pull_requests`, `prune_branch`, `close_related_issue`, `security_hole`, `cve_id`, `program`, `parent_id`/`depth` (sub-issues), `issue_state_detail`/workflow state, `issue_type_detail`, `priority` levels, `deadline`/`plan_started_at`/`scheduled_time`, `branch` link, `collaborators`, `operate_logs`, PR approval/test actions, diff review comments/resolve, commit comments, check-runs, releases, webhooks, project_labels, repo subscription, pages, pages/wiki flags beyond canonical.

### 8.3 Canonical-spec inconsistencies exposed by Gitee

- `Issue.isInternal` appears in `04` §6.1 and capability matrix but is **not present in the `Issue` interface in `02` §2.9`**.
- `issues.dueDate`, `issues.priority`, `issues.weight`, `issues.types` are capabilities, but `Issue` in `02` has no `dueDate`/`priority`/`weight`/type fields; 04 says GitLab stores these in raw. Mapping decisions for Gitee must clarify whether these capabilities are pure write/read host extensions or require canonical fields.
- `comments.review` is in the capability union but the matrix marks it unsupported on both hosts and says review comments are raw-only; Gitee has concrete diff-comment APIs that should be documented as raw surface (or a future capability extension, not silently canonical).
- `HostId` is currently `'github' | 'gitlab'`; adding `'gitee'` also requires extending `RawEnvelope.source` (`'github.rest' | 'github.graphql' | 'gitlab.rest'` currently), capability matrix, and CLI/error host cases.

---

## 9. Version and edition differences

### 9.1 Gitee.com OpenAPI v5 (the surface this brief targets)

- Base `https://gitee.com/api/v5`; Swagger `info.version` **5.4.93**, 177 paths, 83 definitions `[v5-spec]`, `[v5-swagger]`.
- v5 includes both repo-scoped APIs and some enterprise-scoped APIs under `/v5/enterprises/{enterprise}/...` (repos, issues, labels, members, etc.). The v5 enterprise issue endpoints (`GET/PATCH /v5/enterprises/{enterprise}/issues/{number}`) may use enterprise work-item behaviors; detailed semantics **UNVERIFIED**.
- No `deprecated: true` fields in the v5 schema; `Project.stared` description states it is deprecated and always false (live payload omitted it) `[v5-spec]`, `[live-repo]`. No public v5 changelog was found; version skew is visible through schema/live drift (see §10).
- Gitee API terms/overview state v5 generally follows GitHub API v3 conventions ("API V5接口使用方式以及Url都参照GitHub") and warns against abuse/too-fast requests `[v5-oauth]`/Gitee API docs; however this brief's source checks found no numeric rate limit there.

### 9.2 Gitee Enterprise OpenAPI v8 (separate, not drop-in)

- Spec: `[v8-spec]` (`https://gitee.com/api/v8/doc_json`, also `[v8-spec-alt]`); title "Gitee Open API", version **0.1.383**, host `api.gitee.com`, basePath `/enterprises`, schemes `https`, 373 paths, 204 definitions `[v8-spec]`.
- Enterprise control-plane/work-item model: paths like `/{enterprise_id}/projects`, `/projects/{project_id}/issues`, `/projects/{project_id}/pull_requests`, `/projects/{project_id}/pull_requests/{pull_request_id}` (+ `/assign`, `/draft`, `/merge`, `/notes`, `/commits`, `/files`), `/{enterprise_id}/issues`, `/labels`, `/milestones`, `/issue_types`, `/issue_states`, `/issue_types/{id}/workflow`.
- Differences that prevent treating v8 as a v5 alias: numeric enterprise/project IDs vs v5 owner/repo path; PR state enum uses **`opened`** (not v5 `open`) alongside `closed|merged`; project lookup uses string id/path with `qt=path`; list responses are envelopes rather than v5 bare arrays in places; issue types/workflows/milestones are enterprise-level resources.
- Enterprise MCP server defaults to `https://api.gitee.com/enterprises` and can be pointed at another enterprise instance via `--api-base` / `GITEE_ENT_API_BASE`; it uses a separate MCP enterprise token `[ent-mcp]`, `[ent-blog]`.
- Recommendation: implement Gitee.com v5 as the `gitee` host; do not fold v8 into the same adapter without a separate capability/edition story.

### 9.3 Self-hosted / private deployment / other products

- Gitee 专业版 / private deployment marketing claims OpenAPI + WebHook support `[premium]`, `[pro]`; exact API base URL, version, and v5 compatibility of self-hosted instances are **UNVERIFIED** (no public instance API spec found). Treat self-hosted as a separate edition requiring capability probing/config before claiming parity.
- Gitee Team (`team.gitee.cn`) publishes a separate OpenAPI documentation tree `[team-api]`; its API version/base and relationship to gitee.com v5 are **UNVERIFIED**; out of scope for the v1 `gitee` host unless a separate edition decision is made.
- Gitee Enterprise billing/package differences (`[ent-billing]`) affect feature availability (e.g. enterprise features/premium tiers); which v5 endpoints require paid tiers is **UNVERIFIED**.

---

## 10. Testing implications

### 10.1 What the OpenAPI document is (and is not) good for

- `[v5-spec]` is usable for **endpoint/path/method/parameter inventory** (177 paths, 83 definitions) and for enum/filter documentation.
- It is **not a safe response fixture source**:
  - Definitions have **no `required` arrays** and no error schemas.
  - **PR `head`/`base` schema type is `string`, while live payloads return objects** `{label,ref,sha,user,repo}` `[live-pulls-list]`, `[live-merged-list]`.
  - Live PR payload omitted `api_reviewers`/`api_reviewers_number` listed in schema and has no `comments` count.
  - Live Project payload had extra fields not in schema (`gvp`, `paas`, URL templates, etc.) and omitted schema fields (`watched`, `stared`); merge settings accepted by PATCH were absent.
  - Live Issue payload has extra alias fields (`issue_type`, `issue_state`) alongside `issue_type_detail`/`issue_state_detail`; `number` is a string code.
  - Live Note sample lacked `body_html`/`in_reply_to_id` listed in schema; `PullRequestComments` is a separate schema from `Note`.
  - Therefore fixtures must be captured from live responses (or generated from live-recorded JSON) and validated against the **live shape**, not just Swagger definitions.

### 10.2 Primary test fixtures and observations to encode

- **Auth/token tests:** token passed as `access_token` query on GET and form field on writes; invalid token → 401 body `{"message":"401 Unauthorized: Access token does not exist"}` `[live-401]`; missing `User-Agent` on OAuth token exchange can 403 `[v5-oauth]`; OAuth access token expiry ~1 day and refresh flow `[v5-oauth]`; redact tokens. No header-auth assumption (UNVERIFIED).
- **Error fixtures:** 404 repo body `{"message":"Not Found Project"}` `[live-404]`; success statuses 200/201/204; merge probe 204/404; other statuses UNVERIFIED.
- **Pagination fixtures:** issue and PR list `Link` headers with `rel='next'`/`rel='last'` `[live-issues-link]`, `[live-pulls-list]`; `X-RateLimit-Limit`/`X-RateLimit-Remaining` headers; labels endpoint ignores `per_page` `[live-labels]`.
- **Path quirks to test:** issue create/update use `/v5/repos/{owner}/issues` (+ optional `repo` form field), not `/repos/{owner}/{repo}/issues`; issue path `{number}` accepts case-sensitive strings like `IL430Z`; label PATCH uses `{original_name}`; DELETE comments/labels by name; PR labels POST/PUT use JSON array body while most writes are formData.
- **Number/ID tests:** alphanumeric issue numbers (`IL430Z`, `IL3N29`), PR integer sequence, separate issue/PR namespaces, enterprise label ids / `url` pointing to `/enterprises/.../labels/...`, milestone `id`==`number` in live sample, Project `id` 151 vs label `repository_id` 1.
- **Time normalization:** live timestamps are `+08:00` ISO 8601; canonical requires UTC `Z` (`02` §2.1), so test UTC conversion and date-only truncation for `due_on`/`deadline`.
- **Feature/edition tests:** enterprise namespace repo (`oschina/git-osc`) vs personal repo (UNVERIFIED personal payload specifics); `security_hole` private issue/PR; repo flags (`has_issues`, `pull_requests_enabled`, `has_wiki`, `issue_comment`); no discussions; no archive; no merge queue.
- **Write-encoding tests:** form-urlencoded requests for formData ops; JSON array bodies for issue/PR label endpoints; OAuth token endpoint form-urlencoded + `User-Agent`; PATCH repo requires `name` (non-partial) and rejects/handles omitted name.
- **Mocking/recording:** no official Gitee sandbox/test host was found → **UNVERIFIED** whether a sandbox exists. Use recorded live fixtures with HTTP interception for adapter contract tests, plus optional live smoke tests against a dedicated throwaway Gitee account/repo; keep requests rate-limit-aware (observed anonymous 60; authenticated quota UNVERIFIED) and never log tokens. Avoid destructive endpoint tests (repo/comment/label deletion) against shared repos.

---

## Where this brief meets the existing spec

- **`docs/spec/sections/02-canonical-model.md`**: §2.1 HostId/IsoDateTime/Visibility, §2.3 Actor, §2.4 RepoRef, §2.5 MilestoneRef, §2.6 Label, §2.7 Repo, §2.8 PullRequest, §2.9 Issue, §2.10 Comment, §2.11 host-only concepts, §2.12 RepoReadme; mapping rules §4 and tables §5.1-§5.6. Gitee requires extending HostId and RawEnvelope.source, resolving Issue.number string vs number, PR uid notation, PR assignees/reviewers semantics, and field gaps listed in §8.
- **`docs/spec/sections/04-provider-interface.md`**: §4.1-§4.5 Provider interfaces (Repo/PullRequest/Issue/Comment/Label inputs and options); §5 closed 40-CapabilityId union; §6 capability matrix and §6.1 unrepresentable fields; §7 write direction. Gitee capability rows are in §8.1; route quirks (owner-only issue writes, formData vs JSON label bodies), name-based labels, single issue assignee, no target-branch/merge queue, and missing issue number numeric type must be reflected in adapter/capability descriptors.
- **`docs/spec/sections/07-cli.md`** §4.4 pagination: Gitee has page/per_page + Link headers, no total count; labels unpaginated. Cross-host PR selector `!number` already aligns with Gitee's native `!` notation; issue selectors must allow alphanumeric codes (`IL430Z`), not just integers.
- **`docs/spec/sections/09-errors.md`**: Gitee error messages are plain `message` strings with HTTP status (only 401/404 observed); no error code taxonomy; OAuth 403 User-Agent case; token redaction; rate-limit header handling; capability errors for unsupported operations (archive, lock, transfer, closeReason, weight, mergeQueue, setTargetBranch, labels.description/default, etc.) must be raised before requests per `CapabilityUnsupportedError` rules.
- **`docs/research/api-parity.md`**: same per-resource comparison + gap format, `UNVERIFIED` convention, and spec cross-references.

## Design-relevant gaps / TBDs for spec decisions

1. **Add `gitee` to `HostId`** and `RawEnvelope.source`; add Gitee column/capability rows and CLI/error host handling.
2. **Issue number type:** widen canonical `Issue.number` (and `Comment.parent.number`) to `string` or add a host-native string number; decide how `#` selectors/uid templates handle alphanumeric codes and case sensitivity.
3. **PR uid notation:** choose Gitee native `owner/name!<number>` vs canonical `#<number>`; align CLI selectors.
4. **PR roles:** decide canonical mapping of Gitee `assignees` (=审查人员) to `reviewers`, define `assignees` as unrepresentable/host-only, and place `testers` in raw; specify reviewer write caveats (repo setting, `reset_all` admin).
5. **Unrepresentable-field declaration:** PR `mergedBy`/`mergeCommitSha`/`commentsCount`; Issue `stateReason`/`closedBy`/`locked`/`weight`/multi-assignee; Label `description`/`default`; Repo `isArchived`/`isDisabled`/`isTemplate`/structured `license`/`topics`; Comment `isInternal`/`isSystem`/issue URL/reply write.
6. **Capability support levels to ratify:** `repos.internalVisibility` partial (create-only public=2, PATCH private only); `pullRequests.setTargetBranch`/mergeQueue unsupported; `issues.lock`/`transfer`/`closeReason`/`weight` unsupported; `issues.dueDate`/`priority` read-only partial; `issues.types` create-only partial; `issues.internal` mapped to `security_hole` or unsupported; `comments.replies` pending verification; `comments.internal` unsupported; `comments.review` raw-only; `labels.description`/`default` unsupported; `assignees.set` partial (single issue assignee, PR reviewer semantics); `hostSideSearch` scope.
7. **State semantics:** decide canonical mapping for Gitee `progressing`/`rejected`; issue list `state=open` vs Gitee `state=open` filtering; `finished_at` → `closedAt` validity; PR reopen/merged behavior.
8. **Repo mapping decisions:** `name` = `path`, `owner` = namespace vs owner login (enterprise namespace `type: "enterprise"` vs Actor.kind), web URL vs `.git` `html_url`, license string synthesis, `project_labels` vs topics, `openIssues` PR-count semantics, `defaultBranchProtected` extra GET.
9. **Labels scope:** enterprise-shared labels (`url` `/enterprises/...`, `repository_id` anomaly) vs repo labels; unpaginated list; name-based addressing; required color on create; no description/default.
10. **Pagination/error model:** cursor encoding using page/Link, no total count, unpaginated endpoints; rate-limit headers/unknown authenticated quota; error mapping from `message` + status only; token query/formData redaction.
11. **Edition boundary:** decide how self-hosted/Enterprise v8/Gitee Team are represented; keep v5 `gitee` adapter separate from v8 enterprise control-plane API.

## UNVERIFIED items

- Authenticated rate-limit quota, reset window, and quota-exhaustion HTTP status/body (only anonymous `Limit: 60`, decrementing `Remaining`, no `Reset` observed).
- Whether Gitee accepts `Authorization` header auth (documented transport is `access_token` query/formData; no securityDefinitions).
- Complete OAuth scope catalogue and endpoint-level scope enforcement; refresh-token lifetime.
- Error payload shapes for 400/403/422/429/5xx; only 401/404 `{"message": ...}` observed; 422 mentioned for repo list param conflict but body not verified.
- Whether `X-RateLimit` headers are returned on all list/write endpoints and after token auth.
- Exact Gitee issue `state` semantics for `progressing`/`rejected` and whether `finished_at` reliably equals close time; canonical mapping proposed in §4.3 is provisional.
- Whether issue comments support replies via API despite `in_reply_to_id`/`in_reply_to_user` in Note schema; whether PR comments accept `in_reply_to_id` on create.
- `source`/`target` fields in `Note` and their semantics; whether system notes ever appear in issue comment lists (and thus whether `isSystem` can be true).
- Whether Gitee PR `head.repo` is null when a fork is deleted; whether `api_reviewers` appears in some PR endpoints/live payloads.
- Whether `merge_enabled`/`squash_enabled`/`rebase_enabled`/`default_merge_method` are exposed anywhere in responses (absent from live Project) and behavior when merging via disabled method.
- Whether clearing milestone is possible through v5 issue/PR PATCH (no documented null/0 semantics).
- `Repo.open_issues_count` inclusion of PRs; exact `license` string format/SPDX mapping; whether `project_labels` are semantically topics; whether `Project.html_url` always ends `.git` and whether owner/namespace mismatch (`oschina` vs `oschina-org`) is general or enterprise-specific.
- Label ownership/scoping for personal vs enterprise repos (live enterprise label URL and `repository_id: 1` anomaly); whether labels are shared across enterprise repos; whether repo label creation is allowed for enterprise-owned repos.
- `GET /v5/repos/{o}/{r}/labels` behavior beyond `per_page` (no pagination); whether `GET /v5/repos/{o}/{r}/readme` defaults to default branch when `ref` omitted (live call without ref succeeded; default assumption).
- Personal-namespace repo response shape and feature flags (live probe used enterprise-namespace `oschina/git-osc` only).
- Gitee Team API relationship/version; self-hosted Gitee 专业版 API base URL/version/v5 compatibility; Gitee Enterprise v8 feature availability in `gitee.com` enterprise repos; whether v5 enterprise-scoped issue endpoints behave like repo issues.
- Official Gitee sandbox/test environment availability.
- Issue types listing/update in v5 (no repo path found; enterprise v8 has issue types) and whether enterprise issue `PATCH /v5/enterprises/{enterprise}/issues/{number}` adds fields absent from repo PATCH.
- Whether Gitee has a public v5 changelog/deprecation feed (none found; only `Project.stared` deprecated note).

## Source reference URLs

- `[v5-spec]` https://gitee.com/api/v5/doc_json
- `[v5-swagger]` https://gitee.com/api/v5/swagger
- `[v5-oauth]` https://gitee.com/api/v5/oauth_doc
- `[gitee-i18n]` https://gitee.com/static/locales/zh-CN.js
- `[pat-page]` https://gitee.com/profile/personal_access_tokens
- `[jenkins]` https://help.gitee.com/devops/connect/Jenkins-Plugin
- `[sync]` https://help.gitee.com/repository/settings/sync-between-gitee-github
- `[v8-spec]` https://gitee.com/api/v8/doc_json
- `[v8-spec-alt]` https://api.gitee.com/enterprises/swagger_doc.json
- `[ent-mcp]` https://help.gitee.com/enterprise/ai/mcp-server
- `[ent-blog]` https://blog.gitee.com/2026/01/23/gitee-enterprise-mcp-server-launch-ai-in-enterprise-rd-management/
- `[ent-billing]` https://help.gitee.com/enterprise/billing/service-package
- `[premium]` https://gitee.cn/premium/professional
- `[pro]` https://gitee.cn/professional
- `[team-api]` https://team.gitee.cn/docs/developer/openapi/core
- Live probes: https://gitee.com/api/v5/user?access_token=invalid-token-xyz · https://gitee.com/api/v5/repos/oschina/this-repo-should-not-exist-zz9 · https://gitee.com/api/v5/repos/oschina/git-osc · https://gitee.com/api/v5/repos/oschina/git-osc/issues?state=all&per_page=2 · https://gitee.com/api/v5/repos/oschina/git-osc/pulls?state=all&per_page=1 · https://gitee.com/api/v5/repos/oschina/git-osc/pulls?state=merged&per_page=1 · https://gitee.com/api/v5/repos/oschina/git-osc/labels · https://gitee.com/api/v5/repos/oschina/git-osc/branches/master · https://gitee.com/api/v5/repos/oschina/git-osc/milestones?state=all&per_page=1 · https://gitee.com/api/v5/repos/oschina/git-osc/readme · https://gitee.com/api/v5/repos/oschina/git-osc/issues/IL430Z/comments?per_page=1
