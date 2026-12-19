/**
 * The Gitea/Forgejo adapter — host-expansion spec chapter 3.2.1 and chapter 6.1.
 *
 * One implementation serves both `HostId`s: the two products share the Gitea v1 API shape and
 * differ only in the documented quirks collected in {@link QUIRKS}. The host is always an
 * explicit input of the constructor — nothing here auto-detects the deployment, and importing
 * this module never registers anything in the global adapter table.
 *
 * Auth placement, retries, rate limits and redirects are owned by the profile-driven
 * transport; this adapter adds no auth header of its own. Every write is JSON-bodied, and all
 * 2xx statuses are accepted (Gitea answers `PATCH` with 201).
 */

import { resolveRepoRef, type ResolvedRemote } from '../../config/index.js';
import {
  CapabilityUnsupportedError,
  NotFoundError,
  RepoRefInvalidError,
  ValidationError,
  fromTransportError,
  normalizeHostError,
  type BridgeError,
  type TransportErrorLike,
} from '../../errors/index.js';
import type {
  Comment,
  Issue,
  Label,
  Page,
  PullRequest,
  Repo,
  RepoReadme,
  StateReason,
} from '../../model/index.js';
import {
  capabilitiesFor,
  type CapabilityId,
  type ProviderCapabilities,
  type RepositoryCapabilities,
} from '../../provider/capabilities.js';
import type {
  AdapterFactory,
  CommentProvider,
  IssueProvider,
  LabelProvider,
  Provider,
  PullRequestProvider,
  RepoProvider,
} from '../../provider/provider.js';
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
  ListOrder,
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
} from '../../provider/types.js';
import {
  detectNextPage,
  encodePageCursor,
  resolveNumericPageRequest,
  sliceLocalPage,
} from '../../provider/pagination.js';
import { normalizeIssueNumber, type IssueNumber } from '../../provider/selectors.js';
import {
  createRepositoryCapabilitiesCache,
  resolveRepositoryCapabilities,
} from '../../provider/repository-features.js';
import type {
  HttpRequest,
  HttpResponse,
  HttpTransport,
  QueryValue,
} from '../../transport/index.js';
import {
  giteaCommentParentHint,
  mapComment,
  type GiteaCommentContext,
  type GiteaCommentDto,
} from '../../mapping/gitea/map-comment.js';
import { mapIssue, type GiteaIssueDto } from '../../mapping/gitea/map-issue.js';
import {
  mapLabel,
  normalizeGiteaColor,
  type GiteaLabelDto,
} from '../../mapping/gitea/map-label.js';
import {
  mapPullRequest,
  stripDraftPrefix,
  withDraftPrefix,
  type GiteaPullRequestDto,
} from '../../mapping/gitea/map-pull-request.js';
import {
  giteaWebUrl,
  mapRepository,
  type GiteaHost,
  type GiteaMappingOptions,
  type GiteaMilestoneDto,
  type GiteaRepoContext,
  type GiteaRepositoryDto,
} from '../../mapping/gitea/map-repository.js';

/** The `RawEnvelope.source` of a Gitea payload. */
export const GITEA_RAW_SOURCE = 'gitea.rest' as const;

/** The `RawEnvelope.source` of a Forgejo payload. */
export const FORGEJO_RAW_SOURCE = 'forgejo.rest' as const;

const REPOSITORY_FEATURES_OPERATION = 'provider.repositoryCapabilities';

/**
 * The product divergences of chapter 6.1, keyed by host.
 *
 * Every branch that differs between Gitea and Forgejo is a field here so the adapter code
 * itself stays host-agnostic and the differences stay auditable in one place.
 */
interface GiteaQuirks {
  /** Product name used in messages and notes. */
  readonly name: string;
  /** Title prefix that marks a draft pull request on this product. */
  readonly draftPrefix: string;
  /** Whether reviewers are sent in the create body (Gitea) or by a follow-up call (Forgejo). */
  readonly createReviewersInline: boolean;
  /** Query parameter that filters the pull-request list by target branch. */
  readonly pullBaseParam: 'base_branch' | 'base';
  /** Whether the pull-request list accepts a `head` filter (Forgejo). */
  readonly pullHeadParam: boolean;
  /** Whether `/user/repos` accepts `order_by` (Forgejo). */
  readonly userReposOrderBy: boolean;
  /** Whether `/issues` accepts `sort` (Forgejo; Gitea is fixed created-descending). */
  readonly issueSort: boolean;
  /** Body key of `PUT /issues/{index}/lock`. */
  readonly lockBodyKey: 'lock_reason' | 'reason';
}

const QUIRKS: Readonly<Record<GiteaHost, GiteaQuirks>> = {
  gitea: {
    name: 'Gitea',
    draftPrefix: 'WIP:',
    createReviewersInline: true,
    pullBaseParam: 'base_branch',
    pullHeadParam: false,
    userReposOrderBy: false,
    issueSort: false,
    lockBodyKey: 'lock_reason',
  },
  forgejo: {
    name: 'Forgejo',
    draftPrefix: '[WIP]',
    createReviewersInline: false,
    pullBaseParam: 'base',
    pullHeadParam: true,
    userReposOrderBy: true,
    issueSort: true,
    lockBodyKey: 'reason',
  },
};

/** `/repos/search` sort keys — chapter 6.1 (`q`, `sort`, `order`). */
const SEARCH_SORT: Readonly<Partial<Record<ListOrder['field'], string>>> = {
  created: 'created',
  updated: 'updated',
  title: 'alpha',
};

/** `/user/repos` `order_by` keys of Forgejo — chapter 6.1. */
const USER_REPOS_ORDER_BY: Readonly<
  Partial<Record<ListOrder['field'], { asc: string; desc: string }>>
> = {
  created: { asc: 'oldest', desc: 'newest' },
  updated: { asc: 'leastupdate', desc: 'recentupdate' },
  title: { asc: 'alphabetically', desc: 'reversealphabetically' },
};

/** `/pulls` and `/issues` `sort` keys of both products. */
const ITEM_SORT: Readonly<Partial<Record<ListOrder['field'], { asc: string; desc: string }>>> = {
  created: { asc: 'oldest', desc: 'newest' },
  updated: { asc: 'leastupdate', desc: 'recentupdate' },
  number: { asc: 'oldest', desc: 'newest' },
};

function isTransportFailure(err: unknown): err is TransportErrorLike {
  return (
    typeof err === 'object' && err !== null && typeof (err as { kind?: unknown }).kind === 'string'
  );
}

function retryAfterMs(response: HttpResponse): number | undefined {
  const header = response.headers['retry-after'];
  if (header === undefined) return undefined;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.round(seconds * 1000);
}

function parseJson<T>(response: HttpResponse, operation: string): T {
  if (response.body.length === 0) {
    throw new ValidationError(`the ${operation} response of ${response.status} has no body`);
  }
  return response.json<T>();
}

function defaultDirection(field: ListOrder['field']): 'asc' | 'desc' {
  return field === 'number' || field === 'title' ? 'asc' : 'desc';
}

function labelName(label: LabelSelector): string {
  return label.replace(/^#/, '');
}

function isSafeSegment(value: string): boolean {
  return value.length > 0 && value !== '.' && value !== '..' && !/[/?#\s]/.test(value);
}

/**
 * Translate a canonical due date into the RFC3339 form the host stores.
 *
 * The canonical model carries a calendar date (`YYYY-MM-DD`); the host expects a timestamp and
 * keeps the end of that day, which is the documented conversion of chapter 6.1.
 */
function dueDateTimestamp(dueOn: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) {
    throw new ValidationError(`invalid due date "${dueOn}"`, {
      details: { fields: { dueOn: 'must be a YYYY-MM-DD calendar date' } },
    });
  }
  return `${dueOn}T23:59:59Z`;
}

/** A `/repos/search` payload — chapter 6.1. */
interface GiteaSearchResultDto {
  ok?: boolean | null;
  data?: GiteaRepositoryDto[] | null;
  [key: string]: unknown;
}

/** The Gitea/Forgejo adapter — one `Provider` bound to one remote and one host id. */
export class GiteaAdapter implements Provider {
  readonly host: GiteaHost;
  readonly remote: string;
  readonly repos: RepoProvider;
  readonly pullRequests: PullRequestProvider;
  readonly issues: IssueProvider;
  readonly comments: CommentProvider;
  readonly labels: LabelProvider;

  private readonly resolved: ResolvedRemote;
  private readonly transport: HttpTransport;
  private readonly options: ProviderOptions;
  private readonly quirks: GiteaQuirks;
  private readonly repositoryCache = new Map<string, GiteaRepositoryDto>();
  private readonly capabilitiesCache = createRepositoryCapabilitiesCache();
  /** Repository → label name → numeric id, invalidated by every label mutation. */
  private readonly labelCache = new Map<string, Map<string, number>>();
  /** Comment id → parent kind/number, learned from list/create calls. */
  private readonly commentParents = new Map<
    string,
    { kind: 'issue' | 'pull_request'; number: number }
  >();

  constructor(init: {
    host: GiteaHost;
    remote: ResolvedRemote;
    transport: HttpTransport;
    options?: ProviderOptions;
  }) {
    this.host = init.host;
    this.quirks = QUIRKS[init.host];
    this.resolved = init.remote;
    this.remote = init.remote.name;
    this.transport = init.transport;
    this.options = init.options ?? {};

    this.repos = {
      get: (repo) => this.getRepository(repo),
      list: (options) => this.listRepositories(options),
      create: (input) => this.createRepository(input),
      update: (repo, input) => this.updateRepository(repo, input),
      archive: (repo) => this.setRepositoryArchived(repo, true),
      unarchive: (repo) => this.setRepositoryArchived(repo, false),
      delete: (repo) => this.deleteRepository(repo),
      readme: (repo, options) => this.getReadme(repo, options),
    };

    this.pullRequests = {
      get: (repo, number) => this.getPullRequest(repo, number),
      list: (repo, options) => this.listPullRequests(repo, options),
      create: (repo, input) => this.createPullRequest(repo, input),
      update: (repo, number, input) => this.updatePullRequest(repo, number, input),
      merge: (repo, number, input) => this.mergePullRequest(repo, number, input),
      close: (repo, number) => this.transitionPullRequest(repo, number, 'closed'),
      reopen: (repo, number) => this.transitionPullRequest(repo, number, 'open'),
      requestReviewers: (repo, number, reviewers) => this.requestReviewers(repo, number, reviewers),
      setLabels: (repo, number, labels) => this.setPullRequestLabels(repo, number, labels),
      setAssignees: (repo, number, assignees) =>
        this.setPullRequestAssignees(repo, number, assignees),
      setMilestone: (repo, number, milestone) =>
        this.setPullRequestMilestone(repo, number, milestone),
    };

    this.issues = {
      get: (repo, number) => this.getIssue(repo, number),
      list: (repo, options) => this.listIssues(repo, options),
      create: (repo, input) => this.createIssue(repo, input),
      update: (repo, number, input) => this.updateIssue(repo, number, input),
      close: (repo, number, reason) => this.closeIssue(repo, number, reason),
      reopen: (repo, number) => this.transitionIssue(repo, number, 'open', 'issues.reopen'),
      lock: (repo, number, locked) => this.lockIssue(repo, number, locked),
      // Chapter 4.2 `issues.transfer` U: no transfer endpoint exists on either product.
      transfer: () => Promise.reject(this.rejectUnsupported('issues.transfer', 'issues.transfer')),
      setLabels: (repo, number, labels) => this.setIssueLabels(repo, number, labels),
      setAssignees: (repo, number, assignees) => this.setIssueAssignees(repo, number, assignees),
      setMilestone: (repo, number, milestone) => this.setIssueMilestone(repo, number, milestone),
    };

    this.comments = {
      list: (repo, parent, options) => this.listComments(repo, parent, options),
      get: (repo, commentId) => this.getComment(repo, commentId),
      create: (repo, parent, input) => this.createComment(repo, parent, input),
      update: (repo, commentId, input) => this.updateComment(repo, commentId, input),
      delete: (repo, commentId) => this.deleteComment(repo, commentId),
    };

    this.labels = {
      list: (repo, options) => this.listLabels(repo, options),
      get: (repo, label) => this.getLabel(repo, label),
      create: (repo, input) => this.createLabel(repo, input),
      update: (repo, label, input) => this.updateLabel(repo, label, input),
      delete: (repo, label) => this.deleteLabel(repo, label),
    };
  }

  capabilities(): ProviderCapabilities {
    return capabilitiesFor(this.host);
  }

  async repositoryCapabilities(repo: string): Promise<RepositoryCapabilities> {
    const ref = this.ref(repo);
    const uid = `${ref.owner}/${ref.name}`;
    return this.capabilitiesCache.get(uid, async () => {
      const dto = await this.repositoryDto(ref);
      return resolveRepositoryCapabilities(this.host, uid, dto);
    });
  }

  rateLimit() {
    return this.transport.rateLimit();
  }

  /* ------------------------------------------------------------------ */
  /* transport and shared helpers                                        */
  /* ------------------------------------------------------------------ */

  private get includeRaw(): boolean {
    return this.options.includeRaw === true;
  }

  private mapOptions(): GiteaMappingOptions {
    return this.includeRaw
      ? { host: this.host, includeRaw: true, fetchedAt: new Date().toISOString() }
      : { host: this.host, fetchedAt: new Date().toISOString() };
  }

  private rejectUnsupported(
    capability: CapabilityId,
    operation: string,
  ): CapabilityUnsupportedError {
    const descriptor = capabilitiesFor(this.host).features[capability];
    return new CapabilityUnsupportedError(`${this.quirks.name} does not support ${capability}`, {
      host: this.host,
      capability,
      reason: 'unsupported',
      scope: 'host',
      remote: this.remote,
      operation,
      ...(descriptor.note === undefined ? {} : { note: descriptor.note }),
    });
  }

  private rejectField(
    capability: CapabilityId,
    field: string,
    operation: string,
    note: string,
  ): CapabilityUnsupportedError {
    return new CapabilityUnsupportedError(`${field} is not supported on ${this.host}`, {
      host: this.host,
      capability,
      reason: 'field',
      scope: 'host',
      remote: this.remote,
      operation,
      field,
      note,
    });
  }

  private warnDropped(_operation: string, _field: string): string {
    // ProviderOptions carries no logger; the capability descriptor documents the loss.
    return `${_operation}: ${_field}`;
  }

  private requireDestructive(
    capability: 'repos.delete' | 'pullRequests.merge' | 'labels.delete' | 'comments.delete',
    operation: string,
  ): void {
    if (this.options.allowDestructive === true) return;
    throw new CapabilityUnsupportedError(
      `${operation} is destructive; pass allowDestructive to enable it`,
      {
        host: this.host,
        capability,
        reason: 'disabled',
        scope: 'host',
        remote: this.remote,
        operation,
        note: 'destructive operations need ProviderOptions.allowDestructive',
      },
    );
  }

  /** Resolve and validate a canonical repository reference. */
  private ref(repo: string): { owner: string; name: string; account: string } {
    const resolved = resolveRepoRef(repo, this.resolved);
    if (
      !isSafeSegment(resolved.owner) ||
      resolved.owner.includes('/') ||
      !isSafeSegment(resolved.name)
    ) {
      throw new RepoRefInvalidError(`invalid repository reference: ${repo}`, {
        details: {
          ref: repo,
          reason: `${this.quirks.name} repositories use a single owner/name path with no extra segments`,
        },
      });
    }
    return { owner: resolved.owner, name: resolved.name, account: resolved.account };
  }

  private repoPath(ref: { owner: string; name: string }): string {
    return `/repos/${ref.owner}/${ref.name}`;
  }

  private contextFor(ref: { owner: string; name: string }): GiteaRepoContext {
    const fullName = `${ref.owner}/${ref.name}`;
    const cached = this.repositoryCache.get(fullName);
    return {
      host: this.host,
      owner: ref.owner,
      name: ref.name,
      fullName,
      id: cached?.id === undefined || cached?.id === null ? null : String(cached.id),
      webUrl: cached === undefined ? null : giteaWebUrl(cached.html_url),
    };
  }

  private pullRequestContext(ref: { owner: string; name: string }): GiteaRepoContext & {
    options: GiteaMappingOptions;
  } {
    return { ...this.contextFor(ref), options: this.mapOptions() };
  }

  private async repositoryDto(ref: { owner: string; name: string }): Promise<GiteaRepositoryDto> {
    const uid = `${ref.owner}/${ref.name}`;
    const cached = this.repositoryCache.get(uid);
    if (cached !== undefined) return cached;
    const dto = await this.getJson<GiteaRepositoryDto>(
      { method: 'GET', path: this.repoPath(ref) },
      REPOSITORY_FEATURES_OPERATION,
    );
    this.repositoryCache.set(uid, dto);
    return dto;
  }

  private async requireIssuesEnabled(
    repo: string,
    operation: string,
  ): Promise<{ owner: string; name: string; account: string }> {
    const ref = this.ref(repo);
    const caps = await this.repositoryCapabilities(repo);
    if (!caps.features.issues) {
      throw new CapabilityUnsupportedError(`issues are disabled on ${caps.repo}`, {
        host: this.host,
        capability: 'issues.list',
        reason: 'unsupported',
        scope: 'repository',
        remote: this.remote,
        operation,
        note: `the repository has issues disabled on ${this.host}`,
      });
    }
    return ref;
  }

  private validateIssueNumber(number: IssueNumber): number {
    const normalized = normalizeIssueNumber(this.host, number);
    if (typeof normalized !== 'number') {
      throw new ValidationError(`invalid issue number "${String(number)}" for ${this.host}`, {
        details: { fields: { number: 'must be a positive integer' } },
      });
    }
    if (!Number.isSafeInteger(normalized) || normalized <= 0) {
      throw new ValidationError(`invalid issue number "${String(number)}" for ${this.host}`, {
        details: { fields: { number: 'must be a positive integer' } },
      });
    }
    return normalized;
  }

  private issueNumber(number: IssueNumber): number {
    return this.validateIssueNumber(number);
  }

  private pullRequestNumber(number: number): number {
    if (!Number.isSafeInteger(number) || number <= 0) {
      throw new ValidationError(
        `invalid pull request number "${String(number)}" for ${this.host}`,
        {
          details: { fields: { number: 'must be a positive integer' } },
        },
      );
    }
    return number;
  }

  private commentId(commentId: string): string {
    if (!/^\d+$/.test(commentId)) {
      throw new ValidationError(`invalid comment id "${commentId}" for ${this.host}`, {
        details: { fields: { commentId: 'must be the numeric comment id' } },
      });
    }
    return commentId;
  }

  private async request(
    req: Omit<HttpRequest, 'headers'>,
    operation: string,
  ): Promise<HttpResponse> {
    let response: HttpResponse;
    try {
      response = await this.transport.request({
        ...(this.options.timeoutMs === undefined ? {} : { timeoutMs: this.options.timeoutMs }),
        ...req,
        operation,
        headers: {},
      });
    } catch (err) {
      if (isTransportFailure(err)) {
        throw fromTransportError(err, {
          host: this.host,
          remote: this.remote,
          operation,
        });
      }
      throw err;
    }
    if (response.status >= 300) throw this.hostError(req, response, operation);
    return response;
  }

  private hostError(
    req: Omit<HttpRequest, 'headers'>,
    response: HttpResponse,
    operation: string,
  ): BridgeError {
    let body: unknown;
    let rawText: string | undefined;
    try {
      body = response.body.length === 0 ? undefined : response.json();
    } catch {
      body = undefined;
      try {
        rawText = new TextDecoder().decode(response.body);
      } catch {
        rawText = undefined;
      }
    }
    return normalizeHostError({
      host: this.host,
      status: response.status,
      method: req.method,
      path: req.path,
      body,
      ...(rawText === undefined ? {} : { rawText }),
      headers: response.headers,
      requestId: response.requestId,
      ...(retryAfterMs(response) === undefined ? {} : { retryAfterMs: retryAfterMs(response) }),
      rateLimit: this.transport.rateLimit(),
      operation,
      remote: this.remote,
      attempts: response.attempts,
    });
  }

  private async getJson<T>(req: Omit<HttpRequest, 'headers'>, operation: string): Promise<T> {
    const response = await this.request(req, operation);
    return parseJson<T>(response, operation);
  }

  private async sendJson<T>(
    method: HttpRequest['method'],
    path: string,
    body: unknown,
    operation: string,
  ): Promise<T | undefined> {
    const response = await this.request({ method, path, body: JSON.stringify(body) }, operation);
    if (response.body.length === 0) return undefined;
    return parseJson<T>(response, operation);
  }

  private async sendJsonIgnoringBody(
    method: HttpRequest['method'],
    path: string,
    body: unknown,
    operation: string,
  ): Promise<HttpResponse> {
    return this.request(
      body === undefined ? { method, path } : { method, path, body: JSON.stringify(body) },
      operation,
    );
  }

  private numericPage<T>(
    response: HttpResponse,
    rawItems: readonly T[],
    request: { page: number; limit: number },
  ): { cursor?: string } {
    const detection = detectNextPage({
      headers: response.headers,
      linkHeader: response.headers['link'],
      page: request.page,
      perPage: request.limit,
      itemCount: rawItems.length,
    });
    return detection.hasNext && detection.nextPage !== undefined
      ? { cursor: encodePageCursor(this.host, detection.nextPage, request.limit) }
      : {};
  }

  private actorLogin(selector: ActorSelector, operation: string): string {
    if (selector.login !== undefined && selector.login !== '') return selector.login;
    if (selector.id !== undefined && selector.id !== '') {
      throw new ValidationError(
        `the ${operation} selector for "${selector.id}" has no login; ${this.host} writes need a username`,
        {
          details: {
            fields: {
              assignees: `provide ActorSelector.login (${this.host} writes need a username)`,
            },
          },
        },
      );
    }
    throw new ValidationError(`the ${operation} actor selector has neither login nor id`, {
      details: { fields: { assignees: 'must provide login' } },
    });
  }

  private actorLogins(selectors: readonly ActorSelector[], operation: string): string[] {
    return selectors.map((selector) => this.actorLogin(selector, operation));
  }

  /**
   * Pure milestone selector validation.
   *
   * The host has milestone ids but no repository-local milestone numbers, so a `number`
   * selector is unrepresentable and rejected before any request.
   */
  private validateMilestoneSelector(selector: MilestoneSelector): void {
    if (selector.number !== undefined) {
      throw new ValidationError(
        `${this.quirks.name} milestones have no repository-local number; select by id or title`,
        {
          details: {
            fields: {
              milestone: 'MilestoneSelector.number is unsupported on gitea and forgejo',
            },
          },
        },
      );
    }
    if (selector.id !== undefined && /^\d+$/.test(selector.id)) {
      const parsed = Number(selector.id);
      if (Number.isSafeInteger(parsed) && parsed > 0) return;
    }
    if (selector.title !== undefined) return;
    throw new ValidationError('the milestone selector carries no usable id or title', {
      details: { fields: { milestone: 'must identify a milestone' } },
    });
  }

  private async milestoneId(
    ref: { owner: string; name: string },
    selector: MilestoneSelector,
    operation: string,
  ): Promise<number> {
    this.validateMilestoneSelector(selector);
    if (selector.id !== undefined && /^\d+$/.test(selector.id)) {
      return Number(selector.id);
    }
    const dtos = await this.getJson<GiteaMilestoneDto[]>(
      {
        method: 'GET',
        path: `${this.repoPath(ref)}/milestones`,
        query: { state: 'all', page: '1', limit: '100' },
      },
      operation,
    );
    const match = dtos.find((entry) => entry.title === selector.title);
    if (match?.id !== undefined && match?.id !== null) {
      const id = Number(match.id);
      if (Number.isSafeInteger(id) && id > 0) return id;
    }
    throw new NotFoundError(
      `no ${this.quirks.name} milestone titled ${String(selector.title)} in ${ref.owner}/${ref.name}`,
      {
        host: this.host,
        remote: this.remote,
        operation,
        details: { resource: 'repository', uid: `${ref.owner}/${ref.name}` },
      },
    );
  }

  /* ------------------------------------------------------------------ */
  /* labels as numeric ids                                               */
  /* ------------------------------------------------------------------ */

  private async labelMap(
    ref: { owner: string; name: string },
    operation: string,
  ): Promise<Map<string, number>> {
    const uid = `${ref.owner}/${ref.name}`;
    const cached = this.labelCache.get(uid);
    if (cached !== undefined) return cached;
    const dtos = await this.getJson<GiteaLabelDto[]>(
      {
        method: 'GET',
        path: `${this.repoPath(ref)}/labels`,
        query: { page: '1', limit: '100' },
      },
      operation,
    );
    const map = new Map<string, number>();
    for (const dto of dtos) {
      const name = (dto.name ?? '').replace(/^#/, '');
      const id = dto.id === undefined || dto.id === null ? Number.NaN : Number(dto.id);
      if (name !== '' && Number.isSafeInteger(id)) map.set(name, id);
    }
    this.labelCache.set(uid, map);
    return map;
  }

  /** Resolve canonical label names to the numeric ids both products expect in writes. */
  private async labelIds(
    ref: { owner: string; name: string },
    labels: readonly LabelSelector[],
    operation: string,
  ): Promise<number[]> {
    if (labels.length === 0) return [];
    const map = await this.labelMap(ref, operation);
    return labels.map((label) => {
      const name = labelName(label);
      const id = map.get(name);
      if (id === undefined) {
        throw new NotFoundError(
          `no ${this.quirks.name} label named ${name} in ${ref.owner}/${ref.name}`,
          {
            host: this.host,
            remote: this.remote,
            operation,
            details: { resource: 'label', uid: `${ref.owner}/${ref.name}#labels/${name}` },
          },
        );
      }
      return id;
    });
  }

  /* ------------------------------------------------------------------ */
  /* repositories                                                        */
  /* ------------------------------------------------------------------ */

  private async defaultBranchProtected(
    ref: { owner: string; name: string },
    dto: GiteaRepositoryDto,
  ): Promise<boolean | null> {
    const branch = dto.default_branch;
    if (typeof branch !== 'string' || branch === '') return null;
    try {
      const payload = await this.getJson<{ protected?: boolean | null }>(
        {
          method: 'GET',
          path: `${this.repoPath(ref)}/branches/${encodeURIComponent(branch)}`,
        },
        'repos.get',
      );
      return typeof payload.protected === 'boolean' ? payload.protected : null;
    } catch (err) {
      // Chapter 6.1: a missing or unreadable branch leaves the flag unknown (null).
      if (
        typeof err === 'object' &&
        err !== null &&
        ((err as { status?: unknown }).status === 404 ||
          (err as { status?: unknown }).status === 403)
      ) {
        return null;
      }
      throw err;
    }
  }

  private async getRepository(repo: string): Promise<Repo> {
    const ref = this.ref(repo);
    const dto = await this.getJson<GiteaRepositoryDto>(
      { method: 'GET', path: this.repoPath(ref) },
      'repos.get',
    );
    this.repositoryCache.set(`${ref.owner}/${ref.name}`, dto);
    const protectedBranch = await this.defaultBranchProtected(ref, dto);
    return mapRepository(dto, {
      ...this.mapOptions(),
      defaultBranchProtected: protectedBranch,
    });
  }

  private async listRepositories(options: RepoListOptions = {}): Promise<Page<Repo>> {
    const scope = options.scope ?? 'all';
    const request = resolveNumericPageRequest(this.host, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const account = options.account;
    const query: Record<string, QueryValue> = {
      page: String(request.page),
      limit: String(request.limit),
    };
    let path: string;
    if (options.query !== undefined) {
      // Chapter 6.1 `hostSideSearch` P·d: repository search is a distinct endpoint.
      path = '/repos/search';
      query.q = options.query;
      if (options.order !== undefined) {
        const sort = SEARCH_SORT[options.order.field];
        if (sort === undefined) {
          this.warnDropped('repos.list', `order.${options.order.field}`);
        } else {
          query.sort = sort;
          query.order = options.order.direction ?? defaultDirection(options.order.field);
        }
      }
    } else if (scope === 'member') {
      if (account === undefined || account === '') {
        throw new ValidationError(
          `the repos.list member scope needs an account to enumerate on ${this.host}`,
          { details: { fields: { account: 'required for scope "member"' } } },
        );
      }
      path = `/orgs/${encodeURIComponent(account)}/repos`;
    } else if (account !== undefined && account !== '' && account !== this.resolved.account) {
      path = `/users/${encodeURIComponent(account)}/repos`;
    } else {
      path = '/user/repos';
      if (options.order !== undefined) {
        const orderBy = USER_REPOS_ORDER_BY[options.order.field];
        if (!this.quirks.userReposOrderBy) {
          this.warnDropped('repos.list', `order.${options.order.field}`);
        } else if (orderBy === undefined) {
          this.warnDropped('repos.list', `order.${options.order.field}`);
        } else {
          query.order_by =
            (options.order.direction ?? defaultDirection(options.order.field)) === 'asc'
              ? orderBy.asc
              : orderBy.desc;
        }
      }
    }
    const response = await this.request({ method: 'GET', path, query }, 'repos.list');
    const payload = parseJson<GiteaRepositoryDto[] | GiteaSearchResultDto>(response, 'repos.list');
    const dtos = Array.isArray(payload) ? payload : (payload.data ?? []);
    if (!Array.isArray(payload) && payload.ok === false) {
      throw new ValidationError('the repos.list search response reports ok=false', {
        details: { fields: { query: 'the host rejected the repository search' } },
      });
    }
    const items = dtos.map((dto) => mapRepository(dto, this.mapOptions()));
    return { items, ...this.numericPage(response, dtos, request) };
  }

  private async createRepository(input: CreateRepoInput): Promise<Repo> {
    const path =
      input.owner === undefined || input.owner === ''
        ? '/user/repos'
        : `/orgs/${encodeURIComponent(input.owner)}/repos`;
    const body: Record<string, unknown> = { name: input.name };
    if (input.description !== undefined) body.description = input.description;
    if (input.visibility === 'internal') {
      // Chapter 4.2 `repos.internalVisibility` P·d: internal is not creatable, private is.
      body.private = true;
      this.warnDropped('repos.create', 'Visibility.internal');
    } else if (input.visibility !== undefined) {
      body.private = input.visibility === 'private';
    }
    if (input.isTemplate !== undefined) body.template = input.isTemplate;
    if (input.initializeWithReadme !== undefined) {
      body.auto_init = input.initializeWithReadme;
      if (input.initializeWithReadme) body.readme = 'Default';
    }
    const dto = await this.sendJson<GiteaRepositoryDto>('POST', path, body, 'repos.create');
    if (dto === undefined) {
      throw new ValidationError('the repository creation response has no body');
    }
    if (typeof dto.full_name === 'string') this.repositoryCache.set(dto.full_name, dto);
    return mapRepository(dto, this.mapOptions());
  }

  private async updateRepository(repo: string, input: UpdateRepoInput): Promise<Repo> {
    const ref = this.ref(repo);
    const body: Record<string, unknown> = {};
    if (input.description !== undefined) body.description = input.description ?? '';
    if (input.homepage !== undefined) body.website = input.homepage ?? '';
    if (input.defaultBranch !== undefined) body.default_branch = input.defaultBranch;
    if (input.visibility !== undefined) {
      if (input.visibility === 'internal') {
        // Chapter 6.1: a forced private/internal switch can 422; internal degrades to private.
        body.private = true;
        this.warnDropped('repos.update', 'Visibility.internal');
      } else {
        body.private = input.visibility === 'private';
      }
    }
    let updated: GiteaRepositoryDto | undefined;
    if (Object.keys(body).length > 0) {
      updated = await this.sendJson<GiteaRepositoryDto>(
        'PATCH',
        this.repoPath(ref),
        body,
        'repos.update',
      );
    }
    if (input.topics !== undefined) {
      // Topics live on their own endpoint and answer 204, so the repository is re-fetched.
      await this.sendJsonIgnoringBody(
        'PUT',
        `${this.repoPath(ref)}/topics`,
        { topics: [...input.topics] },
        'repos.update',
      );
    }
    if (input.topics !== undefined || updated === undefined) {
      return this.getRepository(repo);
    }
    this.repositoryCache.set(`${ref.owner}/${ref.name}`, updated);
    return mapRepository(updated, this.mapOptions());
  }

  private async setRepositoryArchived(repo: string, archived: boolean): Promise<Repo> {
    const ref = this.ref(repo);
    const dto = await this.sendJson<GiteaRepositoryDto>(
      'PATCH',
      this.repoPath(ref),
      { archived },
      archived ? 'repos.archive' : 'repos.unarchive',
    );
    if (dto === undefined) {
      return this.getRepository(repo);
    }
    this.repositoryCache.set(`${ref.owner}/${ref.name}`, dto);
    return mapRepository(dto, this.mapOptions());
  }

  private async deleteRepository(repo: string): Promise<void> {
    this.requireDestructive('repos.delete', 'repos.delete');
    const ref = this.ref(repo);
    await this.request({ method: 'DELETE', path: this.repoPath(ref) }, 'repos.delete');
    this.repositoryCache.delete(`${ref.owner}/${ref.name}`);
    this.capabilitiesCache.clear();
  }

  private getReadme(_repo: string, _options: ReadmeOptions = {}): Promise<RepoReadme> {
    // Chapter 4.2 `repos.readme` U: there is no README endpoint and the contents API is
    // deliberately not emulated, so this rejects before any request.
    return Promise.reject(this.rejectUnsupported('repos.readme', 'repos.readme'));
  }

  /* ------------------------------------------------------------------ */
  /* pull requests                                                       */
  /* ------------------------------------------------------------------ */

  private async getPullRequest(repo: string, number: number): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const dto = await this.getJson<GiteaPullRequestDto>(
      { method: 'GET', path: `${this.repoPath(ref)}/pulls/${n}` },
      'pullRequests.get',
    );
    return mapPullRequest(dto, this.pullRequestContext(ref));
  }

  private async listPullRequests(
    repo: string,
    options: PullRequestListOptions = {},
  ): Promise<Page<PullRequest>> {
    const ref = this.ref(repo);
    const request = resolveNumericPageRequest(this.host, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const canonicalState = options.state ?? 'open';
    const query: Record<string, QueryValue> = {
      // The host has no `merged` state: merged pull requests are closed with `merged: true`.
      state: canonicalState === 'merged' ? 'closed' : canonicalState,
      page: String(request.page),
      limit: String(request.limit),
    };
    if (options.head !== undefined && this.quirks.pullHeadParam) query.head = options.head;
    if (options.base !== undefined) query[this.quirks.pullBaseParam] = options.base;
    if (options.author !== undefined) query.poster = options.author;
    if (options.labels !== undefined && options.labels.length > 0) {
      query.labels = (await this.labelIds(ref, options.labels, 'pullRequests.list')).join(',');
    }
    if (options.order !== undefined) {
      const sort = ITEM_SORT[options.order.field];
      if (sort === undefined) {
        this.warnDropped('pullRequests.list', `order.${options.order.field}`);
      } else {
        query.sort =
          (options.order.direction ?? defaultDirection(options.order.field)) === 'asc'
            ? sort.asc
            : sort.desc;
      }
    }
    const response = await this.request(
      { method: 'GET', path: `${this.repoPath(ref)}/pulls`, query },
      'pullRequests.list',
    );
    const dtos = parseJson<GiteaPullRequestDto[]>(response, 'pullRequests.list');
    const context = this.pullRequestContext(ref);
    let items = dtos.map((dto) => mapPullRequest(dto, context));
    // Neither product can filter drafts or the merged sub-state host-side.
    if (canonicalState === 'merged') items = items.filter((item) => item.state === 'merged');
    if (options.draft !== undefined) {
      items = items.filter((item) => item.isDraft === options.draft);
    }
    return { items, ...this.numericPage(response, dtos, request) };
  }

  /**
   * Verify the host honoured a draft write.
   *
   * Chapter 6.1 makes drafts an emulation: the title prefix is prepended, and the returned
   * `draft` flag is then checked so a silently ignored prefix is never reported as a draft.
   */
  private verifyDraft(
    dto: GiteaPullRequestDto,
    requested: boolean | undefined,
    operation: string,
  ): void {
    if (requested === undefined || typeof dto.draft !== 'boolean') return;
    if (dto.draft === requested) return;
    throw new ValidationError(
      `the ${operation} response reports draft=${String(dto.draft)} for a draft=${String(requested)} write`,
      {
        details: {
          fields: {
            isDraft: `the host did not honour the ${this.quirks.draftPrefix} title prefix`,
          },
        },
      },
    );
  }

  private async createPullRequest(
    repo: string,
    input: CreatePullRequestInput,
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const reviewers =
      input.reviewers === undefined ? [] : this.actorLogins(input.reviewers, 'pullRequests.create');
    if (input.milestone !== undefined) this.validateMilestoneSelector(input.milestone);
    const targetRef =
      input.targetRef ?? (await this.repositoryDto(ref)).default_branch ?? undefined;
    if (targetRef === undefined || targetRef === '') {
      throw new ValidationError('the pull request needs a target branch', {
        details: {
          fields: { targetRef: 'must be provided when the repository has no default branch' },
        },
      });
    }
    const title =
      input.isDraft === true ? withDraftPrefix(input.title, this.quirks.draftPrefix) : input.title;
    const body: Record<string, unknown> = {
      title,
      head: input.sourceRef,
      base: targetRef,
    };
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.assignees !== undefined) {
      body.assignees = this.actorLogins(input.assignees, 'pullRequests.create');
    }
    if (input.labels !== undefined) {
      body.labels = await this.labelIds(ref, input.labels, 'pullRequests.create');
    }
    if (input.milestone !== undefined) {
      body.milestone = await this.milestoneId(ref, input.milestone, 'pullRequests.create');
    }
    if (this.quirks.createReviewersInline && reviewers.length > 0) body.reviewers = reviewers;
    const dto = await this.sendJson<GiteaPullRequestDto>(
      'POST',
      `${this.repoPath(ref)}/pulls`,
      body,
      'pullRequests.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the pull request creation response has no body');
    }
    this.verifyDraft(dto, input.isDraft, 'pullRequests.create');
    const number = this.pullRequestNumber(Number(dto.number));
    if (!this.quirks.createReviewersInline && reviewers.length > 0) {
      // Forgejo applies reviewers in a documented non-atomic follow-up request.
      await this.sendJsonIgnoringBody(
        'POST',
        `${this.repoPath(ref)}/pulls/${number}/requested_reviewers`,
        { reviewers },
        'pullRequests.create',
      );
      return this.getPullRequest(repo, number);
    }
    return mapPullRequest(dto, this.pullRequestContext(ref));
  }

  private async updatePullRequest(
    repo: string,
    number: number,
    input: UpdatePullRequestInput,
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    if (input.milestone === null) {
      // Chapter 6.1: the host ignores `milestone: 0` on the pull-request PATCH.
      throw new ValidationError(
        `${this.quirks.name} does not support clearing a pull request milestone`,
        {
          details: {
            fields: { milestone: 'clearing a milestone is not supported on gitea or forgejo' },
          },
        },
      );
    }
    if (input.milestone !== undefined) this.validateMilestoneSelector(input.milestone);
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.state !== undefined) body.state = input.state;
    if (input.targetRef !== undefined) body.base = input.targetRef;
    if (input.assignees !== undefined) {
      body.assignees = this.actorLogins(input.assignees, 'pullRequests.update');
    }
    if (input.labels !== undefined) {
      body.labels = await this.labelIds(ref, input.labels, 'pullRequests.update');
    }
    if (input.milestone !== undefined) {
      body.milestone = await this.milestoneId(ref, input.milestone, 'pullRequests.update');
    }
    if (input.isDraft !== undefined) {
      const currentTitle = input.title ?? (await this.getPullRequest(repo, n)).title;
      const nextTitle =
        input.isDraft === true
          ? withDraftPrefix(currentTitle, this.quirks.draftPrefix)
          : stripDraftPrefix(currentTitle);
      if (nextTitle !== currentTitle) body.title = nextTitle;
    }
    const dto = await this.sendJson<GiteaPullRequestDto>(
      'PATCH',
      `${this.repoPath(ref)}/pulls/${n}`,
      body,
      'pullRequests.update',
    );
    if (dto !== undefined) {
      this.verifyDraft(dto, input.isDraft, 'pullRequests.update');
      return mapPullRequest(dto, this.pullRequestContext(ref));
    }
    return this.getPullRequest(repo, n);
  }

  private async mergePullRequest(
    repo: string,
    number: number,
    input: MergePullRequestInput = {},
  ): Promise<PullRequest> {
    this.requireDestructive('pullRequests.merge', 'pullRequests.merge');
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    // The host merge body uses capitalized keys (`Do`, `MergeTitleField`, …) — chapter 6.1.
    const body: Record<string, unknown> = { Do: input.method ?? 'merge' };
    if (input.commitMessage !== undefined) {
      const newline = input.commitMessage.indexOf('\n');
      if (newline === -1) {
        body.MergeTitleField = input.commitMessage;
      } else {
        body.MergeTitleField = input.commitMessage.slice(0, newline);
        body.MergeMessageField = input.commitMessage.slice(newline + 1);
      }
    }
    if (input.deleteSourceBranch !== undefined) {
      body.delete_branch_after_merge = input.deleteSourceBranch;
    }
    // 200 is an immediate merge and 201 an accepted auto-merge; both are success.
    await this.sendJsonIgnoringBody(
      'POST',
      `${this.repoPath(ref)}/pulls/${n}/merge`,
      body,
      'pullRequests.merge',
    );
    return this.getPullRequest(repo, n);
  }

  private async transitionPullRequest(
    repo: string,
    number: number,
    state: 'open' | 'closed',
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const operation = state === 'closed' ? 'pullRequests.close' : 'pullRequests.reopen';
    const dto = await this.sendJson<GiteaPullRequestDto>(
      'PATCH',
      `${this.repoPath(ref)}/pulls/${n}`,
      { state },
      operation,
    );
    if (dto !== undefined) return mapPullRequest(dto, this.pullRequestContext(ref));
    return this.getPullRequest(repo, n);
  }

  private async requestReviewers(
    repo: string,
    number: number,
    reviewers: ActorSelector[],
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const logins = this.actorLogins(reviewers, 'pullRequests.requestReviewers');
    if (logins.length === 0) {
      return this.getPullRequest(repo, n);
    }
    await this.sendJsonIgnoringBody(
      'POST',
      `${this.repoPath(ref)}/pulls/${n}/requested_reviewers`,
      { reviewers: logins },
      'pullRequests.requestReviewers',
    );
    return this.getPullRequest(repo, n);
  }

  private async setPullRequestLabels(
    repo: string,
    number: number,
    labels: LabelSelector[],
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    // The pull-request PATCH replaces the label set; an empty array clears it.
    const body = { labels: await this.labelIds(ref, labels, 'pullRequests.setLabels') };
    await this.sendJsonIgnoringBody(
      'PATCH',
      `${this.repoPath(ref)}/pulls/${n}`,
      body,
      'pullRequests.setLabels',
    );
    return this.getPullRequest(repo, n);
  }

  private async setPullRequestAssignees(
    repo: string,
    number: number,
    assignees: ActorSelector[],
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const logins = this.actorLogins(assignees, 'pullRequests.setAssignees');
    await this.sendJsonIgnoringBody(
      'PATCH',
      `${this.repoPath(ref)}/pulls/${n}`,
      { assignees: logins },
      'pullRequests.setAssignees',
    );
    return this.getPullRequest(repo, n);
  }

  private async setPullRequestMilestone(
    repo: string,
    number: number,
    milestone: MilestoneSelector | null,
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    if (milestone === null) {
      throw new ValidationError(
        `${this.quirks.name} does not support clearing a pull request milestone`,
        {
          details: {
            fields: { milestone: 'clearing a milestone is not supported on gitea or forgejo' },
          },
        },
      );
    }
    const id = await this.milestoneId(ref, milestone, 'pullRequests.setMilestone');
    await this.sendJsonIgnoringBody(
      'PATCH',
      `${this.repoPath(ref)}/pulls/${n}`,
      { milestone: id },
      'pullRequests.setMilestone',
    );
    return this.getPullRequest(repo, n);
  }

  /* ------------------------------------------------------------------ */
  /* issues                                                              */
  /* ------------------------------------------------------------------ */

  private async getIssue(repo: string, number: IssueNumber): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = await this.requireIssuesEnabled(repo, 'issues.get');
    const dto = await this.getJson<GiteaIssueDto>(
      { method: 'GET', path: `${this.repoPath(ref)}/issues/${n}` },
      'issues.get',
    );
    return mapIssue(dto, this.contextFor(ref), this.mapOptions());
  }

  private async listIssues(repo: string, options: IssueListOptions = {}): Promise<Page<Issue>> {
    const ref = await this.requireIssuesEnabled(repo, 'issues.list');
    const request = resolveNumericPageRequest(this.host, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const query: Record<string, QueryValue> = {
      state: options.state ?? 'open',
      // Pull requests share the issue index space; the canonical list never includes them.
      type: 'issues',
      page: String(request.page),
      limit: String(request.limit),
    };
    if (options.labels !== undefined && options.labels.length > 0) {
      query.labels = options.labels.map(labelName).join(',');
    }
    if (options.assignee !== undefined) {
      if (options.assignee.login !== undefined && options.assignee.login !== '') {
        query.assignee = options.assignee.login;
      } else if (options.assignee.id !== undefined && options.assignee.id !== '') {
        query.assignee = options.assignee.id;
      }
    }
    if (options.since !== undefined) query.since = options.since;
    if (options.search !== undefined) {
      // Chapter 6.1 `hostSideSearch` P·d: the host filters title and body with `q`.
      query.q = options.search;
    }
    if (options.order !== undefined) {
      const sort = ITEM_SORT[options.order.field];
      if (!this.quirks.issueSort) {
        // Gitea's issue list is fixed created-descending and takes no sort parameter.
        this.warnDropped('issues.list', `order.${options.order.field}`);
      } else if (sort === undefined) {
        this.warnDropped('issues.list', `order.${options.order.field}`);
      } else {
        query.sort =
          (options.order.direction ?? defaultDirection(options.order.field)) === 'asc'
            ? sort.asc
            : sort.desc;
      }
    }
    const response = await this.request(
      { method: 'GET', path: `${this.repoPath(ref)}/issues`, query },
      'issues.list',
    );
    const dtos = parseJson<GiteaIssueDto[]>(response, 'issues.list');
    const context = this.contextFor(ref);
    const items = dtos.map((dto) => mapIssue(dto, context, this.mapOptions()));
    return { items, ...this.numericPage(response, dtos, request) };
  }

  private async createIssue(repo: string, input: CreateIssueInput): Promise<Issue> {
    if (input.isInternal === true) {
      throw this.rejectField(
        'issues.internal',
        'Issue.isInternal',
        'issues.create',
        'the host has no internal issue concept',
      );
    }
    if (input.milestone !== undefined) this.validateMilestoneSelector(input.milestone);
    const ref = await this.requireIssuesEnabled(repo, 'issues.create');
    const body: Record<string, unknown> = { title: input.title };
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.assignees !== undefined) {
      body.assignees = this.actorLogins(input.assignees, 'issues.create');
    }
    if (input.labels !== undefined) {
      body.labels = await this.labelIds(ref, input.labels, 'issues.create');
    }
    if (input.milestone !== undefined) {
      body.milestone = await this.milestoneId(ref, input.milestone, 'issues.create');
    }
    if (input.dueOn !== undefined) body.due_date = dueDateTimestamp(input.dueOn);
    const dto = await this.sendJson<GiteaIssueDto>(
      'POST',
      `${this.repoPath(ref)}/issues`,
      body,
      'issues.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the issue creation response has no body');
    }
    return mapIssue(dto, this.contextFor(ref), this.mapOptions());
  }

  private async updateIssue(
    repo: string,
    number: IssueNumber,
    input: UpdateIssueInput,
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    if (input.isInternal !== undefined) {
      throw this.rejectField(
        'issues.internal',
        'Issue.isInternal',
        'issues.update',
        'the host has no internal issue concept',
      );
    }
    if (input.milestone !== undefined && input.milestone !== null) {
      this.validateMilestoneSelector(input.milestone);
    }
    if (input.stateReason !== undefined) {
      // Chapter 4.2 `issues.closeReason` P·d: the reason is dropped, the state is kept.
      this.warnDropped('issues.update', 'stateReason');
    }
    const ref = await this.requireIssuesEnabled(repo, 'issues.update');
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.state !== undefined) body.state = input.state;
    if (input.assignees !== undefined) {
      body.assignees = this.actorLogins(input.assignees, 'issues.update');
    }
    if (input.labels !== undefined) {
      body.labels = await this.labelIds(ref, input.labels, 'issues.update');
    }
    if (input.milestone === null) {
      // `milestone: 0` clears the milestone on issues — chapter 6.1.
      body.milestone = 0;
    } else if (input.milestone !== undefined) {
      body.milestone = await this.milestoneId(ref, input.milestone, 'issues.update');
    }
    if (input.dueOn === null) {
      body.unset_due_date = true;
    } else if (input.dueOn !== undefined) {
      body.due_date = dueDateTimestamp(input.dueOn);
    }
    const dto = await this.sendJson<GiteaIssueDto>(
      'PATCH',
      `${this.repoPath(ref)}/issues/${n}`,
      body,
      'issues.update',
    );
    if (dto !== undefined) return mapIssue(dto, this.contextFor(ref), this.mapOptions());
    return this.fetchIssueAfterWrite(ref, n, 'issues.get');
  }

  private async closeIssue(
    repo: string,
    number: IssueNumber,
    reason?: StateReason,
  ): Promise<Issue> {
    if (reason !== undefined) {
      // Chapter 4.2 `issues.closeReason` P·d: the host has no close reason.
      this.warnDropped('issues.close', 'stateReason');
    }
    return this.transitionIssue(repo, number, 'closed', 'issues.close');
  }

  private async transitionIssue(
    repo: string,
    number: IssueNumber,
    state: 'open' | 'closed',
    operation: 'issues.close' | 'issues.reopen',
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = await this.requireIssuesEnabled(repo, operation);
    const dto = await this.sendJson<GiteaIssueDto>(
      'PATCH',
      `${this.repoPath(ref)}/issues/${n}`,
      { state },
      operation,
    );
    if (dto !== undefined) return mapIssue(dto, this.contextFor(ref), this.mapOptions());
    return this.fetchIssueAfterWrite(ref, n, 'issues.get');
  }

  private async fetchIssueAfterWrite(
    ref: { owner: string; name: string },
    number: number,
    operation: string,
  ): Promise<Issue> {
    const dto = await this.getJson<GiteaIssueDto>(
      { method: 'GET', path: `${this.repoPath(ref)}/issues/${number}` },
      operation,
    );
    return mapIssue(dto, this.contextFor(ref), this.mapOptions());
  }

  private async lockIssue(repo: string, number: IssueNumber, locked: boolean): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = await this.requireIssuesEnabled(repo, 'issues.lock');
    const path = `${this.repoPath(ref)}/issues/${n}/lock`;
    if (locked) {
      // The canonical model carries no lock reason; the documented key is sent empty.
      await this.sendJsonIgnoringBody(
        'PUT',
        path,
        { [this.quirks.lockBodyKey]: '' },
        'issues.lock',
      );
    } else {
      await this.request({ method: 'DELETE', path }, 'issues.lock');
    }
    return this.fetchIssueAfterWrite(ref, n, 'issues.get');
  }

  private async setIssueLabels(
    repo: string,
    number: IssueNumber,
    labels: LabelSelector[],
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = await this.requireIssuesEnabled(repo, 'issues.setLabels');
    const path = `${this.repoPath(ref)}/issues/${n}/labels`;
    if (labels.length === 0) {
      // `DELETE` on the collection clears every label.
      await this.request({ method: 'DELETE', path }, 'issues.setLabels');
    } else {
      // `PUT` replaces the whole set; the body is ids only (mixing ids and names is a 400).
      await this.sendJsonIgnoringBody(
        'PUT',
        path,
        { labels: await this.labelIds(ref, labels, 'issues.setLabels') },
        'issues.setLabels',
      );
    }
    return this.fetchIssueAfterWrite(ref, n, 'issues.get');
  }

  private async setIssueAssignees(
    repo: string,
    number: IssueNumber,
    assignees: ActorSelector[],
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    const logins = this.actorLogins(assignees, 'issues.setAssignees');
    const ref = await this.requireIssuesEnabled(repo, 'issues.setAssignees');
    await this.sendJsonIgnoringBody(
      'PATCH',
      `${this.repoPath(ref)}/issues/${n}`,
      { assignees: logins },
      'issues.setAssignees',
    );
    return this.fetchIssueAfterWrite(ref, n, 'issues.get');
  }

  private async setIssueMilestone(
    repo: string,
    number: IssueNumber,
    milestone: MilestoneSelector | null,
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    if (milestone !== null) this.validateMilestoneSelector(milestone);
    const ref = await this.requireIssuesEnabled(repo, 'issues.setMilestone');
    const id =
      milestone === null ? 0 : await this.milestoneId(ref, milestone, 'issues.setMilestone');
    await this.sendJsonIgnoringBody(
      'PATCH',
      `${this.repoPath(ref)}/issues/${n}`,
      { milestone: id },
      'issues.setMilestone',
    );
    return this.fetchIssueAfterWrite(ref, n, 'issues.get');
  }

  /* ------------------------------------------------------------------ */
  /* comments                                                            */
  /* ------------------------------------------------------------------ */

  private parentNumber(parent: ItemRef): number {
    return this.validateIssueNumber(parent.number);
  }

  private commentContext(
    ref: { owner: string; name: string },
    id: string,
    dto: GiteaCommentDto | undefined,
  ): GiteaCommentContext {
    const hint = dto === undefined ? null : giteaCommentParentHint(dto);
    if (hint !== null) {
      return { ...this.contextFor(ref), kind: hint.kind, number: hint.number };
    }
    const known = this.commentParents.get(id);
    if (known !== undefined) {
      return { ...this.contextFor(ref), kind: known.kind, number: known.number };
    }
    throw new ValidationError(
      `the comment ${id} carries no issue or pull request reference; pass its parent item`,
      {
        details: {
          fields: { commentId: 'the comment payload has no issue_url or pull_request_url' },
        },
      },
    );
  }

  private rememberComments(dtos: readonly GiteaCommentDto[], context: GiteaCommentContext): void {
    const number = Number(context.number);
    if (!Number.isSafeInteger(number)) return;
    for (const dto of dtos) {
      if (dto.id === undefined || dto.id === null) continue;
      this.commentParents.set(String(dto.id), { kind: context.kind, number });
    }
  }

  private async listComments(
    repo: string,
    parent: ItemRef,
    options: CommentListOptions = {},
  ): Promise<Page<Comment>> {
    const ref = this.ref(repo);
    const number = this.parentNumber(parent);
    const operation = 'comments.list';
    // The per-item comment endpoint is not paginated: it is fetched once and sliced locally
    // with an offset cursor (chapter 6.1).
    const response = await this.request(
      { method: 'GET', path: `${this.repoPath(ref)}/issues/${number}/comments` },
      operation,
    );
    const dtos = parseJson<GiteaCommentDto[]>(response, operation);
    const context: GiteaCommentContext = {
      ...this.contextFor(ref),
      kind: parent.kind,
      number,
    };
    this.rememberComments(dtos, context);
    const items = dtos.map((dto) => mapComment(dto, context, this.mapOptions()));
    return sliceLocalPage(this.host, items, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
  }

  private async getComment(repo: string, commentId: string): Promise<Comment> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    const dto = await this.getJson<GiteaCommentDto>(
      { method: 'GET', path: `${this.repoPath(ref)}/issues/comments/${id}` },
      'comments.get',
    );
    return mapComment(dto, this.commentContext(ref, id, dto), this.mapOptions());
  }

  private async createComment(
    repo: string,
    parent: ItemRef,
    input: CreateCommentInput,
  ): Promise<Comment> {
    const ref = this.ref(repo);
    const number = this.parentNumber(parent);
    if (input.isInternal === true) {
      throw this.rejectField(
        'comments.internal',
        'Comment.isInternal',
        'comments.create',
        'the host has no internal comment concept',
      );
    }
    if (input.inReplyToId !== undefined) {
      // Chapter 4.2 `comments.replies` P·d: replies are stored as top-level comments.
      this.warnDropped('comments.create', 'inReplyToId');
    }
    const dto = await this.sendJson<GiteaCommentDto>(
      'POST',
      `${this.repoPath(ref)}/issues/${number}/comments`,
      { body: input.body },
      'comments.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the comment creation response has no body');
    }
    const context: GiteaCommentContext = {
      ...this.contextFor(ref),
      kind: parent.kind,
      number,
    };
    this.rememberComments([dto], context);
    return mapComment(dto, context, this.mapOptions());
  }

  private async updateComment(
    repo: string,
    commentId: string,
    input: UpdateCommentInput,
  ): Promise<Comment> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    // `PATCH /issues/{index}/comments/{id}` needs the parent index, so it is derived from the
    // comment payload when the parent is not already known from a list or create call.
    const known = this.commentParents.get(id);
    let context: GiteaCommentContext;
    if (known === undefined) {
      const dto = await this.getJson<GiteaCommentDto>(
        { method: 'GET', path: `${this.repoPath(ref)}/issues/comments/${id}` },
        'comments.update',
      );
      context = this.commentContext(ref, id, dto);
    } else {
      context = { ...this.contextFor(ref), kind: known.kind, number: known.number };
    }
    const dto = await this.sendJson<GiteaCommentDto>(
      'PATCH',
      `${this.repoPath(ref)}/issues/${context.number}/comments/${id}`,
      { body: input.body },
      'comments.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the comment update response has no body');
    }
    return mapComment(dto, context, this.mapOptions());
  }

  private async deleteComment(repo: string, commentId: string): Promise<void> {
    this.requireDestructive('comments.delete', 'comments.delete');
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    await this.request(
      { method: 'DELETE', path: `${this.repoPath(ref)}/issues/comments/${id}` },
      'comments.delete',
    );
    this.commentParents.delete(id);
  }

  /* ------------------------------------------------------------------ */
  /* labels                                                              */
  /* ------------------------------------------------------------------ */

  private async listLabels(repo: string, options: LabelListOptions = {}): Promise<Page<Label>> {
    const ref = this.ref(repo);
    const request = resolveNumericPageRequest(this.host, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const response = await this.request(
      {
        method: 'GET',
        path: `${this.repoPath(ref)}/labels`,
        query: { page: String(request.page), limit: String(request.limit) },
      },
      'labels.list',
    );
    const dtos = parseJson<GiteaLabelDto[]>(response, 'labels.list');
    const fullName = `${ref.owner}/${ref.name}`;
    const items = dtos.map((dto) => mapLabel(dto, fullName));
    return { items, ...this.numericPage(response, dtos, request) };
  }

  private async getLabel(repo: string, label: LabelSelector): Promise<Label> {
    const ref = this.ref(repo);
    const name = labelName(label);
    const id = await this.labelId(ref, name, 'labels.get');
    const dto = await this.getJson<GiteaLabelDto>(
      { method: 'GET', path: `${this.repoPath(ref)}/labels/${id}` },
      'labels.get',
    );
    return mapLabel(dto, `${ref.owner}/${ref.name}`);
  }

  private async labelId(
    ref: { owner: string; name: string },
    name: string,
    operation: string,
  ): Promise<number> {
    const map = await this.labelMap(ref, operation);
    const id = map.get(name);
    if (id === undefined) {
      throw new NotFoundError(
        `no ${this.quirks.name} label named ${name} in ${ref.owner}/${ref.name}`,
        {
          host: this.host,
          remote: this.remote,
          operation,
          details: { resource: 'label', uid: `${ref.owner}/${ref.name}#labels/${name}` },
        },
      );
    }
    return id;
  }

  private async createLabel(repo: string, input: CreateLabelInput): Promise<Label> {
    const ref = this.ref(repo);
    const name = labelName(input.name);
    if (name === '') {
      throw new ValidationError('a label needs a non-empty name', {
        details: { fields: { name: 'must not be empty' } },
      });
    }
    const color = normalizeGiteaColor(input.color);
    if (color === null || !/^[0-9A-F]{6}$/.test(color)) {
      // Chapter 4.2 `labels.create` S with a note: the colour is required on create.
      throw new ValidationError(`a ${this.quirks.name} label needs a 6-digit hex colour`, {
        details: {
          fields: { color: 'color is required on create and must be 6 hex digits without #' },
        },
      });
    }
    if (input.default !== undefined) {
      // Chapter 4.2 `labels.default` P·d: the host has no default-label flag.
      this.warnDropped('labels.create', 'default');
    }
    const body: Record<string, unknown> = { name, color: `#${color}` };
    if (input.description !== undefined) body.description = input.description ?? '';
    const dto = await this.sendJson<GiteaLabelDto>(
      'POST',
      `${this.repoPath(ref)}/labels`,
      body,
      'labels.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the label creation response has no body');
    }
    this.labelCache.delete(`${ref.owner}/${ref.name}`);
    return mapLabel(dto, `${ref.owner}/${ref.name}`);
  }

  private async updateLabel(
    repo: string,
    label: LabelSelector,
    input: UpdateLabelInput,
  ): Promise<Label> {
    const ref = this.ref(repo);
    const name = labelName(label);
    const id = await this.labelId(ref, name, 'labels.update');
    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.name = labelName(input.name);
    if (input.color !== undefined) {
      const color = normalizeGiteaColor(input.color);
      if (color === null || !/^[0-9A-F]{6}$/.test(color)) {
        throw new ValidationError(`a ${this.quirks.name} label colour must be 6 hex digits`, {
          details: { fields: { color: 'must be 6 hex digits without #' } },
        });
      }
      body.color = `#${color}`;
    }
    if (input.description !== undefined) body.description = input.description ?? '';
    const dto = await this.sendJson<GiteaLabelDto>(
      'PATCH',
      `${this.repoPath(ref)}/labels/${id}`,
      body,
      'labels.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the label update response has no body');
    }
    this.labelCache.delete(`${ref.owner}/${ref.name}`);
    return mapLabel(dto, `${ref.owner}/${ref.name}`);
  }

  private async deleteLabel(repo: string, label: LabelSelector): Promise<void> {
    this.requireDestructive('labels.delete', 'labels.delete');
    const ref = this.ref(repo);
    const name = labelName(label);
    const id = await this.labelId(ref, name, 'labels.delete');
    await this.request(
      { method: 'DELETE', path: `${this.repoPath(ref)}/labels/${id}` },
      'labels.delete',
    );
    this.labelCache.delete(`${ref.owner}/${ref.name}`);
  }
}

/** The Gitea adapter factory — registered for `HostId: 'gitea'` in slice S10. */
export const giteaAdapterFactory: AdapterFactory = {
  host: 'gitea',
  capabilities() {
    return capabilitiesFor('gitea');
  },
  create(remote, transport, options) {
    return new GiteaAdapter({ host: 'gitea', remote, transport, options });
  },
};

/** The Forgejo adapter factory — registered for `HostId: 'forgejo'` in slice S10. */
export const forgejoAdapterFactory: AdapterFactory = {
  host: 'forgejo',
  capabilities() {
    return capabilitiesFor('forgejo');
  },
  create(remote, transport, options) {
    return new GiteaAdapter({ host: 'forgejo', remote, transport, options });
  },
};
