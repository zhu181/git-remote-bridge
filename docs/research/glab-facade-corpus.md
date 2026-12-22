# glab → `/api/v4` request/response corpus

What `glab` actually sends to the GitLab REST API, and what it actually reads back — transcribed
from source, so that a GitLab-compatible facade can be built against the real contract rather than
the documented one.

Sources read for this brief: the `gitlab-org/cli` tree at the pin below, plus `gitlab-org/api/client-go`
(the `go-gitlab` v3 client glab decodes with). Every claim carries a `file:line`. Where the published
GitLab REST docs and the source disagree, the source wins and the divergence is called out.

**Reading note.** `client-go/v3` distinguishes three decoding classes, and glab's failure modes follow
directly from them:

| Class | Behaviour when the facade omits the field | Consequence for glab |
| --- | --- | --- |
| Pointer (`*T`) | Stays `nil` | Nil-deref panic if glab dereferences unguarded |
| Value (`bool`, `int64`, `string`) | Zero value (`false`, `0`, `""`) | **Silent behavioural change**, no panic |
| Struct pointer (`*Sub`) | `nil` | Panic or silent skip depending on guard |

The dangerous class is the second: a `false` `merge_requests_enabled` does not crash glab, it makes
`glab mr create` print "Failed to create a merge request" and exit. Those are called out per endpoint.

---

## Pin

| Item | Value |
| --- | --- |
| Repository | `gitlab.com/gitlab-org/cli` |
| Commit | `9deb5547dff6ecc800ab274b33ad9c778f3dce0c` (main, 2026-12-22) |
| Canonical raw URL form | `https://gitlab.com/gitlab-org/cli/-/raw/9deb5547dff6ecc800ab274b33ad9c778f3dce0c/<path>` |
| **Retrieval actually used** | `https://gitlab.com/api/v4/projects/gitlab-org%2Fcli/repository/files/<url-encoded-path>/raw?ref=9deb5547dff6ecc800ab274b33ad9c778f3dce0c` |
| Go module | `go 1.27.0` (`go.mod:3`) |
| GitLab client | `gitlab.com/gitlab-org/api/client-go/v3 v3.63.0` (`go.mod`) |

**Retrieval caveat, stated plainly.** The `/-/raw/` endpoint returns **403 Forbidden** to this host
for every path, with or without a custom `User-Agent`. The repository **files API** serves the same
blobs at the same commit and is what was used for every file below. The canonical `/-/raw/` URL for
each file is listed in [Provenance](#provenance) so citations remain checkable by a reader whose
network allows it. No file content differs between the two endpoints.

### Path corrections against the ticket

Three paths named in the ticket do not exist at this pin. Each was resolved through the tree API
(`https://gitlab.com/api/v4/projects/gitlab-org%2Fcli/repository/tree?path=<dir>&ref=<sha>`):

| Ticket path | Actual path at pin | Note |
| --- | --- | --- |
| `internal/commands/repo/` | `internal/commands/project/view/project_view.go` | The `repo` command group was renamed to `project`. `glab repo view` survives as an alias (`project_view.go:62`), but the package is `project`. |
| `internal/gitlab/` | `internal/api/` | No `internal/gitlab` package. The API wrapper layer is `internal/api`; repo resolution is `internal/glrepo`. |
| `internal/commands/issue/{list,view,close,note}` | `internal/commands/issuable/{list,view,close,note}` | The `issue/*` files are 13–16 line shims that delegate to a shared `issuable` package parameterised by `issuable.IssueType` (`issue/list/issue_list.go:12`, `issue/view/issue_view.go:12`, `issue/close/issue_close.go:12`, `issue/note/issue_note_create.go:13`). **All issue behaviour below is cited from `issuable/*`, not from `issue/*`.** |

### Cross-cutting constants

| Constant | Value | Source |
| --- | --- | --- |
| `api.DefaultListLimit` | `30` | `internal/api/default.go:5` |
| `api.MaxPerPage` | `100` | `internal/api/default.go:9` |
| `api.MaxConcurrentRequests` | `5` | `internal/api/default.go:12` |
| `IsTokenConfigured` | `strings.TrimSpace(token) != ""` | `internal/api/default.go:15-17` |

---

## Command-to-endpoint table

Main call first in each row; side calls in the order glab issues them.

| Command | Main endpoint | Side calls before/after | Source |
| --- | --- | --- | --- |
| `auth status` | `GET /user` | — | `auth/status/status.go:178` |
| `repo view` | `GET /projects/:id` | `GET /user` (bare-name arg only); `GET /projects/:id/repository/files/:path` (README) | `project_view.go:124,153,224` |
| `mr list` | `GET /projects/:id/merge_requests` | `GET /users?username=` per `--assignee`/`--reviewer`/`--author` | `mr_list.go:234,299,314,356` |
| `mr view` | `GET /projects/:id/merge_requests/:iid` | `GET …/merge_requests` (branch form) → `GET …/merge_requests/:iid/discussions` → `GET …/approval_state` (TTY only) | `mr_view.go:117,138`; `mrutils.go:355,253` |
| `mr create` | `POST /projects/:id/merge_requests` | `GET /projects/:id` (source) → `GET /projects/:id` (target) → `GET …/issues/:iid` (`--related-issue`) → `GET …/repository/commits/:sha` (`--fill`) → `POST …/repository/branches` (if creating) → `GET /users?username=` ×2 → `POST …/uploads` → `PUT …/merge` (auto-merge) | `mr_create.go:465,475/486,346,648,763,857,865,894,927,915` |
| `mr merge` | `PUT /projects/:id/merge_requests/:iid/merge` | `GET …/merge_requests` (branch form) → `GET …/merge_requests/:iid` → `GET /projects/:id` (`--skip-ci` only) | `mr_merge.go:139,225,281` |
| `mr close` | `PUT /projects/:id/merge_requests/:iid` | `GET …/merge_requests` (branch) → `GET …/merge_requests/:iid` | `mr_close.go:47,62` |
| `mr reopen` | `PUT /projects/:id/merge_requests/:iid` | same as close | `mr_reopen.go:44,60` |
| `mr update` | `PUT /projects/:id/merge_requests/:iid` | `GET …/merge_requests/:iid`; `POST …/reviewers/:id` (`--re-request-review`) | `mr_update.go:421,429` |
| `mr approvers` | `GET …/merge_requests/:iid/approval_state` | `GET …/merge_requests/:iid` | `mr_approvers.go:54,59` |
| `mr note` | `POST …/merge_requests/:iid/discussions` | `GET …/merge_requests/:iid` | `mr_note_create.go:292` |
| `issue list` | `GET /projects/:id/issues` | `GET /users?username=` or `GET /user` (`@me`) per filter | `issuable_list.go:246,403,359` |
| `issue view` | `GET /projects/:id/issues/:iid` | `GET …/issues/:iid/notes` (`--comments`) | `issuable_view.go:28,113` |
| `issue create` | `POST /projects/:id/issues` | `GET /projects/:id` → `GET /users?username=` (assignees) → `POST …/issues/:iid/links`, `POST …/time_estimate`, `POST …/add_spent_time` | `issue_create.go:174,516,523,542,554,561` |
| `issue close` | `PUT /projects/:id/issues/:iid` | `GET …/issues/:iid` | `issuable_close.go:75` |
| `issue reopen` | `PUT /projects/:id/issues/:iid` | `GET …/issues/:iid` | `issuable_reopen.go:83` |
| `issue note` | `POST /projects/:id/issues/:iid/notes` | `GET …/issues/:iid` | `issuable_note_create.go:97` |
| `label list` | `GET /projects/:id/labels` | — | `label_list.go:159` |
| `label create` | `POST /projects/:id/labels` | — | `label_create.go:70` |

---

## Endpoints

### GET /user

**(a) Request.** No query parameters, no body. The only option ever passed is a context
(`status.go:178`), plus a 30 s timeout on the auth path (`status.go:177`).

**(b) Fields read.**

| Field | Requirement | Read at |
| --- | --- | --- |
| `username` | **Required** for `auth status` — rendered directly | `status.go:202-203` |
| `username` | **Required** for `repo view` bare-name resolution — string-concatenated | `project_view.go:129` |
| `id` | **Required** for `issue list --assignee @me` / `--author @me` | `issuable_list.go:407` |
| `name`, `email` | Rendered when present — `Signed-off-by:` line | `mr_create.go:406,414` |

`glab auth status` needs *only* `username`. It does not read `id`, `name`, or `email`
(`status.go:202`). Sign-off is the only consumer of `name`/`email`, and it is the `--signoff` path
only.

**(c) Decoding.** `*gitlab.User`. `Username`, `Name`, `Email` are **value strings**, so an absent
field yields `""` and a malformed `Signed-off-by: <>` line rather than a crash. `ID` is a value
`int64`. Extra fields are ignored — the client decodes with a plain `json.Decoder`
(`clientgo/gitlab.go:1449`), never `DisallowUnknownFields`.

**(d) Error branching.** `status.go:184` checks `resp.StatusCode == 401` to append OAuth-vs-PAT
hints when the token came from an env var; all other errors go through `sanitizeAuthError`
(`status.go:182`). Terminal message: `"\n%s could not authenticate to one or more of the configured
GitLab instances"` (`status.go:311`). `repo view` wraps failure as `"Failed to retrieve your
current user."` (`project_view.go:126`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** None.

---

### GET /projects/:id

**(a) Request.** `GET /projects/:id` with **`license=true&with_custom_attributes=true`** —
`internal/api/project.go:8-11` constructs `&gitlab.GetProjectOptions{License: new(true),
WithCustomAttributes: new(true)}`. This is unconditional: every `GetProject` in glab sends both
(`project.go:12`). It is a package-level `var` (`project.go:7`) so tests can stub it.

**(b) Fields read.** This is the highest-leverage response in the corpus — it gates three commands.

| Field | Requirement | Read at |
| --- | --- | --- |
| `merge_requests_enabled` | **Required** — value `bool`; `false` aborts `mr create` | `mr_create.go:514` |
| `issues_enabled` | **Required** — value `bool`; `false` aborts `issue create` | `issue_create.go:179` |
| `path_with_namespace` | **Required** — API path, uploads, messages | `mr_create.go:503,515,894`; `issue_create.go:180`; `project_view.go:224` |
| `id` | **Required** — equality test and `target_project_id` | `mr_create.go:495,754,1075` |
| `web_url` | **Required** — README URL parse, browser URLs | `project_view.go:160,201,282`; `mr_create.go:1063`; `issue_create.go:619` |
| `default_branch` | **Required** for `repo view` and target-branch rules | `project_view.go:165,209`; `mr_create.go:1141,1149` |
| `readme_url` | **Required** for README derivation — empty means "no README", non-conforming means hard error | `project_view.go:197,201` |
| `name_with_namespace` | Rendered | `project_view.go:252,286` |
| `description` | Rendered | `project_view.go:253,287` |
| `forked_from_project.id` | Branches the fork flow; nil-tolerant | `mr_create.go:496` |
| `merge_method` | `--skip-ci` support check | `mr_merge.go:350` |
| `squash_option` | `--skip-ci` support check | `mr_merge.go:353` |
| `http_url_to_repo` | **Required** whenever a git remote is added | `glrepo/repo.go:21-30` |
| `ssh_url_to_repo` | **Required** when protocol is `ssh` | `glrepo/repo.go:21-30` |

**(c) Decoding.** `*gitlab.Project`. `MergeRequestsEnabled` and `IssuesEnabled` are **value
booleans** — this is the single most dangerous decoding fact in the corpus (see §Field-fidelity).
`ReadmeURL` and `DefaultBranch` are value strings. `ForkedFromProject` is `*Project`, so the nil
check at `mr_create.go:496` is sound.

**(d) Error branching.** `clientgo/gitlab.go:1578-1581` maps 404 to the sentinel `ErrNotFound`
(unless `detailedNotFound` is set). `repo view` wraps any failure as `"Failed to retrieve project
information."` (`project_view.go:155`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight / fan-out.** `resolveNetwork` (`glrepo/resolver.go:42-59`) calls `GetProject` once
per git remote, capped at `maxRemotesForLookup` = 5 (`resolver.go:43,46`), tolerating individual
failures via `multierror` and succeeding if *any* remote resolves (`resolver.go:55-58`). So a single
`glab mr create` in a repo with 3 remotes issues **3** `GET /projects/:id` calls before it does
anything else. `repo.Project()` caches by `fullname+hostname` (`glrepo/repo.go:316-330`) so repeated
calls within one process do not re-fetch.

---

### GET /users?username=

**(a) Request.** `GET /users?username=<name>&per_page=30` — `internal/api/user.go:10-14` sets
`&gitlab.ListUsersOptions{Username: new(name)}` and forces `PerPage = DefaultListLimit` (30) when
zero. `@me` short-circuits to `GET /user` (`user.go:17-20`).

**(b) Fields read.**

| Field | Requirement | Read at |
| --- | --- | --- |
| exactly one result | **Required** — `len(users) != 1` is an error | `user.go:27-29` |
| `id` | **Required** — becomes `assignee_ids` / `reviewer_ids` / `author_id` | `user.go:31` → callers |
| `username` | Rendered in `--re-request-review` matching, lower-cased | `mr_update.go:512` |

**(c) Decoding.** `[]*gitlab.User`. The list shape matters: glab consumes `users[0]` only
(`user.go:31`).

**(d) Error branching.** `user.go:28` returns `"failed to find user by name: %s"`. Both zero results
and multiple results produce this identical message — the facade cannot distinguish them to glab.

**(e) Pagination.** One page of 30, no auto-pagination. A username matching more than one account is
a hard failure, not a truncated result.

**(f) Pre-flight.** `UsersByNames` (`user.go:34-45`) loops `UserByName` one name at a time, so N
assignees costs N sequential requests. `mr create` resolves assignees and reviewers separately
(`mr_create.go:857,865`), so `--assignee a --reviewer b` costs two requests even for the same user.

---

### GET /projects/:id/merge_requests

**(a) Request.** `GET /projects/:id/merge_requests` with
`ListProjectMergeRequestsOptions{State, ListOptions{Page: 1, PerPage: 30}}` (`mr_list.go:221-224`).

| Parameter | Default | Source |
| --- | --- | --- |
| `state` | `opened` | `mr_list.go:183` |
| `page` | `1` | `mr_list.go:223` |
| `per_page` | `30` | `mr_list.go:224` (flag default `mr_list.go:146`) |
| `wip` | unset; `yes`/`no` from `--draft`/`--not-draft` | `mr_list.go:272,276` |
| `author_id` | unset; resolved via `GET /users` | `mr_list.go:238` |
| `source_branch` / `target_branch` | unset | `mr_list.go:242,246` |
| `labels` | unset | `mr_list.go:254` |
| `milestone` | unset | `mr_list.go:262` |
| `order_by` / `sort` | unset (defaults applied only when `--order` given) | `mr_list.go:286,291` |

`--all` → `all`, `--closed` → `closed`, `--merged` → `merged` (`mr_list.go:175-184`).

**(b) Fields read.** Via `mrutils.DisplayAllMRs` (`mrutils.go:130-147`): `iid`, `title`,
`source_branch`, `target_branch`, `state`, `web_url`, and `references.full` when present
(nil-checked at `mrutils.go:137`).

**(c) Decoding.** `[]*gitlab.BasicMergeRequest`. Note glab itself treats this payload as lossy — the
comment at `mrutils.go:316-317` says "fetching multiple MRs does not return many major params in the
payload so we fetch again using the single mr endpoint", and `MRsFromArgs` re-fetches each MR
individually (`mrutils.go:253`).

**(d) Error branching.** Generic; no status-code special-casing.

**(e) Pagination.** **Single page only.** No `X-Next-Page` loop and — importantly — **no `X-Total`
read**: the title uses `title.CurrentPageTotal = len(mergeRequests)` (`mr_list.go:364`) and never
touches `resp.TotalItems`. Under `--output json`, `Page` and `PerPage` are zeroed to request
everything (`mr_list.go:229-230`).

**(f) Pre-flight.** `GetMRForBranch` (`mrutils.go:343-403`) uses this endpoint to resolve
`owner:branch` → iid: `SourceBranch` filter (`:346-348`), state filter only when not `any`
(`:350-353`), then `mr.Author.Username` matching for the owner form (`:368`) — so `author.username`
must be present on list items for `mr merge owner:branch` to work.

---

### GET /projects/:id/merge_requests/:iid

**(a) Request.** `GET /projects/:id/merge_requests/:iid`, options `&gitlab.GetMergeRequestsOptions{}`
by default (`mrutils.go:150-152`). Rebase polling adds
`IncludeRebaseInProgress: true, IncludeDivergedCommitsCount: true` (`mrutils.go:426-429`).

**(b) Fields read.** This endpoint feeds `MRCheckErrors`, so almost everything here is load-bearing:

| Field | Requirement | Read at |
| --- | --- | --- |
| `draft` | Checked when `err.Draft` | `mrutils.go:62` |
| `detailed_merge_status` | `== "ci_must_pass"` blocks merge | `mrutils.go:69` |
| `merge_when_pipeline_succeeds` | With `pipeline.status` blocks merge | `mrutils.go:73` |
| `pipeline.status` | Must be `success` | `mrutils.go:74` |
| `state` | `merged` / `closed` / `opened` branches | `mrutils.go:79,83,87` |
| `subscribed` | Subscribe checks | `mrutils.go:91,95` |
| `user.can_merge` | **Required** — `!mr.User.CanMerge` refuses the merge | `mrutils.go:99` |
| `has_conflicts` | Blocks merge | `mrutils.go:103` |
| `created_at` | **Dereferenced unguarded** | `mr_view.go:224` |
| `author.username` | **Dereferenced unguarded** | `mr_view.go:229` |
| `iid`, `title`, `source_branch`, `web_url` | Rendered | `mrutils.go:110-117` |
| `labels`, `assignees[].username`, `reviewers[].username` | Rendered | `mr_view.go:191,195,203` |
| `milestone.title`, `time_stats`, `closed_by.username` | Rendered when present | `mr_view.go:253,257,262` |
| `upvotes`, `downvotes`, `user_notes_count` | Rendered | `mr_view.go:238` |
| `changes_count`, `merge_user.name`, `merged_at` | Rendered | `mr_view.go:289,290` |
| `references.full` | Rendered in list form | `mrutils.go:137` |

**(c) Decoding.** `*gitlab.MergeRequest`. Pointer hazards: `CreatedAt *time.Time` (proved by the
unguarded `*mr.CreatedAt` at `mr_view.go:224`), `Author *BasicUser` (`mr_view.go:229`),
`User *BasicUser` (`mrutils.go:99`), `ClosedBy *BasicUser` (guarded, `mr_view.go:262`),
`MergeUser *BasicUser` (guarded, `mr_view.go:290`), `MergedAt *time.Time` (guarded,
`mr_view.go:290`), `Milestone *Milestone` (guarded, `mr_view.go:253`), `TimeStats *TimeStats`
(guarded, `mr_view.go:257`), `Pipeline *PipelineInfo` (guarded, `mr_view.go:268`).

**(d) Error branching.** Wrapped as `"failed to get merge request %d: %w"` (`mrutils.go:255`). The
branch-resolution path reports `"no open merge request available for %q"` (`mrutils.go:361`) and
`"merge request ID number required. Possible matches:\n\n%s"` (`mrutils.go:394`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** `MRFromArgsWithOpts` (`mrutils.go:233-259`) resolves a branch to an iid through
the list endpoint and then re-fetches here. Rebase polling reads `rebase_in_progress`, `sha`,
`merge_error` (treating `""` **and the literal string `"null"`** as absent — `mrutils.go:451`), and
`diverged_commits_count` (`mrutils.go:446-458`), 300 attempts at 1 s (`mrutils.go:415`).

---

### POST /projects/:id/merge_requests

**(a) Request.** `POST /projects/:id/merge_requests` — **issued against the head (source) repo**,
deliberately, so cross-repo MRs work (`mr_create.go:913-915`).

| Body key | When set | Source |
| --- | --- | --- |
| `title` | Always; `Draft: ` prepended for drafts | `mr_create.go:741,738-740` |
| `description` | Always (rewritten after uploads) | `mr_create.go:742,904` |
| `source_branch` | Always | `mr_create.go:743` |
| `target_branch` | Always | `mr_create.go:744` |
| `allow_collaboration` | Only if flag explicitly changed | `mr_create.go:748` |
| `remove_source_branch` | Only if flag explicitly changed | `mr_create.go:749` |
| `squash` | Only if flag explicitly changed | `mr_create.go:750` |
| `merge_after` | When set | `mr_create.go:751` |
| `target_project_id` | Always (`TargetProject.ID`) | `mr_create.go:754` |
| `labels` | Always non-nil, appended | `mr_create.go:849-854` |
| `assignee_ids` | From `GET /users` | `mr_create.go:861` |
| `reviewer_ids` | From `GET /users` | `mr_create.go:869` |
| `milestone_id` | From milestone resolution | `mr_create.go:873` |

Draft is **not** a body field — it is the `Draft: ` title prefix, and any GitLab-recognised draft
marker counts as already-present (`internal/cmdutils/title_prefix.go:10,14,21-29`).

**(b) Fields read.** Only `iid` (`mr_create.go:927`), `sha` (`:924`), and the `DisplayMR` set
(`iid`, `title`, `source_branch`, `web_url`, `state`). With `--auto-merge`, the response's `sha` is
immediately fed back into the merge call (`mr_create.go:924-927`).

**(c) Decoding.** `*gitlab.MergeRequest`, used as `mr.BasicMergeRequest` (`mr_create.go:929`).

**(d) Error branching.** Auto-merge failure is non-fatal: `"merge request created but auto-merge
could not be enabled: %w"` (`mr_create.go:930`). Client-side gates: empty title →
`"title can't be blank"` (`mr_create.go:735`); same-branch → `"You must be on a different branch
other than %q"` (`mr_create.go:612-615`); missing target branch → `"target branch %s does not exist
on remote…"` (`mr_create.go:650`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** Two project fetches and a boolean gate — see §Implicit-call graph. The fork
logic at `mr_create.go:495-497` compares `SourceProject.ID` against `TargetProject.ID` and inspects
`TargetProject.ForkedFromProject.ID`.

---

### PUT /projects/:id/merge_requests/:iid (state_event)

**(a) Request.** `UpdateMergeRequestOptions` with `state_event`:

| Command | `state_event` | Source |
| --- | --- | --- |
| `mr close` | `close` | `mr_close.go:53` |
| `mr reopen` | `reopen` | `mr_reopen.go:50` |
| `mr update` | **never set** — draft/ready is title rewriting only | `mr_update.go:421` |

`mr update` sends `title`, `description`, `add_labels`, `remove_labels`, `target_branch`,
`merge_after`, `milestone_id`, `assignee_ids`, `reviewer_ids`, `remove_source_branch`, `squash`,
`discussion_locked`. `--unassign` sends `assignee_ids: [0]` (`mr_update.go:363`).

**(b) Fields read.** `mr close` **discards** the response (`mr_close.go:62` uses `_, err`). `mr
reopen` **uses** it for rendering (`mr_reopen.go:66`) — so a PUT response that omits `iid`/`state`
breaks `mr reopen` only. `mr update` reads `mr.Reviewers` for `--re-request-review`
(`mr_update.go:503-527`).

**(c) Decoding.** `*gitlab.MergeRequest` (`api/merge_request.go:209`).

**(d) Error branching.** `MRCheckErrors{Closed: true, Merged: true}` before the call
(`mr_close.go:55-58`), so a `merged` MR is refused client-side with `"this merge request has already
been merged"` (`mrutils.go:79-81`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** `MRsFromArgs` fans out over comma-separated ids with
`errGroup.SetLimit(api.MaxConcurrentRequests)` = 5 (`mrutils.go:312`).

---

### PUT /projects/:id/merge_requests/:iid/merge

**(a) Request.** `AcceptMergeRequestOptions` (`mr_merge.go:238-261`):

| Body key | When set | Source |
| --- | --- | --- |
| `merge_commit_message` | `--message` | `mr_merge.go:240` |
| `squash_commit_message` | `--squash-message` (requires `--squash`) | `mr_merge.go:243` |
| `squash` | `--squash` | `mr_merge.go:246` |
| `should_remove_source_branch` | `-d` | `mr_merge.go:249` |
| `auto_merge` | **only** when `--auto-merge` is set **and** `mr.Pipeline != nil` **and** status is not `canceled`/`failed` | `mr_merge.go:251-258` |
| `sha` | `--sha` | `mr_merge.go:260` |

`--auto-merge` defaults to **true** (`mr_merge.go:106`); the deprecated alias
`--when-pipeline-succeeds` also defaults true (`mr_merge.go:114-115`). `--squash` and `--rebase` are
mutually exclusive (`mr_merge.go:116`), as are `--sha` and `--rebase` (`mr_merge.go:118`).

**(b) Fields read.** Post-merge rendering: `state` (`mr_merge.go:327`), `merge_when_pipeline_succeeds`
(`:338`), `detailed_merge_status` (`:341`), `pipeline` nil-check + `pipeline.status`
(`:316-321`), plus `DisplayMR` (`iid`, `title`, `source_branch`, `web_url`).

**(c) Decoding.** `*gitlab.MergeRequest`. `Pipeline` must be a pointer for the `!= nil` check at
`mr_merge.go:316` to behave; if the facade always emits `"pipeline": {}` the nil check passes and
`pipeline.status` is `""`, which is treated as neither success nor failure.

**(d) Error branching.** 406 Not Acceptable is **retried**, not surfaced — `mr_merge.go:291` returns
the raw error to the retry loop because GitLab reports a just-rebased branch as unmergeable; every
other error is `retry.Unrecoverable` (`mr_merge.go:298`). Three attempts, 6 s apart
(`mr_merge.go:277-280`). Client-side refusals come from `MRCheckErrors{Draft, Closed, Merged,
Conflict, PipelineStatus, MergePrivilege}` (`mr_merge.go:144-151`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** `--skip-ci` triggers `GET /projects/:id` then `checkSkipCISupported`
(`mr_merge.go:225-229`), reading `merge_method != fast_forward` (`:350`) and
`squash_option == never` (`:353`) with three distinct messages (`:354,:357,:360`).

---

### GET /projects/:id/issues

**(a) Request.** `ListProjectIssuesOptions{State, In, OrderBy, Sort}` with `Page = 1`,
`PerPage = 30` (`issuable_list.go:226-233`).

| Parameter | Default | Source |
| --- | --- | --- |
| `state` | `opened` (`all`/`closed` via flags) | `issuable_list.go:130` |
| `in` | `title,description` | `issuable_list.go:175` |
| `order_by` | `created_at` | `issuable_list.go:193` |
| `sort` | `desc` | `issuable_list.go:194` |
| `page` | `1` | `issuable_list.go:188` |
| `per_page` | `30` (else `DefaultListLimit`) | `issuable_list.go:189,322` |
| `assignee_id` | `@none`→`0`, `@any`→`-1`, else resolved | `issuable_list.go:242,244,250` |
| `not_assignee_id`, `author_id`, `not_author_id` | resolved via `GET /users` | `:259,267,275` |
| `labels`, `not_labels`, `milestone`, `confidential`, `search` | set when flag given | `:283,287,291,295,279` |
| `created_after/before`, `updated_after/before` | set when flag given | `:299-311` |
| `issue_type`, `iteration_id` | issue-only | `:327,332` |

**(b) Fields read.** Via `DisplayIssueList` (`issueutils/utils.go:33-43`): `iid`, `state`,
`web_url`, `title`, `labels`, `created_at` (nil-checked at `:42`). `--output-format ids` reads only
`iid` (`issuable_list.go:380`); `urls` reads only `web_url` (`:387`).

**(c) Decoding.** `[]*gitlab.Issue`. `labels` is a **`[]string`** in this payload, not objects
(`issuable_list.go` joins them directly; `issueutils/utils.go:36-37`).

**(d) Error branching.** Generic.

**(e) Pagination.** Reads **`X-Total`** — `title.Total = int(resp.TotalItems)`
(`issuable_list.go:370-372`). A missing header is not fatal (`resp` nil-check) but renders a total
of `0`. Single page otherwise; the epic path is the only place that loops, on `req.NextPage`
(`issuable_list.go:450,454`).

**(f) Pre-flight.** `@me` costs a `GET /user` (`issuable_list.go:403`); any other name costs a
`GET /users?username=` (`:410`).

---

### GET /projects/:id/issues/:iid

**(a) Request.** `GET /projects/:id/issues/:iid`, no options (`api/issue.go:22`).

**(b) Fields read.**

| Field | Requirement | Read at |
| --- | --- | --- |
| `created_at` | **Dereferenced unguarded** — `*opts.issue.CreatedAt` | `issuable_view.go:196` |
| `author.username` | **Dereferenced unguarded** | `issuable_view.go:199,282` |
| `issue_type` | **Dereferenced unguarded** — `*opts.issue.IssueType` | `issuable_view.go:263,267,301` |
| `iid` | Rendered, and the note target | `issuable_view.go:201` |
| `state` | Drives colour + close rendering | `issuable_view.go:184` |
| `title`, `description` | Rendered | `issuable_view.go:200,205` |
| `upvotes`, `downvotes`, `user_notes_count` | Rendered | `issuable_view.go:210` |
| `labels` | Rendered (strings) | `issuable_view.go:172` |
| `assignees[].username` | Rendered | `issuable_view.go:176-178` |
| `milestone.title` | Rendered when present | `issuable_view.go:221` |
| `time_stats.human_time_estimate`, `.human_total_time_spent` | Rendered when present | `issuable_view.go:289-295` |
| `closed_by.username`, `closed_at` | Rendered when present | `issuable_view.go:229-233` |
| `web_url` | Rendered, and the note URL base | `issuable_view.go:129,267` |

**(c) Decoding.** `*gitlab.Issue`. Pointer hazards: `CreatedAt`, `Author`, `IssueType`, `ClosedAt`,
`ClosedBy`, `Milestone`, `TimeStats`. `UserNotesCount`, `Upvotes`, `Downvotes`, `Confidential`,
`State` are values.

**(d) Error branching.** `"invalid issue format: %q"` for a non-numeric, non-URL argument
(`issueutils/utils.go:123`); `"could not determine base repository: %w"` (`:132`).

**(e) Pagination.** Not paginated. `--comments` adds a separately paginated
`GET …/issues/:iid/notes` via `gitlab.ScanAndCollect` with `PerPage` defaulting to 30
(`issuable_view.go:25-31`), page/per-page flags defaulting to `1`/`20` (`issuable_view.go:99-100`).

**(f) Pre-flight.** `issuable.ValidateIncidentCmd` compares `*issue.IssueType` against
`"incident"` (`issuable.go:24`) — an **unguarded dereference** that makes `issue_type` mandatory for
every `incident` command.

---

### POST /projects/:id/issues

**(a) Request.** `CreateIssueOptions` (`issue_create.go:489-521`):

| Body key | When set | Source |
| --- | --- | --- |
| `title` | Always | `issue_create.go:489` |
| `description` | Always (post-attachment body) | `issue_create.go:491` |
| `labels` | Always non-nil | `issue_create.go:490` |
| `confidential` | Only when true | `issue_create.go:493` |
| `weight` | Only when non-zero | `issue_create.go:496` |
| `merge_request_to_resolve_discussions_of` | `--linked-mr` | `issue_create.go:499` |
| `milestone_id` | When set | `issue_create.go:502` |
| `epic_id` | When set | `issue_create.go:505` |
| `due_date` | When set (parsed as ISOTime) | `issue_create.go:508-512` |
| `assignee_ids` | From `GET /users` | `issue_create.go:520` |

**(b) Fields read.** `issue.iid` for the follow-up time-tracking calls
(`issue_create.go:542,554,561`) and the `DisplayIssue` set (`iid`, `title`, `state`, `web_url`,
`created_at`) at `issue_create.go:531`.

**(c) Decoding.** `*gitlab.Issue` (`issue_create.go:31`). `issue_link.SourceIssue` replaces the
issue after a link call (`issue_create.go:549`), so that response must also be a full issue.

**(d) Error branching.** Failure triggers a recovery file write
(`issue_create.go:186-193`), logging `"Failed to create issue. Created recovery file: %s"` (`:640`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** `GET /projects/:id` at `issue_create.go:174`, then the `IssuesEnabled` gate at
`:179`. Note the comment on that line: *"Unlike IssuesAccessLevel, IssuesEnabled reflects the current
user's access, which this check needs."* The facade must report `issues_enabled: true` or the command
dies before the POST.

---

### PUT /projects/:id/issues/:iid (state_event)

**(a) Request.** `UpdateIssueOptions` with `StateEvent`: `close` (`issuable_close.go:62-63`),
`reopen` (`issuable_reopen.go:72`). `issue update` sends the broader option set and compares against
the zero struct to decide whether to call at all (`issue_update.go:238`).

**(b) Fields read.** Both close and reopen use the returned issue for rendering
(`issuable_close.go:79-80`, `issuable_reopen.go:83`) — so the PUT response must carry `iid`, `state`,
`title`, `web_url`, and `created_at` (nil-checked).

**(c) Decoding.** `*gitlab.Issue` (`api/issue.go:11`).

**(d) Error branching.** `ValidateIncidentCmd` runs per issue before the update
(`issuable_close.go:68`), printing and `continue`-ing rather than erroring.

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** `IssuesFromArgs` accepts comma-separated ids and fans out with
`errGroup.SetLimit(api.MaxConcurrentRequests)` = 5 (`issueutils/utils.go:96-114`), returning the
**last** repo (`:114`).

---

### POST /projects/:id/issues/:iid/notes

**(a) Request.** `CreateIssueNoteOptions{Body: &body}` plus `Internal: &internal` only when
`--internal` (`issuable_note_create.go:92-95`).

**(b) Fields read.** `noteInfo.ID` (`issuable_note_create.go:102`) and `issue.WebURL` from the
preceding GET (`:102`).

**(c) Decoding.** `*gitlab.Note`.

**(d) Error branching.** `"aborted: note is empty"` after attachment expansion (`:89`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** `IssueFromArg` (`issueutils/utils.go:117-144`) resolves URL-or-id, then
`GET /projects/:id/issues/:iid` (`:157`).

---

### GET /projects/:id/labels

**(a) Request.** `ListLabelsOptions{WithCounts: true, PerPage, Page}` — `WithCounts` is always
`true` (`label_list.go:126`), built by `listLabelsOptions()` (`label_list.go:92-98`). `per_page`
defaults to 30 (`label_list.go:79,134`), `page` to 1 (`:78`).

**(b) Fields read.** `id`, `name`, `description`, `color` (`label_list.go:149,170`) — all four are
rendered in the table (`label_list.go:184-188`). `id` is stringified
(`strconv.FormatInt`).

**(c) Decoding.** `[]*gitlab.Label`. `Description` is a value string. The `with_counts=true`
parameter means glab expects `open_issues_count`/`closed_issues_count` to be tolerated, but it does
not read them.

**(d) Error branching.** Generic.

**(e) Pagination.** Reads **`X-Total`** — `title.Total = int(resp.TotalItems)`
(`label_list.go:199-201`), nil-safe.

**(f) Pre-flight.** The interactive `LabelsPrompt` uses the same endpoint with `PerPage = 100`
(`cmdutils.go:276-277`) and reads only `labels[i].Name` (`cmdutils.go:287`).

---

### POST /projects/:id/labels

**(a) Request.** `CreateLabelOptions` (`label_create.go:51-69`): `name` (required,
`label_create.go:81`), `color` (**default `#428BCA`**, `label_create.go:82`), `description`, and
`priority` only when the flag was changed.

**(b) Fields read.** `label.Name` and `label.Color` (`label_create.go:75`).

**(c) Decoding.** `*gitlab.Label`. `Priority` is a `gitlab.Nullable[int64]` set via
`NewNullableWithValue` (`label_create.go:65`) — a custom-marshalling type, so the field is omitted
rather than sent as `0` when unset.

**(d) Error branching.** `--name` is enforced by cobra (`label_create.go:81`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** None.

---

### GET /projects/:id/merge_requests/:iid/discussions

**(a) Request.** `ListMergeRequestDiscussionsOptions{ListOptions{Page, PerPage: 20, Sort: "asc"}}`
(`mr_view.go:131-134`), with `PerPage` defaulting to 30 inside `ListAllDiscussions`
(`discussions.go:28-30`) when unset.

**(b) Fields read.**

| Field | Requirement | Read at |
| --- | --- | --- |
| `notes[0].system` | Type classification; empty discussions skipped | `discussions.go:102-104,161-178` |
| `notes[0].resolvable`, `.resolved` | State filter | `discussions.go:126-158` |
| `notes[0].position` | Diff-vs-general classification | `discussions.go:161-178` |
| `notes[0].position.new_path`, `.old_path` | File filter | `discussions.go:244-255` |
| `id` | Prefix matching for `resolve` | `discussions.go:193-220` |
| `notes[0].internal` | Internal-note detection | `discussions.go:224-229` |
| `individual_note` | Rendering | `discussion_print.go:71` |
| `notes[].author.username` | **Dereferenced unguarded** | `discussion_print.go:21-26` |
| `notes[].created_at` | Nil-checked, falls back to `""` | `discussion_print.go:31-39` |
| `notes[].body`, `.id`, `.resolved` | Rendered | `discussion_print.go:96,90,78-84` |

**(c) Decoding.** `[]*gitlab.Discussion`. `Position` is a pointer and drives three separate
classifications; `Author` on a note is a pointer dereferenced without a guard
(`discussion_print.go:21-26` falls back to `"unknown"` only when `Username` is empty, not when
`Author` is nil).

**(d) Error branching.** `ErrNoteNotFound` (`discussions.go:18`); prefix errors
`"discussion ID prefix must be at least %d characters, got %d"` (`:196`), `"no discussion found
matching prefix %q"` (`:210`), `"prefix %q matches %d discussions: %s"` (`:218`). Minimum prefix is
`MinDiscussionPrefixLen = 8` (`discussions.go:21`).

**(e) Pagination.** **Auto-paginates on `X-Next-Page`.** `ListAllDiscussions` loops manually until
`resp.NextPage == 0` (`discussions.go:47-51`), and `FindNoteInDiscussionPaginated` uses
`gitlab.Scan2` (`discussions.go:66`), which re-issues with the next-page option until exhausted
(`clientgo/pagination.go:99-127`). A facade that omits `X-Next-Page` will return only the first
page and silently truncate long discussions.

**(f) Pre-flight.** `FilterDiscussions` (`discussions.go:94-122`) runs entirely client-side over the
returned set — the facade cannot push this filtering down.

---

### GET /projects/:id/merge_requests/:iid/approval_state

**(a) Request.** `client.MergeRequestApprovals.GetApprovalState(project, iid)` with no options
(`mr_approvers.go:59`, `mr_view.go:117`).

**(b) Fields read.** All in `PrintMRApprovalState` (`mrutils.go:468-518`):

| Field | Read at |
| --- | --- |
| `approval_rules_overwritten` | `mrutils.go:473` |
| `rules[].approved` | `mrutils.go:478` |
| `rules[].name`, `.approvals_required` | `mrutils.go:479,481` |
| `rules[].approved_by[].username` | `mrutils.go:488` |
| `rules[].eligible_approvers[].name`, `.username` | `mrutils.go:501` |
| `rules[].source_rule.rule_type` | `mrutils.go:498-500` |

**(c) Decoding.** `*gitlab.MergeRequestApprovalState`. `SourceRule` is a pointer with a nil check
(`mrutils.go:498`). `Rules` and `ApprovedBy` are slices; empty slices render as zero counts rather
than erroring.

**(d) Error branching.** `mr view` **ignores** the error entirely (`mr_view.go:117` uses `_` for
both response and error), so approval state silently disappears on failure. `mr approvers`
propagates it (`mr_approvers.go:59`).

**(e) Pagination.** Not paginated.

**(f) Pre-flight.** Fetched only for the TTY preview in `mr view` (`mr_view.go:112-117`).

---

## Implicit-call graph

Per command, the side calls glab issues **before** the main call. Counts are for a single-remote
repo unless noted.

```
auth status
  └─ GET /user                                        status.go:178

repo view
  ├─ GET /user                        (bare-name arg only)      project_view.go:124
  ├─ GET /projects/:id                (via repo.Project)        project_view.go:153
  └─ GET /projects/:id/repository/files/:path?ref=   (README)   project_view.go:224

mr create                                     ← the heaviest command in the corpus
  ├─ GET /projects/:id  ×N remotes    (network resolution, N ≤ 5)   resolver.go:47
  ├─ GET /projects/:id                (source/head)                 mr_create.go:465
  ├─ GET /projects/:id                (target; skipped when same repo)  mr_create.go:475 / 486
  ├─ GET /projects/:id/merge_requests/target_branch_rules   (--target-branch only)  mr_create.go:1139
  ├─ GET /projects/:id/issues/:iid    (--related-issue)            mr_create.go:346
  ├─ GET /projects/:id/repository/commits/:sha   (--fill)          mr_create.go:648
  ├─ POST /projects/:id/repository/branches      (if creating)     mr_create.go:763
  ├─ GET /users?username=  ×assignees                              mr_create.go:857
  ├─ GET /users?username=  ×reviewers                              mr_create.go:865
  ├─ POST /projects/:id/uploads  ×attachments                      mr_create.go:894
  ├─ POST /projects/:id/merge_requests        ← MAIN              mr_create.go:915
  └─ PUT  /projects/:id/merge_requests/:iid/merge  (--auto-merge)  mr_create.go:927

mr merge
  ├─ GET /projects/:id/merge_requests        (branch form)         mrutils.go:355
  ├─ GET /projects/:id/merge_requests/:iid                         mrutils.go:253
  ├─ GET /projects/:id                       (--skip-ci only)      mr_merge.go:225
  └─ PUT /projects/:id/merge_requests/:iid/merge   ← MAIN         mr_merge.go:281

mr close / mr reopen / mr update / mr approvers / mr note
  ├─ GET /projects/:id/merge_requests        (branch form)         mrutils.go:355
  ├─ GET /projects/:id/merge_requests/:iid                         mrutils.go:253
  └─ MAIN                                                          see table above

mr view
  ├─ GET /projects/:id/merge_requests        (branch form)         mrutils.go:355
  ├─ GET /projects/:id/merge_requests/:iid                         mrutils.go:253
  ├─ GET …/merge_requests/:iid/discussions   (--comments)          mr_view.go:138
  └─ GET …/merge_requests/:iid/approval_state (TTY only, errors ignored)  mr_view.go:117

mr list
  ├─ GET /users?username=  ×--author                               mr_list.go:234
  ├─ GET /users?username=  ×--assignee                             mr_list.go:299
  ├─ GET /users?username=  ×--reviewer                             mr_list.go:314
  └─ GET /projects/:id/merge_requests  ← MAIN                      mr_list.go:356

issue create
  ├─ GET /projects/:id                       ← the IssuesEnabled gate   issue_create.go:174
  ├─ GET /projects/:id/milestones            (--milestone)          cmdutils.go:319
  ├─ GET /projects/:id/labels                (interactive)          cmdutils.go:278
  ├─ GET /projects/:id/members/all           (interactive)          cmdutils.go:375
  ├─ POST /projects/:id/uploads              ×attachments           issue_create.go:479
  ├─ GET /users?username=  ×assignees                               issue_create.go:516
  ├─ POST /projects/:id/issues               ← MAIN                issue_create.go:523
  ├─ POST /projects/:id/issues/:iid/links    (--linked-issues)      issue_create.go:542
  ├─ POST /projects/:id/issues/:iid/time_estimate                   issue_create.go:554
  └─ POST /projects/:id/issues/:iid/add_spent_time                  issue_create.go:561

issue list
  ├─ GET /user  (--assignee @me / --author @me)                     issuable_list.go:403
  ├─ GET /users?username=  (any other name)                         issuable_list.go:410
  └─ GET /projects/:id/issues  ← MAIN                               issuable_list.go:359

issue view / close / reopen / note
  ├─ GET /projects/:id/issues/:iid                                  issueutils/utils.go:157
  ├─ GET …/issues/:iid/notes   (view --comments)                    issuable_view.go:28
  └─ MAIN                                                           see table above

label list / label create
  └─ MAIN only                                                      label_list.go:159 / label_create.go:70
```

**The `mr create` fan-out is the design constraint.** In a repo with one remote it is: 1 project
lookup (cached, `glrepo/repo.go:316-330`), 1 source project, 1 target project (skipped when
same-repo, `mr_create.go:481-482`), then one `GET /users` per assignee and per reviewer. That is
**≥2 `GET /projects/:id` and 2 `GET /users`** before the POST, and up to 5 project lookups just for
network resolution when multiple remotes exist.

---

## Field-fidelity (Project, MergeRequest, Issue)

Does the bridge's canonical model (`packages/core/src/model/*.ts`) have a slot for every field glab
reads? Legend:

- **canonical** — the canonical type has an equivalent field; the mapping is a rename.
- **synthesizable** — not a canonical field, but derivable from canonical data with a constant or
  simple transform, and safe to emit as a fixed value.
- **not available** — no canonical source and no safe derivation; the facade must fabricate a value
  and the result may mislead glab.

### Project → `Repo` (`packages/core/src/model/repo.ts:7-74`)

| glab field | Read at | Canonical source | Verdict |
| --- | --- | --- | --- |
| `id` | `mr_create.go:495` | `Repo.id` (`repo.ts:9`) | **canonical** |
| `path_with_namespace` | `mr_create.go:503` | `Repo.fullName` (`repo.ts:17`) | **canonical** |
| `web_url` | `project_view.go:160` | `Repo.url` (`repo.ts:35`) | **canonical** |
| `name_with_namespace` | `project_view.go:252` | none — `Repo.uid` is `owner/name` | **synthesizable** (same string as `uid` in practice) |
| `description` | `project_view.go:253` | `Repo.description` (`repo.ts:21`) | **canonical** (may be null → `""`) |
| `default_branch` | `project_view.go:165` | `Repo.defaultBranch` (`repo.ts:25`) | **canonical** (may be null → `""`; `repo view` then mis-splits the README URL) |
| `readme_url` | `project_view.go:197` | none | **synthesizable** — must be exactly `web_url + "/-/blob/" + default_branch + "/README.md"` or `getReadmeFile` errors (`project_view.go:201-203`) |
| `issues_enabled` | `issue_create.go:179` | none | **synthesizable** — emit `true`; `false` aborts `issue create` |
| `merge_requests_enabled` | `mr_create.go:514` | none | **synthesizable** — emit `true`; `false` aborts `mr create` |
| `forked_from_project.id` | `mr_create.go:496` | `Repo.isFork` only (`repo.ts:27`), no parent | **not available** — nil is safe (guarded), but the fork-target flow then always takes the "no fork" path |
| `merge_method` | `mr_merge.go:350` | none | **not available** — emit `merge` to keep `--skip-ci` permissive |
| `squash_option` | `mr_merge.go:353` | none | **not available** — emit anything but `never` |
| `http_url_to_repo` | `glrepo/repo.go:21-30` | `Repo.cloneUrl` (`repo.ts:39`) | **canonical** |
| `ssh_url_to_repo` | `glrepo/repo.go:21-30` | `Repo.sshUrl` (`repo.ts:40`) | **canonical** |
| `star_count`, `forks_count` | — (not read by these commands) | `Repo.stars`, `Repo.forks` (`repo.ts:47,49`) | **canonical** |
| `topics` | — | `Repo.topics` (`repo.ts:45`) | **canonical** |
| `visibility` | — | `Repo.visibility` (`repo.ts:23`) | **canonical** |
| `archived` | — | `Repo.isArchived` (`repo.ts:29`) | **canonical** |
| `license` | — (requested, not read) | `Repo.license` (`repo.ts:59-63`) | **canonical** — but glab sends `license=true` and never reads it (`project.go:8-11`) |

**Reading.** Every field glab *reads* has a canonical or synthesizable source. The two boolean gates
(`issues_enabled`, `merge_requests_enabled`) are constants in any facade — emit `true`.

### MergeRequest → `PullRequest` (`packages/core/src/model/pull-request.ts:10-77`)

| glab field | Read at | Canonical source | Verdict |
| --- | --- | --- | --- |
| `iid` | `mrutils.go:119-128` | `PullRequest.number` (`pull-request.ts:24`) | **canonical** |
| `title` | `mr_view.go:226` | `PullRequest.title` (`:26`) | **canonical** |
| `description` | `mr_view.go:233` | `PullRequest.body` (`:28`, nullable → `""`) | **canonical** |
| `state` | `mrutils.go:79-89` | `PullRequest.state` (`:30`) | **synthesizable** — `open`→`opened`, `closed`→`closed`, `merged`→`merged` |
| `draft` | `mrutils.go:62` | `PullRequest.isDraft` (`:32`) | **canonical** |
| `author.username` | `mr_view.go:229` | `PullRequest.author.login` (`:34`) | **canonical** |
| `assignees[].username` | `mr_view.go:195` | `PullRequest.assignees` (`:36`) | **canonical** |
| `reviewers[].username` | `mr_view.go:203` | `PullRequest.reviewers` (`:42`) | **canonical** |
| `reviewers[].id` | `mr_update.go:520` | `Actor.id` (`actor.ts`) | **canonical** |
| `labels` | `mr_view.go:191` | `PullRequest.labels` (`:44`) — **objects**, must serialize to strings | **synthesizable** (`label.ts:1-11` documents exactly this) |
| `milestone.title` | `mr_view.go:255` | `PullRequest.milestone` (`:46`) | **canonical** |
| `source_branch` / `target_branch` | `mr_view.go:229` | `sourceRef` / `targetRef` (`:48,54`) | **canonical** |
| `sha` | `mr_create.go:924` | `PullRequest.sourceSha` (`:50`) | **canonical** |
| `web_url` | `mr_view.go:323` | `PullRequest.url` (`:70`) | **canonical** |
| `user_notes_count` | `mr_view.go:238` | `PullRequest.commentsCount` (`:72`) | **canonical** (nullable → `0`) |
| `created_at` / `updated_at` | `mr_view.go:224` | `createdAt` / `updatedAt` (`:58,60`) | **canonical** |
| `merged_at` / `merge_user.name` | `mr_view.go:290` | `mergedAt` / `mergedBy` (`:64,66`) | **canonical** |
| `references.full` | `mrutils.go:137` | none | **synthesizable** — `"<fullName>!<number>"` |
| `user.can_merge` | `mrutils.go:99` | none | **not available** — must emit `true` or every merge is refused |
| `has_conflicts` | `mrutils.go:103` | none | **not available** — must emit `false` |
| `detailed_merge_status` | `mrutils.go:69` | none | **not available** — any value but `ci_must_pass` |
| `merge_when_pipeline_succeeds` | `mrutils.go:73` | none | **not available** — must emit `false` |
| `pipeline.status` | `mr_merge.go:318` | none | **not available** — `pipeline: null` is the safe shape |
| `subscribed` | `mrutils.go:91` | none | **not available** — emit `false` |
| `upvotes` / `downvotes` | `mr_view.go:238` | none | **not available** — emit `0` |
| `changes_count` | `mr_view.go:289` | none | **not available** — emit `"0"` |
| `closed_by` | `mr_view.go:262` | none (`PullRequest` has no `closedBy`) | **not available** — emit `null` |
| `time_stats` | `mr_view.go:257` | none | **not available** — emit `null` |
| `squash`, `force_remove_source_branch` | `mr_update.go:396,407` | none | **not available** |

**Reading.** The identity/display fields are all canonical. Everything that encodes *mergeability*
(`user.can_merge`, `has_conflicts`, `detailed_merge_status`, `merge_when_pipeline_succeeds`,
`pipeline`) is fabricated, and those are precisely the fields `MRCheckErrors` uses to gate
`mr merge`.

### Issue → `Issue` (`packages/core/src/model/issue.ts:13-68`)

| glab field | Read at | Canonical source | Verdict |
| --- | --- | --- | --- |
| `iid` | `issuable_view.go:201` | `Issue.number` (`issue.ts:27`) | **canonical** |
| `title` | `issuable_view.go:200` | `Issue.title` (`:29`) | **canonical** |
| `description` | `issuable_view.go:205` | `Issue.body` (`:31`, nullable → `""`) | **canonical** |
| `state` | `issuable_view.go:184` | `Issue.state` (`:33`) | **synthesizable** — `open`→`opened` |
| `author.username` | `issuable_view.go:199` | `Issue.author.login` (`:41`) | **canonical** |
| `assignees[].username`, `.id` | `issuable_view.go:176` | `Issue.assignees` (`:43`) | **canonical** |
| `labels` | `issuable_view.go:172` | `Issue.labels` (`:45`) — objects → strings | **synthesizable** |
| `milestone.title` | `issuable_view.go:221` | `Issue.milestone` (`:47`) | **canonical** |
| `confidential` | `issuable_list.go:501` | `Issue.isInternal` (`:51`) | **canonical** |
| `due_date` | `issue_create.go:508` | `Issue.dueOn` (`:49`) | **canonical** |
| `web_url` | `issuable_view.go:267` | `Issue.url` (`:61`) | **canonical** |
| `created_at` / `updated_at` | `issuable_view.go:196` | `createdAt` / `updatedAt` (`:53,55`) | **canonical** |
| `closed_at` / `closed_by.username` | `issuable_view.go:230` | `closedAt` / `closedBy` (`:57,59`) | **canonical** |
| `user_notes_count` | `issuable_view.go:210` | `Issue.commentsCount` (`:63`) | **canonical** |
| `issue_type` | `issuable_view.go:263` | none | **not available** — must emit `"issue"` or `incident` commands crash |
| `upvotes` / `downvotes` | `issuable_view.go:210` | none | **not available** — emit `0` |
| `time_stats` | `issuable_view.go:289` | none | **not available** — emit `null` |
| `weight` | — | none | **not available** |
| `references.full` | — | none | **synthesizable** — `"<fullName>#<number>"` |

**Reading.** Issue fidelity is better than MR fidelity: the only mandatory fabrication is
`issue_type`, and `closed_by` — which `PullRequest` lacks — *is* present on canonical `Issue`
(`issue.ts:59`).

### Highest-risk fields, ranked

| Rank | Field | Why it breaks glab | Source |
| --- | --- | --- | --- |
| 1 | `merge_requests_enabled` | Value `bool`; absent → `false` → `mr create` prints "Failed to create a merge request" and exits `SilentError` | `mr_create.go:514-518` |
| 2 | `user.can_merge` | `!mr.User.CanMerge` refuses **every** merge; `mr.User` is also a pointer dereferenced unguarded | `mrutils.go:99` |
| 3 | `created_at` (MR/Issue/Note) | Unguarded `*time.Time` dereference → panic, not an error message | `mr_view.go:224`, `issuable_view.go:196` |
| 4 | `issue_type` | Unguarded `*string` dereference in `ValidateIncidentCmd` and the issue view | `issuable.go:24`, `issuable_view.go:263` |
| 5 | `author` (MR/Issue/Note) | Unguarded `*.Username` dereference on three separate paths | `mr_view.go:229`, `issuable_view.go:199`, `discussion_print.go:22` |
| 6 | `readme_url` | Must literally start with `web_url + "/-/blob/"` or `repo view` hard-errors | `project_view.go:201-203` |
| 7 | `X-Next-Page` | Missing header silently truncates discussions and issue notes to one page | `discussions.go:47`, `issuable_view.go:28` |

---

## Out of corpus

Endpoints glab calls that the ticket did not list. They appear in the implicit-call graph above and
a facade must implement them for the listed commands to work end-to-end.

| Endpoint | Called from | Why it matters |
| --- | --- | --- |
| `GET /groups/:id/merge_requests` | `mr_list.go:346` | `mr list --group` |
| `GET /groups/:id/issues` | `issuable_list.go:347` | `issue list --group` |
| `GET /projects/:id/members/all` | `cmdutils.go:375` | interactive assignee prompt |
| `GET /projects/:id/milestones` | `cmdutils.go:319` | `--milestone` resolution |
| `GET /projects/:id/repository/files/:path` | `project_view.go:224` | README body |
| `GET /projects/:id/repository/commits/:sha` | `mr_create.go:648` | `--fill` target-branch check |
| `POST /projects/:id/repository/branches` | `mr_create.go:763` | `mr create` branch creation |
| `GET /projects/:id/merge_requests/target_branch_rules` | `mr_create.go:1139` | `--target-branch` default |
| `POST /projects/:id/uploads` | `mr_create.go:894`, `issue_create.go:479` | attachments |
| `GET /projects/:id/issues/:iid/notes` | `issuable_view.go:28` | `issue view --comments` |
| `POST …/issues/:iid/links` | `issue_create.go:542` | `--linked-issues` |
| `POST …/issues/:iid/time_estimate`, `…/add_spent_time`, `…/reset_time_estimate`, `…/reset_spent_time` | `issue_create.go:554,561`; `issue_update.go:248-270` | time tracking |
| `POST …/merge_requests/:iid/discussions` | `mr_note_create.go:292` | `mr note` |
| `POST …/merge_requests/:iid/discussions/:id/notes` | `mr_note_create.go:350` | `mr note --reply` |
| `PUT …/merge_requests/:iid/discussions/:id` | `mr_note_resolve.go:185` | `mr note resolve` |
| `POST …/merge_requests/:iid/rebase` | `mrutils.go:420` | `mr merge --rebase` |
| `POST …/merge_requests/:iid/approve` | `mr_approve.go:61` | `mr approve` |
| `PUT …/merge_requests/:iid/reviewers/:id` | `mr_update.go:429` | `--re-request-review` |
| `GET /projects/:id/labels/:name` | `cmdutils.go:66` | label detail |
| `GET /groups/:id/labels` | `label_list.go:138` | `label list --group` |
| `GET /projects/:id/epics/:id/issues` | `issuable_list.go:435` | `issue list --epic` |
| `GET /projects/:id/templates/:type` | `cmdutils.go:164` | issue/MR templates |

---

## Provenance

Every file below was retrieved at commit
`9deb5547dff6ecc800ab274b33ad9c778f3dce0c`. The canonical URL is
`https://gitlab.com/gitlab-org/cli/-/raw/9deb5547dff6ecc800ab274b33ad9c778f3dce0c/<path>`; because
that endpoint returns 403 to this host, content was fetched from
`https://gitlab.com/api/v4/projects/gitlab-org%2Fcli/repository/files/<url-encoded-path>/raw?ref=9deb5547dff6ecc800ab274b33ad9c778f3dce0c`.

**glab @ `9deb5547`**

| Path |
| --- |
| `go.mod` |
| `internal/api/default.go` |
| `internal/api/user.go` |
| `internal/api/project.go` |
| `internal/api/issue.go` |
| `internal/api/merge_request.go` |
| `internal/api/client.go` |
| `internal/cmdutils/cmdutils.go` |
| `internal/cmdutils/parse_id.go` |
| `internal/cmdutils/title_prefix.go` |
| `internal/glrepo/repo.go` |
| `internal/glrepo/resolver.go` |
| `internal/glrepo/remote.go` |
| `internal/commands/auth/status/status.go` |
| `internal/commands/issuable/issuable.go` |
| `internal/commands/issuable/list/issuable_list.go` |
| `internal/commands/issuable/view/issuable_view.go` |
| `internal/commands/issuable/close/issuable_close.go` |
| `internal/commands/issuable/reopen/issuable_reopen.go` |
| `internal/commands/issuable/note/issuable_note_create.go` |
| `internal/commands/issue/list/issue_list.go` |
| `internal/commands/issue/view/issue_view.go` |
| `internal/commands/issue/close/issue_close.go` |
| `internal/commands/issue/note/issue_note_create.go` |
| `internal/commands/issue/create/issue_create.go` |
| `internal/commands/issue/update/issue_update.go` |
| `internal/commands/issue/issueutils/utils.go` |
| `internal/commands/mr/mr.go` |
| `internal/commands/mr/create/mr_create.go` |
| `internal/commands/mr/list/mr_list.go` |
| `internal/commands/mr/view/mr_view.go` |
| `internal/commands/mr/close/mr_close.go` |
| `internal/commands/mr/reopen/mr_reopen.go` |
| `internal/commands/mr/merge/mr_merge.go` |
| `internal/commands/mr/update/mr_update.go` |
| `internal/commands/mr/approve/mr_approve.go` |
| `internal/commands/mr/approvers/mr_approvers.go` |
| `internal/commands/mr/note/mr_note_create.go` |
| `internal/commands/mr/note/mr_note_list.go` |
| `internal/commands/mr/note/mr_note_resolve.go` |
| `internal/commands/mr/mrutils/mrutils.go` |
| `internal/commands/mr/mrutils/discussions.go` |
| `internal/commands/mr/mrutils/discussion_print.go` |
| `internal/commands/label/list/label_list.go` |
| `internal/commands/label/create/label_create.go` |
| `internal/commands/project/view/project_view.go` |

**client-go @ `v3.63.0`** — `https://gitlab.com/api/v4/projects/gitlab-org%2Fapi%2Fclient-go/repository/files/<path>/raw?ref=v3.63.0`

| Path | Used for |
| --- | --- |
| `gitlab.go` | decode (`:1449`), `Response` + pagination headers (`:1275-1311`), `checkResponse` / 404 sentinel (`:1574-1606`) |
| `pagination.go` | `Scan2` / `ScanAndCollect` auto-pagination (`:99-127,168`) |

**Tree API calls** (to resolve the three path corrections above):
`https://gitlab.com/api/v4/projects/gitlab-org%2Fcli/repository/tree?path=<dir>&ref=9deb5547dff6ecc800ab274b33ad9c778f3dce0c`
for `<dir>` ∈ `internal/commands/issuable`, `internal/commands/issuable/list`,
`internal/commands/issuable/view`, `internal/commands/issuable/close`,
`internal/commands/issuable/note`, `internal/api`, `internal/cmdutils`.

**Workspace files read for the field-fidelity tables** (not fetched):

| Path |
| --- |
| `packages/core/src/model/repo.ts` |
| `packages/core/src/model/pull-request.ts` |
| `packages/core/src/model/issue.ts` |
| `packages/core/src/model/label.ts` |
| `packages/core/src/model/actor.ts` |
| `packages/core/src/model/milestone-ref.ts` |
| `packages/core/src/model/repo-ref.ts` |
| `packages/core/src/model/comment.ts` |
| `packages/core/src/model/readme.ts` |
| `packages/core/src/model/page.ts` |
| `packages/core/src/model/raw-envelope.ts` |
| `packages/core/src/model/index.ts` |
