/**
 * The Bitbucket Cloud adapter — host-expansion spec chapter 6.2.
 *
 * Bitbucket Cloud REST API v2 (`https://api.bitbucket.org/2.0`) with the foundation's
 * profile-driven transport (Bearer auth, flat rate limits, `410 → not-found` status override).
 * The adapter owns:
 *
 * 1. Workspace addressing: there is no global repository list, so `repos.list` reads
 *    `/user/workspaces` (or the explicit workspace) and then each workspace's repository page.
 * 2. Opaque `next`-URI pagination: `Page.cursor` wraps the response `next` URI in the
 *    host-bound `grb_` envelope; a continuation re-issues the wrapped URI (path validated
 *    against the configured API prefix; the transport always rebuilds the URL from the profile,
 *    so a hostile URI can never leave the configured origin).
 * 3. Async merge polling: `POST .../merge?async=false` answers 200 (done) or 202 (queued/async
 *    with a `Location` task-status link). The link is polled same-origin with a 1s→2s→4s→5s
 *    backoff (honoring `Retry-After`) inside the `mergeWaitMs` budget, then the pull request is
 *    re-read and must be `merged`.
 * 4. Capability preflights: the Issue Tracker was removed (CHANGE-3401), labels and milestones
 *    never existed, and several PR operations (reopen, reviewer mutation, draft toggling,
 *    merge-queue administration) are absent — every unsupported row fails before any HTTP
 *    request with zero calls.
 * 5. Comment parenting: only pull-request comments exist; issue-parent comment calls fail
 *    preflight and inline diff-anchored comments are filtered out of canonical lists.
 *
 * `PUT`/`POST` bodies are always JSON (the API answers `411 Length Required` to empty bodies);
 * error handling, retries, and rate-limit parsing stay in the transport/error layers.
 */

import { resolveRepoRef, type ResolvedRemote } from '../../config/index.js';
import {
  CapabilityUnsupportedError,
  RepoRefInvalidError,
  TimeoutError,
  UpstreamError,
  ValidationError,
  fromTransportError,
  normalizeHostError,
  type BridgeError,
  type TransportErrorLike,
} from '../../errors/index.js';
import type { Comment, Page, PullRequest, Repo } from '../../model/index.js';
import {
  BITBUCKET_CAPABILITIES,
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
  CommentListOptions,
  CreateCommentInput,
  CreatePullRequestInput,
  CreateRepoInput,
  ItemRef,
  MergePullRequestInput,
  ProviderOptions,
  PullRequestListOptions,
  RepoListOptions,
  UpdateCommentInput,
  UpdatePullRequestInput,
  UpdateRepoInput,
} from '../../provider/types.js';
import {
  buildNextPage,
  decodeNextCursor,
  resolveNumericPageRequest,
} from '../../provider/pagination.js';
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
import { mapRepository, repositoryContext } from '../../mapping/bitbucket/map-repository.js';
import type {
  BitbucketMappingOptions,
  BitbucketRepoContext,
  BitbucketRepositoryDto,
} from '../../mapping/bitbucket/map-repository.js';
import { mapMergeStrategy, mapPullRequest } from '../../mapping/bitbucket/map-pull-request.js';
import type { BitbucketPullRequestDto } from '../../mapping/bitbucket/map-pull-request.js';
import { bitbucketIsInlineComment, mapComment } from '../../mapping/bitbucket/map-comment.js';
import type { BitbucketCommentDto } from '../../mapping/bitbucket/map-comment.js';

const HOST = 'bitbucket' as const;
const SOURCE = 'bitbucket.rest' as const;
const REPOSITORY_FEATURES_OPERATION = 'provider.repositoryCapabilities';

/** Poll backoff for async merges: 1s → 2s → 4s → capped at 5s (spec §5.9). */
const MERGE_POLL_BACKOFF_MS = [1_000, 2_000, 4_000] as const;
const MERGE_POLL_BACKOFF_CAP_MS = 5_000;
const DEFAULT_MERGE_WAIT_MS = 60_000;
const TASK_STATUS_PENDING = 202;
const SYNC_MERGE_QUERY = 'false';
const LIST_FIELDS = '+values.closed_on';
const GET_PULL_REQUEST_FIELDS = '+closed_on,+reviewers';

/** Wire envelope of every Bitbucket paginated endpoint (spec §6.2 pagination). */
interface BitbucketPage<T> {
  values?: T[] | null;
  next?: string | null;
  previous?: string | null;
  page?: number;
  pagelen?: number;
  size?: number;
  [key: string]: unknown;
}

interface BitbucketWorkspaceDto {
  slug?: string | null;
  uuid?: string | null;
  name?: string | null;
  [key: string]: unknown;
}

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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isSafeSegment(value: string): boolean {
  return value.length > 0 && value !== '.' && value !== '..' && !/[/?#\s]/.test(value);
}

function pageValues<T>(page: BitbucketPage<T>): T[] {
  return Array.isArray(page.values) ? page.values : [];
}

/** Canonical list state → Bitbucket `state` parameter values (repeatable on the wire). */
function listStates(state: PullRequestListOptions['state']): string[] {
  if (state === undefined || state === 'all') {
    return ['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED'];
  }
  if (state === 'open') return ['OPEN'];
  if (state === 'merged') return ['MERGED'];
  // Canonical "closed" keeps GitHub semantics: closed-and-merged plus declined/superseded.
  return ['MERGED', 'DECLINED', 'SUPERSEDED'];
}

function repositorySortField(field: 'created' | 'updated' | 'pushed' | 'number' | 'title') {
  if (field === 'created') return 'created_on';
  if (field === 'updated') return 'updated_on';
  if (field === 'title') return 'name';
  return null;
}

/** The Bitbucket Cloud adapter — one `Provider` bound to one remote. */
export class BitbucketAdapter implements Provider {
  readonly host = HOST;
  readonly remote: string;
  readonly repos: RepoProvider;
  readonly pullRequests: PullRequestProvider;
  readonly issues: IssueProvider;
  readonly comments: CommentProvider;
  readonly labels: LabelProvider;

  private readonly resolved: ResolvedRemote;
  private readonly transport: HttpTransport;
  private readonly options: ProviderOptions;
  private readonly repositoryCache = new Map<string, BitbucketRepositoryDto>();
  private readonly capabilitiesCache = createRepositoryCapabilitiesCache();
  private workspaceCache: string[] | undefined;

  constructor(init: {
    remote: ResolvedRemote;
    transport: HttpTransport;
    options?: ProviderOptions;
  }) {
    this.resolved = init.remote;
    this.remote = init.remote.name;
    this.transport = init.transport;
    this.options = init.options ?? {};

    this.repos = {
      get: (repo) => this.getRepository(repo),
      list: (options) => this.listRepositories(options),
      create: (input) => this.createRepository(input),
      update: (repo, input) => this.updateRepository(repo, input),
      archive: () =>
        Promise.reject(
          this.unsupported(
            'repos.archive',
            'Bitbucket Cloud exposes no repository archive endpoint',
          ),
        ),
      unarchive: () =>
        Promise.reject(
          this.unsupported(
            'repos.unarchive',
            'Bitbucket Cloud exposes no repository unarchive endpoint',
          ),
        ),
      delete: (repo) => this.deleteRepository(repo),
      readme: () =>
        Promise.reject(
          this.unsupported(
            'repos.readme',
            'Bitbucket Cloud has no README content endpoint; raw /src reads are host-only',
          ),
        ),
    };

    this.pullRequests = {
      get: (repo, number) => this.getPullRequest(repo, number),
      list: (repo, options) => this.listPullRequests(repo, options),
      create: (repo, input) => this.createPullRequest(repo, input),
      update: (repo, number, input) => this.updatePullRequest(repo, number, input),
      merge: (repo, number, input) => this.mergePullRequest(repo, number, input),
      close: (repo, number) => this.closePullRequest(repo, number),
      reopen: (repo) => {
        // Validate the reference first so bad selectors still fail with the right error.
        this.ref(repo);
        return Promise.reject(
          this.unsupported(
            'pullRequests.reopen',
            'Bitbucket declined pull requests stay declined; there is no reopen endpoint',
          ),
        );
      },
      requestReviewers: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported(
            'pullRequests.requestReviewers',
            'Bitbucket reviewers are set at pull request creation only',
          ),
        );
      },
      setLabels: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('labels.setOnItem', 'Bitbucket has no label API'));
      },
      setAssignees: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('assignees.set', 'Bitbucket has no assignees API'));
      },
      setMilestone: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('milestones.set', 'Bitbucket has no milestone API'));
      },
    };

    this.issues = {
      get: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported('issues.get', 'The Bitbucket Issue Tracker was removed (CHANGE-3401)'),
        );
      },
      list: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported(
            'issues.list',
            'The Bitbucket Issue Tracker was removed (CHANGE-3401); legacy has_issues is ignored',
          ),
        );
      },
      create: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported(
            'issues.create',
            'The Bitbucket Issue Tracker was removed (CHANGE-3401)',
          ),
        );
      },
      update: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported(
            'issues.update',
            'The Bitbucket Issue Tracker was removed (CHANGE-3401)',
          ),
        );
      },
      close: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported('issues.close', 'The Bitbucket Issue Tracker was removed (CHANGE-3401)'),
        );
      },
      reopen: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported(
            'issues.reopen',
            'The Bitbucket Issue Tracker was removed (CHANGE-3401)',
          ),
        );
      },
      lock: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported('issues.lock', 'The Bitbucket Issue Tracker was removed (CHANGE-3401)'),
        );
      },
      transfer: (repo) => {
        this.ref(repo);
        return Promise.reject(
          this.unsupported(
            'issues.transfer',
            'The Bitbucket Issue Tracker was removed (CHANGE-3401)',
          ),
        );
      },
      setLabels: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('labels.setOnItem', 'Bitbucket has no label API'));
      },
      setAssignees: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('assignees.set', 'Bitbucket has no assignees API'));
      },
      setMilestone: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('milestones.set', 'Bitbucket has no milestone API'));
      },
    };

    this.comments = {
      list: (repo, parent, options) => this.listComments(repo, parent, options),
      get: (repo, commentId) => this.getComment(repo, commentId),
      create: (repo, parent, input) => this.createComment(repo, parent, input),
      update: (repo, commentId, input) => this.updateComment(repo, commentId, input),
      delete: (repo, commentId) => this.deleteComment(repo, commentId),
    };

    this.labels = {
      list: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('labels.list', 'Bitbucket has no label API'));
      },
      get: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('labels.get', 'Bitbucket has no label API'));
      },
      create: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('labels.create', 'Bitbucket has no label API'));
      },
      update: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('labels.update', 'Bitbucket has no label API'));
      },
      delete: (repo) => {
        this.ref(repo);
        return Promise.reject(this.unsupported('labels.delete', 'Bitbucket has no label API'));
      },
    };
  }

  capabilities(): ProviderCapabilities {
    return BITBUCKET_CAPABILITIES;
  }

  async repositoryCapabilities(repo: string): Promise<RepositoryCapabilities> {
    const ref = this.ref(repo);
    const uid = `${ref.owner}/${ref.name}`;
    return this.capabilitiesCache.get(uid, async () => {
      const dto = await this.repositoryDto(ref);
      return resolveRepositoryCapabilities(HOST, uid, dto);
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

  private rawOptions(): BitbucketMappingOptions {
    return {
      fetchedAt: new Date().toISOString(),
      ...(this.includeRaw ? { includeRaw: true } : {}),
    };
  }

  private unsupported(capability: CapabilityId, note: string): CapabilityUnsupportedError {
    return new CapabilityUnsupportedError(`Bitbucket does not support ${capability}`, {
      host: HOST,
      capability,
      reason: 'unsupported',
      scope: 'host',
      remote: this.remote,
      note,
    });
  }

  private rejectField(
    capability: CapabilityId,
    field: string,
    operation: string,
    note: string,
  ): CapabilityUnsupportedError {
    return new CapabilityUnsupportedError(`${field} is not supported on bitbucket`, {
      host: HOST,
      capability,
      reason: 'field',
      scope: 'host',
      remote: this.remote,
      operation,
      field,
      note,
    });
  }

  private warnDropped(operation: string, field: string): string {
    // ProviderOptions carries no logger; the capability descriptor documents the loss.
    return `${operation}: ${field}`;
  }

  private requireDestructive(
    capability: 'repos.delete' | 'pullRequests.merge' | 'comments.delete',
    operation: string,
  ): void {
    if (this.options.allowDestructive === true) return;
    throw new CapabilityUnsupportedError(
      `${operation} is destructive; pass allowDestructive to enable it`,
      {
        host: HOST,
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
          reason: 'Bitbucket Cloud addresses repositories as workspace/repo_slug',
        },
      });
    }
    return { owner: resolved.owner, name: resolved.name, account: resolved.account };
  }

  private repoPath(ref: { owner: string; name: string }): string {
    return `/repositories/${ref.owner}/${ref.name}`;
  }

  private contextFor(ref: { owner: string; name: string }): BitbucketRepoContext {
    const fullName = `${ref.owner}/${ref.name}`;
    const cached = this.repositoryCache.get(fullName);
    if (cached !== undefined) return repositoryContext(cached);
    return {
      id: null,
      fullName,
      url: `https://bitbucket.org/${fullName}`,
    };
  }

  private async repositoryDto(ref: {
    owner: string;
    name: string;
  }): Promise<BitbucketRepositoryDto> {
    const uid = `${ref.owner}/${ref.name}`;
    const cached = this.repositoryCache.get(uid);
    if (cached !== undefined) return cached;
    const dto = await this.getJson<BitbucketRepositoryDto>(
      { method: 'GET', path: this.repoPath(ref) },
      REPOSITORY_FEATURES_OPERATION,
    );
    this.repositoryCache.set(uid, dto);
    return dto;
  }

  private pullRequestNumber(number: number): number {
    if (!Number.isSafeInteger(number) || number <= 0) {
      throw new ValidationError(`invalid pull request number "${String(number)}" for bitbucket`, {
        details: { fields: { number: 'must be a positive integer' } },
      });
    }
    return number;
  }

  private commentId(commentId: string): string {
    if (!isSafeSegment(commentId)) {
      throw new ValidationError(`invalid comment id "${commentId}" for bitbucket`, {
        details: { fields: { commentId: 'must be a non-empty path segment' } },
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
          host: HOST,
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
      // Bitbucket answers HTML (non-JSON) on some failures — keep the raw text for the mapper.
      body = undefined;
      try {
        rawText = new TextDecoder().decode(response.body);
      } catch {
        rawText = undefined;
      }
    }
    return normalizeHostError({
      host: HOST,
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

  private async sendJsonBody<T>(
    method: HttpRequest['method'],
    path: string,
    body: unknown,
    operation: string,
  ): Promise<T | undefined> {
    const response = await this.request({ method, path, body: JSON.stringify(body) }, operation);
    if (response.body.length === 0) return undefined;
    return parseJson<T>(response, operation);
  }

  /** The API path prefix (`/2.0`) used to validate opaque `next`/`Location` URIs. */
  private apiPrefix(): string {
    try {
      const base = new URL(this.resolved.apiBaseUrl);
      const clean = base.pathname.replace(/\/+$/, '');
      return clean === '' ? '/2.0' : clean;
    } catch {
      return '/2.0';
    }
  }

  /**
   * Turn a wrapped `next` URI into a relative request. The URI is validated (absolute http(s),
   * no credentials, no fragment, under the configured API prefix); the request itself is always
   * rebuilt by the transport from the configured profile base, so even a hostile URI cannot
   * leave the configured origin.
   */
  private nextPageRequest(cursor: string): { path: string; query: Record<string, QueryValue> } {
    const decoded = decodeNextCursor(cursor, HOST);
    let url: URL;
    try {
      url = new URL(decoded.next);
    } catch {
      throw new ValidationError('invalid next URI in cursor', {
        details: { fields: { cursor: 'must be an absolute URL' } },
      });
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new ValidationError('invalid next URI protocol', {
        details: { fields: { cursor: 'must use http or https' } },
      });
    }
    if (url.username !== '' || url.password !== '') {
      throw new ValidationError('next URI must not contain credentials', {
        details: { fields: { cursor: 'must not contain userinfo' } },
      });
    }
    if (url.hash !== '' && url.hash !== '#') {
      throw new ValidationError('next URI must not contain a fragment', {
        details: { fields: { cursor: 'must not contain a fragment' } },
      });
    }
    const prefix = this.apiPrefix();
    const path = url.pathname.replace(/\/+$/, '');
    if (!(path === prefix || path.startsWith(`${prefix}/`))) {
      throw new ValidationError('next URI is outside the configured API path', {
        details: { fields: { cursor: `must stay under ${prefix}` } },
      });
    }
    const query: Record<string, QueryValue> = {};
    for (const [key, value] of url.searchParams.entries()) {
      query[key] = value;
    }
    return { path: path.slice(prefix.length) || '/', query };
  }

  /* ------------------------------------------------------------------ */
  /* repositories                                                        */
  /* ------------------------------------------------------------------ */

  private async getRepository(repo: string): Promise<Repo> {
    const ref = this.ref(repo);
    const dto = await this.getJson<BitbucketRepositoryDto>(
      { method: 'GET', path: this.repoPath(ref) },
      'repos.get',
    );
    this.repositoryCache.set(`${ref.owner}/${ref.name}`, dto);
    return mapRepository(dto, this.rawOptions());
  }

  private async listRepositories(options: RepoListOptions = {}): Promise<Page<Repo>> {
    const request = resolveNumericPageRequest(HOST, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const workspaces = await this.workspaceSlugs(options.account, 'repos.list');
    const items: Repo[] = [];
    let next: string | undefined;
    for (const workspace of workspaces) {
      const query: Record<string, QueryValue> = {
        pagelen: String(request.limit),
        page: String(request.page),
      };
      if (options.scope === 'owned') query.role = 'owner';
      else if (options.scope === 'member') query.role = 'member';
      if (options.query !== undefined && options.query !== '') query.q = options.query;
      if (options.order !== undefined) {
        const field = repositorySortField(options.order.field);
        if (field !== null) {
          query.sort = options.order.direction === 'desc' ? `-${field}` : field;
        }
      }
      const page = await this.getJson<BitbucketPage<BitbucketRepositoryDto>>(
        { method: 'GET', path: `/repositories/${workspace}`, query },
        'repos.list',
      );
      for (const dto of pageValues(page)) items.push(mapRepository(dto, this.rawOptions()));
      if (typeof page.next === 'string' && page.next !== '') next = page.next;
    }
    return buildNextPage(HOST, items, next);
  }

  /**
   * Workspaces to enumerate for `repos.list`: the explicit workspace when given, otherwise the
   * authenticated user's workspaces from `/user/workspaces` (cached per provider; there is no
   * global repository list to fall back to). Workspaces without a slug are skipped — Bitbucket
   * list paths address workspaces by slug.
   */
  private async workspaceSlugs(account: string | undefined, operation: string): Promise<string[]> {
    if (account !== undefined && account !== '') return [account];
    if (this.workspaceCache !== undefined) return this.workspaceCache;
    const page = await this.getJson<BitbucketPage<BitbucketWorkspaceDto>>(
      { method: 'GET', path: '/user/workspaces', query: { pagelen: '100', page: '1' } },
      operation,
    );
    const slugs = pageValues(page)
      .map((workspace) => (typeof workspace.slug === 'string' ? workspace.slug : ''))
      .filter((slug) => slug !== '');
    this.workspaceCache = slugs;
    return slugs;
  }

  private async createRepository(input: CreateRepoInput): Promise<Repo> {
    const workspace = input.owner ?? this.resolved.account ?? '';
    if (!isSafeSegment(workspace) || workspace.includes('/')) {
      throw new RepoRefInvalidError(`invalid repository workspace: ${workspace}`, {
        details: {
          ref: workspace,
          reason: 'Bitbucket Cloud creates repositories under a single workspace slug',
        },
      });
    }
    if (!isSafeSegment(input.name)) {
      throw new RepoRefInvalidError(`invalid repository name: ${input.name}`, {
        details: { ref: input.name, reason: 'must be a non-empty repo_slug path segment' },
      });
    }
    const body: Record<string, unknown> = { scm: 'git', name: input.name };
    if (input.description !== undefined && input.description !== null) {
      body.description = input.description;
    }
    if (input.visibility !== undefined && input.visibility !== null) {
      if (input.visibility === 'internal') {
        throw this.unsupported(
          'repos.internalVisibility',
          'Bitbucket Cloud has no internal visibility concept',
        );
      }
      body.is_private = input.visibility === 'private';
    }
    if (input.isTemplate !== undefined) this.warnDropped('repos.create', 'isTemplate');
    if (input.initializeWithReadme !== undefined) {
      this.warnDropped('repos.create', 'initializeWithReadme');
    }
    const dto = await this.sendJsonBody<BitbucketRepositoryDto>(
      'POST',
      this.repoPath({ owner: workspace, name: input.name }),
      body,
      'repos.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the repository creation response has no body');
    }
    return mapRepository(dto, this.rawOptions());
  }

  private async updateRepository(repo: string, input: UpdateRepoInput): Promise<Repo> {
    const ref = this.ref(repo);
    const body: Record<string, unknown> = {};
    if (input.description !== undefined) body.description = input.description;
    if (input.visibility !== undefined && input.visibility !== null) {
      if (input.visibility === 'internal') {
        throw this.unsupported(
          'repos.internalVisibility',
          'Bitbucket Cloud has no internal visibility concept',
        );
      }
      body.is_private = input.visibility === 'private';
    }
    if (
      input.defaultBranch !== undefined &&
      input.defaultBranch !== null &&
      input.defaultBranch !== ''
    ) {
      body.mainbranch = { name: input.defaultBranch };
    }
    if (input.homepage !== undefined) this.warnDropped('repos.update', 'homepage');
    if (input.topics !== undefined) this.warnDropped('repos.update', 'topics');
    const dto = await this.sendJsonBody<BitbucketRepositoryDto>(
      'PUT',
      this.repoPath(ref),
      body,
      'repos.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the repository update response has no body');
    }
    this.repositoryCache.set(`${ref.owner}/${ref.name}`, dto);
    return mapRepository(dto, this.rawOptions());
  }

  private async deleteRepository(repo: string): Promise<void> {
    const ref = this.ref(repo);
    this.requireDestructive('repos.delete', 'repos.delete');
    await this.request({ method: 'DELETE', path: this.repoPath(ref) }, 'repos.delete');
  }

  /* ------------------------------------------------------------------ */
  /* pull requests                                                       */
  /* ------------------------------------------------------------------ */

  private pullRequestPath(ref: { owner: string; name: string }, number: number): string {
    return `${this.repoPath(ref)}/pullrequests/${String(number)}`;
  }

  private async getPullRequest(repo: string, number: number): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const dto = await this.getJson<BitbucketPullRequestDto>(
      {
        method: 'GET',
        path: this.pullRequestPath(ref, n),
        query: { fields: GET_PULL_REQUEST_FIELDS },
      },
      'pullRequests.get',
    );
    return mapPullRequest(dto, this.contextFor(ref), this.rawOptions());
  }

  private async listPullRequests(
    repo: string,
    options: PullRequestListOptions = {},
  ): Promise<Page<PullRequest>> {
    const ref = this.ref(repo);
    if (options.cursor !== undefined) {
      // Continuations re-issue the opaque next URI verbatim; server-side state filters are
      // already baked into the recorded URI.
      const next = this.nextPageRequest(options.cursor);
      const response = await this.request(
        { method: 'GET', path: next.path, query: next.query },
        'pullRequests.list',
      );
      const page = parseJson<BitbucketPage<BitbucketPullRequestDto>>(response, 'pullRequests.list');
      return this.pullRequestPage(page, ref, options);
    }
    const request = resolveNumericPageRequest(
      HOST,
      options.limit === undefined ? {} : { limit: options.limit },
    );
    const states = listStates(options.state);
    const items: PullRequest[] = [];
    let next: string | undefined;
    // The wire `state` parameter is repeatable but HttpRequest.query is single-valued, so
    // multi-state lists issue one request per state and concatenate the pages.
    for (const state of states) {
      const query: Record<string, QueryValue> = {
        pagelen: String(request.limit),
        page: String(request.page),
        state,
        fields: LIST_FIELDS,
      };
      const page = await this.getJson<BitbucketPage<BitbucketPullRequestDto>>(
        { method: 'GET', path: `${this.repoPath(ref)}/pullrequests`, query },
        'pullRequests.list',
      );
      const mapped = pageValues(page).map((dto) =>
        mapPullRequest(dto, this.contextFor(ref), this.rawOptions()),
      );
      items.push(...mapped);
      if (typeof page.next === 'string' && page.next !== '') next = page.next;
    }
    return buildNextPage(HOST, this.filterPullRequests(items, options), next);
  }

  private filterPullRequests(items: PullRequest[], options: PullRequestListOptions): PullRequest[] {
    let filtered = items;
    if (options.draft !== undefined) {
      filtered = filtered.filter((item) => item.isDraft === options.draft);
    }
    if (options.head !== undefined) {
      filtered = filtered.filter((item) => item.sourceRef === options.head);
    }
    if (options.base !== undefined) {
      filtered = filtered.filter((item) => item.targetRef === options.base);
    }
    if (options.author !== undefined) {
      filtered = filtered.filter(
        (item) => item.author.login === options.author || item.author.id === options.author,
      );
    }
    return filtered;
  }

  private pullRequestPage(
    page: BitbucketPage<BitbucketPullRequestDto>,
    ref: { owner: string; name: string },
    options: PullRequestListOptions,
  ): Page<PullRequest> {
    const context = this.contextFor(ref);
    const items = pageValues(page).map((dto) => mapPullRequest(dto, context, this.rawOptions()));
    return buildNextPage(HOST, this.filterPullRequests(items, options), page.next ?? undefined);
  }

  private async createPullRequest(
    repo: string,
    input: CreatePullRequestInput,
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    if (input.assignees !== undefined) {
      throw this.rejectField(
        'assignees.set',
        'PullRequest.assignees',
        'pullRequests.create',
        'Bitbucket has no assignees API',
      );
    }
    if (input.labels !== undefined && input.labels.length > 0) {
      throw this.rejectField(
        'labels.setOnItem',
        'PullRequest.labels',
        'pullRequests.create',
        'Bitbucket has no label API',
      );
    }
    if (input.milestone !== undefined) {
      throw this.rejectField(
        'milestones.set',
        'PullRequest.milestone',
        'pullRequests.create',
        'Bitbucket has no milestone API',
      );
    }
    let targetRef = input.targetRef;
    if (targetRef === undefined || targetRef === '') {
      // Bitbucket defaults the destination to the repository main branch; fetch it because the
      // canonical input is branch-name-only (no repository qualifier is available).
      const dto = await this.repositoryDto(ref);
      targetRef = dto.mainbranch?.name ?? undefined;
    }
    if (targetRef === undefined || targetRef === '') {
      throw new ValidationError('the pull request needs a target branch', {
        details: {
          fields: { targetRef: 'must be provided when the repository has no default branch' },
        },
      });
    }
    const body: Record<string, unknown> = {
      title: input.title,
      source: { branch: { name: input.sourceRef } },
      destination: { branch: { name: targetRef } },
    };
    if (input.body !== undefined && input.body !== null && input.body !== '') {
      body.description = input.body;
    }
    if (input.isDraft !== undefined) body.draft = input.isDraft === true;
    if (input.reviewers !== undefined && input.reviewers.length > 0) {
      const reviewers = input.reviewers.map((reviewer) => {
        if (reviewer.login === undefined || reviewer.login === '') {
          if (reviewer.id === undefined || reviewer.id === '') {
            throw new ValidationError('the reviewer selector has neither login nor id', {
              details: { fields: { reviewers: 'must provide login or id' } },
            });
          }
          return { uuid: reviewer.id };
        }
        // Bitbucket create accepts reviewer UUIDs; logins cannot be resolved without an extra
        // user lookup, so the selector's id (the canonical Actor id, a Bitbucket UUID) is used
        // when only a login is present the reviewer must be pre-resolved by the caller.
        return { username: reviewer.login };
      });
      body.reviewers = reviewers;
    }
    const dto = await this.sendJsonBody<BitbucketPullRequestDto>(
      'POST',
      `${this.repoPath(ref)}/pullrequests`,
      body,
      'pullRequests.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the pull request creation response has no body');
    }
    return mapPullRequest(dto, this.contextFor(ref), this.rawOptions());
  }

  private async updatePullRequest(
    repo: string,
    number: number,
    input: UpdatePullRequestInput,
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    if (input.assignees !== undefined) {
      throw this.rejectField(
        'assignees.set',
        'PullRequest.assignees',
        'pullRequests.update',
        'Bitbucket has no assignees API',
      );
    }
    if (input.labels !== undefined && input.labels.length > 0) {
      throw this.rejectField(
        'labels.setOnItem',
        'PullRequest.labels',
        'pullRequests.update',
        'Bitbucket has no label API',
      );
    }
    if (input.milestone !== undefined) {
      throw this.rejectField(
        'milestones.set',
        'PullRequest.milestone',
        'pullRequests.update',
        'Bitbucket has no milestone API',
      );
    }
    if (input.isDraft !== undefined) {
      // Toggling the draft flag through PUT is unverified on Bitbucket; the capability matrix
      // declares draft create-time-only, so the mutation fails before any HTTP request.
      throw this.rejectField(
        'pullRequests.draft',
        'PullRequest.isDraft',
        'pullRequests.update',
        'Bitbucket accepts the draft flag on create only; PUT toggling is unverified',
      );
    }
    if (input.state === 'open') {
      throw this.unsupported(
        'pullRequests.reopen',
        'Bitbucket declined pull requests stay declined; there is no reopen endpoint',
      );
    }
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.description = input.body;
    if (input.targetRef !== undefined) {
      body.destination = { branch: { name: input.targetRef } };
    }
    const dto = await this.sendJsonBody<BitbucketPullRequestDto>(
      'PUT',
      this.pullRequestPath(ref, n),
      body,
      'pullRequests.update',
    );
    if (dto === undefined) return this.getPullRequest(repo, n);
    return mapPullRequest(dto, this.contextFor(ref), this.rawOptions());
  }

  private async mergePullRequest(
    repo: string,
    number: number,
    input: MergePullRequestInput = {},
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const method = input.method ?? 'merge';
    const operation =
      method === 'squash'
        ? 'pullRequests.mergeSquash'
        : method === 'rebase'
          ? 'pullRequests.mergeRebase'
          : 'pullRequests.merge';
    this.requireDestructive('pullRequests.merge', operation);
    const body: Record<string, unknown> = {
      type: 'pullrequest_merge_parameters',
      merge_strategy: mapMergeStrategy(method),
    };
    if (input.commitMessage !== undefined) body.message = input.commitMessage;
    if (input.deleteSourceBranch === true) body.close_source_branch = true;
    const response = await this.request(
      {
        method: 'POST',
        path: `${this.pullRequestPath(ref, n)}/merge`,
        query: { async: SYNC_MERGE_QUERY },
        body: JSON.stringify(body),
      },
      operation,
    );
    if (response.status === TASK_STATUS_PENDING) {
      const location = response.headers['location'];
      if (location === undefined || location === '') {
        throw new UpstreamError('the bitbucket async merge response has no Location header', {
          host: HOST,
          remote: this.remote,
          operation,
          status: response.status,
          details: { reason: '202 merge responses must carry a task-status Location link' },
        });
      }
      const taskPath = this.taskStatusPath(location, operation);
      await this.waitForTask(taskPath, operation);
    }
    const merged = await this.getPullRequest(repo, n);
    if (merged.state !== 'merged') {
      throw new UpstreamError(
        `the bitbucket merge finished but the pull request state is "${merged.state}"`,
        {
          host: HOST,
          remote: this.remote,
          operation,
          details: { reason: 'the pull request must read back as merged after a merge' },
        },
      );
    }
    return merged;
  }

  /**
   * Resolve the merge-task `Location` header to a relative request path. The link must be an
   * absolute http(s) URI under the configured API prefix: cross-origin or off-API task links are
   * rejected as upstream errors (spec §5.9), and because the transport rebuilds URLs from the
   * configured profile base, nothing from the header can ever reach a foreign host.
   */
  private taskStatusPath(location: string, operation: string): string {
    let url: URL;
    try {
      url = new URL(location);
    } catch {
      throw new UpstreamError('the bitbucket merge task Location is not an absolute URI', {
        host: HOST,
        remote: this.remote,
        operation,
        details: { reason: 'task-status links must be absolute URIs' },
      });
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new UpstreamError('the bitbucket merge task Location must use http or https', {
        host: HOST,
        remote: this.remote,
        operation,
      });
    }
    if (url.username !== '' || url.password !== '' || (url.hash !== '' && url.hash !== '#')) {
      throw new UpstreamError(
        'the bitbucket merge task Location must not contain credentials or fragments',
        {
          host: HOST,
          remote: this.remote,
          operation,
        },
      );
    }
    const prefix = this.apiPrefix();
    const path = url.pathname.replace(/\/+$/, '');
    if (!(path === prefix || path.startsWith(`${prefix}/`))) {
      throw new UpstreamError('the bitbucket merge task Location is outside the configured API', {
        host: HOST,
        remote: this.remote,
        operation,
        details: { reason: `task-status links must stay under ${prefix}` },
      });
    }
    return path.slice(prefix.length) || '/';
  }

  /** Poll a 202 task-status link until it terminates or the merge budget expires. */
  private async waitForTask(path: string, operation: string): Promise<void> {
    const budget = this.options.mergeWaitMs ?? DEFAULT_MERGE_WAIT_MS;
    const startedAt = Date.now();
    let attempt = 0;
    for (;;) {
      const response = await this.request({ method: 'GET', path }, operation);
      if (response.status !== TASK_STATUS_PENDING) {
        // request() already turned >=300 into errors; any other 2xx status terminates the task.
        return;
      }
      const remaining = budget - (Date.now() - startedAt);
      if (remaining <= 0) {
        throw new TimeoutError(
          `the bitbucket merge task did not finish within ${String(budget)}ms`,
          {
            host: HOST,
            remote: this.remote,
            operation,
            details: { timeoutMs: budget },
          },
        );
      }
      const backoff =
        MERGE_POLL_BACKOFF_MS[Math.min(attempt, MERGE_POLL_BACKOFF_MS.length - 1)] ??
        MERGE_POLL_BACKOFF_CAP_MS;
      const waitMs = Math.min(retryAfterMs(response) ?? backoff, remaining);
      attempt += 1;
      await sleep(waitMs);
    }
  }

  private async closePullRequest(repo: string, number: number): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    // Decline answers 200 with the declined pull request (and possibly 555 while the task
    // system is degraded — surfaced through the error layer, never auto-retried).
    const dto = await this.sendJsonBody<BitbucketPullRequestDto>(
      'POST',
      `${this.pullRequestPath(ref, n)}/decline`,
      { type: 'pullrequest' },
      'pullRequests.close',
    );
    if (dto === undefined) return this.getPullRequest(repo, n);
    return mapPullRequest(dto, this.contextFor(ref), this.rawOptions());
  }

  /* ------------------------------------------------------------------ */
  /* comments (pull-request comments only)                               */
  /* ------------------------------------------------------------------ */

  private commentParent(parent: ItemRef): number {
    if (parent.kind !== 'pull_request') {
      // Issue comments have no API on Bitbucket (CHANGE-3401): fail preflight, zero requests.
      throw this.unsupported(
        'comments.list',
        'Bitbucket supports pull-request comments only; issue-parent comment calls have no API',
      );
    }
    if (typeof parent.number === 'number') return this.pullRequestNumber(parent.number);
    const parsed = Number(parent.number);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      throw new ValidationError(`invalid pull request number "${String(parent.number)}"`, {
        details: { fields: { parent: 'number must be a positive integer' } },
      });
    }
    return parsed;
  }

  private async listComments(
    repo: string,
    parent: ItemRef,
    options: CommentListOptions = {},
  ): Promise<Page<Comment>> {
    const ref = this.ref(repo);
    const n = this.commentParent(parent);
    if (options.cursor !== undefined) {
      const next = this.nextPageRequest(options.cursor);
      const response = await this.request(
        { method: 'GET', path: next.path, query: next.query },
        'comments.list',
      );
      const page = parseJson<BitbucketPage<BitbucketCommentDto>>(response, 'comments.list');
      return this.commentPage(page, ref, n);
    }
    const request = resolveNumericPageRequest(
      HOST,
      options.limit === undefined ? {} : { limit: options.limit },
    );
    const page = await this.getJson<BitbucketPage<BitbucketCommentDto>>(
      {
        method: 'GET',
        path: `${this.pullRequestPath(ref, n)}/comments`,
        query: { pagelen: String(request.limit), page: String(request.page) },
      },
      'comments.list',
    );
    return this.commentPage(page, ref, n);
  }

  private commentPage(
    page: BitbucketPage<BitbucketCommentDto>,
    ref: { owner: string; name: string },
    pullRequestNumber: number,
  ): Page<Comment> {
    const context = this.contextFor(ref);
    const items = pageValues(page)
      // Inline diff-anchored comments are host-only review data, not canonical discussion.
      .filter((dto) => !bitbucketIsInlineComment(dto))
      .map((dto) => mapComment(dto, context, pullRequestNumber, this.rawOptions()));
    return buildNextPage(HOST, items, page.next ?? undefined);
  }

  private async getComment(repo: string, commentId: string): Promise<Comment> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    const dto = await this.getJson<BitbucketCommentDto>(
      { method: 'GET', path: `${this.repoPath(ref)}/pullrequests/comments/${id}` },
      'comments.get',
    );
    const number =
      dto.pullrequest?.id !== undefined && dto.pullrequest.id !== null
        ? this.pullRequestNumber(dto.pullrequest.id)
        : 0;
    return mapComment(dto, this.contextFor(ref), number, this.rawOptions());
  }

  private async createComment(
    repo: string,
    parent: ItemRef,
    input: CreateCommentInput,
  ): Promise<Comment> {
    const ref = this.ref(repo);
    const n = this.commentParent(parent);
    if (input.isInternal === true) {
      throw this.rejectField(
        'comments.internal',
        'Comment.isInternal',
        'comments.create',
        'Bitbucket has no internal comment flag',
      );
    }
    if (input.inReplyToId !== undefined) {
      // Reply creation posts top-level comments on Bitbucket; the linkage only exists on reads
      // (Comment.inReplyToId), so creating a reply degrades to a top-level comment.
      this.warnDropped('comments.create', 'inReplyToId');
    }
    const dto = await this.sendJsonBody<BitbucketCommentDto>(
      'POST',
      `${this.pullRequestPath(ref, n)}/comments`,
      { content: { raw: input.body } },
      'comments.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the comment creation response has no body');
    }
    return mapComment(dto, this.contextFor(ref), n, this.rawOptions());
  }

  private async updateComment(
    repo: string,
    commentId: string,
    input: UpdateCommentInput,
  ): Promise<Comment> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    const dto = await this.sendJsonBody<BitbucketCommentDto>(
      'PUT',
      `${this.repoPath(ref)}/pullrequests/comments/${id}`,
      { content: { raw: input.body } },
      'comments.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the comment update response has no body');
    }
    const number =
      dto.pullrequest?.id !== undefined && dto.pullrequest.id !== null
        ? this.pullRequestNumber(dto.pullrequest.id)
        : 0;
    return mapComment(dto, this.contextFor(ref), number, this.rawOptions());
  }

  private async deleteComment(repo: string, commentId: string): Promise<void> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    this.requireDestructive('comments.delete', 'comments.delete');
    await this.request(
      { method: 'DELETE', path: `${this.repoPath(ref)}/pullrequests/comments/${id}` },
      'comments.delete',
    );
  }
}

/** Adapter factory for the Bitbucket Cloud host (registration stays with the caller). */
export const bitbucketAdapterFactory: AdapterFactory = {
  host: HOST,
  capabilities() {
    return BITBUCKET_CAPABILITIES;
  },
  create(remote, transport, options) {
    return new BitbucketAdapter({ remote, transport, options });
  },
};

export { SOURCE as BITBUCKET_RAW_SOURCE };
