# 02 — Canonical model: field-level types and per-host mapping

Scope: this section fixes **the exact TypeScript shape of the canonical model** — `Repo`,
`PullRequest`, `Issue`, `Comment`, `Label` — plus the supporting types they reference
(`Actor`, `RepoRef`, `MilestoneRef`, `RawEnvelope`), and the **per-host mapping tables** that
say which GitHub and which GitLab payload field feeds each canonical field, including fields that
exist on only one host.

Status: proposed. Resolves issue #4. Binding for the adapters (`packages/core/src/adapters/*`),
the SDK, the CLI, and the HTTP server. Vocabulary is fixed by `01-vocabulary-and-adrs.md`;
the resource addressing (`ResolvedRepoRef`, `Remote`) is fixed by `03-remote-addressing.md`.

---

## 1. Overview and invariants

The canonical model is a set of **plain data interfaces**. Every Adapter maps its host's payload
into these shapes; every surface (CLI, HTTP server, SDK) consumes only these shapes. The host's
own payload is never leaked except through the optional `raw` escape hatch.

Invariants:

1. **I1 — One shape per resource.** There is exactly one `Repo`, one `PullRequest`, one `Issue`,
   one `Comment`, one `Label`. There is no `GitHubIssue` and no `GitLabMergeRequest` in the
   canonical model. (Host vocabulary survives only inside `raw`.)
2. **I2 — Every resource is addressable.** Every canonical type carries `id` (host-native
   identity) **and** `uid` (a stable, human-meaningful address on that host). `(host, uid)` is
   sufficient to fetch the resource again; `id` alone is not, because GitLab ids are scoped
   (see §3.2). For GitHub, `id` alone *is* globally unique, and the adapter still populates `uid`
   so that clients can address a resource the way a human would.
3. **I3 — Ids are strings.** Canonical `id` is a `string` (decimal digits for both hosts). GitHub
   ids are integers; GitLab ids are integers. Numeric ids from any host are rendered as decimal
   strings, never as JS numbers, so a 64-bit id can never lose precision. `number` (the
   human-facing sequence number) stays a `number` because it is small and per-repository.
4. **I4 — Optionality means "the host may not have this concept"; nullability means "the host
   knows it, and it is empty".** A field is `T | null` only when the host explicitly reports
   emptiness (GitHub `assignee: null`). A field is `?:` when the host may omit it entirely, or
   when the concept does not exist on that host and the adapter therefore cannot fill it — in
   that case the adapter leaves it `undefined` rather than fabricating a value.
5. **I5 — No invention.** An adapter must never invent a value for a canonical field it cannot
   source. Where a host lacks a concept, the field is `undefined` (and the mapping table says
   so). Where a host has the concept but the payload omits it, the field is `null`.
6. **I6 — The `raw` escape hatch is optional, opaque, and never required.** `raw` is
   `undefined` unless the caller explicitly asked for it (adapter option `includeRaw: true`,
   or a CLI flag `--raw`). Its contents are host-native and are **not** part of the canonical
   contract; code that reads `raw` is host-specific code and lives outside `packages/core`'s
   canonical layer.
7. **I7 — Timestamps are RFC 3339 / ISO 8601 UTC strings** with a `Z` suffix (e.g.
   `2026-04-01T12:34:56Z`). The type `IsoDateTime` is an alias of `string` — it is *not* a
   `Date` object, so the canonical model survives JSON round-tripping unchanged. Adapters
   normalize GitHub's `2026-04-01T12:34:56Z` and GitLab's `2026-04-01T12:34:56.000Z` to the same
   shape (millisecond precision retained, always UTC, always `Z`).
8. **I8 — Hosts are tagged, not inferred.** Every canonical resource carries `host: HostId`.
   Clients can therefore branch on host without inspecting `raw`.

---

## 2. Type definitions

All types live in `packages/core/src/model/types.ts` and are re-exported from
`packages/core/src/model/index.ts`.

### 2.1 Primitives and shared scalars

```ts
/** The hosting services supported in v1. */
export type HostId = 'github' | 'gitlab';

/** RFC 3339 / ISO 8601 timestamp in UTC, e.g. "2026-04-01T12:34:56.000Z". */
export type IsoDateTime = string;

/** Canonical lifecycle state of an Issue. Never "OPEN"/"CLOSED" host strings. */
export type IssueState = 'open' | 'closed';

/** Canonical lifecycle state of a PullRequest. */
export type PullRequestState = 'open' | 'closed' | 'merged';

/** Why an Issue was closed, when the host reports it. */
export type StateReason = 'completed' | 'not_planned' | 'reopened';

/** Visibility of a repository, in host-neutral terms. */
export type Visibility = 'public' | 'private' | 'internal';

/** Any JSON object, used as the default payload type of the `raw` escape hatch. */
export type RawPayload = { [key: string]: unknown };
```

### 2.2 The `raw` escape hatch

```ts
/**
 * Host-native payload carried alongside a canonical resource.
 *
 * - `payload` is the JSON object the host returned, byte-for-byte as parsed (no field
 *   renaming, no dropping). It is `RawPayload` by default; an adapter may narrow it to a
 *   host-specific interface, e.g. `RawEnvelope<GitHubIssuePayload>`.
 * - `source` records which host API surface produced it.
 * - `fetchedAt` is when the bridge received the payload (not a host field).
 *
 * Contract: `raw` is opaque to every consumer except code that knowingly targets one host.
 * Nothing in `packages/core` may branch on `raw` to decide canonical behaviour.
 */
export interface RawEnvelope<T = RawPayload> {
  host: HostId;
  source: 'github.rest' | 'github.graphql' | 'gitlab.rest';
  payload: T;
  fetchedAt: IsoDateTime;
}
```

### 2.3 `Actor` — a user, organization, group, or bot

```ts
/**
 * A person or non-human account on a host.
 *
 * Used for Repo.owner, Issue.author, Issue.assignees, PullRequest.author,
 * PullRequest.assignees, PullRequest.reviewers, Comment.author, Issue.closedBy,
 * PullRequest.mergedBy.
 */
export interface Actor {
  /** Host-native numeric id, decimal string. Globally unique on both hosts. */
  id: string;
  /** Host-native handle, canonicalized to the login/username: GitHub "octocat", GitLab "root". */
  uid: string;
  /** Same value as `uid`; kept as a separate name so surfaces can render a "login" column. */
  login: string;
  /** Human display name, or null when the host has none (GitHub REST has no display name). */
  name: string | null;
  /** Avatar image URL, or null. */
  avatarUrl: string | null;
  /** What kind of account this is. */
  kind: 'user' | 'organization' | 'group' | 'bot' | 'service';
  /** Profile URL on the host, or null when the host does not expose one. */
  url: string | null;
}
```

### 2.4 `RepoRef` — a repository handle embedded in other resources

```ts
/**
 * A lightweight reference to a repository, embedded in PullRequest, Issue and Comment.
 * `id` may be null when the host payload does not carry the numeric project id
 * (GitHub's `head.repo` / `base.repo` do, but a deleted fork returns null for the whole repo).
 */
export interface RepoRef {
  host: HostId;
  /** Host-native numeric repository id as a decimal string, or null when unknown. */
  id: string | null;
  /** "owner/name" — the human address of the repository on its host. */
  uid: string;
  /** "owner/name" — same as `uid`; the display form used by surfaces. */
  fullName: string;
  /** Web URL of the repository. */
  url: string;
}
```

### 2.5 `MilestoneRef` — a milestone, carried by value

Milestone is a separate concept on both hosts (see `01-vocabulary-and-adrs.md` §1.2) but it is
**not** one of the five canonical resources of v1. It is therefore carried as a plain value
object, never as a separately fetched resource with its own id/uid lifecycle.

```ts
export interface MilestoneRef {
  /** Host-native numeric milestone id, decimal string. */
  id: string;
  /** Human address of the milestone within its repository: "owner/name#milestones/3". */
  uid: string;
  /** Milestone title. */
  title: string;
  /** Milestone description, or null. */
  description: string | null;
  /** Due date (date only, "YYYY-MM-DD"), or null. */
  dueOn: string | null;
  /** Canonical state: GitHub "open"/"closed", GitLab "active"/"closed". */
  state: 'open' | 'closed';
}
```

### 2.6 `Label`

```ts
/**
 * A label attached to Issues and PullRequests.
 *
 * Note: GitHub returns label objects inline with issues and pull requests
 * (GET /repos/{owner}/{repo}/issues/{issue_number} -> `labels[]` is an array of objects).
 * GitLab returns **strings** in issue and merge-request payloads (`labels: ["bug", "docs"]`) and
 * full objects only from GET /projects/{id}/labels. The GitLab adapter therefore resolves
 * label names to label objects when it can (label list endpoint or the label detail endpoint)
 * and otherwise synthesizes a partial Label (id = name, color = null, description = null,
 * default = false). See §5.6.
 */
export interface Label {
  /**
   * Host-native label id as a decimal string.
   * GitHub: globally unique. GitLab: unique only within the project/group (project labels
   * reuse group ids), so `uid` — not `id` — is the reliable address. See I2.
   */
  id: string;
  /** Human address of the label within its repository: "owner/name#labels/bug". */
  uid: string;
  /** Label name, without any leading '#'. */
  name: string;
  /** Hex color WITHOUT the leading '#', e.g. "d73a4a". Null when the host does not expose one. */
  color: string | null;
  /** Label description, or null. */
  description: string | null;
  /** True for the host's built-in default labels (GitHub). Always false for GitLab. */
  default: boolean;
}
```

### 2.7 `Repo`

```ts
export interface Repo {
  /** Host-native numeric repository id, decimal string (GitHub `id`, GitLab `id`). */
  id: string;
  /** Human address of the repository on its host: "owner/name". */
  uid: string;
  /** The host this repository lives on. */
  host: HostId;
  /** Repository name without the owner, e.g. "git-remote-bridge". */
  name: string;
  /** "owner/name" — GitHub `full_name`, GitLab `path_with_namespace`. */
  fullName: string;
  /** Owning user, organization, or group. */
  owner: Actor;
  /** Repository description, or null. */
  description: string | null;
  /** Canonical visibility. */
  visibility: Visibility;
  /** Default branch name, or null when the repository is empty. */
  defaultBranch: string | null;
  /** True when the repository is a fork of another repository. */
  isFork: boolean;
  /** True when the repository is archived (read-only). */
  isArchived: boolean;
  /** True when the repository is disabled (GitHub `disabled`). GitLab has no equivalent: always false. */
  isDisabled: boolean;
  /** True when the repository is a template (GitHub `is_template`). GitLab: always false. */
  isTemplate: boolean;
  /** Web URL of the repository. */
  url: string;
  /** Homepage URL declared by the repository, or null. */
  homepage: string | null;
  /** HTTPS clone URL, or null. */
  cloneUrl: string | null;
  /** SSH clone URL, or null. */
  sshUrl: string | null;
  /** Primary language, or null when the host does not report one. */
  language: string | null;
  /** Topics / tags. GitHub `topics`, GitLab `topics` (falling back to the legacy `tag_list`). */
  topics: string[];
  /** Star count. GitHub `stargazers_count`, GitLab `star_count`. */
  stars: number;
  /** Fork count. GitHub `forks_count`, GitLab `forks_count`. */
  forks: number;
  /** Watcher/subscriber count, or null when the host does not expose it (GitLab: null). */
  watchers: number | null;
  /**
   * Count of open Issues. GitHub `open_issues_count` COUNTS PULL REQUESTS as well; GitLab
   * `open_issues_count` counts only issues. This field is therefore NOT comparable across
   * hosts. See §5.1 note N3.
   */
  openIssues: number;
  /** License: short key, display name, SPDX id. Null when the host reports no license. */
  license: {
    key: string;
    name: string;
    spdxId: string | null;
  } | null;
  /** Creation timestamp. */
  createdAt: IsoDateTime;
  /** Last update timestamp (metadata, not pushes). */
  updatedAt: IsoDateTime;
  /** Timestamp of the last push, or null when the host does not report one. */
  pushedAt: IsoDateTime | null;
  /** True when the default branch is protected, or null when the host does not expose it. */
  defaultBranchProtected: boolean | null;
  /** Optional host-native escape hatch. Undefined unless explicitly requested. */
  raw?: RawEnvelope;
}
```

### 2.8 `PullRequest`

```ts
export interface PullRequest {
  /** Host-native numeric id, decimal string (GitHub `id`, GitLab `id`). */
  id: string;
  /** Human address: "<owner>/<name>#<number>", e.g. "zhu181/git-remote-bridge#12". */
  uid: string;
  /** The host this pull request lives on. */
  host: HostId;
  /** Repository the pull request belongs to. */
  repo: RepoRef;
  /**
   * Human-facing sequence number within the repository.
   * GitHub: `number` (SHARED with Issues). GitLab: `iid` (SEPARATE from Issues).
   * The two number spaces are not comparable; see §5.2 note N1.
   */
  number: number;
  /** Title. */
  title: string;
  /** Body / description text, or null. */
  body: string | null;
  /** Canonical state. */
  state: PullRequestState;
  /** True when the change is a draft / work-in-progress. */
  isDraft: boolean;
  /** Author of the change. */
  author: Actor;
  /** Users assigned to the change. */
  assignees: Actor[];
  /**
   * Users asked to review the change.
   * GitHub `requested_reviewers` (plus `requested_teams`, which have no canonical slot and
   * stay in `raw`). GitLab `reviewers`.
   */
  reviewers: Actor[];
  /** Labels attached to the change. */
  labels: Label[];
  /** Milestone, or null. */
  milestone: MilestoneRef | null;
  /** Source branch name (GitHub `head.ref`, GitLab `source_branch`). */
  sourceRef: string;
  /** Head commit sha, or null. */
  sourceSha: string | null;
  /** Repository holding the source branch, or null when unknown or deleted. */
  sourceRepo: RepoRef | null;
  /** Target branch name (GitHub `base.ref`, GitLab `target_branch`). */
  targetRef: string;
  /** Base commit sha, or null. */
  targetSha: string | null;
  /** Creation timestamp. */
  createdAt: IsoDateTime;
  /** Last update timestamp. */
  updatedAt: IsoDateTime;
  /** Timestamp when the change was closed, or null while it is open. */
  closedAt: IsoDateTime | null;
  /** Timestamp when the change was merged, or null. */
  mergedAt: IsoDateTime | null;
  /** Who merged it, or null. */
  mergedBy: Actor | null;
  /** Merge (or squash/rebase) commit sha, or null. */
  mergeCommitSha: string | null;
  /** Web URL of the pull request. */
  url: string;
  /** Number of discussion comments, or null when the host does not report a count. */
  commentsCount: number | null;
  /** True when discussion is locked. */
  locked: boolean;
  /** Optional host-native escape hatch. */
  raw?: RawEnvelope;
}
```

### 2.9 `Issue`

```ts
export interface Issue {
  /** Host-native numeric id, decimal string (GitHub `id`, GitLab `id`). */
  id: string;
  /** Human address: "<owner>/<name>#<number>". */
  uid: string;
  /** The host this issue lives on. */
  host: HostId;
  /** Repository the issue belongs to. */
  repo: RepoRef;
  /** Sequence number within the repository (GitHub `number`, GitLab `iid`). */
  number: number;
  /** Title. */
  title: string;
  /** Body / description text, or null. */
  body: string | null;
  /** Canonical state. */
  state: IssueState;
  /**
   * Why the issue was closed, when the host reports it.
   * GitHub `state_reason` ∈ {completed, not_planned, reopened}. GitLab has no equivalent
   * (always undefined). Note GitHub's "reopened" reason accompanies an open issue.
   */
  stateReason?: StateReason;
  /** Author of the issue. */
  author: Actor;
  /** Users assigned to the issue. */
  assignees: Actor[];
  /** Labels attached to the issue. */
  labels: Label[];
  /** Milestone, or null. */
  milestone: MilestoneRef | null;
  /** Creation timestamp. */
  createdAt: IsoDateTime;
  /** Last update timestamp. */
  updatedAt: IsoDateTime;
  /** Timestamp when the issue was closed, or null while it is open. */
  closedAt: IsoDateTime | null;
  /** Who closed the issue, or null. GitLab `closed_by`; GitHub has no such field (undefined). */
  closedBy?: Actor | null;
  /** Web URL of the issue. */
  url: string;
  /** Number of comments, or null when the host does not report a count. */
  commentsCount: number | null;
  /** True when discussion is locked. */
  locked: boolean;
  /** Optional host-native escape hatch. */
  raw?: RawEnvelope;
}
```

### 2.10 `Comment`

A Comment is a message attached to an Issue or a PullRequest. On both hosts the underlying
concept is "note on a parent"; the canonical model calls the parent explicitly.

```ts
export interface Comment {
  /** Host-native numeric id, decimal string (GitHub `id`, GitLab `id`). */
  id: string;
  /** Human address: "<owner>/<name>#<number>/comments/<id>". */
  uid: string;
  /** The host this comment lives on. */
  host: HostId;
  /** Repository the comment belongs to. */
  repo: RepoRef;
  /** The resource the comment is attached to. */
  parent: {
    /** Which canonical resource the comment hangs off. */
    kind: 'issue' | 'pull_request';
    /** The parent's sequence number within the repository. */
    number: number;
    /** The parent's uid, e.g. "zhu181/git-remote-bridge#12". */
    uid: string;
  };
  /** Comment author. */
  author: Actor;
  /** Comment body. Never null on either host (an empty comment is ""). */
  body: string;
  /** Creation timestamp. */
  createdAt: IsoDateTime;
  /** Last update timestamp. */
  updatedAt: IsoDateTime;
  /** Web URL of the comment, or null when the host does not expose a stable per-comment URL. */
  url: string | null;
  /**
   * True for host-generated system messages ("changed the description", "assigned to @x").
   * GitLab `notes[].system`; GitHub has no equivalent in the REST issue comment payload
   * (its equivalent events are a different API and are out of scope) — always false there.
   */
  isSystem: boolean;
  /**
   * True for internal notes visible only to project members (GitLab `confidential`).
   * Always false for GitHub.
   */
  isInternal: boolean;
  /**
   * Id of the comment this one replies to, or null.
   * GitHub `in_reply_to_id` (issue comments only); GitLab notes are flat — always null.
   */
  inReplyToId: string | null;
  /** Optional host-native escape hatch. */
  raw?: RawEnvelope;
}
```

### 2.11 Host-only concepts that are deliberately NOT canonical

These exist on one host only, have no host-neutral meaning, and therefore have **no canonical
field**. They reach the client only through `raw`:

| Concept | Host | Where it goes |
|---|---|---|
| PR review (approve / request changes) | GitHub | `raw` (`PullRequest.raw.payload` for list payloads; fetched via `GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews`) |
| Review comment on a diff position | GitHub | `raw` — it is a *different* resource from an issue comment (`01-vocabulary-and-adrs.md` §1.2) |
| Commit-level status checks / CI | GitHub | `raw` |
| Merge queue, auto-merge config | GitHub | `raw` |
| MR approvals (approval rules) | GitLab | `raw` (`GET /projects/{id}/merge_requests/{iid}/approvals`) |
| Confidential issue / MR | GitLab | `raw` |
| Epic, iteration, issue type, weight, severity | GitLab | `raw` |
| Time tracking / time stats | GitLab | `raw` |
| Issue clone (`POST /projects/:id/issues/:iid/clone`) | GitLab | `raw` — v1 has no clone operation |
| `closed_as_duplicate_of` link | GitLab | `raw` |
| Project custom attributes | GitLab | `raw` |
| Merge-request → related issues (`GET /projects/:id/merge_requests/:iid/related_issues`) | GitLab | `raw` — the canonical model has no link resource |
| Branch-protection flags (`required_approving_review_count`, `dismiss_stale_reviews`, `required_conversation_resolution`, `strict`) | GitHub | `raw` — GitLab splits them across `only_allow_merge_if_all_discussions_are_resolved`, `reset_approvals` and approval rules; there is no single counterpart |
| Repository watch / subscription (`PUT/DELETE /repos/{o}/{r}/subscription`) | GitHub | `raw` — GitLab subscribes per resource (`subscribed` boolean, `POST .../subscribe`), so the two do not compose into one canonical field |
| Discussion (thread container) | GitLab | `raw` — the canonical `Comment` is the individual note |

### 2.12 `RepoReadme`

The README a repository renders, as a **read result**. It is not a resource: it has no `uid`, no
`raw` envelope and no write direction, so the shape stays as close to the host's file object as the
compatibility facade needs and no closer. `repos.readme` (`04` §5) produces it and the facade's
`GET /repos/{owner}/{repo}/readme` (`11` §4) is its only consumer in v1.

```ts
export interface RepoReadme {
  /** File content, base64-encoded when `encoding` is `'base64'`, empty otherwise. */
  content: string;
  /**
   * Encoding of `content`, as the host reports it. `'none'` means the host returned the file
   * object without the bytes — GitHub does that above its 1 MB contents-API limit.
   */
  encoding: 'base64' | 'none';
  /** Host page that renders the file. */
  htmlUrl: string;
  /** File name, e.g. `README.md`. */
  name: string;
  /** Path inside the repository, e.g. `README.md` or `docs/README.md`. */
  path: string;
  /** Host blob sha. */
  sha: string;
}
```

GitHub's `GET /repos/{owner}/{repo}/readme` maps straight onto it (`content`, `encoding`,
`html_url`, `name`, `path`, `sha`). GitLab has no README endpoint: a README there is an ordinary
file read through the files API, with no canonical name, path resolution or blob sha, so the
capability is `unsupported` and the operation fails before any request (`04` §6). There is no
write direction — a README is edited through the host's own file tooling, which is out of scope
in v1.

---

## 3. Addressing, ids, and uids

### 3.1 Canonical identity rules

- `id` — the host's own numeric identity, as a decimal string. Used for API calls that need a
  numeric id (e.g. GitLab project-scoped endpoints, GitHub comment ids).
- `uid` — the stable, human-meaningful address **on that host**:

| Resource | GitHub `uid` | GitLab `uid` |
|---|---|---|
| Repo | `owner/name` | `path_with_namespace` (group/project) |
| PullRequest | `owner/name#<number>` | `group/project!<iid>` |
| Issue | `owner/name#<number>` | `group/project#<iid>` |
| Comment | `owner/name#<parent-number>/comments/<id>` | `group/project#<parent-iid>/comments/<id>` |
| Label | `owner/name#labels/<name>` | `group/project#labels/<name>` |
| Milestone | `owner/name#milestones/<number>` | `group/project#milestones/<iid>` |

`uid` never contains the host. The host is carried separately by `host: HostId` on the resource
(and by `RepoRef.host` on embedded refs), so the addressing key is always the pair
`(host, uid)`. This keeps uids identical to what a user would type into a browser and keeps
`uid` stable when a repository is renamed (only the `uid` changes, and it changes the same way
on both hosts).

### 3.2 Why `uid` is mandatory even though GitHub ids are global

- **GitLab label ids are project-scoped.** A project label and a group label can share an id;
  only `(project_path, label_id)` is unique. Canonical `Label.id` therefore is *not* a global
  address; `Label.uid` is.
- **GitLab issue `id` is global, but `iid` is the per-project number.** `Issue.id` is the global
  id, `Issue.number` is the per-project `iid`.
- **GitHub `Issue` and `PullRequest` share one number space.** GitHub issue #5 and PR #5 are
  different resources. The canonical `uid` therefore *must* be disambiguated by kind:
  `owner/name#5` is ambiguous on GitHub. The canonical model resolves this by construction:
  an `Issue` uid is `owner/name#<number>` and a `PullRequest` uid is `owner/name#<number>`,
  but they are different *types* and are never compared across types. A URI form that is
  unambiguous on both hosts is `<repo>#<number>` for issues and `<repo>!<number>` for pull
  requests; the `!` form is GitLab's own MR notation and is adopted for the CLI's
  cross-host `--number` selector (see `07-cli.md`).
- **GitHub `node_id` is not canonical.** It is an opaque GraphQL global id; it is carried in
  `raw` only.

### 3.3 Where `id` vs `uid` is used in requests

| Need | GitHub | GitLab |
|---|---|---|
| Fetch repo | `GET /repos/{owner}/{repo}` | `GET /projects/{url-encoded path or id}` |
| Fetch PR | `GET /repos/{owner}/{repo}/pulls/{number}` | `GET /projects/{id}/merge_requests/{iid}` |
| Fetch issue | `GET /repos/{owner}/{repo}/issues/{number}` | `GET /projects/{id}/issues/{iid}` |
| Fetch comment | `GET /repos/{owner}/{repo}/issues/comments/{comment_id}` | `GET /projects/{id}/notes/{note_id}` |
| Fetch label | `GET /repos/{owner}/{repo}/labels/{name}` | `GET /projects/{id}/labels/{label_id or name}` |

The GitLab project path is URL-encoded (`group%2Fproject`) when used as the `:id` path segment.

---

## 4. Type-mapping rules (applied by every adapter)

1. **Numbers → decimal strings** for every id (`String(id)`); `number`-typed counters
   (`stars`, `forks`, `openIssues`, `commentsCount`, `number`) stay numbers.
2. **Timestamps → `IsoDateTime`.** GitHub: `created_at`/`updated_at`/`closed_at`/`merged_at`/
   `pushed_at`. GitLab: `created_at`/`updated_at`/`closed_at`/`merged_at`/`last_activity_at`/
   `due_date` (date only, kept as `YYYY-MM-DD`).
3. **State normalization.**
   - GitHub issue `state`: `open` → `open`, `closed` → `closed`.
   - GitLab issue `state`: `opened` → `open`, `closed` → `closed`.
   - GitHub PR `state`: `open` → `open`, `closed` → `closed`; **if `merged` is true (or
     `merged_at` is non-null) → `merged`**, taking precedence over `closed`.
   - GitLab MR `state`: `opened` → `open`, `closed` → `closed`, `merged` → `merged`.
   - GitLab MR `state: "locked"` maps to `open` + `locked: true` (see rule 9).
4. **Draft / WIP.**
   - GitHub PR `draft` → `isDraft`.
   - GitLab MR `draft` → `isDraft`; on GitLab < 15.0, where only `work_in_progress` exists, the
     adapter reads `work_in_progress` and (when `draft` is absent) derives `isDraft` from it.
     `work_in_progress` itself stays in `raw`.
5. **Empty-vs-absent.** A host field that is explicitly `null` maps to `null`; a host field the
   host omits maps to `undefined` (i.e. the optional field is left unset). Adapters never
   substitute `''`, `0`, or `[]` for a missing value.
6. **Empty arrays are preserved.** `assignees: []` stays `[]` — "no assignees" is a fact, not
   "unknown".
7. **Label objects.** GitHub label objects map straight across. GitLab label *strings* are
   resolved to objects where possible (§5.6); otherwise a partial `Label` is synthesized with
   `id = name`, `uid = "<repo>#labels/<name>"`, `color = null`, `description = null`,
   `default = false`.
8. **Actors.** GitHub `user`/`assignee`/`assignees[]`/`requested_reviewers[]` objects map to
   `Actor` with `login = login`, `name = null` (GitHub REST has no display name),
   `kind` from `type` (`User` → `user`, `Organization` → `organization`, `Bot` → `bot`), and
   `avatarUrl = avatar_url`. GitLab `author`/`assignees[]`/`reviewers[]` objects map with
   `login = username`, `name = name`, `avatarUrl = avatar_url`, `url = web_url`,
   `kind = user` (or `bot` when `state == "bot"`).
9. **Locking.** GitHub `locked` → `locked`. GitLab `discussion_locked` → `locked`; GitLab MR
   `state == "locked"` → `locked: true` with `state: "open"`.
10. **`raw` is opt-in.** Adapters accept `includeRaw?: boolean` (default `false`) and populate
    `raw` only when it is `true`. `raw.payload` is the parsed host JSON, unmodified.

---

## 5. Mapping tables

Field paths are **exact JSON paths in the host's REST payload**. GitHub payloads are from
`GET /repos/{owner}/{repo}...` (REST v3, `application/vnd.github+json`); GitLab payloads are
from `GET /projects/{id}/...` (REST v4).

### 5.1 `Repo`

GitHub source: `GET /repos/{owner}/{repo}` · GitLab source: `GET /projects/{id}`

| Canonical field | GitHub field | GitLab field | Notes |
|---|---|---|---|
| `id` | `id` | `id` | decimal string |
| `uid` | `full_name` | `path_with_namespace` | |
| `host` | — (adapter constant) | — (adapter constant) | |
| `name` | `name` | `path` | GitLab `name` is the human title (may contain spaces); `path` is the slug |
| `fullName` | `full_name` | `path_with_namespace` | |
| `owner` | `owner` (`login`,`id`,`type`,`avatar_url`,`html_url`) | `namespace` (`path`,`full_path`,`kind`) + `owner` when present | GitLab: `namespace.kind` ∈ {user, group} → `Actor.kind` |
| `description` | `description` | `description` | null when empty/absent |
| `visibility` | `visibility` (`public`\|`private`\|`internal`) | `visibility` (`public`\|`private`\|`internal`) | direct |
| `defaultBranch` | `default_branch` | `default_branch` | null for an empty repository |
| `isFork` | `fork` | `forked_from_project != null` | |
| `isArchived` | `archived` | `archived` | |
| `isDisabled` | `disabled` | `archived` (no separate flag) → `false` | GitLab has no `disabled`; `false` |
| `isTemplate` | `is_template` | — → `false` | GitLab has no repository templates in the REST project payload |
| `url` | `html_url` | `web_url` | |
| `homepage` | `homepage` | `homepage` | null when empty |
| `cloneUrl` | `clone_url` | `http_url_to_repo` | |
| `sshUrl` | `ssh_url` | `ssh_url_to_repo` | |
| `language` | `language` | `language` (in `statistics`/project payload when set) | null when the host does not report one |
| `topics` | `topics` | `topics`, falling back to `tag_list` | always an array |
| `stars` | `stargazers_count` | `star_count` | |
| `forks` | `forks_count` | `forks_count` | |
| `watchers` | `watchers_count` | — → `null` | GitLab exposes no watcher count for projects |
| `openIssues` | `open_issues_count` | `open_issues_count` | **N3:** GitHub counts issues *and* PRs; GitLab counts issues only |
| `license` | `license` (`key`,`name`,`spdx_id`) | `license` (`key`,`name`,`spdx_id`) | null when absent; GitLab `license` may be absent without `license_url` |
| `createdAt` | `created_at` | `created_at` | |
| `updatedAt` | `updated_at` | `last_activity_at` | GitLab has no separate metadata-updated field; `last_activity_at` is the closest equivalent |
| `pushedAt` | `pushed_at` | `last_activity_at` | GitLab: same value as `updatedAt`; `pushed_at` ≈ null |
| `defaultBranchProtected` | `default_branch` + branch-protection query | `default_branch_protected` | GitHub: requires an extra call (`GET /repos/{owner}/{repo}/branches/{branch}/protection`); null when not fetched or when the token lacks permission |

**Host-only Repo fields → `raw`:** GitHub — `node_id`, `network_count`, `subscribers_count`,
`size`, `has_issues`, `has_projects`, `has_wiki`, `has_pages`, `has_downloads`, `allow_forking`,
`security_and_analysis`, `custom_properties`, `organization`, `parent`, `source`, `permissions`,
`temp_clone_token`, `is_template`'s siblings `web_commit_signoff_required`, `code_of_conduct`,
`security_policy`. GitLab — `import_status`, `import_type`, `import_error`, `import_url`,
`shared_runners_enabled`, `group_runners_enabled`, `jobs_enabled`, `wiki_enabled`,
`container_registry_enabled`, `lfs_enabled`, `packages_enabled`, `service_desk_enabled`,
`merge_method`, `can_create_merge_request_in`, `issues_enabled`, `merge_requests_enabled`,
`shared_with_groups`, `permissions`, `statistics`, `container_expiration_policy`,
`builds_access_level`, `packages_access_level`, `merge_requests_access_level`,
`repository_access_level`, `snippets_access_level`, `wiki_access_level`, `created_by`,
`avatar_url`, `request_access_enabled`, `merge_pipelines_enabled`, `merge_pipelines_required`,
`only_allow_merge_if_pipeline_succeeds`, `only_allow_merge_if_all_discussions_are_resolved`,
`remove_source_branch_after_merge`, `squash_option`, `topics` (when `tag_list` was used).

### 5.2 `PullRequest`

GitHub source: `GET /repos/{owner}/{repo}/pulls/{number}` ·
GitLab source: `GET /projects/{id}/merge_requests/{iid}`

| Canonical field | GitHub field | GitLab field | Notes |
|---|---|---|---|
| `id` | `id` | `id` | decimal string |
| `uid` | `html_url`-derived `owner/name#number` | `path_with_namespace` of `references`/`web_url` → `group/project!<iid>` | |
| `host` | — (constant) | — (constant) | |
| `repo` | `base.repo` (`id`,`full_name`,`html_url`) | `references.full` → `project_id`/`web_url` | GitLab: the project is `target_project_id`; `project_id` is the MR's `id` within that project |
| `number` | `number` | `iid` | **N1:** GitHub shares the number space with Issues; GitLab does not |
| `title` | `title` | `title` | |
| `body` | `body` | `description` | null when empty |
| `state` | `state` + `merged`/`merged_at` | `state` | `open`/`closed`/`merged` |
| `isDraft` | `draft` | `draft` (fallback `work_in_progress`) | |
| `author` | `user` | `author` | |
| `assignees` | `assignees[]` (fallback `assignee`) | `assignees[]` | |
| `reviewers` | `requested_reviewers[]` | `reviewers[]` | GitHub `requested_teams[]` → `raw` |
| `labels` | `labels[]` (objects) | `labels[]` (**strings**) | see §5.6 |
| `milestone` | `milestone` | `milestone` | GitLab milestone object has `id`,`iid`,`title`,`description`,`due_date`,`state` (`active`→`open`) |
| `sourceRef` | `head.ref` | `source_branch` | |
| `sourceSha` | `head.sha` | `sha` (GitLab exposes `sha`/`diff_refs`) | null when unknown |
| `sourceRepo` | `head.repo` (null when the fork was deleted) | `source_project_id` → project lookup | null when the source project is gone or is the same project |
| `targetRef` | `base.ref` | `target_branch` | |
| `targetSha` | `base.sha` | `diff_refs.base_sha` | |
| `createdAt` | `created_at` | `created_at` | |
| `updatedAt` | `updated_at` | `updated_at` | |
| `closedAt` | `closed_at` | `closed_at` | |
| `mergedAt` | `merged_at` | `merged_at` | |
| `mergedBy` | `merged_by` | `merge_user` | null when not merged |
| `mergeCommitSha` | `merge_commit_sha` | `merge_commit_sha` (and `squash_commit_sha` in `raw`) | |
| `url` | `html_url` | `web_url` | |
| `commentsCount` | `comments` | `user_notes_count` | |
| `locked` | `locked` | `discussion_locked` (and `state == "locked"`) | |
| `raw` | whole payload | whole payload | |

**Host-only PR fields → `raw`:** GitHub — `node_id`, `merged` (bool), `mergeable`,
`mergeable_state`, `rebaseable`, `auto_merge`, `maintainer_can_modify`, `author_association`,
`requested_teams`, `requested_reviewers` (team variant), `head.repo` (full object),
`base.repo` (full object), `_links`, `performed_via_github_app`, `active_lock_reason`,
`reactions`. GitLab — `merge_status`, `detailed_merge_status`, `merge_error`,
`blocking_discussions_resolved`, `should_remove_source_branch`, `force_remove_source_branch`,
`merge_when_pipeline_succeeds`, `squash`, `squashes_on_merge`, `approvals_before_merge`,
`approvals_left`, `has_approvals`, `approvers`, `approved_by`, `squash_commit_sha`, `confidential`,
`time_stats`, `total_time_spent`, `human_total_time_spent`, `human_time_estimate`,
`human_time_spent`, `discussion_locked`, `prepared_at`, `prepared_by`, `merge_user`,
`merge_commit_sha`, `sha`, `diff_refs`, `changes_count`, `task_completion_status`,
`head_pipeline`, `pipeline`, `work_in_progress`, `rating`, `user_notes_count`, `references`,
`issue`, `assignee`, `updated_by`, `epic`, `iteration`, `blocking_merge_requests`.

### 5.3 `Issue`

GitHub source: `GET /repos/{owner}/{repo}/issues/{number}` ·
GitLab source: `GET /projects/{id}/issues/{iid}`

| Canonical field | GitHub field | GitLab field | Notes |
|---|---|---|---|
| `id` | `id` | `id` | decimal string |
| `uid` | `owner/name#number` | `group/project#iid` | |
| `host` | — (constant) | — (constant) | |
| `repo` | `repository_url` → repository object | `project_id` + project lookup | |
| `number` | `number` | `iid` | **N1** |
| `title` | `title` | `title` | |
| `body` | `body` | `description` | null when empty |
| `state` | `state` | `state` | `opened`→`open`, `closed`→`closed` |
| `stateReason` | `state_reason` | — (undefined) | GitHub only: `completed`\|`not_planned`\|`reopened`\|null |
| `author` | `user` | `author` | |
| `assignees` | `assignees[]` (fallback `assignee`) | `assignees[]` | |
| `labels` | `labels[]` (objects; `labels[].type == "pull_request"` entries are dropped) | `labels[]` (**strings**) | see §5.6 |
| `milestone` | `milestone` | `milestone` | |
| `createdAt` | `created_at` | `created_at` | |
| `updatedAt` | `updated_at` | `updated_at` | |
| `closedAt` | `closed_at` | `closed_at` | |
| `closedBy` | — (undefined) | `closed_by` | GitLab only |
| `url` | `html_url` | `web_url` | |
| `commentsCount` | `comments` | `user_notes_count` | |
| `locked` | `locked` | `discussion_locked` | |
| `raw` | whole payload | whole payload | |

**Host-only Issue fields → `raw`:** GitHub — `node_id`, `state_reason` (also canonicalized),
`performed_via_github_app`, `author_association`, `timeline_url`, `reactions`, `active_lock_reason`,
`labels[].type`, `pull_request` (present only when the GitHub "issue" is really a PR — the
adapter must reject/convert such a payload rather than map it to `Issue`). GitLab — `type`
(`ISSUE`/`TASK`/`INCIDENT`), `issue_type`, `weight`, `due_date`, `confidential`, `severity`,
`discussion_locked`, `epic`, `iteration`, `imported_from`, `imported_from_url`, `escalated`,
`issue_link_id`, `relative_position`, `time_stats`, `total_time_spent`,
`human_total_time_spent`, `human_time_estimate`, `human_time_spent`, `task_completion_status`,
`references`, `closed_by`, `created_by`, `assignee`, `labels` (strings), `_links`, `subscribers`,
`issue_link_id`, `move_to_project`, `duplicated_to`.

### 5.4 `Comment`

GitHub source: `GET /repos/{owner}/{repo}/issues/{number}/comments` ·
GitLab source: `GET /projects/{id}/issues/{iid}/notes` (and
`GET /projects/{id}/merge_requests/{iid}/notes`)

| Canonical field | GitHub field | GitLab field | Notes |
|---|---|---|---|
| `id` | `id` | `id` | decimal string |
| `uid` | `<repo>#<number>/comments/<id>` | `<repo>#<iid>/comments/<id>` | |
| `host` | — (constant) | — (constant) | |
| `repo` | `issue_url` → repository | `noteable_type` + `noteable_iid` → project | |
| `parent.kind` | derived from the endpoint (`issues` vs `pulls`) | `noteable_type` (`Issue`→issue, `MergeRequest`→pull_request) | |
| `parent.number` | `issue_url` last segment | `noteable_iid` | |
| `parent.uid` | derived | derived | |
| `author` | `user` | `author` | |
| `body` | `body` | `body` | |
| `createdAt` | `created_at` | `created_at` | |
| `updatedAt` | `updated_at` | `updated_at` | |
| `url` | `html_url` | — → constructed `{project.web_url}/-/issues/{iid}#note_{id}` | GitLab notes carry no per-note URL; the adapter constructs one (null if the project URL is unknown) |
| `isSystem` | — → `false` | `system` | GitLab-only concept |
| `isInternal` | — → `false` | `confidential` | GitLab-only concept |
| `inReplyToId` | `in_reply_to_id` | — → `null` | GitHub issue comments only; PR review comments are a different resource |
| `raw` | whole payload | whole payload | |

**Host-only Comment fields → `raw`:** GitHub — `node_id`, `issue_url`, `author_association`,
`reactions`, `performed_via_github_app`. GitLab — `type` (`DiffNote`/`IssueNote`/
`MergeRequestNote`), `system`, `confidential`, `resolvable`, `resolved`, `resolved_by`,
`resolved_at`, `attachment`, `position`, `noteable_id`, `noteable_iid`, `noteable_type`,
`internal`, `commands_changes`.

**Scope note:** the canonical `Comment` covers **discussion comments only**. GitHub *review
comments* (`GET /repos/{owner}/{repo}/pulls/{pull_number}/comments`) are position-anchored
diff comments and are a distinct host concept (`01-vocabulary-and-adrs.md` §1.2); they are not
canonical `Comment`s and are exposed only through `raw` of the enclosing pull request, or via a
host-specific endpoint that the v1 Provider does not expose.

### 5.5 `Label`

GitHub source: `GET /repos/{owner}/{repo}/labels` ·
GitLab source: `GET /projects/{id}/labels` (project-scoped; GitLab also has group-scoped
`/groups/{id}/labels` and instance-wide `/labels`. v1 resolves labels in the project scope
only; a group or instance label is reachable through `raw`.)

| Canonical field | GitHub field | GitLab field | Notes |
|---|---|---|---|
| `id` | `id` | `id` | GitLab label ids are numeric and scoped to the project, the group, or the instance |
| `uid` | `<repo>#labels/<name>` | `<repo>#labels/<name>` | name is URL-encoded |
| `name` | `name` | `name` | leading `#` stripped if present |
| `color` | `color` (hex without `#`) | `color` (hex **with** `#`) | GitLab returns `#rrggbb`; the adapter strips the leading `#` so the canonical value is always bare 6-hex (04 W9). null when unknown |
| `description` | `description` | `description` | null when empty/absent |
| `default` | `default` | — → `false` | GitLab has no default-label flag |

**Host-only Label fields → `raw`:** GitHub — `node_id`, `url`, `archived_at`, `archived_by`.
GitLab — `text_color`, `type` (`project`/`group`), `open_issues_count`, `closed_issues_count`,
`open_merge_requests_count`, `closed_merge_requests_count`, `subscribed`, `priority`,
`is_project_label`, `name_html`, `description_html`, `archived`.

**Host-only label endpoints (no canonical operation in v1):** GitLab — `promote`
(`POST /projects/:id/labels/{id}/promote`), `subscribe` / `unsubscribe`
(`POST|DELETE /projects/:id/labels/{id}/subscribe`), and the group-scoped label list
(`/groups/:id/labels`) with `include_ancestor_groups` (default `true`). GitHub — label
archiving is the `archived_at` field only; there is no label-level subscription.

### 5.6 Label resolution on GitLab (the one real asymmetry)

GitHub returns label **objects** wherever labels are attached. GitLab returns label **strings**:

```jsonc
// GitLab GET /projects/:id/issues/:iid
"labels": ["bug", "docs"]
```

The GitLab adapter resolves them as follows, in order:

1. If the adapter already holds the project's label list (fetched by
   `GET /projects/{id}/labels?per_page=100` — a label set is small and the endpoint is cheap),
   match by exact name (case-sensitive) and use the full label object.
2. Otherwise the adapter fetches the project label list once
   (`GET /projects/{id}/labels?per_page=100`, cached per Provider) and matches by exact name.
   GitLab addresses a label by its numeric **id** (`GET /projects/{id}/labels/{label_id}`), so a
   name is never a valid path segment. If the name is not found, the adapter synthesizes the
   partial label.
3. If `includeRaw` is false and the project label list is not cached, the adapter **does not**
   issue one request per label: it synthesizes partial labels
   (`id = name`, `color = null`, `description = null`, `default = false`) and sets
   `raw.payload.labels` to the original string array, so no information is lost.

This rule is binding: it keeps a single `Issue.labels` read to one HTTP request on GitLab while
still yielding full label objects whenever the label set is already known.

---

## 6. Endpoint map per resource (v1 Provider surface)

This table lists the read and create endpoints of the core resources. It is **not** the complete
endpoint map: the authoritative endpoint for **every** Provider method is the doc comment on that
method in `04-provider-interface.md` §4 (including close/reopen, label and assignee writes,
milestone writes, issue locking and issue transfer, which are not repeated here).

| Canonical operation | GitHub | GitLab |
|---|---|---|
| Get repository | `GET /repos/{owner}/{repo}` | `GET /projects/{id}` |
| List repositories | `GET /user/repos` (auth. user's repos) · `GET /orgs/{org}/repos` · `GET /users/{user}/repos` | `GET /projects?membership=true` · `GET /groups/{id}/projects` |
| Get pull request | `GET /repos/{owner}/{repo}/pulls/{number}` | `GET /projects/{id}/merge_requests/{iid}` |
| List pull requests | `GET /repos/{owner}/{repo}/pulls?state=open\|closed\|all` | `GET /projects/{id}/merge_requests?state=opened\|closed\|merged\|all` |
| Create pull request | `POST /repos/{owner}/{repo}/pulls` | `POST /projects/{id}/merge_requests` |
| Merge pull request | `PUT /repos/{owner}/{repo}/pulls/{number}/merge` | `PUT /projects/{id}/merge_requests/{iid}/merge` |
| Get issue | `GET /repos/{owner}/{repo}/issues/{number}` | `GET /projects/{id}/issues/{iid}` |
| List issues | `GET /repos/{owner}/{repo}/issues` (includes PRs — filter `pull_request == null`) | `GET /projects/{id}/issues?scope=all` (issues only) |
| Create issue | `POST /repos/{owner}/{repo}/issues` | `POST /projects/{id}/issues` |
| Update issue | `PATCH /repos/{owner}/{repo}/issues/{number}` | `PUT /projects/{id}/issues/{iid}` |
| List comments | `GET /repos/{owner}/{repo}/issues/{number}/comments` | `GET /projects/{id}/issues/{iid}/notes` |
| Create comment | `POST /repos/{owner}/{repo}/issues/{number}/comments` | `POST /projects/{id}/issues/{iid}/notes` |
| List labels | `GET /repos/{owner}/{repo}/labels` | `GET /projects/{id}/labels` |
| Create label | `POST /repos/{owner}/{repo}/labels` | `POST /projects/{id}/labels` |

**Cross-host number-space rule (N1):** GitHub's issue and PR number spaces are shared; GitLab's
are separate. The canonical `Issue.number` / `PullRequest.number` therefore mean different
things on different hosts, and a GitHub "list issues" request must filter out entries that carry
a `pull_request` object, or the adapter must map them to `PullRequest` instead.

**Count rule (N3):** `Repo.openIssues` means "open issues as the host counts them" — on GitHub
that includes pull requests, on GitLab it does not. The canonical model does not attempt to
normalize the count; the CLI prints the raw canonical number and the host is always visible
alongside it.

---

## 7. Worked examples

### 7.1 A GitHub issue

Payload (abridged, `GET /repos/zhu181/git-remote-bridge/issues/4`):

```jsonc
{
  "id": 1234567,
  "node_id": "I_abc123",
  "number": 4,
  "title": "Canonical model: field-level mapping",
  "user": { "login": "zhu181", "id": 42, "type": "User", "avatar_url": "https://…/a.png", "html_url": "https://github.com/zhu181" },
  "body": "…",
  "state": "open",
  "state_reason": null,
  "locked": false,
  "assignee": null,
  "assignees": [],
  "comments": 2,
  "created_at": "2026-03-01T09:00:00Z",
  "updated_at": "2026-03-02T10:11:12Z",
  "closed_at": null,
  "url": "https://api.github.com/repos/zhu181/git-remote-bridge/issues/4",
  "html_url": "https://github.com/zhu181/git-remote-bridge/issues/4",
  "labels": [
    { "id": 501, "node_id": "LA_1", "url": "…", "name": "wayfinder:task", "color": "0e8a16", "description": null, "default": false }
  ],
  "milestone": null
}
```

Canonical result:

```ts
{
  id: '1234567',
  uid: 'zhu181/git-remote-bridge#4',
  host: 'github',
  repo: { host: 'github', id: '999', uid: 'zhu181/git-remote-bridge', fullName: 'zhu181/git-remote-bridge', url: 'https://github.com/zhu181/git-remote-bridge' },
  number: 4,
  title: 'Canonical model: field-level mapping',
  body: '…',
  state: 'open',
  stateReason: undefined,          // state_reason was null
  author: { id: '42', uid: 'zhu181', login: 'zhu181', name: null, avatarUrl: 'https://…/a.png', kind: 'user', url: 'https://github.com/zhu181' },
  assignees: [],
  labels: [{ id: '501', uid: 'zhu181/git-remote-bridge#labels/wayfinder%3Atask', name: 'wayfinder:task', color: '0e8a16', description: null, default: false }],
  milestone: null,
  createdAt: '2026-03-01T09:00:00Z',
  updatedAt: '2026-03-02T10:11:12Z',
  closedAt: null,
  url: 'https://github.com/zhu181/git-remote-bridge/issues/4',
  commentsCount: 2,
  locked: false
}
```

### 7.2 The same issue on GitLab

Payload (abridged, `GET /projects/42/issues/4`):

```jsonc
{
  "id": 9876543,
  "iid": 4,
  "project_id": 42,
  "title": "Canonical model: field-level mapping",
  "description": "…",
  "state": "opened",
  "created_at": "2026-03-01T09:00:00.000Z",
  "updated_at": "2026-03-02T10:11:12.000Z",
  "closed_at": null,
  "labels": ["wayfinder:task"],
  "milestone": null,
  "assignees": [],
  "author": { "id": 7, "username": "zhu181", "name": "Zhu Liyang", "state": "active", "avatar_url": "https://…/a.png", "web_url": "https://gitlab.com/zhu181" },
  "user_notes_count": 2,
  "discussion_locked": false,
  "web_url": "https://gitlab.com/group/git-remote-bridge/-/issues/4"
}
```

Canonical result:

```ts
{
  id: '9876543',
  uid: 'group/git-remote-bridge#4',
  host: 'gitlab',
  repo: { host: 'gitlab', id: '42', uid: 'group/git-remote-bridge', fullName: 'group/git-remote-bridge', url: 'https://gitlab.com/group/git-remote-bridge' },
  number: 4,
  title: 'Canonical model: field-level mapping',
  body: '…',
  state: 'open',
  stateReason: undefined,          // GitLab has no equivalent
  author: { id: '7', uid: 'zhu181', login: 'zhu181', name: 'Zhu Liyang', avatarUrl: 'https://…/a.png', kind: 'user', url: 'https://gitlab.com/zhu181' },
  assignees: [],
  labels: [{ id: 'wayfinder:task', uid: 'group/git-remote-bridge#labels/wayfinder%3Atask', name: 'wayfinder:task', color: null, description: null, default: false }],
  milestone: null,
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-02T10:11:12.000Z',
  closedAt: null,
  closedBy: undefined,             // GitLab-only field
  url: 'https://gitlab.com/group/git-remote-bridge/-/issues/4',
  commentsCount: 2,
  locked: false
}
```

### 7.3 A GitHub pull request vs a GitLab merge request

| Canonical | GitHub `GET /repos/o/r/pulls/12` | GitLab `GET /projects/42/merge_requests/7` |
|---|---|---|
| `number` | `number` = 12 | `iid` = 7 |
| `state` | `state`=`closed`, `merged`=true → `merged` | `state`=`merged` → `merged` |
| `isDraft` | `draft` = false | `draft` = false |
| `sourceRef` / `targetRef` | `head.ref`=`feature/x`, `base.ref`=`main` | `source_branch`=`feature/x`, `target_branch`=`main` |
| `sourceSha` | `head.sha` | `sha` (or `diff_refs.head_sha`) |
| `targetSha` | `base.sha` | `diff_refs.base_sha` |
| `reviewers` | `requested_reviewers[]` | `reviewers[]` |
| `mergedBy` | `merged_by` | `merge_user` |
| `mergedAt` | `merged_at` | `merged_at` |
| `commentsCount` | `comments` | `user_notes_count` |
| `uid` | `o/r#12` | `group/project!7` |

---

## 8. Adapter implementation checklist

A host adapter is complete when it can:

1. Produce `Repo`, `PullRequest`, `Issue`, `Comment`, and `Label` values with every field in
   §2 populated or explicitly left `undefined` — no invented values, no `as any` casts.
2. Populate `id` (string) and `uid` (§3.1) for every returned resource, including embedded
   `RepoRef` and `Actor` values.
3. Normalize state, draft, timestamps, and label objects per §4.
4. Return `raw` only when `includeRaw` is true, with the unmodified host payload.
5. Expose every host-only field listed in §5.1–§5.5 in `raw` rather than dropping it.
6. Never mix hosts in one resource: `host` on the resource, `RepoRef.host`, and `Actor` values
   all belong to the same host.

---

## 9. Assumptions

1. **GitLab label objects in issue payloads.** GitLab REST issue/MR payloads return label
   *strings*; the canonical model returns `Label` objects. §5.6 defines the resolution order.
   If the spec assembly prefers "labels are strings on GitLab", that would break the canonical
   contract; the chosen rule keeps `labels: Label[]` uniform.
2. **GitLab `Repo.watcher` count** does not exist → `null`.
3. **GitLab `Repo.updatedAt` / `pushedAt`** both map from `last_activity_at`.
4. **GitHub `Repo.updatedAt`** maps from `updated_at` (metadata update), distinct from `pushed_at`.
5. **`Repo.defaultBranchProtected`** requires an extra GitHub call; the adapter leaves it
   `null` unless the caller opts in (`includeBranchProtection: true`).
6. **GitLab comment URL** is constructed as `{project.web_url}/-/issues/{iid}#note_{id}`
   (and `/-/merge_requests/{iid}#note_{id}` for MRs) because GitLab notes carry no `web_url`.
7. **GitLab `closed_by`** populates `Issue.closedBy`; GitHub has no equivalent, so the field is
   `undefined` there.
8. **GitLab MR `state: "locked"`** maps to `state: 'open'` with `locked: true`.
9. **GitHub `Repo.isDisabled`** maps from `disabled`; GitLab has no equivalent → `false`.
10. **Milestone** is a canonical *value* (`MilestoneRef`), not a first-class resource in v1; it
    has an id/uid but is never fetched independently by the Provider.
11. **`uid` does not embed the host**; the addressing key is always `(host, uid)`.
12. **GitHub review comments and GitLab MR approvals are out of the canonical model** and reach
    clients only via `raw` (or host-specific endpoints the v1 Provider does not expose).
