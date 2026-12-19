/**
 * The Provider interface — spec chapter 04 §4.
 *
 * There is exactly **one** Provider interface (chapter 04 §1, invariant I1). Every method
 * carries the **operation id** of chapter 09 §6.1 in its doc comment; those ids are the stable
 * names used in `error.operation` and they are spelled exactly like the capability ids when
 * they name the same thing.
 *
 * A Provider is bound to one remote (invariant I2): the operations take no remote parameter,
 * the remote is a property of the Provider.
 */

import type {
  Comment,
  HostId,
  Issue,
  Label,
  Page,
  PullRequest,
  Repo,
  RepoReadme,
  StateReason,
} from '../model/index.js';
import type { RateLimitState } from '../errors/index.js';
import type { ResolvedRemote } from '../config/index.js';
import type { HttpTransport } from '../transport/index.js';
import type { ProviderCapabilities, RepositoryCapabilities } from './capabilities.js';
import type {
  ActorSelector,
  CommentListOptions,
  CreateCommentInput,
  CreateIssueInput,
  CreateLabelInput,
  CreatePullRequestInput,
  CreateRepoInput,
  IssueListOptions,
  ItemRef,
  LabelListOptions,
  LabelSelector,
  MergePullRequestInput,
  MilestoneSelector,
  ProviderOptions,
  PullRequestListOptions,
  ReadmeOptions,
  RepoListOptions,
  UpdateCommentInput,
  UpdateIssueInput,
  UpdateLabelInput,
  UpdatePullRequestInput,
  UpdateRepoInput,
} from './types.js';

/**
 * The Provider — spec chapter 04 §4.
 */
export interface Provider {
  /** The Host this Provider speaks to. */
  readonly host: HostId;
  /** The name of the remote this Provider is bound to. */
  readonly remote: string;

  /**
   * The full capability descriptor for this Host. Local, synchronous, no I/O.
   *
   * Operation id: `provider.capabilities`.
   */
  capabilities(): ProviderCapabilities;

  /**
   * Repository-scoped runtime features (GitLab `issues_enabled`, …).
   * Resolves with one GET on the repository; cached per repository by the adapter.
   *
   * Operation id: `provider.repositoryCapabilities`.
   */
  repositoryCapabilities(repo: string): Promise<RepositoryCapabilities>;

  /**
   * Last observed rate-limit state for this Host (chapter 05 §6.1).
   *
   * Operation id: `provider.rateLimit`.
   */
  rateLimit(): RateLimitState;

  readonly repos: RepoProvider;
  readonly pullRequests: PullRequestProvider;
  readonly issues: IssueProvider;
  readonly comments: CommentProvider;
  readonly labels: LabelProvider;
}

/**
 * The repository operations — spec chapter 04 §4.1.
 */
export interface RepoProvider {
  /**
   * GET /repos/{owner}/{repo} · GET /projects/{id}
   *
   * Operation id: `repos.get`.
   */
  get(repo: string): Promise<Repo>;

  /**
   * GET /user/repos, /orgs/{org}/repos, /users/{user}/repos · GET /projects?membership=true
   *
   * Operation id: `repos.list`.
   */
  list(options?: RepoListOptions): Promise<Page<Repo>>;

  /**
   * POST /orgs/{org}/repos · POST /projects
   *
   * Operation id: `repos.create`.
   */
  create(input: CreateRepoInput): Promise<Repo>;

  /**
   * PATCH /repos/{owner}/{repo} · PUT /projects/{id}
   *
   * Operation id: `repos.update`.
   */
  update(repo: string, input: UpdateRepoInput): Promise<Repo>;

  /**
   * PATCH /repos/{owner}/{repo} {archived:true} · POST /projects/{id}/archive
   *
   * Operation id: `repos.archive`.
   */
  archive(repo: string): Promise<Repo>;

  /**
   * PATCH /repos/{owner}/{repo} {archived:false} · POST /projects/{id}/unarchive
   *
   * Operation id: `repos.unarchive`.
   */
  unarchive(repo: string): Promise<Repo>;

  /**
   * DELETE /repos/{owner}/{repo} · DELETE /projects/{id}. Destructive: needs allowDestructive.
   *
   * Operation id: `repos.delete`.
   */
  delete(repo: string): Promise<void>;

  /**
   * GET /repos/{owner}/{repo}/readme · unsupported on GitLab.
   *
   * `options.ref` reads the README from a branch or tag instead of the default branch.
   *
   * Operation id: `repos.readme`.
   */
  readme(repo: string, options?: ReadmeOptions): Promise<RepoReadme>;
}

/**
 * The pull request operations — spec chapter 04 §4.2.
 */
export interface PullRequestProvider {
  /**
   * GET /repos/{owner}/{repo}/pulls/{number} · GET /projects/{id}/merge_requests/{iid}
   *
   * Operation id: `pullRequests.get`.
   */
  get(repo: string, number: number): Promise<PullRequest>;

  /**
   * GET /repos/{owner}/{repo}/pulls · GET /projects/{id}/merge_requests
   *
   * Operation id: `pullRequests.list`.
   */
  list(repo: string, options?: PullRequestListOptions): Promise<Page<PullRequest>>;

  /**
   * POST /repos/{owner}/{repo}/pulls · POST /projects/{id}/merge_requests
   *
   * Operation id: `pullRequests.create`.
   */
  create(repo: string, input: CreatePullRequestInput): Promise<PullRequest>;

  /**
   * PATCH /repos/{owner}/{repo}/pulls/{number} · PUT /projects/{id}/merge_requests/{iid}
   *
   * Operation id: `pullRequests.update`.
   */
  update(repo: string, number: number, input: UpdatePullRequestInput): Promise<PullRequest>;

  /**
   * PUT /repos/{owner}/{repo}/pulls/{number}/merge · PUT /projects/{id}/merge_requests/{iid}/merge
   *
   * Operation id: `pullRequests.merge`.
   */
  merge(repo: string, number: number, input?: MergePullRequestInput): Promise<PullRequest>;

  /**
   * PATCH ... {state:'closed'} · PUT ... {state_event:'close'}
   *
   * Operation id: `pullRequests.close`.
   */
  close(repo: string, number: number): Promise<PullRequest>;

  /**
   * PATCH ... {state:'open'} · PUT ... {state_event:'reopen'}
   *
   * Operation id: `pullRequests.reopen`.
   */
  reopen(repo: string, number: number): Promise<PullRequest>;

  /**
   * POST /repos/{owner}/{repo}/pulls/{number}/requested_reviewers ·
   * PUT /projects/{id}/merge_requests/{iid} {reviewer_ids}
   *
   * Operation id: `pullRequests.requestReviewers`.
   */
  requestReviewers(repo: string, number: number, reviewers: ActorSelector[]): Promise<PullRequest>;

  /**
   * Set the labels of the pull request.
   *
   * Operation id: `pullRequests.setLabels`.
   */
  setLabels(repo: string, number: number, labels: LabelSelector[]): Promise<PullRequest>;

  /**
   * Set the assignees of the pull request. An empty array clears them.
   *
   * Operation id: `pullRequests.setAssignees`.
   */
  setAssignees(repo: string, number: number, assignees: ActorSelector[]): Promise<PullRequest>;

  /**
   * Set the milestone of the pull request. `null` clears it.
   *
   * Operation id: `pullRequests.setMilestone`.
   */
  setMilestone(
    repo: string,
    number: number,
    milestone: MilestoneSelector | null,
  ): Promise<PullRequest>;
}

/**
 * The issue operations — spec chapter 04 §4.3.
 */
export interface IssueProvider {
  /**
   * GET /repos/{owner}/{repo}/issues/{number} · GET /projects/{id}/issues/{iid}
   *
   * Operation id: `issues.get`.
   */
  get(repo: string, number: number | string): Promise<Issue>;

  /**
   * GET /repos/{owner}/{repo}/issues (PRs filtered out) · GET /projects/{id}/issues?scope=all
   *
   * Operation id: `issues.list`.
   */
  list(repo: string, options?: IssueListOptions): Promise<Page<Issue>>;

  /**
   * POST /repos/{owner}/{repo}/issues · POST /projects/{id}/issues
   *
   * Operation id: `issues.create`.
   */
  create(repo: string, input: CreateIssueInput): Promise<Issue>;

  /**
   * PATCH /repos/{owner}/{repo}/issues/{number} · PUT /projects/{id}/issues/{iid}
   *
   * Operation id: `issues.update`.
   */
  update(repo: string, number: number | string, input: UpdateIssueInput): Promise<Issue>;

  /**
   * PATCH ... {state:'closed', state_reason} · PUT ... {state_event:'close'}
   *
   * Operation id: `issues.close`.
   */
  close(repo: string, number: number | string, reason?: StateReason): Promise<Issue>;

  /**
   * PATCH ... {state:'open'} · PUT ... {state_event:'reopen'}
   *
   * Operation id: `issues.reopen`.
   */
  reopen(repo: string, number: number | string): Promise<Issue>;

  /**
   * PUT /repos/{owner}/{repo}/issues/{number}/lock (lock_reason) · DELETE to unlock — GitHub only.
   *
   * Operation id: `issues.lock`.
   */
  lock(repo: string, number: number | string, locked: boolean): Promise<Issue>;

  /**
   * POST /repos/{owner}/{repo}/issues/{number}/transfer — GitHub only.
   *
   * Operation id: `issues.transfer`.
   */
  transfer(repo: string, number: number | string, toRepo: string): Promise<Issue>;

  /**
   * Set the labels of the issue.
   *
   * Operation id: `issues.setLabels`.
   */
  setLabels(repo: string, number: number | string, labels: LabelSelector[]): Promise<Issue>;

  /**
   * Set the assignees of the issue. An empty array clears them.
   *
   * Operation id: `issues.setAssignees`.
   */
  setAssignees(repo: string, number: number | string, assignees: ActorSelector[]): Promise<Issue>;

  /**
   * Set the milestone of the issue. `null` clears it.
   *
   * Operation id: `issues.setMilestone`.
   */
  setMilestone(
    repo: string,
    number: number | string,
    milestone: MilestoneSelector | null,
  ): Promise<Issue>;
}

/**
 * The comment operations — spec chapter 04 §4.4.
 *
 * The canonical `Comment` covers discussion comments only; diff-anchored review comments are
 * not exposed by the Provider (capability `comments.review`).
 */
export interface CommentProvider {
  /**
   * GET /repos/{owner}/{repo}/issues/{number}/comments ·
   * GET /projects/{id}/issues|merge_requests/{iid}/notes
   *
   * Operation id: `comments.list`.
   */
  list(repo: string, parent: ItemRef, options?: CommentListOptions): Promise<Page<Comment>>;

  /**
   * GET /repos/{owner}/{repo}/issues/comments/{id} ·
   * GET /projects/{id}/issues|merge_requests/{iid}/notes/{id}
   *
   * Operation id: `comments.get`.
   */
  get(repo: string, commentId: string): Promise<Comment>;

  /**
   * POST /repos/{owner}/{repo}/issues/{number}/comments ·
   * POST /projects/{id}/issues|merge_requests/{iid}/notes
   *
   * Operation id: `comments.create`.
   */
  create(repo: string, parent: ItemRef, input: CreateCommentInput): Promise<Comment>;

  /**
   * PATCH /repos/{owner}/{repo}/issues/comments/{id} ·
   * PUT /projects/{id}/issues|merge_requests/{iid}/notes/{id}
   *
   * Operation id: `comments.update`.
   */
  update(repo: string, commentId: string, input: UpdateCommentInput): Promise<Comment>;

  /**
   * DELETE /repos/{owner}/{repo}/issues/comments/{id} ·
   * DELETE /projects/{id}/issues|merge_requests/{iid}/notes/{id}. Destructive.
   *
   * Operation id: `comments.delete`.
   */
  delete(repo: string, commentId: string): Promise<void>;
}

/**
 * The label operations — spec chapter 04 §4.5.
 */
export interface LabelProvider {
  /**
   * GET /repos/{owner}/{repo}/labels · GET /projects/{id}/labels
   *
   * Operation id: `labels.list`.
   */
  list(repo: string, options?: LabelListOptions): Promise<Page<Label>>;

  /**
   * GET /repos/{owner}/{repo}/labels/{name} · GET /projects/{id}/labels/{id}
   * (GitLab addresses a label by numeric id).
   *
   * Operation id: `labels.get`.
   */
  get(repo: string, label: LabelSelector): Promise<Label>;

  /**
   * POST /repos/{owner}/{repo}/labels · POST /projects/{id}/labels
   *
   * Operation id: `labels.create`.
   */
  create(repo: string, input: CreateLabelInput): Promise<Label>;

  /**
   * PATCH /repos/{owner}/{repo}/labels/{name} · PUT /projects/{id}/labels/{id}
   *
   * Operation id: `labels.update`.
   */
  update(repo: string, label: LabelSelector, input: UpdateLabelInput): Promise<Label>;

  /**
   * DELETE /repos/{owner}/{repo}/labels/{name} · DELETE /projects/{id}/labels/{id}. Destructive.
   *
   * Operation id: `labels.delete`.
   */
  delete(repo: string, label: LabelSelector): Promise<void>;
}

/**
 * The factory of a host adapter — spec chapter 04 §4.6.
 */
export interface AdapterFactory {
  host: HostId;
  /** The static capability descriptor of this Host. */
  capabilities(): ProviderCapabilities;
  create(remote: ResolvedRemote, transport: HttpTransport, options: ProviderOptions): Provider;
}

/**
 * The operation ids of chapter 09 §6.1, in the order of the Provider surface.
 *
 * The list is the runtime counterpart of the doc comments above; the unit test asserts that the
 * two agree, so an operation can never lose its id.
 */
export const OPERATION_IDS = [
  'provider.capabilities',
  'provider.repositoryCapabilities',
  'provider.rateLimit',
  'repos.get',
  'repos.list',
  'repos.create',
  'repos.update',
  'repos.archive',
  'repos.unarchive',
  'repos.delete',
  'repos.readme',
  'pullRequests.get',
  'pullRequests.list',
  'pullRequests.create',
  'pullRequests.update',
  'pullRequests.merge',
  'pullRequests.close',
  'pullRequests.reopen',
  'pullRequests.requestReviewers',
  'pullRequests.setLabels',
  'pullRequests.setAssignees',
  'pullRequests.setMilestone',
  'issues.get',
  'issues.list',
  'issues.create',
  'issues.update',
  'issues.close',
  'issues.reopen',
  'issues.lock',
  'issues.transfer',
  'issues.setLabels',
  'issues.setAssignees',
  'issues.setMilestone',
  'comments.list',
  'comments.get',
  'comments.create',
  'comments.update',
  'comments.delete',
  'labels.list',
  'labels.get',
  'labels.create',
  'labels.update',
  'labels.delete',
] as const;
