# 04 — Provider interface and capability discovery

Scope: this section fixes **the Provider surface** — the single host-neutral interface every
Adapter implements and every client programs against — and **how a client discovers what a given
Host actually supports** before calling it.

Status: proposed. Resolves issue #6 (child of the Wayfinder map #1).
Binding for `packages/core/src/provider/` (the interface + capability model), for
`packages/core/src/adapters/github/` and `packages/core/src/adapters/gitlab/` (the two
implementations), and for the SDK / CLI / HTTP surfaces that expose it.

Vocabulary is fixed by `01-vocabulary-and-adrs.md`; the canonical types are fixed by
`02-canonical-model.md`; addressing is fixed by `03-remote-addressing.md`; HTTP behaviour,
`RateLimitState` and error translation are fixed by `05-transport.md`.

Related tickets: #10 owns the cross-surface error taxonomy and the exit-code / HTTP-status table
(this section uses the error *class* names from `01` §ADR candidate F and `05` §8.3, and records
the one mapping it needs as an assumption); #9 owns the CLI surface (this section proposes the
exact command names but flags them as proposals).

---

## 1. Overview and invariants

The **Provider** is the union of operations the bridge exposes over repositories, pull requests,
and issues. There is exactly **one** Provider interface. Each Host is implemented by an
**Adapter** that owns all host-specific translation and pagination.

Invariants:

1. **I1 — One interface, N adapters.** `Provider` is declared once in
   `packages/core/src/provider/provider.ts`. Adding a Host adds an adapter and a capability
   descriptor; it never adds a method to `Provider`.
2. **I2 — A Provider is bound to one Remote.** A Provider instance is created *for* a resolved
   remote (`ResolvedRemote`, `03-remote-addressing.md` §8.3) and therefore always speaks to
   exactly one Host with exactly one Credential. Operations do **not** take a remote parameter;
   the remote is a property of the Provider. (Deviation from ADR candidate D's wording
   "every operation takes a Remote plus a resource reference within it", recorded in §11
   assumption A1 — the binding is what makes `provider.rateLimit()` in `05` §6.1 coherent.)
3. **I3 — The canonical model in, the canonical model out.** Every Provider method that returns a
   resource returns the type declared in `02-canonical-model.md` §2. No method returns a host
   payload, and no method returns a host-named type.
4. **I4 — Reads are host-neutral; writes are canonical-shaped.** Write inputs are dedicated
   types (`CreateIssueInput`, `UpdatePullRequestInput`, …) that contain **only writable**
   canonical fields. Read-only fields (`id`, `uid`, `createdAt`, `host`, `raw`, …) are not
   representable in a write input, so a client cannot send them by mistake.
5. **I5 — Capability is checked before the wire.** An operation whose capability is `unsupported`
   (or whose required field cannot be represented) fails with `CapabilityUnsupportedError`
   **before any HTTP request is made**. The check is local and free.
6. **I6 — Capability is queryable.** `provider.capabilities()` returns the full descriptor for
   the Host, including the canonical fields that Host cannot represent.
7. **I7 — No silent loss.** A canonical field that the Host cannot represent is dropped **only**
   under the "degrade" rule of §7, and every degraded capability names exactly what is lost.
8. **I8 — Cursors are opaque.** Every list method returns `Page<T>` with an opaque `cursor`
   (`01` ADR candidate E). Clients never see a page number or an offset.
9. **I9 — Canonical names only.** The Provider says `pullRequests`, never `mergeRequests`;
   `02` and `01` §1.3 fix this. GitLab's "merge request" survives only in `raw` and in
   host-qualified prose.
10. **I10 — Destructive operations are off by default.** `repos.delete`, `labels.delete`,
    `comments.delete` and `pullRequests.merge` are guarded: destructive methods require
    `allowDestructive: true` in `ProviderOptions`, otherwise they fail with
    `CapabilityUnsupportedError { reason: 'disabled' }`. Merge is listed because it is
    irreversible; the CLI and HTTP server never enable it implicitly.

---

## 2. Module layout

```
packages/core/src/provider/
  index.ts            // public exports
  provider.ts         // Provider, ProviderOptions, providerFor()
  page.ts             // Page<T>, Cursor
  types.ts            // selectors, list options, write inputs, ItemRef
  capabilities.ts     // CapabilityId, CapabilityDescriptor, ProviderCapabilities
  repository-capabilities.ts // repository-scoped runtime features
  errors.ts           // CapabilityUnsupportedError
  registry.ts         // ADAPTERS: Record<HostId, AdapterFactory>
packages/core/src/adapters/
  github/  gitlab/    // Adapter implementations
```

Public exports (`packages/core/src/index.ts` and re-exported by `packages/sdk`):

```ts
export {
  Provider, ProviderOptions, providerFor,
  Page, Cursor,
  ItemRef, ActorSelector, MilestoneSelector, LabelSelector,
  RepoListOptions, IssueListOptions, PullRequestListOptions,
  CreateRepoInput, UpdateRepoInput,
  CreateIssueInput, UpdateIssueInput,
  CreatePullRequestInput, UpdatePullRequestInput, MergePullRequestInput,
  CreateCommentInput, UpdateCommentInput,
  CreateLabelInput, UpdateLabelInput,
  CapabilityId, CapabilitySupport, CapabilityDescriptor, ProviderCapabilities,
  RepositoryFeatureId, RepositoryCapabilities,
  CapabilityUnsupportedError,
} from './provider/index';
```

---

## 3. Shared primitives

```ts
/** An opaque pagination position. Never parsed by clients. */
export type Cursor = string;

/** One page of a list operation. */
export interface Page<T> {
  /** The items of this page, in host order. */
  items: T[];
  /** Cursor for the next page; absent or undefined when this is the last page. */
  cursor?: Cursor;
}

/** Which canonical resource a comment or a label set hangs off. */
export interface ItemRef {
  kind: 'issue' | 'pull_request';
  /** Per-repository sequence number (GitHub `number`, GitLab `iid`). */
  number: number;
}

/** Identifies an account by host handle or by host id. */
export interface ActorSelector {
  /** Login (GitHub) or username (GitLab). */
  login?: string;
  /** Host-native id as a decimal string (`02` §2.3). */
  id?: string;
}

/** Identifies a milestone. At least one of the three must be given. */
export interface MilestoneSelector {
  /** Host-native milestone id, decimal string. */
  id?: string;
  /** Per-repository milestone number. */
  number?: number;
  /** Exact title. */
  title?: string;
}

/** Identifies a label by name (case-insensitive on GitHub, case-sensitive on GitLab). */
export type LabelSelector = string;

/** Sort order shared by list operations. */
export interface ListOrder {
  /** Field to sort by. */
  field: 'created' | 'updated' | 'pushed' | 'number' | 'title';
  /** Direction. Default 'desc' for 'created'/'updated'/'pushed', 'asc' for 'number'/'title'. */
  direction?: 'asc' | 'desc';
}
```

**Repository arguments.** A Provider operation addresses a repository by its **reference
string** in the grammar of `03-remote-addressing.md` §4 (`owner/repo`, `repo`, or a host URL).
The bare form resolves its owner from the remote's account. This avoids the naming collision
described in §11 assumption A2.

---

## 4. The Provider interface

```ts
export interface Provider {
  /** The Host this Provider speaks to. */
  readonly host: HostId;
  /** The name of the remote this Provider is bound to. */
  readonly remote: string;

  /** The full capability descriptor for this Host. Local, synchronous, no I/O. */
  capabilities(): ProviderCapabilities;

  /**
   * Repository-scoped runtime features (GitLab `issues_enabled`, …).
   * Resolves with one GET on the repository; cached per repository by the adapter.
   */
  repositoryCapabilities(repo: string): Promise<RepositoryCapabilities>;

  /** Last observed rate-limit state for this Host (`05-transport.md` §6.1). */
  rateLimit(): RateLimitState;

  readonly repos: RepoProvider;
  readonly pullRequests: PullRequestProvider;
  readonly issues: IssueProvider;
  readonly comments: CommentProvider;
  readonly labels: LabelProvider;
}
```

### 4.1 Repositories

```ts
export interface RepoProvider {
  /** GET /repos/{owner}/{repo} · GET /projects/{id} */
  get(repo: string): Promise<Repo>;

  /** GET /user/repos, /orgs/{org}/repos, /users/{user}/repos · GET /projects?membership=true */
  list(options?: RepoListOptions): Promise<Page<Repo>>;

  /** POST /orgs/{org}/repos · POST /projects */
  create(input: CreateRepoInput): Promise<Repo>;

  /** PATCH /repos/{owner}/{repo} · PUT /projects/{id} */
  update(repo: string, input: UpdateRepoInput): Promise<Repo>;

  /** PATCH /repos/{owner}/{repo} {archived:true} · POST /projects/{id}/archive */
  archive(repo: string): Promise<Repo>;

  /** PATCH /repos/{owner}/{repo} {archived:false} · POST /projects/{id}/unarchive */
  unarchive(repo: string): Promise<Repo>;

  /** DELETE /repos/{owner}/{repo} · DELETE /projects/{id}. Destructive: needs allowDestructive. */
  delete(repo: string): Promise<void>;

  /** GET /repos/{owner}/{repo}/readme. GitLab has no README endpoint — unsupported (§6). */
  readme(repo: string): Promise<RepoReadme>;
}

export interface RepoListOptions {
  /** 'all' (default) = every repository visible to the credential; 'owned' = the remote account's own; 'member' = repositories the account is a member of. */
  scope?: 'all' | 'owned' | 'member';
  /** Restrict to one account (user/org/group). Defaults to the remote's account. */
  account?: string;
  /** Host-side text search. */
  query?: string;
  /** Sort order. */
  order?: ListOrder;
  /** Page size. Default 30; hosts clamp to their own maximum (GitHub 100, GitLab 20 default / 100 max). */
  limit?: number;
  /** Cursor from a previous page. */
  cursor?: Cursor;
}

export interface CreateRepoInput {
  /** Repository name (the slug). */
  name: string;
  /** Owning account. Defaults to the remote's account. */
  owner?: string;
  /** Human description. */
  description?: string;
  /** Canonical visibility. */
  visibility?: Visibility;
  /** Whether the new repository is a template. */
  isTemplate?: boolean;
  /** Initial README. */
  initializeWithReadme?: boolean;
}

export interface UpdateRepoInput {
  description?: string | null;
  /** Canonical visibility. */
  visibility?: Visibility;
  defaultBranch?: string;
  homepage?: string | null;
  topics?: string[];
}
```

### 4.2 Pull requests

```ts
export interface PullRequestProvider {
  /** GET /repos/{owner}/{repo}/pulls/{number} · GET /projects/{id}/merge_requests/{iid} */
  get(repo: string, number: number): Promise<PullRequest>;

  /** GET /repos/{owner}/{repo}/pulls · GET /projects/{id}/merge_requests */
  list(repo: string, options?: PullRequestListOptions): Promise<Page<PullRequest>>;

  /** POST /repos/{owner}/{repo}/pulls · POST /projects/{id}/merge_requests */
  create(repo: string, input: CreatePullRequestInput): Promise<PullRequest>;

  /** PATCH /repos/{owner}/{repo}/pulls/{number} · PUT /projects/{id}/merge_requests/{iid} */
  update(repo: string, number: number, input: UpdatePullRequestInput): Promise<PullRequest>;

  /** PUT /repos/{owner}/{repo}/pulls/{number}/merge · PUT /projects/{id}/merge_requests/{iid}/merge */
  merge(repo: string, number: number, input?: MergePullRequestInput): Promise<PullRequest>;

  /** PATCH ... {state:'closed'} · PUT ... {state_event:'close'} */
  close(repo: string, number: number): Promise<PullRequest>;

  /** PATCH ... {state:'open'} · PUT ... {state_event:'reopen'} */
  reopen(repo: string, number: number): Promise<PullRequest>;

  /** POST /repos/{owner}/{repo}/pulls/{number}/requested_reviewers · PUT /projects/{id}/merge_requests/{iid} {reviewer_ids} */
  requestReviewers(repo: string, number: number, reviewers: ActorSelector[]): Promise<PullRequest>;

  /** Set the labels of the pull request. */
  setLabels(repo: string, number: number, labels: LabelSelector[]): Promise<PullRequest>;

  /** Set the assignees of the pull request. An empty array clears them. */
  setAssignees(repo: string, number: number, assignees: ActorSelector[]): Promise<PullRequest>;

  /** Set the milestone of the pull request. `null` clears it. */
  setMilestone(repo: string, number: number, milestone: MilestoneSelector | null): Promise<PullRequest>;
}

export interface PullRequestListOptions {
  /** 'open' (default) | 'closed' | 'merged' | 'all'. */
  state?: 'open' | 'closed' | 'merged' | 'all';
  /** Filter by source branch. */
  head?: string;
  /** Filter by target branch. */
  base?: string;
  /** Filter by label names. */
  labels?: string[];
  /** Filter by author handle. */
  author?: string;
  /** Filter by draft status. */
  draft?: boolean;
  order?: ListOrder;
  limit?: number;
  cursor?: Cursor;
}

export interface CreatePullRequestInput {
  title: string;
  /** Body text. */
  body?: string | null;
  /** Source branch in the same repository. */
  sourceRef: string;
  /** Target branch. Defaults to the repository's default branch. */
  targetRef?: string;
  /** Draft / work-in-progress. */
  isDraft?: boolean;
  /** Accounts to assign. */
  assignees?: ActorSelector[];
  /** Accounts to request review from. */
  reviewers?: ActorSelector[];
  /** Label names. */
  labels?: string[];
  /** Milestone. */
  milestone?: MilestoneSelector;
}

export interface UpdatePullRequestInput {
  title?: string;
  body?: string | null;
  /** Retarget the pull request. */
  targetRef?: string;
  isDraft?: boolean;
  assignees?: ActorSelector[];
  labels?: LabelSelector[];
  milestone?: MilestoneSelector | null;
  state?: 'open' | 'closed';
}

export interface MergePullRequestInput {
  /** Commit message for the merge commit. */
  commitMessage?: string;
  /** Merge method. 'merge' (default) | 'squash' | 'rebase'. */
  method?: 'merge' | 'squash' | 'rebase';
  /** Delete the source branch after merging (GitLab honors it; GitHub ignores it). */
  deleteSourceBranch?: boolean;
}
```

### 4.3 Issues

```ts
export interface IssueProvider {
  /** GET /repos/{owner}/{repo}/issues/{number} · GET /projects/{id}/issues/{iid} */
  get(repo: string, number: number): Promise<Issue>;

  /** GET /repos/{owner}/{repo}/issues (PRs filtered out) · GET /projects/{id}/issues?scope=all */
  list(repo: string, options?: IssueListOptions): Promise<Page<Issue>>;

  /** POST /repos/{owner}/{repo}/issues · POST /projects/{id}/issues */
  create(repo: string, input: CreateIssueInput): Promise<Issue>;

  /** PATCH /repos/{owner}/{repo}/issues/{number} · PUT /projects/{id}/issues/{iid} */
  update(repo: string, number: number, input: UpdateIssueInput): Promise<Issue>;

  /** PATCH ... {state:'closed', state_reason} · PUT ... {state_event:'close'} */
  close(repo: string, number: number, reason?: StateReason): Promise<Issue>;

  /** PATCH ... {state:'open'} · PUT ... {state_event:'reopen'} */
  reopen(repo: string, number: number): Promise<Issue>;

  /** PUT /repos/{owner}/{repo}/issues/{number}/lock (lock_reason) · DELETE to unlock — GitHub only. */
  lock(repo: string, number: number, locked: boolean): Promise<Issue>;

  /** POST /repos/{owner}/{repo}/issues/{number}/transfer — GitHub only. */
  transfer(repo: string, number: number, toRepo: string): Promise<Issue>;

  setLabels(repo: string, number: number, labels: LabelSelector[]): Promise<Issue>;
  setAssignees(repo: string, number: number, assignees: ActorSelector[]): Promise<Issue>;
  setMilestone(repo: string, number: number, milestone: MilestoneSelector | null): Promise<Issue>;
}

export interface IssueListOptions {
  /** 'open' (default) | 'closed' | 'all'. */
  state?: 'open' | 'closed' | 'all';
  /** Filter by label names. */
  labels?: string[];
  /** Filter by assignee handle or id. */
  assignee?: ActorSelector;
  /** Only issues updated at or after this timestamp. */
  since?: IsoDateTime;
  /** Host-side text search in title and body. */
  search?: string;
  order?: ListOrder;
  limit?: number;
  cursor?: Cursor;
}

export interface CreateIssueInput {
  title: string;
  body?: string | null;
  assignees?: ActorSelector[];
  labels?: LabelSelector[];
  milestone?: MilestoneSelector;
  /** Due date, "YYYY-MM-DD". */
  dueOn?: string;
  /** Internal (project-members-only) issue. GitLab only; GitHub → CapabilityUnsupportedError. */
  isInternal?: boolean;
}

export interface UpdateIssueInput {
  title?: string;
  body?: string | null;
  assignees?: ActorSelector[];
  labels?: LabelSelector[];
  milestone?: MilestoneSelector | null;
  state?: 'open' | 'closed';
  /** Reason for closing. GitHub only; GitLab → dropped (degrade). */
  stateReason?: StateReason;
  dueOn?: string | null;
  isInternal?: boolean;
}
```

### 4.4 Comments

```ts
export interface CommentProvider {
  /** GET /repos/{owner}/{repo}/issues/{number}/comments · GET /projects/{id}/issues|merge_requests/{iid}/notes */
  list(repo: string, parent: ItemRef): Promise<Page<Comment>>;

  /** GET /repos/{owner}/{repo}/issues/comments/{id} · GET /projects/{id}/issues|merge_requests/{iid}/notes/{id} */
  get(repo: string, commentId: string): Promise<Comment>;

  /** POST /repos/{owner}/{repo}/issues/{number}/comments · POST /projects/{id}/issues|merge_requests/{iid}/notes */
  create(repo: string, parent: ItemRef, input: CreateCommentInput): Promise<Comment>;

  /** PATCH /repos/{owner}/{repo}/issues/comments/{id} · PUT /projects/{id}/issues|merge_requests/{iid}/notes/{id} */
  update(repo: string, commentId: string, input: UpdateCommentInput): Promise<Comment>;

  /** DELETE /repos/{owner}/{repo}/issues/comments/{id} · DELETE /projects/{id}/issues|merge_requests/{iid}/notes/{id}. Destructive. */
  delete(repo: string, commentId: string): Promise<void>;
}

export interface CreateCommentInput {
  body: string;
  /** Reply to another comment. GitHub issue comments only; GitLab → degrade (see §7). */
  inReplyToId?: string;
  /** Internal (project-members-only) comment. GitLab only; GitHub → CapabilityUnsupportedError. */
  isInternal?: boolean;
}

export interface UpdateCommentInput {
  body: string;
}
```

**Scope note:** the canonical `Comment` covers **discussion comments only**. Diff-anchored
*review comments* are a distinct host concept (`01` §1.2, `02` §5.4) and are **not** exposed by
the Provider. Capability `comments.review` is `unsupported` on both hosts (§6).

### 4.5 Labels

```ts
export interface LabelProvider {
  /** GET /repos/{owner}/{repo}/labels · GET /projects/{id}/labels */
  list(repo: string): Promise<Page<Label>>;

  /** GET /repos/{owner}/{repo}/labels/{name} · GET /projects/{id}/labels/{id} (GitLab addresses a label by numeric id) */
  get(repo: string, label: LabelSelector): Promise<Label>;

  /** POST /repos/{owner}/{repo}/labels · POST /projects/{id}/labels */
  create(repo: string, input: CreateLabelInput): Promise<Label>;

  /** PATCH /repos/{owner}/{repo}/labels/{name} · PUT /projects/{id}/labels/{id} */
  update(repo: string, label: LabelSelector, input: UpdateLabelInput): Promise<Label>;

  /** DELETE /repos/{owner}/{repo}/labels/{name} · DELETE /projects/{id}/labels/{id}. Destructive. */
  delete(repo: string, label: LabelSelector): Promise<void>;
}

export interface CreateLabelInput {
  /** Label name, without a leading '#'. */
  name: string;
  /** Hex color WITHOUT the leading '#', e.g. "d73a4a". */
  color?: string;
  description?: string | null;
}

export interface UpdateLabelInput {
  /** New name. */
  name?: string;
  /** New hex color without '#'. */
  color?: string;
  description?: string | null;
}
```

### 4.6 Constructing a Provider

```ts
export interface ProviderOptions {
  /** Attach the host payload to every returned resource (`02` §1 I6). Default false. */
  includeRaw?: boolean;
  /** Enable destructive operations (`repos.delete`, `labels.delete`, `comments.delete`). Default false. */
  allowDestructive?: boolean;
  /** Per-request timeout override, ms. Default 30000 (`05` §10.1). */
  timeoutMs?: number;
}

/** Build the Provider for an already-resolved remote. */
export function providerFor(remote: ResolvedRemote, options?: ProviderOptions): Provider;

/** Adapter registry, keyed by HostId. One entry per Host. */
export const ADAPTERS: Record<HostId, AdapterFactory>;

export interface AdapterFactory {
  host: HostId;
  /** The static capability descriptor of this Host. */
  capabilities(): ProviderCapabilities;
  create(remote: ResolvedRemote, transport: HttpTransport, options: ProviderOptions): Provider;
}
```

`ResolvedRemote` is the type from `03-remote-addressing.md` §8.3
(`{ name, host, account?, credential, apiBaseUrl, apiVersion }`).

---

## 5. Capability model

```ts
/** How well a Host supports a capability. */
export type CapabilitySupport = 'supported' | 'partial' | 'unsupported';

/**
 * What the client must do when a capability is missing.
 * - 'error':          raise CapabilityUnsupportedError before sending the request.
 * - 'degrade':        perform the closest supported operation, per this descriptor's note;
 *                      the documented loss is the only loss.
 * - 'feature-detect': resolve at runtime from host state (repository-scoped features only,
 *                      §5.2); the result decides support for this repository.
 */
export type MissingCapabilityBehavior = 'error' | 'degrade' | 'feature-detect';

export interface CapabilityDescriptor {
  /** Support level of this Host. */
  support: CapabilitySupport;
  /** What the client does when the capability is missing. Required when support !== 'supported'. */
  whenUnsupported: MissingCapabilityBehavior;
  /** Canonical fields this capability cannot represent on this Host. */
  unrepresentableFields?: readonly string[];
  /** Human-readable note. Required when support === 'partial'. */
  note?: string;
}

export interface ProviderCapabilities {
  /** The Host these capabilities describe. */
  host: HostId;
  /** The descriptor per capability. */
  features: Readonly<Record<CapabilityId, CapabilityDescriptor>>;
}
```

**`CapabilityId` is a closed union.** A capability not in this union does not exist in v1:

```ts
export type CapabilityId =
  // repositories
  | 'repos.list' | 'repos.get' | 'repos.create' | 'repos.update'
  | 'repos.archive' | 'repos.unarchive' | 'repos.delete'
  | 'repos.readme' | 'repos.internalVisibility'
  // pull requests
  | 'pullRequests.list' | 'pullRequests.get' | 'pullRequests.create' | 'pullRequests.update'
  | 'pullRequests.merge' | 'pullRequests.mergeSquash' | 'pullRequests.mergeRebase'
  | 'pullRequests.close' | 'pullRequests.reopen' | 'pullRequests.requestReviewers'
  | 'pullRequests.draft' | 'pullRequests.setTargetBranch' | 'pullRequests.mergeQueue'
  // issues
  | 'issues.list' | 'issues.get' | 'issues.create' | 'issues.update'
  | 'issues.close' | 'issues.reopen' | 'issues.lock' | 'issues.transfer'
  | 'issues.closeReason' | 'issues.dueDate' | 'issues.internal' | 'issues.types'
  | 'issues.priority' | 'issues.weight'
  // comments
  | 'comments.list' | 'comments.get' | 'comments.create' | 'comments.update' | 'comments.delete'
  | 'comments.replies' | 'comments.internal' | 'comments.review'
  // labels
  | 'labels.list' | 'labels.get' | 'labels.create' | 'labels.update' | 'labels.delete'
  | 'labels.description' | 'labels.default' | 'labels.setOnItem'
  // shared
  | 'assignees.set' | 'milestones.set' | 'hostSideSearch';
```

### 5.1 Static (host-level) capabilities

`provider.capabilities()` is **static per Host**: it is a constant table, built once per
adapter, and requires no network access. It answers "what does GitHub do that GitLab does not?"
without a request. (ADR candidate G.)

### 5.2 Repository-scoped (runtime) capabilities

Some features depend on the **repository's** settings, not on the Host. These are resolved at
runtime with one `GET` on the repository, cached by the adapter per repository for the lifetime
of the Provider, and exposed separately:

```ts
export type RepositoryFeatureId =
  | 'issues' | 'pullRequests' | 'labels' | 'milestones' | 'discussions' | 'wiki';

export interface RepositoryCapabilities {
  host: HostId;
  /** The repository the features were resolved for ("owner/repo"). */
  repo: string;
  /** Feature availability for this repository. */
  features: Readonly<Record<RepositoryFeatureId, boolean>>;
  /** Features that are off, with the host's own reason when known. */
  unavailable: ReadonlyArray<{ feature: RepositoryFeatureId; reason: string }>;
}
```

Resolution source: GitLab `issues_enabled`, `merge_requests_enabled`, `wiki_enabled` from the
project payload; GitHub `has_issues` (pull requests are always available on GitHub),
`has_wiki`; labels and milestones are always available on both hosts.

**Rule:** a repository-scoped feature that is off makes the corresponding operation fail with
`CapabilityUnsupportedError { reason: 'unsupported', scope: 'repository' }` — not a host 404/403.
The adapter checks `repositoryCapabilities()` before sending the request.

### 5.3 The three behaviours, precisely

| Behaviour | When it applies | What the client sees |
|---|---|---|
| **error** | The capability is `unsupported` and there is no meaningful substitute. | `CapabilityUnsupportedError` thrown **before** any HTTP request. `error.capability` names the capability; `error.note` repeats the descriptor's note. CLI exit code and HTTP status are per §11 assumption A3. |
| **degrade** | The capability is `partial`: the Host supports a weaker form. | The operation succeeds with the weaker semantics. The **only** loss is the one named in `note` / `unrepresentableFields`. The adapter logs the degradation at `warn` level. |
| **feature-detect** | The feature depends on repository state (`§5.2`). | The adapter resolves the repository's feature flags (one GET, cached) and then either proceeds or raises `CapabilityUnsupportedError`. The client itself never probes. |

**Default:** when a descriptor says `unsupported` and does not name a behaviour, the behaviour is
`error`. A capability is never silently skipped.

---

## 6. Capability matrix (v1, GitHub vs GitLab)

Every row names the client behaviour. There is no cell that says only "N/A".

| Capability | GitHub | GitLab | Client behaviour when missing |
|---|---|---|---|
| `repos.list` | supported | supported | — |
| `repos.get` | supported | supported | — |
| `repos.create` | supported | supported | — |
| `repos.update` | supported | supported | — |
| `repos.archive` / `repos.unarchive` | supported (`PATCH /repos/{o}/{r}` with `archived`) | supported (`POST /projects/:id/archive` / `POST /projects/:id/unarchive`; `POST /projects/:id/restore` undeletes a removed project) | — |
| `repos.delete` | supported | partial — GitLab deletes the project and its repo content; must be performed by a Maintainer | **degrade**: adapter archives the project first, then deletes it; if the delete is refused, the project stays archived and the call fails with `PermissionError`. Requires `allowDestructive` |
| `repos.readme` | supported (`GET /repos/{o}/{r}/readme`; the file object's `content`, `encoding`, `html_url`, `name`, `path`, `sha` — `encoding` is `none` above GitHub's 1 MB contents limit) | unsupported — GitLab serves the README through the files API, with no README endpoint, no canonical path resolution and no blob sha | **error** (`CapabilityUnsupportedError`, `reason: 'unsupported'`, thrown **before** any HTTP request) |
| `repos.transfer` | **not a v1 capability** — GitHub `POST /repos/{o}/{r}/transfer` (`new_owner`, optional `new_name`) exists | **not a v1 capability** — GitLab `PUT /projects/:id/transfer` (`namespace` = group id or path) exists, but transfers only between groups, never to a user | out of scope: no canonical operation addresses repository transfer in v1 (`09-errors.md` §6.1 has no `repos.transfer`), so no client may call it |
| `repos.internalVisibility` | partial — only GitHub Enterprise Cloud with org internal-visibility enabled | supported (`visibility: 'internal'`) | **degrade** on GitHub: `internal` falls back to `private` and the adapter logs a warn; **error** only if the caller demanded internal visibility explicitly via the CLI's `--visibility internal` strict flag (not in v1) |
| `pullRequests.list` / `.get` / `.create` / `.update` | supported | supported | — |
| `pullRequests.merge` | supported | supported | — |
| `pullRequests.mergeSquash` | supported (`merge_method: 'squash'`) | supported (`squash: true`) | — |
| `pullRequests.mergeRebase` | supported (`merge_method: 'rebase'`) | unsupported | **error** (`CapabilityUnsupportedError`); the caller may fall back to `mergeSquash` explicitly |
| `pullRequests.close` / `.reopen` | supported | supported | — |
| `pullRequests.requestReviewers` | supported (users only; teams → `raw`) | supported (users only) | — |
| `pullRequests.draft` | supported | supported (GitLab < 15.0: `work_in_progress` only — read-only mapping, `02` §4 rule 4) | — |
| `pullRequests.setTargetBranch` | supported | supported | — |
| `pullRequests.mergeQueue` | partial — host-only, visible in `raw` only | unsupported | **error** for any canonical use; the raw data is reachable through `raw` |
| `issues.list` / `.get` / `.create` / `.update` | supported | supported | — |
| `issues.close` / `.reopen` | supported | supported | — |
| `issues.closeReason` | supported (`state_reason`: `completed` \| `not_planned` \| `reopened`) | unsupported | **degrade**: the reason is dropped from the request; the issue is still closed. `Issue.stateReason` is `undefined` on GitLab (`02` §2.9) |
| `issues.lock` | supported (`PUT /repos/{o}/{r}/issues/{n}/lock` with `lock_reason` ∈ `off-topic`\|`too heated`\|`resolved`\|`spam`; `DELETE …/lock` unlocks) | unsupported — GitLab exposes `discussion_locked` read-only and has no lock endpoint | **error** |
| `issues.transfer` | supported (`POST /repos/{o}/{r}/issues/{n}/transfer`) | unsupported in v1 — the v4 issue-move endpoint is not covered by the parity brief (`docs/spec/v1.md` assumption A4) | **error** on GitLab |
| `issues.dueDate` | supported (`due_on`) | supported (`due_date`) | — |
| `issues.internal` (confidential) | unsupported | supported (`confidential: true`) | **error** on GitHub when `isInternal: true` is requested |
| `issues.types` | partial — org-level `IssueType` objects (`GET/POST /orgs/{org}/issue-types`); not in the v1 canonical model | partial — flat `issue_type` enum plus a separate `severity` field, premium tier | **degrade**: the type is not sent; the issue is created/updated as a plain issue. `raw` carries the host's type on read |
| `issues.priority` | unsupported | partial — premium tier, host-specific | **error** |
| `issues.weight` | unsupported | partial — premium tier | **error** |
| `comments.list` / `.get` / `.create` / `.update` / `.delete` | supported | supported | — |
| `comments.replies` | supported for issue comments (`in_reply_to_id`) | unsupported — GitLab notes are flat | **degrade**: on GitLab the comment is created as a top-level note, `inReplyToId` is `null`, and the body is sent **unchanged** (the adapter does not synthesize a quote) |
| `comments.internal` (confidential) | unsupported | supported (`confidential: true`) | **error** on GitHub |
| `comments.review` (diff-anchored review comments) | unsupported as a canonical resource — host-specific, reachable only via `raw` | unsupported as a canonical resource — host-specific, reachable only via `raw` | **error** on both hosts; use `raw` |
| `labels.list` / `.get` / `.create` / `.update` / `.delete` | supported — repo-scoped (`/repos/{o}/{r}/labels`); labels are addressed by **name** | supported — project-scoped (`/projects/:id/labels`), group-scoped (`/groups/:id/labels`) and global (`/labels`); labels are addressed by numeric **id** | — |
| `labels.description` | supported | supported (GitLab ≥ 14.0; older instances: **partial**) | **degrade** on old GitLab: the description is dropped from the write; `Label.description` is `null` |
| `labels.default` | supported (`default` flag) | unsupported — GitLab has no default-label concept | **degrade**: `Label.default` is always `false` on GitLab (`02` §2.6, `02` §5.5) |
| `labels.setOnItem` | supported | supported | — |
| `assignees.set` | supported | supported | — |
| `milestones.set` | supported (`GET/POST /repos/{o}/{r}/milestones`) | supported (`GET/POST /projects/:id/milestones`, group-scoped `/groups/:id/milestones`; v4 has no instance-wide milestone path) | — |
| `issues.list` host-specific filters | unsupported — GitHub has no host-specific list filter beyond the canonical options | unsupported in the canonical model — GitLab additionally offers `not[...]` negation, `labels=Any|None`, `milestone_id=Upcoming|Started`, `iids[]`, `non_archived`, `my_reaction_emoji` and a rich `order_by` | **not exposed in v1**: the canonical `IssueListOptions` carry only the cross-host filters; the GitLab extras are reachable only by a host-specific client, never through the Provider |
| `hostSideSearch` | supported (`GET /search/issues`) | partial — `GET /projects/{id}/issues?search=` matches title only, and only inside one project | **degrade** on GitLab: the adapter filters the fetched page client-side by title/body substring; the result may be smaller than the requested page |

### 6.1 Field-level unrepresentable fields (the `unrepresentableFields` lists)

| Canonical field | GitHub | GitLab | Reason |
|---|---|---|---|
| `Issue.stateReason` | representable | not representable | GitLab has no close reason |
| `Issue.closedBy` | not representable (read-only) | representable (read-only) | read-only either way; never in a write input |
| `Issue.isInternal` | not representable | representable | GitHub has no confidential issues |
| `Comment.isInternal` | not representable | representable | ditto |
| `Comment.inReplyToId` | representable (issue comments) | not representable | GitLab notes are flat |
| `Comment.isSystem` | not representable (read-only) | representable (read-only) | read-only |
| `Label.default` | representable (read-only) | not representable | GitLab has no default labels |
| `Label.color` | representable (required on create) | representable (optional on create) | — |
| `Repo.isDisabled` | representable (read-only) | not representable | GitLab has no disabled flag; always `false` |
| `Repo.isTemplate` | representable | not representable | GitLab has no repository templates |
| `Repo.watchers` | representable (read-only) | not representable | GitLab exposes no watcher count; always `null` |
| `Repo.defaultBranchProtected` | representable (extra call) | representable | read-only |
| `PullRequest.reviewers` | representable (users; teams → `raw`) | representable (users) | — |
| `PullRequest.mergeCommitSha` | representable (read-only) | representable (read-only) | read-only |
| `Visibility 'internal'` | partial (GHEC only) | representable | — |

---

## 7. The canonical → host direction (writes)

This section fixes what happens to a canonical field a Host cannot represent.

### 7.1 Rules

- **W1 — Write inputs are writable-only.** `CreateXInput` / `UpdateXInput` contain only writable
  canonical fields. Read-only canonical fields (`id`, `uid`, `host`, `createdAt`, `updatedAt`,
  `closedAt`, `mergedAt`, `closedBy`, `mergedBy`, `mergeCommitSha`, `commentsCount`, `url`,
  `lock`ed read-back, `raw`, `labels` as objects, `assignees` as `Actor` objects, `milestone` as
  `MilestoneRef`) are structurally absent. A client cannot send them.
- **W2 — Selectors in, objects out.** Write inputs take **selectors** (`ActorSelector`,
  `MilestoneSelector`, `LabelSelector`), never canonical objects. The adapter resolves them to
  host ids.
  - `ActorSelector` → GitHub `assignees: [login]` / `requested_reviewers: [login]`;
    GitLab `assignee_ids: [id]` / `reviewer_ids: [id]`. When only a `login` is given, the
    adapter resolves it to the host id with one extra lookup (`GET /users/{login}` on GitHub,
    `GET /users?username={login}` on GitLab) and caches it per Provider.
  - `MilestoneSelector` → GitHub `milestone: <number>`; GitLab `milestone_id: <id>`.
  - `LabelSelector` → GitHub `labels: [name]`; GitLab `labels: "a,b"` (comma-separated string).
- **W3 — Required field unsupported → error before the request.** If a field is required for the
  operation and the Host cannot represent it, the adapter throws
  `CapabilityUnsupportedError { capability, field, reason: 'unsupported' }` without sending
  anything. (Example: `CreateIssueInput.isInternal` on GitHub.)
- **W4 — Optional field unsupported → drop, and say so.** The field is omitted from the request
  body. The adapter logs one `warn` line naming the dropped field and the host. The client sees
  the result of the operation with that field at its default. Every such field is listed in the
  capability descriptor's `unrepresentableFields`, so the loss is discoverable **before** the
  call via `provider.capabilities()`.
- **W5 — "Degrade" is the only sanctioned loss.** If a capability's `whenUnsupported` is
  `degrade`, the adapter performs the weaker operation and the loss is exactly what the
  descriptor's `note` says. It never loses anything else.
- **W6 — Empty collections are explicit.** `labels: []` and `assignees: []` **clear** the
  collection; they never mean "leave unchanged". The adapter sends GitHub `labels: []` /
  `assignees: []`, and GitLab `labels: ''` / `assignee_ids: []`.
- **W7 — Empty text clears.** To clear a body, send `body: ''` (GitHub `body: ''`) or
  `description: ''` (GitLab). `null` means "clear the field" only where the write input says
  `| null` explicitly (e.g. `homepage: null`).
- **W8 — State transitions.** `close` → GitHub `state: 'closed'` (+ `state_reason` when the
  capability allows), GitLab `state_event: 'close'`. `reopen` → GitHub `state: 'open'`,
  GitLab `state_event: 'reopen'`. The canonical `state: 'merged'` is **read-only**: no write
  input accepts it.
- **W9 — Colors.** Canonical colors are hex **without** `#` (`02` §2.6). The adapter strips a
  leading `#` if present and uppercases the value before sending; GitLab accepts the value with
  or without `#`, GitHub requires it without.
- **W10 — `raw` is never accepted in a write input** and never sent to the host.
- **W11 — Unknown values are host errors.** A value the Host rejects (invalid branch, unknown
  label, forbidden milestone) is returned as the host's own error, translated by
  `05-transport.md` §8 into `ValidationError` / `NotFoundError` / `PermissionError`.
- **W12 — Write results come from the Host.** `create` maps the Host's creation response.
  `update` and `set*` **re-fetch** the resource (`GET`) after the write, so the returned
  canonical value reflects what the Host actually stored. The re-fetch costs one request and is
  mandatory: the write responses of the two hosts are inconsistent (GitLab's `PUT /issues/:iid`
  returns the object, GitHub's `PATCH /issues/:n` returns the object, but label mutations return
  arrays and merge returns a different payload).
- **W13 — Merge is a write like any other, but destructive.** `pullRequests.merge` requires
  `allowDestructive: true`; without it the adapter raises
  `CapabilityUnsupportedError { capability: 'pullRequests.merge', reason: 'disabled' }`.
- **W14 — No partial writes.** A write that fails leaves the Host untouched; the adapter never
  splits one canonical operation into several host calls except the two documented cases:
  label resolution on GitLab (`02` §5.6) and actor resolution on both hosts (W2). Both are
  read-only lookups and cannot mutate anything.
- **W15 — Pull-request labels and assignees go through the issue endpoints on GitHub.**
  `PATCH /repos/{o}/{r}/pulls/{n}` cannot set `labels`, `assignees` or `reviewers`. For a pull
  request the GitHub adapter therefore writes
  `PUT /repos/{o}/{r}/issues/{n}/labels` (atomic replace-all) and
  `POST /repos/{o}/{r}/issues/{n}/assignees` (add) / `DELETE …/assignees` (remove), diffing
  against the current state so that the result matches the canonical input exactly (W6).
  Reviewer requests use `POST /repos/{o}/{r}/pulls/{n}/requested_reviewers` on GitHub and
  `reviewer_ids` on the GitLab write. GitLab sets `labels` / `add_labels` / `remove_labels` and
  `assignee_ids` directly on `PUT /projects/:id/merge_requests/:iid`.
- **W16 — GitLab label writes are names, GitHub label writes are names too.** `LabelSelector`
  is a label **name** on both hosts (W2). On GitLab the adapter resolves the name to the
  project's numeric label id with the cached project-label list (`02` §5.6) before writing.

### 7.2 Canonical field → host body (write direction)

| Canonical input | GitHub body | GitLab body | Unsupported behaviour |
|---|---|---|---|
| `title` | `title` | `title` | — |
| `body` | `body` | `description` | — |
| `state: 'closed'` | `state: 'closed'` | `state_event: 'close'` | — |
| `stateReason` | `state_reason` | — | dropped (W4), GitLab only loss |
| `isDraft` | `draft` | `draft` | — |
| `sourceRef` / `targetRef` | `head` / `base` | `source_branch` / `target_branch` | — |
| `assignees` | `assignees: [login]` | `assignee_ids: [id]` | — |
| `reviewers` | `requested_reviewers: [login]` | `reviewer_ids: [id]` | GitHub teams → `raw` only |
| `labels` | `labels: [name]` | `labels: "a,b"` | — |
| `milestone` | `milestone: <number>` | `milestone_id: <id>` | — |
| `dueOn` | `due_on: "YYYY-MM-DD"` | `due_date: "YYYY-MM-DD"` | — |
| `isInternal` | — | `confidential: true` | **error** (W3) on GitHub |
| `color` | `color: "d73a4a"` | `color: "#d73a4a"` | — |
| `description` (label) | `description` | `description` | dropped on GitLab < 14.0 (W4) |
| `visibility` | `private: true` / `visibility` | `visibility` | `internal` → `private` on github.com (degrade) |
| `isTemplate` | `is_template: true` | — | dropped (W4), GitLab only loss |
| `commitMessage` (merge) | `commit_title` / `commit_message` | `merge_commit_message` | — |
| `method: 'squash'` | `merge_method: 'squash'` | `squash: true` | — |
| `method: 'rebase'` | `merge_method: 'rebase'` | — | **error** on GitLab |
| `deleteSourceBranch` | — (GitHub has no such flag) | `should_remove_source_branch: true` | dropped on GitHub (W4) |

---

## 8. Capability discovery — how a client uses it

### 8.1 Core

```ts
const provider = providerFor(resolveRemote(loadConfig(), { remote: 'gh-main' }, process.env));

provider.capabilities().features['pullRequests.mergeRebase'];
// { support: 'unsupported', whenUnsupported: 'error', note: 'GitLab has no rebase merge.' }
```

### 8.2 SDK

```ts
const bridge = createBridge({ remote: 'gh-main' });

// Static, host-level capabilities of the selected remote's host.
const caps = bridge.capabilities();
// { host: 'github', features: { … } }

// Capabilities of one repository on that host (runtime-resolved).
const repoCaps = await bridge.repositoryCapabilities('zhu181/git-remote-bridge');
// { host: 'github', repo: 'zhu181/git-remote-bridge', features: { issues: true, … }, unavailable: [] }
```

`packages/sdk` re-exports the core's `providerFor`, `Provider`, `ProviderCapabilities` and
`CapabilityUnsupportedError` verbatim.

### 8.3 CLI (proposed; #9 owns the final surface)

```
grb capabilities [--remote <name>] [--json]
grb capabilities --repo <owner/repo> [--json]     # includes repository-scoped features
```

Text output:

```
HOST      CAPABILITY                 SUPPORT   BEHAVIOUR
github    pullRequests.merge         supported
github    pullRequests.mergeRebase   supported
gitlab    pullRequests.mergeRebase   unsupported  error
```

`--json` emits the `ProviderCapabilities` object verbatim.

### 8.4 HTTP server (proposed)

```
GET /v1/capabilities?remote=<name>          -> 200 { host, features }
GET /v1/capabilities?remote=<name>&repo=owner/repo -> 200 { host, features, repository: {…} }
```

An unsupported operation surfaces as HTTP **501 Not Implemented** with the canonical error body
(§11 assumption A3).

### 8.5 The rule for clients

A client **must not** branch on `host`. It branches on `capabilities()`:

```ts
if (provider.capabilities().features['pullRequests.mergeRebase'].support !== 'unsupported') {
  await provider.pullRequests.merge(repo, n, { method: 'rebase' });
}
```

A client that does not check may simply call the operation: the adapter raises
`CapabilityUnsupportedError` before the request (§5.3, "error"). The capability table exists so
that the failure can be **avoided**, not so that it can be **survived**.

---

## 9. `CapabilityUnsupportedError`

```ts
export class CapabilityUnsupportedError extends Error {
  readonly name = 'CapabilityUnsupportedError';
  /** The capability that is missing. */
  readonly capability: CapabilityId;
  /** The host that lacks it. */
  readonly host: HostId;
  /** Why it is missing. */
  readonly reason: 'unsupported' | 'disabled' | 'field';
  /** The canonical field at fault, when reason === 'field'. */
  readonly field?: string;
  /** Where the limitation applies: 'host' (always) or 'repository' (runtime, §5.2). */
  readonly scope: 'host' | 'repository';
  /** The descriptor's note, repeated for a human reader. */
  readonly note?: string;
}
```

Construction rules:

- `reason: 'unsupported'` — the Host does not have the capability, and the behaviour is `error`.
- `reason: 'disabled'` — the capability exists but the operation is destructive and
  `allowDestructive` is false.
- `reason: 'field'` — a required canonical field cannot be represented on this Host (W3).
- `scope: 'repository'` — the capability exists on the Host but is switched off for this
  repository (§5.2).

The error is raised **before** any HTTP request in every case, so the caller can retry on another
Host or with a different input without having caused a side effect.

---

## 10. Worked examples

### 10.1 A GitHub-only field requested on GitLab

```ts
await provider.issues.close('acme/webapp', 42, 'not_planned');
```

`gitlab` → `issues.closeReason` is `unsupported` / `degrade`. The adapter sends
`state_event: 'close'` only, logs
`warn: dropped field stateReason (unsupported on gitlab)`, and returns the re-fetched issue with
`stateReason === undefined` (`02` §2.9). The caller can predict this before the call:

```ts
provider.capabilities().features['issues.closeReason'];
// { support: 'unsupported', whenUnsupported: 'degrade',
//   unrepresentableFields: ['Issue.stateReason'],
//   note: 'GitLab has no close reason; the reason is dropped.' }
```

### 10.2 A GitLab-only field requested on GitHub

```ts
await provider.issues.create('zhu181/git-remote-bridge', {
  title: 'Crash on startup',
  isInternal: true,      // confidential issue
});
```

`github` → `issues.internal` is `unsupported` / `error`, and `isInternal` is required by the
caller. The adapter throws
`CapabilityUnsupportedError { capability: 'issues.internal', reason: 'field', field: 'isInternal' }`
**without sending a request**. The issue is not created.

### 10.3 Merge with rebase

```ts
await provider.pullRequests.merge('acme/webapp', 7, { method: 'rebase' });
```

`gitlab` → `pullRequests.mergeRebase` is `unsupported` / `error` → `CapabilityUnsupportedError`
before the request. The caller retries with `{ method: 'squash' }` (supported on both hosts).

### 10.4 A repository with issues disabled

```ts
const caps = await provider.repositoryCapabilities('acme/legacy');
// { host: 'gitlab', repo: 'acme/legacy',
//   features: { issues: false, pullRequests: true, labels: true, milestones: true,
//               discussions: true, wiki: false },
//   unavailable: [ { feature: 'issues', reason: 'project has issues disabled' } ] }

await provider.issues.list('acme/legacy');
// CapabilityUnsupportedError { capability: 'issues.list', scope: 'repository' }
```

No HTTP request is sent.

---

## 11. Assumptions

1. **A1 — A Provider is bound to one remote; operations do not take a remote parameter.** This
   is a deliberate narrowing of ADR candidate D's wording ("every operation takes a Remote plus a
   resource reference within it"). The binding is required by `05-transport.md` §6.1, which fixes
   `Provider.rateLimit()` as a **host-scoped, parameterless** method — a Provider that spanned
   remotes could not report a single rate-limit state. The Remote remains visible as
   `provider.remote` and `provider.host`.
2. **A2 — `RepoRef` (canonical, embedded) vs `ResolvedRepoRef` (resolved addressing).** Resolved
   while assembling `docs/spec/v1.md` (issue #12): `02-canonical-model.md` §2.4 keeps `RepoRef`
   for the **embedded** canonical reference (`host`, `id`, `uid`, `fullName`, `url`) that appears
   inside `PullRequest`, `Issue` and `Comment`; `03-remote-addressing.md` §4.3 names the
   **resolved addressing** triple (`host`, `owner`, `name`, `account`) `ResolvedRepoRef`. This
   section needs only the addressing form, and it takes it as a **plain string** in the grammar of
   `03` §4 (`repo: string`), so it depends on neither name.
3. **A3 — The error mapping for `CapabilityUnsupportedError` is fixed by `09-errors.md`.** CLI
   exit code **78**, HTTP status **501 Not Implemented** (with the canonical error body). The
   class name is `CapabilityUnsupportedError` with the code `unsupported_capability` — the same
   class `09-errors.md` §3.6 defines — and the exit-code and status mappings are `09-errors.md`
   §7.2 and §8.2.
4. **A4 — `issues.closeReason` degrades rather than erroring.** Closing is still possible on
   GitLab; only the reason is lost. A caller that needs the reason must ask for it explicitly
   (`provider.capabilities()`), or the CLI can expose `--reason` with a warning when the host
   cannot store it.
5. **A5 — `comments.replies` degrades on GitLab** rather than erroring: the note is created as a
   top-level comment with the body unchanged. GitLab has no reply linkage in its REST notes
   model.
6. **A6 — `repos.delete` degrades on GitLab** to "archive, then delete". GitLab project deletion
   is destructive and permission-restricted; the archive-first step makes the operation
   recoverable when the delete is refused.
7. **A7 — `hostSideSearch` degrades on GitLab** to a client-side title/body filter over one
   fetched page, so the result may be smaller than the requested page size. The GitLab global
   search API (`GET /search?scope=issues`) is **not** used in v1.
8. **A8 — `update` and `set*` re-fetch the resource after the write** (W12). This costs one
   extra request per write and is accepted in exchange for a canonical result that reflects the
   Host's stored state.
9. **A9 — `pullRequests.merge` counts as a destructive operation** and therefore requires
   `allowDestructive: true` (W13). The CLI and HTTP server do not set it implicitly; the CLI
   passes `--yes` for it.
10. **A10 — Repository-scoped capabilities are cached per repository for the lifetime of the
    Provider.** A repository whose settings change mid-session is re-resolved only after the
    Provider is recreated.
11. **A11 — The CLI noun is `pull-request` and the Provider member is `pullRequests`.** The
    canonical name is "Pull Request" (`01` §1.3 and ADR candidate A); `merge_requests` may appear
    only as a GitLab host path. `03-remote-addressing.md` §9.2 already shows
    `gl.pullRequests.list(...)`, so this section and `03` agree.
12. **A12 — `CapabilityId` is a closed union.** A new host-specific capability is added to the
    union and given a descriptor for every Host; there is no `Record<string, ...>` escape.
13. **A13 — `repos.delete`, `labels.delete` and `comments.delete` are the only destructive
    operations besides merge.** `issues.transfer` and `pullRequests.close` are not destructive
    (both are reversible on the Host) and are not gated.

---

## 12. Open items for other tickets

- **#10 (errors)** owns the error classes and the exit-code / HTTP-status table; this section
  renders them (see §11 assumption A3).
- **#9 (CLI)** owns the exact `grb capabilities` command surface; §8.3 is a proposal.
- **#7 / transport** — the Provider consumes `HttpTransport` and `RateLimitState` from `05`; it
  adds no transport behaviour.
- **#5 (remote addressing)** — `providerFor(remote: ResolvedRemote, …)` consumes the resolved
  remote of `03` §8.3 unchanged.
- **#6 follow-ups not in v1** — review comments as canonical resources, milestones as
  first-class resources, repository transfer across namespaces, per-issue types.

---

## 13. Acceptance checklist

- [x] The Provider interface covers the full v1 resource set: repositories (7 operations),
      pull requests (13), issues (12), comments (5), labels (5).
- [x] Every operation has an exact signature, a canonical input type, and its host endpoints.
- [x] `capabilities()` is defined as a static, parameterless, I/O-free descriptor per Host, with
      `supported | partial | unsupported` and an explicit `error | degrade | feature-detect`
      behaviour for each.
- [x] The capability matrix (§6) has **no cell that says only "N/A"**: every row names the
      client behaviour — `error`, `degrade`, or `feature-detect` — and the degradations name the
      exact loss.
- [x] The canonical → host direction is fixed: write inputs are writable-only and selector-typed
      (§7.1), required-unsupported → error, optional-unsupported → drop with a warning and a
      discoverable `unrepresentableFields` entry, and a field-by-field body table (§7.2).
