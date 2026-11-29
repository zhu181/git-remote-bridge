# Capability parity: GitHub (REST + GraphQL) vs GitLab (REST v4)

Purpose: inform design of a unified bridge over GitHub and GitLab hosting APIs (TypeScript/Node).
Sources read for this brief (public docs only; nothing was written into the repo working tree):

- GitHub REST OpenAPI description for `api.github.com` (API version `2026-03-10`) — paths + schemas.
- GitHub GraphQL public schema (FPT SDL) — types `PullRequest`, `Issue`, `Repository`, connections, enums.
- GitHub docs: rate limits, REST pagination, GraphQL pagination, REST authentication, OAuth scopes, webhooks (events, validating deliveries).
- GitLab docs: `api/rest` (pagination, auth, errors), `api/projects`, `api/merge_requests`, `api/approvals`, `api/issues`, `api/notes`, `api/discussions`, `api/status_checks`, `api/project_webhooks`, `api/personal_access_tokens`, `api/project_access_tokens`, `api/group_access_tokens`, `api/oauth2`, `api/graphql`, `user/gitlab_com/rate_limits`.

Anything marked **UNVERIFIED** was not confirmed from a primary source in this pass.
Path conventions below: GitHub = `https://api.github.com`, GitLab = `https://<host>/api/v4`.

---

## 1. Repositories

| Capability | GitHub (REST / GraphQL) | GitLab (REST v4) | Gap |
|---|---|---|---|
| Create | `POST /user/repos`; GraphQL `createRepository(owner:)` | `POST /projects` (or `POST /projects/user/:user_id`) | GitLab requires `name` (+ optional `path`); GitHub derives `name` from payload |
| List — own | `GET /user/repos` (`affiliation`, `visibility`, `sort`) | `GET /projects?membership=true&owned=true` | GitHub: `affiliation=owner/collaborator/organization_member`; GitLab: boolean `membership`/`owned`/`simple` |
| List — org | `GET /orgs/{org}/repos`; GraphQL `organization(login:).repositories` | `GET /groups/:id/projects` (group = GitLab org) | GitLab groups nest; GitHub orgs are flat |
| List — user | `GET /users/{username}/repos` | `GET /users/:user_id/projects` | — |
| Get | `GET /repos/{owner}/{repo}`; GraphQL `repository(owner:,name:)` | `GET /projects/:id` where `:id` = numeric id **or** URL-encoded `namespace%2Fpath` | GitLab must URL-encode the full path; GitHub uses two segments |
| Update | `PATCH /repos/{owner}/{repo}` (partial) | `PUT /projects/:id` (nullable fields reset when omitted) | Different update semantics |
| Delete | `DELETE /repos/{owner}/{repo}` | `DELETE /projects/:id` | — |
| Archive | `PATCH /repos/{owner}/{repo}` with `archived: true` (no dedicated endpoint) | `POST /projects/:id/archive`, `POST /projects/:id/unarchive`, `POST /projects/:id/restore` | GitHub archive is a field update; GitLab uses action endpoints |
| Fork | `POST /repos/{owner}/{repo}/forks`; `GET /repos/{owner}/{repo}/forks` | `POST /projects/:id/fork`; `GET /projects/:id/forks`; `POST /projects/:id/fork/:forked_from_id` | GitLab can fork a fork via a distinct endpoint |
| Star | `PUT/DELETE /user/starred/{owner}/{repo}`; `GET /user/starred`; `GET /repos/{owner}/{repo}/stargazers`; `GET /repos/{owner}/{repo}/stargazers/count` | `POST /projects/:id/star`; `POST /projects/:id/unstar`; `GET /projects/:id/starrers`; `GET /users/:user_id/starred_projects` | GitHub: per-user PUT/DELETE; GitLab: POST action endpoints |
| Transfer | `POST /repos/{owner}/{repo}/transfer` (`new_owner`, optional `new_name`) | `PUT /projects/:id/transfer` (`namespace` = group id or path); `GET /projects/:id/transfer_locations` | GitLab transfers only between groups (never to a user); GitHub can also rename |
| Visibility | `visibility`: `public` / `private` / `internal` (internal = Enterprise Cloud only); GraphQL `RepositoryVisibility` enum | `visibility`: `public` / `private` / `internal` (internal = any authenticated user on the instance) | Same vocabulary, different meaning for `internal` |
| Permission model | Roles `read`, `triage`, `maintain`, `write`, `admin`; `GET /repos/{owner}/{repo}/collaborators/{username}/permission` → `{permission, role_name, user}`; repo object carries `permissions: {admin, pull, triage, push, maintain}` | Project/group roles `Guest(10)`, `Reporter(20)`, `Developer(30)`, `Maintainer(40)`, `Owner(50)`; `GET /projects/:id/members` → `access_level`; `GET /projects/:id/users` | Different ladders: GitHub has no "Owner"; GitLab has no "triage"; "maintain" ≈ Maintainer only loosely |
| Identity fields | `id` (int), `node_id` (string), `full_name` (`owner/repo`), `name`, `owner{login,id,type}`, `private`, `visibility`, `fork`, `archived`, `default_branch`, `forks_count`, `stargazers_count`, `topics`, `permissions` | `id` (global int), `name`, `name_with_namespace`, `path`, `path_with_namespace`, `namespace{id,name,path,kind,full_path}`, `visibility`, `archived`, `default_branch`, `forks_count`, `star_count`, `topics` (`tag_list` deprecated) | GitHub `full_name` ≈ GitLab `path_with_namespace`; GitLab has `id` **and** per-project `iid`, GitHub has `id` + per-repo `number` |
| Merge/update settings | `allow_merge_commit`, `allow_squash_merge`, `allow_rebase_merge`, `allow_auto_merge`, `allow_update_branch`, `delete_branch_on_merge`, `has_issues`, `has_pull_requests`, `has_discussions`, `has_wiki`, `has_projects`, `is_template`, `mirror_url`, `open_issues_count`, `web_commit_signoff_required` (all on `PATCH /repos/{owner}/{repo}`) | `PUT /projects/:id`: `merge_method`, `squash_option`, `only_allow_merge_if_pipeline_succeeds`, `only_allow_merge_if_all_discussions_are_resolved`, `remove_source_branch_after_merge`, `merge_when_pipeline_succeeds`, `issues_enabled`, `merge_requests_enabled` | GitLab exposes policy flags inline; GitHub splits merge-method flags from protection rules (branch-protection API, separate) |
| GraphQL support | Full (read and write) | Present but partial; most writes are REST-only | **UNVERIFIED** exact GitLab GraphQL mutation coverage |

---

## 2. Pull / merge requests

| Capability | GitHub | GitLab | Gap |
|---|---|---|---|
| List | `GET /repos/{owner}/{repo}/pulls` (`state`, `head`, `base`, `sort`); GraphQL `repository.pullRequests` | `GET /projects/:id/merge_requests`; also `GET /merge_requests` (instance-wide), `GET /groups/:id/merge_requests` | GitHub REST is repo-scoped only; GitLab exposes global and group scopes |
| Get | `GET /repos/{owner}/{repo}/pulls/{pull_number}` | `GET /projects/:id/merge_requests/:merge_request_iid` (use `iid`, not global `id`) | `iid` vs `number` |
| Create | `POST /repos/{owner}/{repo}/pulls` (`head`, `base`, `title`, `body`, `draft`) | `POST /projects/:id/merge_requests` (`source_branch`, `target_branch`, `title`, `description`, `draft`) | Field names differ (`head/base` vs `source_branch/target_branch`) |
| Update | `PATCH /repos/{owner}/{repo}/pulls/{pull_number}` (`title`, `body`, `base`, `state`, `maintainer_can_modify`) | `PUT /projects/:id/merge_requests/:iid` (`title`, `description`, `target_branch`, `labels`, `assignee_ids`, `reviewer_ids`, `milestone_id`, `state_event`) | GitLab closes via `state_event=close`; GitHub via `state=closed` |
| Close / reopen | `PATCH .../pulls/{n}` `state=closed` / `state=open` | `PUT .../merge_requests/:iid` `state_event=close` / `state_event=reopen` | — |
| Merge | `PUT /repos/{owner}/{repo}/pulls/{n}/merge` (`merge_method`, `sha`, `commit_title`, `commit_message`); `PUT .../pulls/{n}/merge-async` (docs-recommended; `202` + `merge_url`); merge queue `POST /repos/{owner}/{repo}/merges` | `PUT /projects/:id/merge_requests/:iid/merge` (`merge_when_pipeline_succeeds`, `should_remove_source_branch`, `sha`, `merge_commit_message`); `POST .../cancel_merge_when_pipeline_succeeds`, `POST .../cancel_auto_merge` | GitHub has documented async merge + merge queue; GitLab auto-merge is `merge_when_pipeline_succeeds` |
| Diff / files | `GET /repos/{owner}/{repo}/pulls/{n}/files` (per-file patch); `diff_url` / `patch_url` on the PR; `GET /repos/{owner}/{repo}/compare/{base}...{head}` | `GET .../merge_requests/:iid/diffs`, `GET .../changes`, `GET .../versions`, `GET .../versions/:version_id`, `GET .../raw_diffs` | GitLab exposes diff *versions* (history) as a first-class list; GitHub does not |
| Discussion comments | `GET/POST /repos/{owner}/{repo}/issues/{n}/comments` (a PR is an issue) | `GET/POST /projects/:id/merge_requests/:iid/notes`; threaded `GET/POST .../discussions` | See §4 |
| Diff-anchored comments | `GET/POST /repos/{owner}/{repo}/pulls/{n}/comments`; replies `POST .../comments/{id}/replies`; cross-repo list `GET /repos/{owner}/{repo}/pulls/comments` | Draft: `POST /projects/:id/merge_requests/:iid/draft_notes`; published via `POST .../notes` | No in-file diff-comment resource on GitLab; only draft notes + `position` on notes |
| Reviews | `GET/POST /repos/{owner}/{repo}/pulls/{n}/reviews`; submit `POST .../reviews/{id}/events`; `PUT/DELETE .../reviews/{id}`; dismiss `PUT .../reviews/{id}/dismissals`; GraphQL `PullRequestReview.state` = `PENDING|APPROVED|CHANGES_REQUESTED|COMMENTED|DISMISSED` | `POST /projects/:id/merge_requests/:iid/approve`; `POST .../unapprove`; `PUT .../reset_approvals`; `GET .../approvals`; `GET .../approval_state`; rules `GET/POST/PUT/DELETE /projects/:id/approval_rules`, `GET/POST /projects/:id/approvals`; group rules `GET /groups/:id/approval_rules` | GitHub = per-reviewer *states* incl. "request changes"; GitLab = approval *count* + server-side rules. GitHub has no rule engine; GitLab has no "request changes" state |
| Reviewers | `GET/POST/DELETE /repos/{owner}/{repo}/pulls/{n}/requested_reviewers` (+ `.../requested_reviewers/rerequest`); `requested_teams` | `GET /projects/:id/merge_requests/:iid/reviewers`; `reviewer_ids` on create/update; `POST .../participants` | GitHub separates *requested* from *submitted* reviewers; GitLab merges into `reviewers` |
| Labels | `POST/DELETE /repos/{owner}/{repo}/issues/{n}/labels`; repo label CRUD `GET/POST /repos/{owner}/{repo}/labels` | `labels` string array on `PUT .../merge_requests/:iid`; `GET/POST /projects/:id/labels`; `GET/POST /groups/:id/labels`; global `GET /labels` | GitLab labels are objects with `id`, `name`, `color`, `description` scoped to project/group/global — scoping must be modelled. GitLab carries labels as plain strings on issue/MR payloads; GitHub carries label objects |
| Assignees | `assignees` array; `POST/DELETE .../issues/{n}/assignees`; `GET /repos/{owner}/{repo}/assignees` | `assignees` array; `assignee_ids` on write; `assignee` deprecated | — |
| CI / status | `GET /repos/{owner}/{repo}/commits/{ref}/status` (+`/statuses`), `POST .../statuses/{sha}` (legacy commit statuses); `GET .../commits/{ref}/check-runs`, `POST /repos/{owner}/{repo}/check-runs`, `GET .../check-suites/{id}/check-runs`, `POST .../check-suites/{id}/rerequest`; Actions `GET .../actions/runs` (+ `/jobs`) | Pipelines `GET /projects/:id/pipelines`, `GET /projects/:id/merge_requests/:iid/pipelines`, `POST .../pipelines`; `head_pipeline` on the MR object; external status checks (Premium) `GET /projects/:id/merge_requests/:iid/status_checks`, `POST .../status_check_responses`, `POST .../status_checks/{id}/retry` | GitHub Checks API is a distinct required-check concept; GitLab's analogue is pipelines (+ Premium external status checks). No structural 1:1 |
| Draft | `draft: true` on create/update; GraphQL `isDraft` | `draft: true`; legacy `work_in_progress`; title prefix `Draft:` | Equivalent concept, different field names |
| Merge state | REST `mergeable` (true/false/null), `mergeable_state`, `rebaseable`, `merge_commit_sha`; GraphQL `mergeable: MergeableState` (`CONFLICTING|MERGEABLE|UNKNOWN`), `mergeStateStatus: MergeStateStatus` (`BEHIND|BLOCKED|CLEAN|DIRTY|DRAFT|HAS_HOOKS|UNKNOWN|UNSTABLE`) | `detailed_merge_status` ∈ {`approvals_syncing`, `checking`, `ci_must_pass`, `ci_still_running`, `commits_status`, `conflict`, `discussions_not_resolved`, `draft_status`, `jira_association_missing`, `mergeable`, `merge_request_blocked`, `merge_time`, `need_rebase`, `not_approved`, `not_open`, …}; legacy `merge_status` (`can_be_merged`, `cannot_be_merged`, …) deprecated in 15.6; `has_conflicts` | GitLab collapses CI + approvals + conflicts + draft into one string; GitHub splits fields. Many-to-one mapping |
| Blocking / depends-on | No blocking-MR concept (has sub-issues instead) | `GET/POST/DELETE .../merge_requests/:iid/blocks`, `GET .../blockees` | GitLab-only |
| Others | `POST .../pulls/{n}/update-branch` (update PR branch), `GET .../pulls/{n}/commits` | `PUT .../merge_requests/:iid/rebase`, `GET .../merge_requests/:iid/merge_ref`, `GET .../merge_requests/:iid/commits`, `POST .../merge_requests/:iid/closes_issues` (link issues) | — |

---

## 3. Issues

| Capability | GitHub | GitLab | Gap |
|---|---|---|---|
| List | `GET /repos/{owner}/{repo}/issues` (`state`, `labels`, `assignee`, `mentioned`, `since`, `milestone`); `GET /user/issues`; `GET /orgs/{org}/issues` | `GET /projects/:id/issues`; `GET /groups/:id/issues`; `GET /issues` (instance-wide) | GitLab has an instance-wide issue index; GitHub only user/org scopes |
| Get | `GET /repos/{owner}/{repo}/issues/{issue_number}` | `GET /projects/:id/issues/:issue_iid` | `iid` vs `number` |
| Create | `POST /repos/{owner}/{repo}/issues` | `POST /projects/:id/issues` (`issue_type`, `confidential`, `weight`, `due_date`, `milestone_id`, `assignee_ids`, `epic_id`, `iteration_id`) | GitLab carries more native planning fields (epic/iteration/weight/health) |
| Update | `PATCH /repos/{owner}/{repo}/issues/{issue_number}` (`title`, `body`, `state`, `state_reason`, `labels`, `assignees`, `milestone`) | `PUT /projects/:id/issues/:iid` (`title`, `description`, `state_event`, `labels`, `assignee_ids`, `milestone_id`, `due_date`, `confidential`, `discussion_locked`, `weight`) | — |
| Close / reopen | `state=closed` / `state=open` + `state_reason` (`completed`, `not_planned`, `reopened`, `duplicate`) | `state_event=close` / `state_event=reopen`; `closed_at` | GitHub has a reason taxonomy; GitLab has none |
| Comments | `GET/POST /repos/{owner}/{repo}/issues/{n}/comments` | `GET/POST /projects/:id/issues/:iid/notes`; threaded `.../discussions` | See §4 |
| Labels | `POST/DELETE /repos/{owner}/{repo}/issues/{n}/labels`; repo label CRUD `/repos/{owner}/{repo}/labels` | `labels` array on write; `GET/POST /projects/:id/labels`, `GET/POST /groups/:id/labels`, `GET /labels` | GitLab labels are addressable objects with ids; GitHub labels are repo-scoped. **Envelope differs**: GitHub issue/PR payloads carry label *objects* (`{id,name,color,description}`) and address labels by *name* (`/labels/{name}`); GitLab carries labels as plain *strings* and addresses them by numeric *id*. GitLab colors are `#`-prefixed, GitHub's are bare 6-hex. GitLab adds `promote`, `subscribe`/`unsubscribe`, `include_ancestor_groups` (default `true`) and `archived` (flag 18.3, GA 18.10); GitHub has `archived_at`/`archived_by` |
| Assignees | `assignees` array; `POST/DELETE .../issues/{n}/assignees`; `GET /repos/{owner}/{repo}/assignees` | `assignees` array; `assignee_ids`; `assignee` deprecated | — |
| Milestones | `GET/POST /repos/{owner}/{repo}/milestones`; `PUT/DELETE .../milestones/{number}`; `milestone` on issue | `GET/POST /projects/:id/milestones` (+ `/:milestone_id`, `/issues`, `/merge_requests`, `/promote`, `/burndown_events`); group milestones at `GET/POST /groups/:id/milestones`; `milestone_id` on issue/MR | GitLab milestones are project- or group-scoped objects with `iid`; the instance-wide `/api/milestones` and `/api/group_milestones` paths do not exist in GitLab v4 |
| Cross-references | `GET /repos/{owner}/{repo}/issues/{n}/timeline`; GraphQL `Issue.closingIssuesReferences`, `Issue.closedByPullRequestsReferences`, `Issue.relatedPullRequests` | `GET /projects/:id/issues/:iid/related_merge_requests`; `GET .../closed_by`; `GET /projects/:id/issues/:iid/closed_by`; instance-wide `GET /issue_links` | GitHub: "PR closes issue" is a first-class relation; GitLab: related + closed-by lists |
| Types / hierarchy | `issue_type` (`IssueType`), `parent`, `subIssues`, `sub_issues_summary`, `issue_field_values`; REST `GET/POST/DELETE .../issues/{n}/sub_issues`, `.../relates_to`, `.../dependencies/blocked_by` | `issue_type` ∈ {`issue`, `task`, `incident`, `test_case`}, `epic_id`, `iteration_id` (Premium), `weight`, `health_status` (Ultimate), `severity` | Different taxonomies: GitHub = IssueType + sub-issue graph; GitLab = work-item types + separate Epics resource + iterations |
| Numbering space | Issues **and** PRs share one per-repo counter; a PR *is* an issue (issue payload has `pull_request`) | Issues and MRs have **separate** counters; an MR is never an issue. UI refs: `#iid` vs `!iid` | Structural: GitHub `#123` may be an issue or a PR → bridge must carry a resource-type discriminator |
| Cross-project view | Not available | `GET /issues` (Premium for full scope; `scope=all` may 400 on GitLab.com) | — |

---

## 4. Comments and two-level threads

| Concept | GitHub | GitLab | Gap |
|---|---|---|---|
| Flat comment | `GET/POST /repos/{owner}/{repo}/issues/{n}/comments` → `IssueComment` (`id`, `node_id`, `body`, `user`, `created_at`, `updated_at`, `html_url`, `reactions`, `author_association`) | `GET/POST /projects/:id/issues/:iid/notes` → `Note` (`id`, `body`, `author`, `created_at`, `updated_at`, `system`, `noteable_id`, `noteable_type`) | Field naming: `user` vs `author`, `html_url` vs `web_url` |
| Flat comment on MR | Same issue-comment endpoint (a PR is an issue) | `GET/POST /projects/:id/merge_requests/:iid/notes` | — |
| Thread / reply | No addressable thread resource; a reply is a second comment. REST reply linkage field — **UNVERIFIED** (GraphQL `IssueComment` exposes no reply pointer) | `Discussion` resource: `GET/POST /projects/:id/issues/:iid/discussions`; `POST .../discussions/:discussion_id/notes` (reply); `PUT .../discussions/:discussion_id` (`resolved`) | GitLab threads are addressable and resolvable; GitHub must synthesize threads |
| Resolution state | None | `resolved`, `resolved_by`, `resolved_at` on notes and discussions; `resolved` also settable on `PUT .../discussions/:id` | GitLab-only |
| Diff-anchored comment | `PullRequestReviewComment` (`path`, `line`, `start_line`, `position` (deprecated), `diff_hunk`, `commit_id`, `original_commit_id`, `outdated`, `pull_request_review_id`, `in_reply_to_id`, `subject_type`, `state`) | Published notes carry `position{position_type, base_sha, start_sha, old_path, new_path, old_line, new_line}` and `line_code`; drafts via `POST .../draft_notes` | Both anchor to a diff; GitLab splits draft vs published and uses `line_code`; GitHub has `outdated` |
| Review container | Review comments belong to a `PullRequestReview` (`pull_request_review_id`); the review carries its own `state` | No review object owning comments; approvals are a count over `approved_by` | Structural |
| System events | `GET /repos/{owner}/{repo}/issues/{n}/timeline` (typed events: labeled, assigned, closed, cross-referenced, …) | Notes with `system: true`, `action`, `noteable_type`; `activity_filter=only_comments` to filter | GitHub has a typed timeline; GitLab mixes system notes into the notes list |
| Reactions | `POST /repos/{owner}/{repo}/issues/comments/{id}/reactions` (+ delete, list) | `GET/POST /projects/:id/issues/:iid/award_emoji`; `POST /projects/:id/issues/:iid/award_emoji/:award_id` | Emoji vocabularies differ (`+1`, `heart` vs `thumbsup`, `heart`) |
| Edit / delete | `PATCH/DELETE /repos/{owner}/{repo}/issues/comments/{id}` | `PUT/DELETE /projects/:id/issues/:iid/notes/:note_id` | — |

---

## 5. Authentication and authorization

| Aspect | GitHub | GitLab | Gap |
|---|---|---|---|
| Token kinds | Classic PAT, fine-grained PAT, OAuth App access token, GitHub App installation token, GitHub App user token, `GITHUB_TOKEN` (Actions), OAuth client id/secret | PAT, project access token, group access token, instance/group/project "application" access token (`/applications/`), OAuth 2.0 token, CI/CD job token, deploy token, impersonation token, service account, runner tokens | GitLab has more token kinds; GitHub's project-scoped analogue is the GitHub App installation token |
| Header | `Authorization: Bearer <token>` (or `token <token>`); app credentials via Basic auth on `POST /applications/{client_id}/token` | `PRIVATE-TOKEN: <token>`, `Authorization: Bearer <token>`, or `?private_token=` query param | Different header conventions; GitLab's query-param form is a leak risk |
| Classic scopes | `repo` (with sub-scopes `repo:status`, `repo_deployment`, `public_repo`, `repo:invite`, `security_events`), `read:org`/`write:org`/`admin:org`, `admin:repo_hook`/`write:repo_hook`/`read:repo_hook`, `admin:org_hook`, `gist`, `workflow`, `notifications`, `user`, `delete_repo`, `project`, `admin:public_key`; scopes introspected via `X-OAuth-Scopes` / `X-Accepted-OAuth-Scopes` response headers | PAT scopes: `api`, `read_api`, `read_user`, `read_repository`, `write_repository`, `create_runner`, `manage_runner`, `ai_features`, `k8s_proxy`, `self_rotate`, `manage_terraform_state` | GitHub scopes are resource-oriented and hierarchical; GitLab scopes are verb-oriented and pair with **roles** |
| Fine-grained permissions | Repository permissions: `administration`, `actions`, `attestations`, `contents`, `deployments`, `environments`, `issues`, `metadata`, `pull_requests`, `repository_hooks`, `secret_scanning_alerts`, `security_events`, `statuses`, `workflows`, `pages`, `custom properties` (`repository_custom_properties`), `dependabot alerts` (`vulnerability_alerts`), `repository_advisories`, `secrets`, `variables`, `repository_creation`. Organization: `members`, `organization_hooks`, `organization_projects`, `organization_administration`, `organization_custom_org_roles`, `organization_secrets`, `organization_agents`… User: `emails`, `followers`, `gists`, `keys`, `profile`, `starring`, `watching`, `blocking`, `interaction_limits`, `private_repository_invitations`, `issue_types`, `issue_fields`. No `discussions` permission appears on the current page | No per-endpoint permission model; authorization = PAT scope **and** role (`access_level`) **and** project/group membership | GitHub = resource × verb matrix; GitLab = scope × role. Bridge must map an "intent" to both shapes |
| Apps | GitHub App: permission set + installation (repos/orgs/users); installation access token; app-wide webhooks; `GET /user/installations`, `GET /user/installations/{id}/repositories` | “Applications” (`/applications/`), project/group access tokens (bot users), service accounts | GitLab's "app" concept is much weaker than a GitHub App |
| OAuth | OAuth Apps (authorization code flow); scopes shown on the consent screen | OAuth 2.0 authorization code flow **with PKCE**; exact redirect-URI match; confidential and public apps | GitLab supports PKCE; GitHub OAuth App PKCE support — **UNVERIFIED** |
| Token lifetime / expiry | PATs can expire; org PAT management via `POST /user/personal-access-token-requests`, `/orgs/{org}/personal-access-tokens`; expiry introspection API surface — **UNVERIFIED** | PATs have `expires_at`; GitLab.com enforces a max lifetime (expiry default setting, 365 days — **UNVERIFIED** exact default); non-expiring allowed on Self-Managed | — |
| SAML SSO | Classic PATs need explicit authorization: `403` + `X-GitHub-SSO` header containing an authorize URL; partial results reported via `X-GitHub-SSO: partial-results; organizations=…` | Premium feature; not covered by the pages read here | — |
| Versioning of the API surface | `X-GitHub-Api-Version: 2026-03-10` recommended header | Versionless REST path (`/api/v4`); GraphQL versionless (`/api/graphql`) | GitLab has no per-request version negotiation |

---

## 6. Pagination

| Aspect | GitHub REST | GitHub GraphQL | GitLab REST v4 | Gap |
|---|---|---|---|---|
| Style | Offset (`page`, `per_page`) | Cursor (Relay) | Offset by default; optional **keyset** | GitLab is the only one with keyset |
| Parameters | `page` (default 1), `per_page` (default 30, max 100; values above max are silently clamped, not an error) | `first`/`last` (max 100), `after`/`before` cursors | `page` (default 1), `per_page` (default 20, max 100); keyset requires `pagination=keyset` **plus** mandatory `order_by` and `sort` | Default page sizes differ (30 vs 20) |
| Next/prev metadata | `Link` header with `rel="next|prev|first|last"` (must follow the URL as given) | `pageInfo { startCursor endCursor hasNextPage hasPreviousPage }`, plus `totalCount` | `Link` header **and** `x-next-page`, `x-page`, `x-per-page`, `x-prev-page`, `x-total`, `x-total-pages`; keyset adds `X-NEXT-CURSOR` / `X-PREV-CURSOR` and query params `id_after=` / `cursor=` | GitLab exposes both styles; GitHub REST only Link headers |
| Keyset coverage | none | n/a (cursor only) | Limited set: Projects (`order_by=id`), project issues (`created_at|updated_at|title|id|weight|due_date|relative_position`), Users (`id|name|username|created_at|updated_at`), Groups (`name` asc), plus audit events, package pipelines, project jobs, runner jobs, registry tags, repository tree (17.1+) | Keyset is not universal on GitLab — cannot be relied on for all resources |
| Hard caps | none documented for REST | — | Offset pagination enforced above 50,000 records on the users endpoint (keyset required since 16.5; offset removed in 17.0); above 10,000 records `x-total`, `x-total-pages` and `rel="last"` are omitted | GitLab is the only one with hard caps |
| ID semantics | `node_id` opaque global string; `id` int; `databaseId` deprecated → `fullDatabaseId: BigInt` | same | `id` global int + `iid` per project | GitLab `iid` has no GitHub analogue (GitHub `number` is the repo-scoped counter) |
| GraphQL coverage of list endpoints | Full for repos/issues/PRs/labels/milestones | — | GitLab GraphQL uses Relay connections (`nodes`, `edges`, `pageInfo`), max page size 100 | GitLab GraphQL exists but coverage is partial — **UNVERIFIED** per-resource |

---

## 7. Webhooks and events

| Aspect | GitHub | GitLab | Gap |
|---|---|---|---|
| Registration scope | Per repo: `GET/POST /repos/{owner}/{repo}/hooks`; per org: `GET/POST /orgs/{org}/hooks`; GitHub App webhooks cover all installations | Per project: `GET/POST /projects/:id/hooks`; per group: `GET/POST /groups/:id/hooks`; instance-wide: `GET/POST /admin/hooks` (system hooks) | GitLab's instance-level system hook has no GitHub analogue; GitHub App webhooks are the app-wide equivalent |
| Config / CRUD | `GET/PATCH/DELETE /repos/{owner}/{repo}/hooks/{hook_id}`; `GET/PATCH .../hooks/{hook_id}/config`; `POST .../hooks/{hook_id}/pings`; `POST .../hooks/{hook_id}/tests`; deliveries `GET .../hooks/{hook_id}/deliveries`, `GET .../deliveries/{delivery_id}`, `POST .../deliveries/{delivery_id}/attempts` | `GET/PUT/DELETE /projects/:id/hooks/:hook_id`; test trigger `POST /projects/:id/hooks/:hook_id/test/{trigger}` | GitHub exposes a delivery log + redelivery API; GitLab exposes only a test trigger |
| Event identification headers | `X-GitHub-Event` (e.g. `issues`, `pull_request`), `X-GitHub-Delivery` (GUID), `X-GitHub-Hook-ID`, `X-GitHub-Hook-Installation-Target-ID`, `X-GitHub-Hook-Installation-Target-Type` | `X-Gitlab-Event` (human-readable, e.g. `Push Hook`, `Issue Hook`, `Merge Request Hook`), `X-Gitlab-Token` (plain secret) | Names and value styles differ (`pull_request` vs `Merge Request Hook`) |
| Verification | Secret -> HMAC-SHA256 hex digest of the raw body in `X-Hub-Signature-256: sha256=<hex>` (legacy `X-Hub-Signature: sha1=<hex>`); constant-time compare. Test vector: secret `It's a Secret to Everybody`, body `Hello, World!` -> `sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17` | Legacy plain secret `X-Gitlab-Token` (equality check). Newer (GitLab 19.0, GA 19.1) **signing token** follows the Standard Webhooks spec: headers `webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>`; signed message = `{webhook-id}.{webhook-timestamp}.{raw body}`; key = signing token with `whsec_` stripped then base64-decoded; constant-time compare; both tokens may be configured simultaneously for migration | GitHub = HMAC only. GitLab = plaintext default + optional timestamped HMAC (replay-resistant). GitHub has no dual-secret migration window |
| Payload shape | Flat and typed: top-level `action` (`opened`, `closed`, `reopened`, `synchronize`, `review_submitted`, ...) + resource object (`issue`, `pull_request`, `comment`, `review`, `repository`, `sender`); `Content-Type: application/json` (or `x-www-form-urlencoded`) | Nested: `object_kind` (`push`, `issue`, `merge_request`, `note`, `tag_push`, `pipeline`, ...), `event_type`, `event_name`, `user`, `project`, `object_attributes` (incl. `action`), `assignees` array (singular `assignee` deprecated), `changes` (changed-field diff), `labels`, `repository`; work-item events use `object_kind=work_item` | `action` + resource vs `object_kind` + `object_attributes` + `changes` - needs a real mapping layer, not renaming |
| Dedupe / ordering | `X-GitHub-Delivery` GUID; no ordering guarantee | `webhook-id` / `X-Gitlab-Event`; no ordering guarantee | - |
| Limits | Payload cap documented via `payload_cap` reusable; exact value - **UNVERIFIED** | Max 100 webhooks per project, 50 per group; max payload 25 MB; timeout 10 s; namespace webhook rate limit 500/min (Free) -> 1,600 (Premium <=99 seats) -> 13,000 (Ultimate >=5,000 seats), shared by all webhooks in the namespace; system hooks 500/min per organization | GitLab publishes explicit numeric webhook limits; GitHub's are vaguer in docs |

---

## 8. Rate limiting and error shapes

| Aspect | GitHub | GitLab | Gap |
|---|---|---|---|
| Primary limit - unauthenticated | 60 requests/hour per IP (REST); GraphQL unauthenticated 60 points/hour | GitLab.com: 500 requests/minute per IP (unauthenticated traffic) | Different units (hour vs minute) |
| Primary limit - authenticated | 5,000 requests/hour per user (classic/fine-grained PAT, OAuth user token, GitHub App user token); GHE.com-owned apps/users 15,000/hour; OAuth App client-credential 5,000/hour per app (15,000 if owned by a GHE.com org) | GitLab.com: 2,000 requests/minute per user for API traffic; 1,000/min for authenticated non-API HTTP; 2,000/min per IP for all traffic | GitHub hourly, GitLab per minute - bridge must normalize |
| Installations / bots | GitHub App installation token: floor 5,000/hour, +50/hour per repository beyond 20 repos, +50/hour per org user beyond 20 users, max 12,500/hour (15,000/hour for GHE.com org); `GITHUB_TOKEN` in Actions 1,000/hour per repo | Project/group access tokens and CI job tokens count against the owning user's limit; runners have separate limits | GitHub scales per-repo for App installations; GitLab has no equivalent |
| Secondary limits | <=100 concurrent requests; REST <=900 points/min and GraphQL <=2,000 points/min (REST GET/HEAD/OPTIONS = 1 point, POST/PATCH/PUT/DELETE = 5; GraphQL no mutation = 1, with mutation = 5); <=90 s CPU per 60 s real (<=60 s for GraphQL); content creation <=80/min and <=500/hour; OAuth access-token requests <=2,000/hour | Per-resource GitLab.com limits: `GET /api/v4/projects` 2,000 per 10 min (400 per 10 min unauth); single project 400/min; groups list 50/min; single group 400/min; group projects 600/min; `GET /api/v4/users/:id` 300 per 10 min; user projects 300/min; repository-files API 500/min per IP+path; raw endpoints 300/min; protected paths 10/min; search API 100/min; pipeline creation 25/min per project+user+commit and 2,000/min per user; issue creation 200/min; note creation 60/min; project creation 200/day; group creation 200/day | GitHub's are global/concurrency-based; GitLab's are per-endpoint-family |
| Planned tiers | No tiered API limits documented | GitLab.com tiered limits are **proposed, not yet in effect** (planned Jan 2027): sustained 5,000/h (Free), 15,000/h (Premium), 25,000/h (Ultimate) per authenticated user; 60/h unauth per IP; burst 100/min (Free), 1,250/min (Premium), 2,000/min (Ultimate) | Final schedule **UNVERIFIED** - bridge must tolerate both regimes |
| Rate-limit headers | `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-used`, `x-ratelimit-reset` (UTC epoch seconds), `x-ratelimit-resource`; `GET /rate_limit` gives an overview (does not count against the primary limit, may count against secondary) | `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-ResetTime` on responses - but throttling responses for the Projects/Groups/Users APIs omit these informational headers, so a 429 can arrive with headers that look healthy | Incompatible header names; GitLab's omission is a footgun |
| Rate-limit status | 403 **or** 429 on primary exhaustion (`x-ratelimit-remaining: 0`); 403/429 on secondary - honour `retry-after`, else wait >=1 min then exponential backoff; no endpoint to query secondary-limit state | 429 with `Retry-After` (plus `RateLimit-ResetTime` when present) | GitHub's 403-for-rate-limit collides with permission errors - a bridge must not treat 403 as a fatal auth error |
| Auth statuses | 401 invalid/expired credentials; 403 insufficient scope, SSO, or rate limit; 404 also used to hide unauthorized resources (insufficient permission -> 404 *or* 403); repeated invalid-credential attempts -> temporary 403 for all attempts by that user | 401 `{"message":"401 Unauthorized"}`; 403; 404; GraphQL returns `null` for both unauthorized and nonexistent (no enumeration signal) | Both vendors intentionally blur authz vs not-found |
| Error body | `basic-error`: `{"message": string, "documentation_url": string, "url"?: string, "status"?: string}`; validation (`validation-error`): `{"message": "Validation Failed", "documentation_url": "...", "errors": [{"resource", "field", "code", "index"?, "value"?}]}` | Flat JSON, single field: `{"message": "404 Project Not Found"}` (e.g. `"403 Forbidden"`); GraphQL: `{"errors": [{"message", "extensions"?}]}` | GitHub provides structured `errors[]` for 422; GitLab only a message string |
| Status codes used | 200/201/204; 301 `moved_permanently`; 304 `not_modified`; 400 `bad_request`; 409 `conflict`; 410 `gone`; 413 `too_large`; 422 `validation_failed` ("Validation failed, or the endpoint has been spammed"); 500 `internal_error`; 502; 503 `service_unavailable` | 200/201/204/400/401/403/404/405/409/429; special: moved project -> `301` on GET and `405 {"message":"Non GET methods are not allowed for moved projects"}` for other verbs | GitLab's moved-project 301/405 semantics are GitLab-specific |
| Anti-spam | 422 message doubles as a spam signal; secondary content-creation limits | GraphQL spam detection -> `errors[].extensions.spam` / `needsCaptchaResponse` and a `X-GitLab-Captcha-Response` header | - |

---

## Design-relevant gaps

1. **Numbering space**: GitHub PRs and issues share one counter (`#n`); GitLab separates them (`#iid` vs `!iid`). Any unified model needs a resource-type discriminator.
2. **Approval model**: GitHub = per-reviewer review *states* (`APPROVED`, `CHANGES_REQUESTED`, `COMMENTED`, `PENDING`, `DISMISSED`) plus dismissal; GitLab = approval *count* plus server-side approval *rules* (no "request changes"). A unified model should keep reviewer states and rule outcomes as distinct concepts.
3. **CI/status**: GitHub Checks API (`check_runs`, `check_suites`) + commit statuses + Actions runs; GitLab pipelines + (Premium) external status checks. No structural equivalent - map at the level of "a CI verdict attached to a commit/MR".
4. **Threads**: GitLab discussions are addressable and resolvable; GitHub has no thread or resolution concept, so a two-level comment model must be synthesized on the GitHub side.
5. **Auth**: different headers (`Authorization: Bearer` vs `PRIVATE-TOKEN`), different scope models (resource-scoped vs verb-scoped + roles), different token lifetimes. The bridge needs an intent -> per-provider credential mapping, not a single scope field.
6. **Rate limits**: GitHub = hourly + concurrency points; GitLab = per-minute + per-endpoint buckets, with headers sometimes missing. Implement both a token-bucket view and a "trust the headers you received" view.
7. **Errors**: GitHub gives `message` + `documentation_url` (+ `errors[]` on 422); GitLab gives a single `message`. Normalize on `message` and treat GitHub's `errors[]` as the only structured detail.
8. **Webhook payloads**: `action` + resource (GitHub) vs `object_kind` + `object_attributes` + `changes` (GitLab) - requires an explicit mapping layer.
9. **Keyset pagination** exists only on GitLab and only for a subset of resources; offset pagination on GitHub is unbounded, on GitLab capped at 50,000 records (users endpoint) with totals truncated above 10,000 records.

**UNVERIFIED items**: GitHub OAuth App PKCE support; GitHub fine-grained PAT expiry introspection API; GitLab PAT default expiry days; GitHub webhook payload size cap; GitLab GraphQL read/mutation coverage per resource; GitHub REST representation of an issue-comment reply link; the exact set of GitLab keyset-supported resources beyond those named.

---

## Where this brief meets the existing spec

The repo already contains a canonical model and provider interface. The factual findings above can be cross-checked against these anchors:

- `docs/spec/sections/02-canonical-model.md` — `RepoRef` (2.4), `Repo` (2.7), `PullRequest` (2.8), `Issue` (2.9), `Comment` (2.10), host-only concepts (2.11), identity rules (3.1), mapping tables (5.1-5.6, incl. "Label resolution on GitLab (the one real asymmetry)"). §1, §2, §3 of this brief feed 5.1-5.4; §4 feeds 5.4.
- `docs/spec/sections/04-provider-interface.md` — Provider interface (4), repositories (4.1), pull requests (4.2), issues (4.3), comments (4.4), labels (4.5), capability model (5), capability matrix v1 GitHub vs GitLab (6), field-level unrepresentable fields (6.1), canonical -> host write mapping (7.1-7.2). §1-§8 of this brief feed 4.x, 5.x, 6 and 7.2.
- `docs/spec/sections/07-cli.md` (4.4 pagination flags) — relevant to §6.
- `docs/spec/sections/09-errors.md` — relevant to §8 (error normalization); note the file is currently modified in the working tree (pre-existing, not touched by this research).

---

## 9. Second pass — additional verified host gaps

A second research pass (GitHub OpenAPI `2026-03-10` + GitLab v4 docs) compared against §1–§8 of
this brief and surfaced the following gaps that the earlier sections do not cover. These are
verified against primary documentation.

1. **Milestone scoping (correction).** GitLab milestones are **project-scoped** at
   `GET/POST /projects/:id/milestones` (plus `/:milestone_id`, `/issues`, `/merge_requests`,
   `/promote`, `/burndown_events`) and **group-scoped** at `GET/POST /groups/:id/milestones`.
   The instance-wide `/api/milestones` and `/api/group_milestones` paths do not exist in GitLab v4.
2. **Label envelope.** GitLab issue/MR payloads carry labels as plain **string names**; GitHub
   carries label **objects**. GitLab colors are `#`-prefixed; GitHub's are bare 6-hex. GitHub
   addresses labels by **name** (`/labels/{name}`), GitLab by numeric **id**. GitLab adds
   `promote`, `subscribe`/`unsubscribe`, `include_ancestor_groups` (default `true`) and
   `archived` (flag 18.3, GA 18.10); GitHub has `archived_at`/`archived_by`.
3. **Issue locking.** GitHub has `PUT/DELETE /repos/{owner}/{repo}/issues/{n}/lock` with a
   `lock_reason` enum (`off-topic`, `too heated`, `resolved`, `spam`) and `active_lock_reason`.
   GitLab has only a `discussion_locked` boolean — no lock endpoint.
4. **Watching / subscription.** GitHub subscribes at repository level
   (`PUT/DELETE /repos/{owner}/{repo}/subscription`, `/user/subscriptions`). GitLab exposes
   per-resource `subscribed` booleans plus `POST .../subscribe` / `.../unsubscribe`.
5. **GitLab-only concepts with no GitHub counterpart.** Issue clone
   (`POST /projects/:id/issues/:iid/clone`), time tracking (`time_stats`, `add_spent_time`),
   `_links.closed_as_duplicate_of`, project `custom_attributes`, and the MR→issue direction
   `GET /projects/:id/merge_requests/:iid/related_issues` (the earlier section lists only the
   issue→MR direction).
6. **Issue type modelling.** GitHub's `type` is an org-level **IssueType object**
   (`id`, `node_id`, `name`, `color`; `GET/POST/DELETE /orgs/{org}/issue-types`,
   `/user/issue-types`). GitLab's `type` is the literal string `ISSUE`, with `issue_type` as a flat
   enum and `severity` as a separate field.
7. **List/filter semantics.** GitLab supports `not[...]` negation, `labels=Any|None`,
   `milestone_id=Upcoming|Started`, `my_reaction_emoji`, `iids[]`, `non_archived` and a rich
   `order_by`. GitHub has none of these.
8. **Write asymmetries.** GitHub `PATCH .../pulls/{n}` **cannot** set `labels`, `assignees` or
   `reviewers` (those go through the issue endpoints); it offers an atomic
   `PUT .../issues/{n}/labels` replace-all; and it can create a PR and its issue in one `POST`
   (body parameter `issue`). GitLab instead exposes `labels`, `add_labels` and `remove_labels` on
   the issue/MR `PUT`, and has no combined create.
9. **Branch protection.** GitHub's `required_approving_review_count`, `dismiss_stale_reviews`,
   `required_conversation_resolution` and `strict` have no single GitLab counterpart — they are
   split across `only_allow_merge_if_all_discussions_are_resolved`, `reset_approvals` and
   approval rules.
10. **GitLab payload fields with no GitHub analogue.** `imported`/`imported_from`,
    `merge_requests_count`, `upvotes`/`downvotes`, `user_notes_count`, `squash_commit_sha`,
    `has_conflicts`, `blocking_discussions_resolved`, `merge_user` (`merged_by` deprecated in
    14.7), and `author.bot` (19.5). Deprecation timelines also differ (`merge_status` 15.6,
    `approvals_before_merge` 16.0, `wip` → `draft` 19.0).
