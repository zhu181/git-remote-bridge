# Capability parity: GitCode

Research ticket: [#23](https://github.com/zhu181/git-remote-bridge/issues/23)
Parent map: [#19](https://github.com/zhu181/git-remote-bridge/issues/19)
Branch: `research/gitcode`

## Scope and sources

This brief compares GitCode's public API with the canonical provider surface in
[`docs/spec/sections/02-canonical-model.md`](../../spec/sections/02-canonical-model.md)
and the capability matrix in
[`docs/spec/sections/04-provider-interface.md`](../../spec/sections/04-provider-interface.md).
It follows the same format as [`api-parity.md`](api-parity.md): claims are traced
to public API documentation, and behavior that cannot be established from those
documents is explicitly marked **UNVERIFIED**.

Primary sources used:

- GitCode API reference (English): <https://docs.gitcode.com/en/docs/apis/>
  and the individual endpoint pages linked below under
  `https://docs.gitcode.com/en/docs/apis/<slug>`.
- Official AtomGit API documentation and its source repository:
  <https://atomgit-api-doc.atomgit.com/> and
  <https://atomgit.com/gitcode-dev/atomgit-api-doc>.
- Official machine-readable OpenAPI 3.0.3 document:
  <https://api.atomgit.com/.well-known/openapi.json>.
- GitCode OAuth reference: <https://docs.gitcode.com/en/docs/apis/oauth>.
- GitCode Help Center, including the user PAT page
  <https://docs.gitcode.com/en/docs/help/home/user_center/security_management/user_pat>,
  issue guide <https://docs.gitcode.com/en/docs/help/home/org_project/issue/issue_introduction>,
  and PR guide <https://docs.gitcode.com/en/docs/help/home/org_project/pullrequests/pr-introduction>.

**Important source caveat.** The GitCode pages, AtomGit pages, and the published
OpenAPI document disagree with each other in a number of places (for example
`opened` versus `open`, integer versus string `number`, boolean versus integer
`merged`, and whether GET repository/issue access is anonymous). Those are
documentation inconsistencies, not observed runtime contracts. Everything about
actual response shapes, authorization, pagination headers, rate-limit headers,
or undocumented endpoints is **UNVERIFIED** until captured against a live host.
Fixture policy should therefore record raw responses rather than infer a single
"clean" schema from the docs.

---

## 1. Host basics, identity, and authentication

### Base URL and API version

- GitCode API base: `https://api.gitcode.com/api/v5`.
- AtomGit API base: `https://api.atomgit.com/api/v5`.
- Both hosts are documented as exposing the same v5 paths, parameters,
  authentication methods, and response bodies; only the host changes. The
  AtomGit quick start and the GitCode overview both describe `/api/v5`
  ([GitCode API index](https://docs.gitcode.com/en/docs/apis/),
  [AtomGit docs](https://atomgit-api-doc.atomgit.com/)).
- The documented surface is broad: the official AtomGit doc set describes 304
  interfaces in 20 groups, including repositories, issues, pull requests,
  labels, milestones, users, organizations, search, webhooks, releases,
  discussions, OAuth, and Actions.
- v5 is the current general-purpose API. Enterprise (`/api/v5/enterprises/...`)
  and Actions/enterprise v8 endpoints also exist; v8 is not required for the
  canonical v1 provider surface but can appear in host-specific data.

### Authentication

- API access uses a user access token (PAT). The documented transports are
  equivalent:
  1. `Authorization: Bearer <token>`
  2. `PRIVATE-TOKEN: <token>`
  3. query parameter `access_token=<token>`

  ([GitCode API overview](https://docs.gitcode.com/en/docs/apis/),
  [AtomGit auth guide](https://atomgit-api-doc.atomgit.com/guide/2.auth)).
- PATs are created in personal settings; users can configure permission scopes
  and an expiry, and the token is shown once
  ([GitCode PAT help](https://docs.gitcode.com/en/docs/help/home/user_center/security_management/user_pat)).
- Missing or invalid authentication returns HTTP 401 with a JSON body such as
  `{"message":"401 Unauthorized"}`. A valid token without sufficient permission
  returns 403 ([AtomGit auth guide](https://atomgit-api-doc.atomgit.com/guide/2.auth)).
- The docs describe user access tokens only. Installation tokens, app tokens,
  and project/group access tokens are not documented; treat any such token
  kind as unsupported (**UNVERIFIED**).
- Query-string tokens are documented but should be avoided in the adapter when
  a header transport works, because query strings leak into logs/proxies.

### OAuth

GitCode documents an authorization-code OAuth flow:

- Authorize: `GET https://gitcode.com/oauth/authorize` with `client_id`,
  `redirect_uri`, `response_type=code`, `scope`, `state`, and optional
  `prompt=login|consent`.
- Token exchange: `POST https://gitcode.com/oauth/token` with
  `grant_type=authorization_code`, `code`, `client_id`, and `client_secret`
  (form data). The response includes `access_token`, `expires_in` (example
  `1296000`), `refresh_token`, `scope`, and `created_at`.
- Refresh: `POST https://gitcode.com/oauth/token` with
  `grant_type=refresh_token` and `refresh_token`.
- No device flow is documented in the GitCode OAuth page
  ([OAuth reference](https://docs.gitcode.com/en/docs/apis/oauth)).

The OAuth token endpoint lives on the web host (`gitcode.com/oauth/token`),
without `/api/v5`; API calls still use `https://api.gitcode.com/api/v5`.
AtomGit's equivalent endpoint is documented on `https://atomgit.com/oauth/token`
([AtomGit docs](https://atomgit-api-doc.atomgit.com/)).

### Identifiers and actor identity

- Repository IDs are integers in the documented repository schemas
  (`id: 4250980` in the GitCode GET-repository example).
- User IDs are strings (often 24-character hex-like IDs such as
  `650d67fbae6d795139b49b41`); login/username fields are separate.
- A user object commonly contains `id`, `login`, `name`, `avatar_url`,
  `html_url`, `url`, `type`, and optional profile fields; the repository and
  issue examples use both minimal and extended user objects
  ([GitCode GET repository](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo),
  [GitCode GET issue](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo-issues-number)).
- Repositories have both `full_name` (`owner/repo`) and `path`; some schemas
  have `human_name`, `namespace`, and `owner`. Canonical `Repo.uid`/`RepoRef.uid`
  therefore need to be derived from the host's canonical owner/repo path after
  checking actual owner fields, not blindly from a display name (**UNVERIFIED**
  for edge cases such as renamed/moved repos).

---

## 2. Repositories

### Endpoints and object shape

Documented repository operations include:

| Operation | Endpoint |
| --- | --- |
| Get repository | `GET /api/v5/repos/{owner}/{repo}` |
| Create personal repository | `POST /api/v5/user/repos` |
| Create organization repository | `POST /api/v5/orgs/{org}/repos` |
| Update repository | `PATCH /api/v5/repos/{owner}/{repo}` |
| Delete repository | `DELETE /api/v5/repos/{owner}/{repo}` |
| List user repositories | `GET /api/v5/user/repos` |
| List a user's repositories | `GET /api/v5/users/{username}/repos` |
| List an organization's repositories | `GET /api/v5/orgs/{org}/repos` |
| Search repositories | `GET /api/v5/search/repositories` |
| Archive/unarchive organization repository | `PUT /api/v5/org/{org}/repo/{repo}/status` |
| Transfer repository | `POST /api/v5/repos/{owner}/{repo}/transfer` |
| Fork repository | `POST /api/v5/repos/{owner}/{repo}/forks` |
| Repository settings / module flags | `GET`/`PUT /api/v5/repos/{owner}/{repo}/repo_settings`, `PUT .../module/setting` |

Sources: [GitCode repository endpoints](https://docs.gitcode.com/en/docs/apis/),
[GET repository](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo),
[create personal repository](https://docs.gitcode.com/en/docs/apis/post-api-v-5-user-repos),
[update repository](https://docs.gitcode.com/en/docs/apis/patch-api-v-5-repos-owner-repo),
[delete repository](https://docs.gitcode.com/en/docs/apis/delete-api-v-5-repos-owner-repo),
[AtomGit OpenAPI](https://api.atomgit.com/.well-known/openapi.json).

Repository response fields shown in the docs include: `id`, `full_name`,
`human_name`, `url`, `path`, `name`, `description`, `status`, `ssh_url_to_repo`,
`http_url_to_repo`, `web_url`, `homepage`, `namespace`, `owner`, `creator`,
`default_branch`, `private`, `public`, `internal`, `fork`, `forks_count`,
`stargazers_count`, `watchers_count`, `open_issues_count`, `assignees_number`,
`assigner`, `project_labels`, `license`, `created_at`, `updated_at`, `enterprise`,
and `issue_template_source`.

Notable gaps and inconsistencies:

- **Visibility shape is inconsistent.** Create/update/repository examples use
  `private` and `public` as boolean or 0/1 integers; listing schemas also expose
  `visibility`/`internal`/`visibility_reason`. The adapter needs one
  normalization function and fixture coverage for both representations.
- **Language and push timestamp are not stable across views.** `language`,
  `pushed_at`, and `fork` appear in organization/search list schemas but not
  consistently in the single-repository schema. Do not assume `language` or
  `pushed_at` is present on `GET /repos/{owner}/{repo}`.
- **License is a string, not a structured object.** Examples show values such as
  `"Apache_License_v2.0"`, not a `{key,name,spdx_id}` object. Mapping to the
  canonical structured license is partial (**UNVERIFIED** for all values).
- **Archive/unarchive is organization-scoped** and uses the singular path
  `/api/v5/org/{org}/repo/{repo}/status` with `status` values documented as
  `0` (start/unarchived) and `2` (closed/archived). It is not a generic
  repository archive endpoint.
- **README is not a dedicated resource.** Repository objects may expose a
  `readme_url`, but the docs do not provide a README-content endpoint with
  `content`/`encoding`/`sha` as required by canonical `RepoReadme`. Treat
  `repos.readme` as unsupported unless a live probe finds an undocumented
  endpoint (**UNVERIFIED**).
- **Topics/tags are host-specific.** Update accepts `tags` (string array), and
  repository objects expose `project_labels`; there is no documented canonical
  topics API matching the canonical model. Keep host-specific fields in `raw`.
- **Transfer/fork are not v1 canonical capabilities.** Transfer exists as a
  host operation, and the organization transfer page contains an anomalous
  documented body field (`transfer_to` and a placeholder-like field); do not
  expose transfer through the Provider.

### Repository capability mapping

| Capability | GitCode status | Notes |
| --- | --- | --- |
| `repos.list` | supported | Personal, organization, user, and search lists have different query constraints; repository search requires auth per its page. |
| `repos.get` | supported | Use `GET /repos/{owner}/{repo}`; normalize visibility and optional fields. |
| `repos.create` | supported | `POST /user/repos` or `POST /orgs/{org}/repos`; create body uses `public`/`private`, `default_branch` defaults to `main`, and `repository_type` includes `code`, `model`, `dataset`, `space`. |
| `repos.update` | supported | `PATCH /repos/{owner}/{repo}`; docs list `name` as required in the body in some pages. |
| `repos.archive` / `repos.unarchive` | partial | Organization-only archive endpoint; personal repositories may not be archivable (**UNVERIFIED**). |
| `repos.delete` | supported | `DELETE /repos/{owner}/{repo}`; gate behind destructive-operation config. |
| `repos.readme` | unsupported | No documented README-content endpoint; `readme_url` is only a pointer. |
| `repos.internalVisibility` | partial | Repository fields include `internal`, `private`, and `public`, but enterprise/internal semantics and write support are not consistently documented. |

---

## 3. Pull requests

### Endpoints and shape

Documented PR operations include:

| Operation | Endpoint |
| --- | --- |
| List PRs | `GET /api/v5/repos/{owner}/{repo}/pulls` |
| Get PR | `GET /api/v5/repos/{owner}/{repo}/pulls/{number}` |
| Create PR | `POST /api/v5/repos/{owner}/{repo}/pulls` |
| Update PR | `PATCH /api/v5/repos/{owner}/{repo}/pulls/{number}` |
| Merge PR | `PUT /api/v5/repos/{owner}/{repo}/pulls/{number}/merge` |
| Check merge state | `GET /api/v5/repos/{owner}/{repo}/pulls/{number}/merge` |
| List/create PR comments | `GET`/`POST /api/v5/repos/{owner}/{repo}/pulls/{number}/comments` |
| Get/update/delete PR comment | `GET`/`PATCH`/`DELETE /api/v5/repos/{owner}/{repo}/pulls/comments/{id}` |
| Reply to a PR discussion | `POST /api/v5/repos/{owner}/{repo}/pulls/{number}/discussions/{discussion_id}/comments` |
| Resolve a PR discussion | `PUT /api/v5/repos/{owner}/{repo}/pulls/{number}/comments/{discussion_id}` |
| Add/remove reviewers | `POST`/`DELETE /api/v5/repos/{owner}/{repo}/pulls/{number}/reviewers`; option endpoint `.../option_approval_reviewers` |
| Assignees/testers | `POST`/`PATCH`/`DELETE .../pulls/{number}/assignees`, `.../testers`, `.../option_testers` |
| PR labels | `GET`/`POST`/`PUT` `.../pulls/{number}/labels`; `DELETE .../labels/{name}` |
| PR files/commits | `GET .../pulls/{number}/files`, `/files.json`, `.../commits` |
| Linked issues | `GET`/`POST`/`DELETE .../pulls/{number}/issues` |

Sources: [PR list](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo-pulls),
[PR detail](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo-pulls-number),
[create PR](https://docs.gitcode.com/en/docs/apis/post-api-v-5-repos-owner-repo-pulls),
[update PR](https://docs.gitcode.com/en/docs/apis/patch-api-v-5-repos-owner-repo-pulls-number),
[merge PR](https://docs.gitcode.com/en/docs/apis/put-api-v-5-repos-owner-repo-pulls-number-merge),
[AtomGit OpenAPI](https://api.atomgit.com/.well-known/openapi.json).

The aggregate PR object exposes `id`, `number`, `html_url`, `title`, `body`,
`state`, `draft`, `user`, `assignees`, `approval_reviewers`, `testers`, `labels`,
`milestone`, `head` and `base` (ref, sha, label, repo), `mergeable`,
`mergeable_state`, `can_merge_check`, `merged_by`, `merged_at`, `closed_at`,
`created_at`, and `updated_at`. The list response has a noticeably different
legacy schema (for example `iid`, `project_id`, `source_branch`,
`target_branch`, `source_project_id`, `merge_request_type`, `review_mode`,
`diff_refs`, and `pipeline_status`); these fields should be treated as
host-specific unless confirmed live.

### Mapping gaps and write semantics

- **States:** PR states are documented as `open`, `closed`, and `merged` in
  some pages, while update-response examples show `opened`. Canonical mapping
  should normalize `opened`/`open`; an unknown string must be preserved in `raw`
  and treated as **UNVERIFIED** rather than coerced silently.
- **Close/reopen:** Update accepts a `state` field, but the PR update page does
  not clearly enumerate close/reopen values; the canonical `close`/`reopen`
  capabilities are therefore **partial/UNVERIFIED** and need a live write probe.
- **Target branch:** PR update documentation lists title, body, state,
  milestone, labels, draft, linked-issue, prune, and squash settings, but does
  not document changing `base`/target branch. `pullRequests.setTargetBranch`
  should be considered unsupported or partial until verified.
- **Merge methods:** `PUT .../merge` accepts `merge_method` of `merge` or
  `rebase` (default `merge`) and a separate `squash` boolean with
  `squash_commit_message`. This maps to `pullRequests.mergeRebase` and
  `pullRequests.mergeSquash`, but not to a separate merge-queue API.
- **Merge commit SHA:** The aggregate PR schema has no documented
  `merge_commit_sha` field. The merge response returns `sha`, `merged`, and
  `message`; the merge-check response only returns `message`. Persisting the
  merge commit on the PR may require taking the `sha` from the merge call and
  retaining it in an adapter-side/raw record; canonical `mergedCommitSha` is
  therefore **partial**.
- **Draft PRs** are documented as `draft: true/false` on create/update and
  response objects.
- **Reviewers/testers:** `approval_reviewers`, `reviewers`, `assignees`, and
  `testers` are distinct host concepts. Canonical `requestReviewers` can map
  reviewer users, but tester semantics and approval-reviewer review state are
  host-only and belong in `raw`. Reviewer state values in examples include
  `approved`/`reject`/optional, but exact semantics are **UNVERIFIED**.
- **Cross-repository PRs:** Create supports `fork_path` (`owner/repo`) and
  `head`/`base` references; this is needed for fork heads.
- **PR comments** carry `discussion_id`, `comment_type` (`pr_comment` or
  `diff_comment`), `resolved`, `diff_file`, `diff_position`, `reply[]`,
  `is_outdated`, and `resolved_by`. This is a review-thread model, not a flat
  issue-comment model. The canonical provider treats diff-anchored comments as
  host-specific raw data (`comments.review` unsupported as a canonical
  resource, matching the existing GitHub/GitLab matrix).
- **Comment IDs and schemas conflict:** one page describes `id` as an integer
  and another example uses a string; create-comment response shows only
  `{id, body}`. Do not assume a stable type without fixture capture.
- **Create/update response shapes are incomplete:** create returns a
  GitHub-shaped object with `diff_url`, `patch_url`, `issue_url`, `comments_url`,
  etc.; update returns a small object (`title`, `body`, `state`, `created_at`,
  `updated_at`). The adapter should re-fetch the PR after writes if it needs the
  full canonical object.

### PR capability mapping

| Capability | GitCode status | Notes |
| --- | --- | --- |
| `pullRequests.list` / `.get` | supported | Normalize legacy list-schema differences into the canonical PR; retain host-only fields in `raw`. |
| `pullRequests.create` / `.update` | supported | Create supports title/head/base/body/draft/labels/assignees/milestone; update response is partial. |
| `pullRequests.merge` | supported | `PUT .../merge`; destructive gate required. |
| `pullRequests.mergeSquash` | supported | `squash: true` on merge; not a separate `merge_method` value. |
| `pullRequests.mergeRebase` | supported | `merge_method: "rebase"`. |
| `pullRequests.close` / `.reopen` | partial | State update exists, but accepted values are not clearly documented; verify live. |
| `pullRequests.requestReviewers` | supported (users) | Reviewer endpoints exist; team/group reviewer support is not documented. |
| `pullRequests.draft` | supported | `draft` on create/update and response. |
| `pullRequests.setTargetBranch` | partial / unsupported | No documented update field for changing base branch; verify before exposing. |
| `pullRequests.mergeQueue` | unsupported | No documented merge-queue API. |

---

## 4. Issues

### Endpoints and shape

| Operation | Endpoint |
| --- | --- |
| List issues | `GET /api/v5/repos/{owner}/{repo}/issues` |
| Get issue | `GET /api/v5/repos/{owner}/{repo}/issues/{number}` |
| Create issue | `POST /api/v5/repos/{owner}/issues` |
| Update issue | `PATCH /api/v5/repos/{owner}/issues/{number}` |
| List/create issue comments | `GET`/`POST /api/v5/repos/{owner}/{repo}/issues/{number}/comments` |
| Repo-wide comments / single comment | `GET /issues/comments`, `GET`/`PATCH`/`DELETE /issues/comments/{id}` |
| Issue labels | `GET`/`POST`/`PUT /issues/{number}/labels`; `DELETE /issues/{number}/labels/{name}` |
| Related branches / associated PRs | `GET /issues/{number}/related_branches`, `/issues/{number}/pull_requests` |

Sources: [issue list](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo-issues),
[issue detail](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo-issues-number),
[create issue](https://docs.gitcode.com/en/docs/apis/post-api-v-5-repos-owner-issues),
[update issue](https://docs.gitcode.com/en/docs/apis/patch-api-v-5-repos-owner-issues-number),
[issue labels](https://docs.gitcode.com/en/docs/apis/put-api-v-5-repos-owner-repo-issues-number-labels),
[AtomGit OpenAPI](https://api.atomgit.com/.well-known/openapi.json).

**Path quirk:** Issue create and update omit `{repo}` from the path:
`POST /api/v5/repos/{owner}/issues` and
`PATCH /api/v5/repos/{owner}/issues/{number}`. The repository path is a required
field in the JSON body (`repo`). This is easy to get wrong and needs a dedicated
test.

Documented issue fields include `id`, `html_url`, `number`, `state`, `title`,
`body`, `user`, `assignee`, `repository`, `created_at`, `updated_at`,
`finished_at`, `labels`, `issue_state`, `comments` (count), `priority`,
`issue_type`, `issue_state_detail`, `issue_type_detail`,
`issue_priority_detail`, `milestone`, `visibility_reason`, `stage`, `severity`,
`custom_fields`, and `security_hole` on writes.

List filters include `state=open|closed|all`, comma-separated `labels`, `sort`,
`direction`, `since`, `page`, `per_page`, `created_at`, `milestone` (title or
`none`), `assignee` (ID), `creator` (username), `created_after/before`,
`updated_after/before`, and `search`.

Notable mapping issues:

- **State normalization:** list/get examples use `opened` and `closed`; query
  parameters use `open` and `closed`; create/update response examples also show
  `opened`. Normalize to canonical `open`/`closed`, but keep the original in
  `raw`.
- **One assignee versus canonical array:** issue responses show a single
  `assignee` object (nullable), while create/update accept a comma-separated
  `assignee` username string. Canonical `assignees` is an array, so the adapter
  must wrap/diff it and handle clearing/null explicitly.
- **No documented `locked`, `state_reason`, `closed_by`, or `due_date`** in the
  issue schema. UI help mentions issue locking, but no API endpoint/field is
  documented; mark canonical lock/close-reason/due-date support as unsupported
  or **UNVERIFIED** depending on live probing.
- **`security_hole` / `visibility_reason`** describe private/confidential issue
  behavior, but the docs are inconsistent (description calls it a private-issue
  flag and a string type in the JSON schema). Canonical `issues.internal` is
  partial and needs explicit handling; do not assume a boolean.
- **Enterprise fields** include `issue_type`, `issue_severity`, `status`,
  `stage`, `severity`, `priority`, and `custom_fields` (typed field metadata with
  visibility). These are host-specific/enterprise-gated; canonical `issues.types`
  and `issues.priority` can at best be partial/degraded, and `issues.weight` has
  no documented equivalent.
- **Milestone** is a single embedded object (or null); writes take an integer
  milestone `number`, not an object. There is no documented issue transfer or
  delete endpoint.
- **Close/reopen** are expressed through update `state` values `close` and
  `reopen`; `closeReason` is not represented.

### Issue capability mapping

| Capability | GitCode status | Notes |
| --- | --- | --- |
| `issues.list` / `.get` | supported | Normalize `opened`/`open`; tolerate `number` int/string; anonymous flags per endpoint page. |
| `issues.create` / `.update` | supported | Path omits repo; body requires `repo`; writes use comma-separated labels/assignees. |
| `issues.close` / `.reopen` | supported | Update with `state: "close"` / `"reopen"`; verify response/read-back state spelling. |
| `issues.lock` | unsupported / **UNVERIFIED** | UI feature exists, but no documented API endpoint. |
| `issues.transfer` | unsupported | No documented issue transfer endpoint. |
| `issues.closeReason` | unsupported | No `state_reason`-style field documented. |
| `issues.dueDate` | unsupported | No issue due-date field documented (milestone `due_on` is unrelated). |
| `issues.internal` | partial | `security_hole` / `visibility_reason` exist; exact write semantics and type are inconsistent. |
| `issues.types` | partial (enterprise) | `issue_type` and `issue_type_detail` exist; enterprise-only and not in the canonical model. |
| `issues.priority` | partial (enterprise) | `priority` integer plus `issue_severity`/`issue_priority_detail`; semantics differ. |
| `issues.weight` | unsupported | No documented weight field. |

---

## 5. Comments

### Issue comments

Documented endpoints are list (`GET .../issues/{number}/comments`), create
(`POST .../issues/{number}/comments`), repo-wide list, get single, update
(`PATCH .../issues/comments/{id}`), and delete
(`DELETE .../issues/comments/{id}`). The comment object contains `id`, `body`,
`user`, `target` (with the target issue), `created_at`, `updated_at`, and on the
single-comment page `comment_type` (example `"DiscussionNote"`). The GitCode
pages do not document `html_url`, `updated_by`, `in_reply_to_id`, or threading;
one example even misspells `target.issue.number` as `nubmer`.
Sources: [issue comments list/create](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo-issues-number-comments),
[comments get/update/delete](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo-issues-comments-id).

Consequences for canonical `Comment`:

- `comments.list`, `.get`, `.create`, `.update`, `.delete` map to the endpoints
  above; `url` is likely unavailable and should stay `null` unless a live
  response includes one.
- `comments.replies` is unsupported: no reply/thread endpoint or
  `in_reply_to_id` field is documented for issue comments.
- `comments.internal` is unsupported or partial at best: no confidential comment
  field is documented in the current comment schema; any `visibility_reason` is
  a host-specific field for the target, not a documented comment write flag.
- `isSystem` and `isInternal` are not represented in the documented issue
  comment object; defaulting them without evidence would violate the canonical
  "no invention" rule. Preserve raw fields and mark unavailable booleans.

### Pull-request comments

PR comments have a separate endpoint family and are richer:

- list/create `.../pulls/{number}/comments`
- get/update/delete `.../pulls/comments/{id}`
- reply `POST .../pulls/{number}/discussions/{discussion_id}/comments`
- resolve `PUT .../pulls/{number}/comments/{discussion_id}`

The object includes `discussion_id`, `comment_type`
(`pr_comment`/`diff_comment`), `body`, `user`, timestamps, `resolved`,
`diff_file`, `diff_position`, a nested `reply[]`, `is_outdated`, and
`resolved_by`. The repository/PR association for canonical `Comment.parent`
must be derived from the request context or target fields; the list response
does not consistently include a full parent object. This endpoint family is
best treated as host-specific review-thread data in `raw`; canonical
`comments.review` remains unsupported as a canonical resource, consistent with
the existing provider matrix.

---

## 6. Labels and milestones

### Labels

Documented label endpoints:

- `GET /api/v5/repos/{owner}/{repo}/labels` — list.
- `POST /api/v5/repos/{owner}/{repo}/labels` — create; docs example uses
  form-urlencoded `name` and `color` (for example `#fff`), response
  `{id, name, color}`.
- `PATCH /api/v5/repos/{owner}/{repo}/labels/{original_name}` — update
  `name`/`color`; path addresses the original name.
- `DELETE /api/v5/repos/{owner}/{repo}/labels/{name}` — delete.
- `PUT /api/v5/repos/{owner}/{repo}/project_labels` — replace/bulk-set labels
  by names; empty list clears.
- Issue labels: `GET`/`POST`/`PUT /repos/{owner}/{repo}/issues/{number}/labels`
  and `DELETE .../labels[/{name}]`, with comma-separated name support.
- PR labels: `GET`/`POST`/`PUT /repos/{owner}/{repo}/pulls/{number}/labels` and
  `DELETE .../labels/{name}`.

Sources: [label list](https://docs.gitcode.com/en/docs/apis/get-api-v-5-repos-owner-repo-labels),
[label create](https://docs.gitcode.com/en/docs/apis/post-api-v-5-repos-owner-repo-labels),
[label update](https://docs.gitcode.com/en/docs/apis/patch-api-v-5-repos-owner-repo-labels-original-name),
[label delete](https://docs.gitcode.com/en/docs/apis/delete-api-v-5-repos-owner-repo-labels-name),
[GitCode label overview](https://docs.gitcode.com/en/docs/apis/),
[AtomGit OpenAPI](https://api.atomgit.com/.well-known/openapi.json).

Label schema and gaps:

- Label objects contain `id` (integer), `name`, `color`, and `repository_id`.
  There is **no `description`** and **no `default` flag** documented. Color is
  returned with a leading `#` in examples (for example `"#CCCCCC"`); normalize
  to the canonical bare hex value, tolerating uppercase/lowercase.
- There is no documented standalone get-by-name endpoint; list and locate by
  name, or use the issue/PR label views.
- The canonical label UID is name-based (`<repo>#labels/<name>`), while the
  host has a stable integer `id` and supports renaming via `original_name`.
  Renaming a label therefore changes the canonical UID; the adapter must
  document how callers resolve labels after rename and preserve original name
  in `raw`.
- Bulk replace (`PUT .../project_labels`) lowercases/deduplicates according to
  the docs (**UNVERIFIED** live behavior); issue/PR label writes accept either
  arrays or comma-separated names depending on endpoint, so the write helper
  must encode per endpoint.

| Capability | GitCode status | Notes |
| --- | --- | --- |
| `labels.list` / `.get` / `.create` / `.update` / `.delete` | supported | Get is list+match unless a get-by-name response is confirmed; create uses form encoding in docs. |
| `labels.description` | unsupported | No description field in label schema. |
| `labels.default` | unsupported | No default-label concept documented. |
| `labels.setOnItem` | supported | Issue/PR label endpoints plus label fields in item updates. |

### Milestones

Documented endpoints:

- `GET /api/v5/repos/{owner}/{repo}/milestones` with `state`
  (`open|closed|all`), `sort=due_on`, `direction`, `page`, `per_page`.
- `POST .../milestones` with `title`, `description`, and `due_on` (dates shown
  as date or offset timestamps).
- `GET`/`PATCH`/`DELETE .../milestones/{number}`; update uses `PATCH`, not
  `PUT`.

The milestone object contains `number` (integer), `title`, `description`,
`due_on`, `state` (examples show `active`), `created_at`, `updated_at`,
`open_issues`, `closed_issues`, `repository_id`, and `url`/`html_url` on some
responses. Some create responses include an integer `id`; get/list responses
omit it in examples and the OpenAPI shape.

Mapping gaps:

- The stable identifier is `number`, not a documented always-present `id`.
  Canonical `MilestoneRef` must use the number (and/or a derived UID) rather
  than assuming an id field exists.
- `state` values conflict between query (`open`/`closed`/`all`) and examples
  (`active`). Normalize `active` to canonical `open`; preserve raw string.
- `due_on` may be date-only or timestamp with an offset; canonical timestamps
  require UTC RFC3339 normalization and possibly a date-only rule.
- Milestones are assigned through integer `milestone`/`milestone_number` on
  issue/PR writes; there is no dedicated canonical milestone assignment
  capability beyond the shared `milestones.set` operation.
- Milestone deletion/update semantics and closed milestone visibility need live
  fixtures to confirm.

---

## 7. Pagination, rate limits, and errors

### Pagination

- All documented list endpoints use `page` (default 1) and `per_page` (usually
  max 100 and default 20; some search endpoints cap at 50 and one search page
  caps `page` at 100).
- The current AtomGit docs do **not** document `Link`, `X-Total-Count`,
  `X-Next-Page`, cursor tokens, or total-count response headers. The older
  GitCode guide mentions `total_count`/`total_page` headers, but those are not
  part of the current endpoint/OpenAPI references; treat both the headers and
  reliable termination behavior as **UNVERIFIED** until live capture.
- Date filters use `since` and `created_after`/`updated_after` with timezone
  offsets (for example `2024-11-20T13:00:21+08:00`); the docs specifically warn
  that `+` in a query value must be URL-encoded as `%2B`. Convert those values
  to canonical UTC `Z` timestamps and back without losing the offset.
- There is no documented cursor-based pagination; pagination is page/offset
  based and page-size limits vary by endpoint. The adapter must not assume
  total pages or total counts when iterating.

### Rate limits and retries

- The official error guide documents a default rate limit of **400 requests
  per minute and 4000 per hour**, with HTTP 429 when exceeded; it advises
  backing off according to the response's rate-limit information
  ([AtomGit error guide](https://atomgit-api-doc.atomgit.com/guide/3.errors)).
- No specific rate-limit response header names or `Retry-After` behavior are
  documented in the machine-readable references; treat header semantics as
  **UNVERIFIED**.
- The error guide says 4xx responses are request problems and 5xx responses are
  server problems that may be retried; 500, 503, and 504 are listed, and 504
  should use exponential backoff. For non-idempotent mutations, check whether
  the mutation took effect before retrying.

### Error shapes and status codes

Errors are JSON objects with a `message` field; the documented 401 form is
`{"message":"401 Unauthorized"}` ([AtomGit error guide](https://atomgit-api-doc.atomgit.com/guide/3.errors)).
Status codes listed across the guides include:

- `200`, `201`, `202`, `204`, `301`, `304`
- `400`, `401`, `403`, `404`, `405`, `409`, `412`, `418`, `422`, `429`
- `500`, `503`, `504`

Notable documentation inconsistencies to handle defensively:

- POST success is documented as 201 in the error guide, while many endpoint
  pages show 200 responses; DELETE is documented as 204/202 in the guide while
  some endpoint examples return `{}` with 200.
- 404 is documented for missing resources and also for private resources
  without permission; do not infer existence from status alone without checking
  authentication context.
- 409 is used for conflict (for example an existing repository name), 412 for
  `If-Unmodified-Since`-style preconditions, and 304 is listed for conditional
  requests.
- Some write pages use JSON bodies, while the label create/update pages show
  form-urlencoded bodies. The adapter must set content type per endpoint rather
  than assuming JSON everywhere.

---

## 8. Platform lineage, version differences, and documentation reliability

- GitCode and AtomGit are documented as sharing one `/api/v5` API contract:
  same paths, parameters, token transports, and response bodies. The AtomGit
  guides explicitly say to switch only the host
  ([AtomGit quick start](https://atomgit-api-doc.atomgit.com/guide/1.quick-start),
  [GitCode API index](https://docs.gitcode.com/en/docs/apis/)).
- The services have a connected lineage: GitCode documents its launch in 2023
  by CSDN and Huawei Cloud CodeArts, and states that GitCode and AtomGit were
  integrated under the OpenAtom Open Source Foundation in 2025, with account
  systems connected ([GitCode Help: About us](https://docs.gitcode.com/en/docs/help/home/aboutus/)).
  The compatibility of their v5 API is therefore a documented platform fact,
  not merely a third-party claim.
- The API surface shows legacy Gitee/GitLab-adjacent naming and fields: `/api/v5`
  paths, `PRIVATE-TOKEN` authentication, `iid`/`project_id`/`merge_request_type`
  in some PR list examples, `gitee:{star,fork,watch}` fields in some repository
  list schemas, and templates accepting `.gitcode`, `.github`, and `.gitee`
  directories. These are compatibility signals; they do not justify assuming
  exact Gitee/GitLab behavior without fixtures.
- GitCode's current API docs cover `/api/v5` broadly, while enterprise and
  Actions resources also use `/api/v8` paths. Do not mix v8 enterprise/actions
  shapes into the v5 provider implementation; keep them out of the canonical
  surface and in `raw` unless a separate capability is designed.
- The published OpenAPI document is useful for route discovery but is not a
  trustworthy complete response schema: many operation responses are inline and
  abbreviated, several operations omit `security`, and examples conflict with
  the HTML/OpenAPI declarations. The official docs repository also contains
  visible copy/paste anomalies (misspelled `nubmer`, `closed__at`, an anomalous
  `{{PASSWORD_...}}` placeholder on a transfer page, and contradictory
  anonymous-access flags, including a reply endpoint marked anonymous despite
  being a mutation). Treat these as documentation defects and verify the
  affected contract at runtime.

---

## 9. Canonical model and capability gaps

### Host model additions

For a GitCode provider, the additive model changes should include:

- `HostId` addition for `'gitcode'` (and, if AtomGit is exposed as a separate
  selectable host, `'atomgit'` even though it shares the v5 contract and base
  URL differs only by host).
- `RawEnvelope.source` addition such as `'gitcode.rest'` (and optionally
  `'gitcode.graphql'` only if a GraphQL endpoint is documented; none was found).
- Base URL/configuration entry for `https://api.gitcode.com/api/v5` and
  `https://api.atomgit.com/api/v5`; token transport should prefer
  `Authorization: Bearer` or `PRIVATE-TOKEN` over query `access_token`.
- No canonical type changes are required to host GitCode-only data if it is
  stored under `raw`: testers, approval-reviewer states, mergeable-state
  internals, diff-review threads/positions, issue severity/stage/custom fields,
  repository module/settings flags, webhooks, releases, discussions, Actions,
  enterprise fields, and legacy `gitee` fields.

### Differences that do not fit the canonical model cleanly

| Area | GitCode behavior | Canonical consequence |
| --- | --- | --- |
| Repo visibility | `private`/`public` booleans and 0/1 integers, plus `internal` and `visibility_reason` | Normalize consistently; `repos.internalVisibility` partial, degrade to private/unsupported when semantics are unclear. |
| Repo archive | Organization-level `/api/v5/org/{org}/repo/{repo}/status` with `0`/`2` | `repos.archive`/`.unarchive` partial; personal repos need a capability error unless verified. |
| Repo README | only `readme_url` pointer in repo object | `repos.readme` unsupported (no documented content endpoint). |
| PR merge commit | no `merge_commit_sha` on PR; merge response has `sha` | `mergeCommitSha` only transient/raw unless captured and persisted; mark partial. |
| PR target branch | no documented `base` change in update schema | `pullRequests.setTargetBranch` unsupported/partial until verified. |
| PR close/reopen | update `state`, accepted values unclear | partial; verify values and read-back. |
| PR review model | `approval_reviewers`, `testers`, `review_mode`, `mergeable_state`, diff comments | Host-only; keep in `raw`; `comments.review` remains unsupported canonical resource. |
| Issue writes | create/update path omits `{repo}`; `repo` is body field | Adapter-specific write path, not a canonical concern; test explicitly. |
| Issue state | `opened`/`open`/`closed` spellings vary | Normalize to canonical `open`/`closed`; preserve raw. |
| Issue assignees | single `assignee` object vs canonical array; comma-separated writes | Adapter must wrap/unwrap and define clearing behavior. |
| Issue metadata | no locked/stateReason/dueDate/closedBy; enterprise custom fields and issue types | Capability matrix should mark locks/close-reason/due-date/weight unsupported or partial; preserve enterprise metadata in `raw`. |
| Label identity | numeric `id`; name-based canonical UID; update by `original_name`; no description/default | `labels.description`/`.default` unsupported; document rename behavior and label lookup strategy. |
| Milestone identity | `number` is the stable key; `id` absent in get/list examples | Derive canonical milestone id/uid from number; normalize `due_on` and `active` state. |
| Milestone due dates | date-only or offset timestamp | Canonical RFC3339 UTC normalization; preserve original in raw. |
| Comments | issue comments flat, no replies/internal/url; PR comments are discussion/diff threads | `comments.replies` unsupported for issues; review-thread data host-only; nullable `url`/`isSystem`/`isInternal` must not be invented. |
| Authentication | user PAT only; query token supported but leaky; OAuth auth-code only | Generic bearer-token config; do not promise app/installation tokens or device flow. |

### Capability matrix summary (canonical CapabilityIds)

- **Supported:** `repos.list/get/create/update/delete`; `pullRequests.list/get/create/update/merge/mergeSquash/mergeRebase/requestReviewers/draft`; `issues.list/get/create/update/close/reopen`; `comments.list/get/create/update/delete`; `labels.list/get/create/update/delete/setOnItem`; shared `assignees.set` and `milestones.set` via item writes; `hostSideSearch`.
- **Partial (needs live verification or degrade behavior):**
  `repos.archive/unarchive` (org-only), `repos.internalVisibility`;
  `pullRequests.close/reopen` (state values unclear),
  `pullRequests.setTargetBranch` (if update supports it),
  `pullRequests.merge` commit-SHA retention;
  `issues.internal` (`security_hole` ambiguity),
  `issues.types` and `issues.priority` (enterprise/custom fields);
  `labels.get` (no dedicated get-by-name endpoint documented).
- **Unsupported:** `repos.readme` (no README content endpoint);
  `pullRequests.mergeQueue`; `issues.lock`, `issues.transfer`,
  `issues.closeReason`, `issues.dueDate`, `issues.weight`;
  `comments.replies`, `comments.internal`, `comments.review` (canonical review
  comments remain host-specific/raw); `labels.description`, `labels.default`.
- **Not a v1 capability:** repository archive edge cases on personal repos,
  repository transfer, fork, webhooks, releases, Actions, enterprise group
  management, AI Hub, and dashboard endpoints. Keep these host-only/raw or out
  of scope.

---

## 10. Testing implications

1. **Record live fixtures before freezing decoders.** The published docs and
   OpenAPI disagree on scalar types, state spellings, fields present in list
   versus detail, and status codes. Capture representative JSON for repository,
   PR (list and detail), issue (list/detail/create/update), issue and PR
   comments, labels, and milestones using a sandbox token; strip tokens,
   emails, and private data.
2. **Cover both anonymous and authenticated paths.** Endpoint pages mark some
   reads anonymous and others authenticated; the repository `GET` page conflicts
   with the overview. Tests should assert the adapter's actual auth policy and
   the documented 401/403 behavior rather than assuming every public read is
   unauthenticated.
3. **State and type normalization tests:** `opened`/`open`/`closed`, milestone
   `active`, `private`/`public` bool versus 0/1, `id`/`number` int versus string,
   `merged` bool versus integer, date-only versus offset timestamps, colors with
   `#`, and comma/array label and assignee writes.
4. **Path and encoding tests:** issue create/update omit `{repo}`; label update
   uses `original_name`; `since`/date filters encode `+` as `%2B`; repo archive
   uses singular `/org/...`; cross-repo PR `fork_path`; JSON versus
   form-urlencoded label writes.
5. **Pagination and rate-limit tests:** mock `page`/`per_page` behavior and
   variable max page sizes (20/50/100), verify the adapter does not require
   undocumented headers, and synthesize 429/5xx responses to verify backoff and
   idempotency checks. Test that query-string tokens are not used when headers
   are available.
6. **Write-risk tests:** destructive capabilities (`repos.delete`,
   `pullRequests.merge`, `pullRequests.mergeSquash`, `pullRequests.mergeRebase`,
   `labels.delete`, `comments.delete`) obey the existing destructive-operation
   gate; unsupported capabilities raise before issuing HTTP requests.
7. **Host-configuration test:** run the same contract suite against GitCode and
   AtomGit base URLs with fixtures captured for each host, and keep v8
   enterprise/Actions responses out of canonical v5 parsing.
8. **Gap tests:** verify that missing canonical fields (README content,
   `mergeCommitSha` on PR, comment URL/replies/internal, label
   description/default, issue close reason/due date/lock) are represented as
   unsupported or `null`/absent according to the canonical model, never
   fabricated from adjacent host fields.

---

## Open verification items

- **UNVERIFIED:** whether `GET /repos/{owner}/{repo}` and repository lists are
  anonymous for public repositories in live GitCode/AtomGit; docs conflict.
- **UNVERIFIED:** PR close/reopen accepted values and read-back state spelling.
- **UNVERIFIED:** whether `PATCH /pulls/{number}` can change the target branch
  or reopen a closed PR; the update schema lists only a subset of fields.
- **UNVERIFIED:** whether issue `security_hole` maps to a writeable
  confidential/internal issue and what type it accepts.
- **UNVERIFIED:** whether `GET /repos/.../issues/{number}/labels` and a
  get-single-label endpoint exist; only list/update/delete and issue/PR label
  endpoints were clearly documented.
- **UNVERIFIED:** actual total-count/Link headers, default rate-limit headers,
  and `Retry-After` behavior.
- **UNVERIFIED:** exact response shape and status code for delete operations,
  and whether `/project_labels` bulk replacement preserves casing/order.
- **UNVERIFIED:** whether milestone `id` is returned consistently in list/get
  responses or only on create.
