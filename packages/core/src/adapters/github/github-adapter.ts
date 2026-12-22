/**
 * The GitHub adapter — spec chapter 04 §5 and chapter 02 §6.
 *
 * One `Provider` bound to one remote (invariant I2). Every operation carries the operation id
 * of chapter 09 §6.1 in its doc comment; every endpoint is the GitHub column of chapter 02 §6
 * and chapter 04 §4.
 *
 * The adapter is transport-agnostic: it sends one `HttpRequest` per operation through the
 * injected `HttpTransport` and translates every non-2xx response into the canonical error
 * taxonomy through `fromTransportError` (`05` §8). GitHub-only behaviours are reported, not
 * emulated: `issues.lock` (with `lock_reason`), `issues.transfer`, issue types (org-level
 * `IssueType` objects, raw only) and repository-level watch (raw only).
 *
 * W15 (`04` §7): a pull request's labels and assignees go through the `/issues/{n}/…`
 * endpoints, because `PATCH /repos/{o}/{r}/pulls/{n}` cannot set them.
 */

import { resolveRepoRef, type ResolvedRemote } from '../../config/index.js';
import {
  CapabilityUnsupportedError,
  NotFoundError,
  ValidationError,
  fromHostError,
  fromTransportError,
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
  GITHUB_CAPABILITIES,
  type CapabilityId,
  type ProviderCapabilities,
  type RepositoryCapabilities,
  type RepositoryFeatureId,
} from '../../provider/capabilities.js';
import type {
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
import { numericIssueNumber, type IssueNumber } from '../../provider/selectors.js';
import type { HttpRequest, HttpTransport, HttpResponse } from '../../transport/index.js';
import type { RawEnvelope } from '../../model/index.js';
import {
  mapComment,
  type GithubCommentContext,
  type GithubCommentDto,
} from '../../mapping/github/map-comment.js';
import {
  isPullRequestPayload,
  mapIssue,
  type GithubIssueDto,
} from '../../mapping/github/map-issue.js';
import {
  mapLabel,
  type GithubLabelDto,
  type GithubRepoContext,
} from '../../mapping/github/map-label.js';
import {
  mapPullRequest,
  type GithubPullRequestDto,
} from '../../mapping/github/map-pull-request.js';
import { mapReadme, type GithubReadmeDto } from '../../mapping/github/map-readme.js';
import { mapRepository, type GithubRepositoryDto } from '../../mapping/github/map-repository.js';

/** The default page size of chapter 02 §6 (GitHub's own default). */
const DEFAULT_PER_PAGE = 30;
/** The largest page size GitHub accepts. */
const MAX_PER_PAGE = 100;

/**
 * Encode a list cursor: `grb_<base64url json>`.
 *
 * The payload is host-bound: a cursor issued for one host is never valid for
 * another (spec chapter 06 §9.3). The payload itself is undocumented, so the
 * binding stays an implementation detail of the adapter.
 */
export function encodeCursor(page: number, perPage: number): string {
  return `grb_${Buffer.from(JSON.stringify({ host: 'github', page, perPage })).toString('base64url')}`;
}

/**
 * Decode a list cursor; an unparseable cursor — or a cursor issued by another
 * host — is a validation error, never a retry (spec chapter 06 §9.3).
 */
export function decodeCursor(cursor: string): { page: number; perPage: number } {
  const prefix = 'grb_';
  if (!cursor.startsWith(prefix)) {
    throw new ValidationError('invalid cursor: not a bridge cursor');
  }
  try {
    const payload = JSON.parse(
      Buffer.from(cursor.slice(prefix.length), 'base64url').toString(),
    ) as { host?: unknown; page?: unknown; perPage?: unknown };
    const page = payload.page;
    const perPage = payload.perPage;
    if (typeof page !== 'number' || typeof perPage !== 'number' || page < 1 || perPage < 1) {
      throw new Error('bad cursor payload');
    }
    if (payload.host !== undefined && payload.host !== 'github') {
      throw new Error('foreign cursor');
    }
    return { page, perPage };
  } catch {
    throw new ValidationError('invalid cursor: not a bridge cursor');
  }
}

/** True when the response carries a `Link` header with a `rel="next"` page. */
function hasNextPage(response: HttpResponse): boolean {
  const link = response.headers['link'];
  return link !== undefined && link.includes('rel="next"');
}

/** The wait instruction of a `Retry-After` header, in milliseconds. */
function retryAfterMs(response: HttpResponse): number | undefined {
  const header = response.headers['retry-after'];
  if (header === undefined) return undefined;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.round(seconds * 1000);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTransportFailure(err: unknown): err is TransportErrorLike {
  return isRecord(err) && typeof err['kind'] === 'string';
}

function clampPerPage(limit: number | undefined): number {
  const perPage = limit ?? DEFAULT_PER_PAGE;
  return Math.min(Math.max(perPage, 1), MAX_PER_PAGE);
}

/** The sort field GitHub accepts, or `undefined` when the canonical field has no host name. */
function sortField(field: string | undefined): string | undefined {
  if (field === 'created' || field === 'updated' || field === 'pushed') return field;
  return undefined;
}

/**
 * The GitHub adapter — spec chapter 04 §4.6.
 */
export class GitHubAdapter implements Provider {
  readonly host = 'github' as const;
  readonly remote: string;
  readonly repos: RepoProvider;
  readonly pullRequests: PullRequestProvider;
  readonly issues: IssueProvider;
  readonly comments: CommentProvider;
  readonly labels: LabelProvider;

  private readonly resolved: ResolvedRemote;
  private readonly transport: HttpTransport;
  private readonly options: ProviderOptions;
  /** Repository payloads cached for the lifetime of the provider — chapter 04 §5.2. */
  private readonly repositoryCache = new Map<string, GithubRepositoryDto>();
  /** Login lookups of id-only actor selectors, cached per provider — chapter 04 §7 W2. */
  private readonly loginCache = new Map<string, string>();

  constructor(init: {
    remote: ResolvedRemote;
    transport: HttpTransport;
    options?: ProviderOptions;
  }) {
    this.resolved = init.remote;
    this.remote = init.remote.name;
    this.transport = init.transport;
    this.options = init.options ?? {};
    this.repos = new GitHubRepos(this);
    this.pullRequests = new GitHubPullRequests(this);
    this.issues = new GitHubIssues(this);
    this.comments = new GitHubComments(this);
    this.labels = new GitHubLabels(this);
  }

  /** The static capability descriptor of the host — no I/O (`provider.capabilities`). */
  capabilities(): ProviderCapabilities {
    return GITHUB_CAPABILITIES;
  }

  /**
   * Repository-scoped runtime features (`provider.repositoryCapabilities`).
   *
   * GitHub: `has_issues`, `has_wiki` and `has_discussions` from the repository payload; pull
   * requests, labels and milestones are always available.
   */
  async repositoryCapabilities(repo: string): Promise<RepositoryCapabilities> {
    const dto = await this.repositoryDto(repo);
    const features = {
      issues: dto.has_issues === true,
      pullRequests: true,
      labels: true,
      milestones: true,
      discussions: dto.has_discussions === true,
      wiki: dto.has_wiki === true,
    };
    const unavailable: Array<{ feature: RepositoryFeatureId; reason: string }> = [];
    if (!features.issues) {
      unavailable.push({ feature: 'issues', reason: 'the repository has issues disabled' });
    }
    if (!features.discussions) {
      unavailable.push({
        feature: 'discussions',
        reason: 'the repository has discussions disabled',
      });
    }
    if (!features.wiki) {
      unavailable.push({ feature: 'wiki', reason: 'the repository has the wiki disabled' });
    }
    return { host: 'github', repo: `${dto.full_name}`, features, unavailable };
  }

  /** The last observed rate-limit state of the host — chapter 05 §6.1 (`provider.rateLimit`). */
  rateLimit() {
    return this.transport.rateLimit();
  }

  // ------------------------------------------------------------------ internals
  // The five provider objects below are separate classes; they use these helpers.

  /** Fetch (and cache) the repository payload — the one GET chapter 04 §5.2 fixes. */
  async repositoryDto(repo: string): Promise<GithubRepositoryDto> {
    const uid = this.uidOf(repo);
    const cached = this.repositoryCache.get(uid);
    if (cached !== undefined) return cached;
    const ref = resolveRepoRef(repo, this.resolved);
    const dto = await this.getJson<GithubRepositoryDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}` },
      'provider.repositoryCapabilities',
    );
    this.repositoryCache.set(uid, dto);
    return dto;
  }

  /** Remember a repository payload so later mappings can fill `RepoRef.id`. */
  cacheRepository(dto: GithubRepositoryDto): void {
    this.repositoryCache.set(dto.full_name, dto);
  }

  get includeRaw(): boolean {
    return this.options.includeRaw === true;
  }

  /** The mapping context of a repository — chapter 02 §5. */
  ctx(coordinates: { owner: string; name: string }, payload?: unknown): GithubRepoContext {
    const uid = `${coordinates.owner}/${coordinates.name}`;
    const cached = this.repositoryCache.get(uid);
    const context: GithubRepoContext = {
      owner: coordinates.owner,
      name: coordinates.name,
      ...(cached === undefined ? {} : { repoId: String(cached.id), repoUrl: cached.html_url }),
    };
    if (this.includeRaw && payload !== undefined) context.raw = this.envelope(payload);
    return context;
  }

  /** The `raw` option of the repository mapping, when `includeRaw` is on. */
  rawOption(payload: unknown): { raw: ReturnType<GitHubAdapter['envelope']> } | undefined {
    return this.includeRaw ? { raw: this.envelope(payload) } : undefined;
  }

  /** The `raw` envelope of chapter 02 §4 rule 10 — the unmodified host payload. */
  private envelope(payload: unknown): RawEnvelope {
    return {
      host: 'github',
      source: 'github.rest',
      payload: payload as Record<string, unknown>,
      fetchedAt: new Date().toISOString(),
    };
  }

  /** The `owner/name` uid of a canonical repository reference. */
  uidOf(repo: string): string {
    const ref = resolveRepoRef(repo, this.resolved);
    return `${ref.owner}/${ref.name}`;
  }

  /** Resolve a canonical repository reference — chapter 03 §4. */
  ref(repo: string): { owner: string; name: string; account: string } {
    const resolved = resolveRepoRef(repo, this.resolved);
    return { owner: resolved.owner, name: resolved.name, account: resolved.account };
  }

  /**
   * Send one request and translate every failure — chapter 05 §8. The adapter never touches
   * auth or standard headers: the transport owns them.
   */
  async request(req: Omit<HttpRequest, 'headers'>, operation: string): Promise<HttpResponse> {
    let response: HttpResponse;
    try {
      response = await this.transport.request({ ...req, headers: {} });
    } catch (err) {
      if (isTransportFailure(err)) {
        throw fromTransportError(err, { host: 'github', remote: this.remote, operation });
      }
      throw err;
    }
    if (response.status >= 300) {
      throw this.translate(response, req.method, req.path, operation);
    }
    return response;
  }

  /**
   * Translate a non-2xx response into the canonical taxonomy — chapter 09 §5.
   *
   * The host-failure table lives in one place (`fromHostError`), so the secondary-rate-limit
   * rule of R2 applies here too: a 403 whose body mentions a rate limit is a `RateLimitError`,
   * not a permission failure.
   */
  private translate(
    response: HttpResponse,
    method: string,
    path: string,
    operation: string,
  ): Error {
    let body: unknown;
    let rawText: string | undefined;
    try {
      body = response.json();
    } catch {
      body = undefined;
      try {
        rawText = new TextDecoder().decode(response.body);
      } catch {
        rawText = undefined;
      }
    }
    return fromHostError({
      host: 'github',
      status: response.status,
      method,
      path,
      body,
      ...(rawText === undefined ? {} : { rawText }),
      ...(retryAfterMs(response) === undefined ? {} : { retryAfterMs: retryAfterMs(response) }),
      requestId: response.requestId,
      rateLimit: this.transport.rateLimit(),
      operation,
      remote: this.remote,
      attempts: response.attempts,
    });
  }

  /** GET + parse. */
  async getJson<T>(req: Omit<HttpRequest, 'headers'>, operation: string): Promise<T> {
    const response = await this.request(req, operation);
    return parseJson<T>(response, operation);
  }

  /** Send with a JSON body; `undefined` when the host answers without one. */
  async sendJson<T>(
    method: HttpRequest['method'],
    path: string,
    body: unknown,
    operation: string,
  ): Promise<T | undefined> {
    const response = await this.request(
      { method, path, body: JSON.stringify(body ?? {}) },
      operation,
    );
    if (response.body.length === 0) return undefined;
    return parseJson<T>(response, operation);
  }

  /** The destructive-operation gate of chapter 04 §7 W13. */
  requireDestructive(capability: CapabilityId, operation: string): void {
    if (this.options.allowDestructive === true) return;
    throw new CapabilityUnsupportedError(
      `${operation} is destructive; pass allowDestructive to enable it`,
      {
        host: 'github',
        capability,
        reason: 'disabled',
        scope: 'host',
        remote: this.remote,
        operation,
        note: 'destructive operations need ProviderOptions.allowDestructive',
      },
    );
  }

  /** A required canonical field GitHub cannot represent — chapter 04 §7 W3. */
  rejectField(capability: CapabilityId, field: string, operation: string): void {
    throw new CapabilityUnsupportedError(`${field} is not supported on github`, {
      host: 'github',
      capability,
      reason: 'field',
      scope: 'host',
      remote: this.remote,
      operation,
      field,
      note: 'GitHub cannot represent this field; the request was not sent',
    });
  }

  /**
   * The W4 note for an optional field GitHub cannot represent (chapter 04 §4.6).
   *
   * The `ProviderOptions` carry no logger, so the call sites stay silent and the note is
   * returned for a caller that has one. The dropped field itself is documented at the call site.
   */
  warnDropped(operation: string, field: string): string {
    return `${operation}: ${field}`;
  }

  /** Resolve actor selectors to GitHub logins — chapter 04 §7 W2. */
  async logins(operation: string, selectors: readonly ActorSelector[]): Promise<string[]> {
    const logins: string[] = [];
    for (const selector of selectors) {
      if (selector.login !== undefined && selector.login !== '') {
        logins.push(selector.login);
        continue;
      }
      if (selector.id === undefined) continue;
      const cached = this.loginCache.get(selector.id);
      if (cached !== undefined) {
        logins.push(cached);
        continue;
      }
      const user = await this.getJson<{ login: string }>(
        { method: 'GET', path: `/users/${selector.id}` },
        operation,
      );
      this.loginCache.set(selector.id, user.login);
      logins.push(user.login);
    }
    return logins;
  }

  /** The milestone selector as a GitHub body field — chapter 04 §7 W2. */
  milestoneNumber(selector: MilestoneSelector | null | undefined): number | null | undefined {
    if (selector === null || selector === undefined) return null;
    if (selector.number !== undefined) return selector.number;
    if (selector.id !== undefined) return Number(selector.id);
    return undefined;
  }

  /** List one page, decoding the canonical cursor and encoding the next one. */
  async listPage<T>(
    build: (query: Record<string, string>) => Omit<HttpRequest, 'headers'>,
    options: { limit?: number | undefined; cursor?: string | undefined },
    operation: string,
  ): Promise<Page<T>> {
    const perPage = clampPerPage(options.limit);
    const page = options.cursor === undefined ? 1 : decodeCursor(options.cursor).page;
    const response = await this.request(
      build({ per_page: String(perPage), page: String(page) }),
      operation,
    );
    const payload = parseJson<T[]>(response, operation);
    const items = Array.isArray(payload) ? payload : [];
    const result: Page<T> = { items };
    if (hasNextPage(response) || items.length >= perPage) {
      result.cursor = encodeCursor(page + 1, perPage);
    }
    return result;
  }

  /** The shared colour rule of chapter 04 §7 W9. */
  static color = (value: string | null | undefined): string | undefined => {
    if (value === null || value === undefined) return undefined;
    return value.replace(/^#/, '').toUpperCase();
  };

  /** The shared label-name rule: GitHub addresses labels by bare name — chapter 04 §7 W16. */
  static labelName = (label: LabelSelector): string => {
    return label.replace(/^#/, '');
  };
}

function parseJson<T>(response: HttpResponse, operation: string): T {
  if (response.body.length === 0) {
    throw new ValidationError(`the ${operation} response of ${response.status} has no body`);
  }
  return response.json<T>();
}

/** Map repository DTOs, attaching `raw` only when `includeRaw` is on. */
function mapRepoList(adapter: GitHubAdapter, dtos: readonly GithubRepositoryDto[]): Repo[] {
  return dtos.map((dto) => mapRepository(dto, adapter.rawOption(dto)));
}

/* -------------------------------------------------------------------------- */
/* repositories                                                                */
/* -------------------------------------------------------------------------- */

class GitHubRepos implements RepoProvider {
  constructor(private readonly adapter: GitHubAdapter) {}

  /** GET /repos/{owner}/{repo} (`repos.get`). */
  async get(repo: string): Promise<Repo> {
    const ref = this.adapter.ref(repo);
    const dto = await this.adapter.getJson<GithubRepositoryDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}` },
      'repos.get',
    );
    this.adapter.cacheRepository(dto);
    return mapRepository(dto, this.adapter.rawOption(dto));
  }

  /** GET /user/repos, /users/{user}/repos or /search/repositories (`repos.list`). */
  async list(options: RepoListOptions = {}): Promise<Page<Repo>> {
    const scope = options.scope ?? 'all';
    const affiliation =
      scope === 'owned'
        ? 'owner'
        : scope === 'member'
          ? 'collaborator,organization_member'
          : 'owner,collaborator,organization_member';
    const sort = sortField(options.order?.field);
    const direction = options.order?.direction ?? 'desc';

    if (options.query !== undefined) {
      const qualifier = options.account === undefined ? '' : ` user:${options.account}`;
      const perPage = clampPerPage(options.limit);
      const page = options.cursor === undefined ? 1 : decodeCursor(options.cursor).page;
      const response = await this.adapter.request(
        {
          method: 'GET',
          path: '/search/repositories',
          query: {
            q: `${options.query}${qualifier}`,
            per_page: String(perPage),
            page: String(page),
            ...(sort === undefined ? {} : { sort }),
            order: direction,
          },
        },
        'repos.list',
      );
      const payload = response.json<{ items?: GithubRepositoryDto[] }>();
      const items = mapRepoList(this.adapter, payload.items ?? []);
      const result: Page<Repo> = { items };
      if (items.length >= perPage) result.cursor = encodeCursor(page + 1, perPage);
      return result;
    }

    const path = options.account === undefined ? '/user/repos' : `/users/${options.account}/repos`;
    const page = await this.adapter.listPage<GithubRepositoryDto>(
      (query) => ({
        method: 'GET',
        path,
        query: {
          ...query,
          ...(options.account === undefined ? { affiliation } : {}),
          ...(sort === undefined ? {} : { sort }),
          order: direction,
        },
      }),
      options,
      'repos.list',
    );
    return {
      items: mapRepoList(this.adapter, page.items),
      ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
    };
  }

  /** POST /orgs/{org}/repos, or POST /user/repos without an owner (`repos.create`). */
  async create(input: CreateRepoInput): Promise<Repo> {
    const path = input.owner === undefined ? '/user/repos' : `/orgs/${input.owner}/repos`;
    if (input.visibility === 'internal')
      this.adapter.warnDropped('repos.create', 'Visibility.internal');
    const dto = await this.adapter.sendJson<GithubRepositoryDto>(
      'POST',
      path,
      {
        name: input.name,
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.visibility === undefined ? {} : { private: input.visibility !== 'public' }),
        ...(input.isTemplate === undefined ? {} : { is_template: input.isTemplate }),
        ...(input.initializeWithReadme === undefined
          ? {}
          : { auto_init: input.initializeWithReadme }),
      },
      'repos.create',
    );
    if (dto === undefined)
      throw new ValidationError('the repository creation response has no body');
    return mapRepository(dto, this.adapter.rawOption(dto));
  }

  /** PATCH /repos/{owner}/{repo}, then re-fetch (`repos.update`). */
  async update(repo: string, input: UpdateRepoInput): Promise<Repo> {
    const ref = this.adapter.ref(repo);
    if (input.visibility === 'internal')
      this.adapter.warnDropped('repos.update', 'Visibility.internal');
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}`,
      {
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.visibility === undefined ? {} : { private: input.visibility !== 'public' }),
        ...(input.defaultBranch === undefined ? {} : { default_branch: input.defaultBranch }),
        ...(input.homepage === undefined ? {} : { homepage: input.homepage }),
        ...(input.topics === undefined ? {} : { topics: input.topics }),
      },
      'repos.update',
    );
    return this.get(repo);
  }

  /** PATCH /repos/{owner}/{repo} {archived:true}, then re-fetch (`repos.archive`). */
  async archive(repo: string): Promise<Repo> {
    return this.setArchived(repo, true, 'repos.archive');
  }

  /** PATCH /repos/{owner}/{repo} {archived:false}, then re-fetch (`repos.unarchive`). */
  async unarchive(repo: string): Promise<Repo> {
    return this.setArchived(repo, false, 'repos.unarchive');
  }

  /** DELETE /repos/{owner}/{repo}; destructive (`repos.delete`). */
  async delete(repo: string): Promise<void> {
    this.adapter.requireDestructive('repos.delete', 'repos.delete');
    const ref = this.adapter.ref(repo);
    await this.adapter.request(
      { method: 'DELETE', path: `/repos/${ref.owner}/${ref.name}` },
      'repos.delete',
    );
  }

  /**
   * GET /repos/{owner}/{repo}/readme (`repos.readme`).
   *
   * The endpoint answers the file GitHub would render for the repository — the first README
   * found on the default branch — so the path is not fixed and comes back in the payload.
   */
  async readme(repo: string, options: ReadmeOptions = {}): Promise<RepoReadme> {
    const ref = this.adapter.ref(repo);
    const dto = await this.adapter.getJson<GithubReadmeDto>(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/readme`,
        ...(options.ref === undefined ? {} : { query: { ref: options.ref } }),
      },
      'repos.readme',
    );
    return mapReadme(dto);
  }

  private async setArchived(repo: string, archived: boolean, operation: string): Promise<Repo> {
    const ref = this.adapter.ref(repo);
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}`,
      { archived },
      operation,
    );
    return this.get(repo);
  }
}

/* -------------------------------------------------------------------------- */
/* pull requests                                                               */
/* -------------------------------------------------------------------------- */

class GitHubPullRequests implements PullRequestProvider {
  constructor(private readonly adapter: GitHubAdapter) {}

  /** GET /repos/{owner}/{repo}/pulls/{number} (`pullRequests.get`). */
  async get(repo: string, number: number): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    const dto = await this.adapter.getJson<GithubPullRequestDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/pulls/${number}` },
      'pullRequests.get',
    );
    return mapPullRequest(dto, this.adapter.ctx(ref, dto));
  }

  /** GET /repos/{owner}/{repo}/pulls (`pullRequests.list`). */
  async list(repo: string, options: PullRequestListOptions = {}): Promise<Page<PullRequest>> {
    const ref = this.adapter.ref(repo);
    // GitHub's list has no `merged` state; closed pages are filtered client-side.
    const state =
      options.state === undefined || options.state === 'merged' ? 'closed' : options.state;
    const sort = sortField(options.order?.field);
    const direction = options.order?.direction ?? 'desc';
    const page = await this.adapter.listPage<GithubPullRequestDto>(
      (query) => ({
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/pulls`,
        query: {
          ...query,
          state,
          ...(options.head === undefined ? {} : { head: options.head }),
          ...(options.base === undefined ? {} : { base: options.base }),
          ...(options.labels === undefined ? {} : { labels: options.labels.join(',') }),
          ...(sort === undefined ? {} : { sort }),
          order: direction,
        },
      }),
      options,
      'pullRequests.list',
    );
    let items = page.items.map((dto) => mapPullRequest(dto, this.adapter.ctx(ref, dto)));
    if (options.state === 'merged') items = items.filter((pr) => pr.state === 'merged');
    if (options.draft !== undefined) items = items.filter((pr) => pr.isDraft === options.draft);
    if (options.author !== undefined) {
      items = items.filter((pr) => pr.author.login === options.author);
    }
    if (options.labels !== undefined) {
      const wanted = new Set(options.labels);
      items = items.filter((pr) => pr.labels.some((label) => wanted.has(label.name)));
    }
    return { items, ...(page.cursor === undefined ? {} : { cursor: page.cursor }) };
  }

  /** POST /repos/{owner}/{repo}/pulls, then the W15 side writes (`pullRequests.create`). */
  async create(repo: string, input: CreatePullRequestInput): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    const dto = await this.adapter.sendJson<GithubPullRequestDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/pulls`,
      {
        title: input.title,
        ...(input.body === undefined ? {} : { body: input.body }),
        head: input.sourceRef,
        ...(input.targetRef === undefined ? {} : { base: input.targetRef }),
        ...(input.isDraft === undefined ? {} : { draft: input.isDraft }),
      },
      'pullRequests.create',
    );
    if (dto === undefined)
      throw new ValidationError('the pull request creation response has no body');
    const hasSideWrites =
      input.reviewers !== undefined ||
      input.labels !== undefined ||
      input.assignees !== undefined ||
      input.milestone !== undefined;
    if (!hasSideWrites) return mapPullRequest(dto, this.adapter.ctx(ref, dto));
    await this.applySideWrites(
      ref,
      dto.number,
      input.reviewers,
      input.labels,
      input.assignees,
      input.milestone,
    );
    return this.get(repo, dto.number);
  }

  /** PATCH /repos/{owner}/{repo}/pulls/{number}, then re-fetch (`pullRequests.update`). */
  async update(repo: string, number: number, input: UpdatePullRequestInput): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${number}`,
      {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.body === undefined ? {} : { body: input.body }),
        ...(input.targetRef === undefined ? {} : { base: input.targetRef }),
        ...(input.isDraft === undefined ? {} : { draft: input.isDraft }),
        ...(input.state === undefined ? {} : { state: input.state }),
      },
      'pullRequests.update',
    );
    if (
      input.labels !== undefined ||
      input.assignees !== undefined ||
      input.milestone !== undefined
    ) {
      await this.applySideWrites(
        ref,
        number,
        undefined,
        input.labels,
        input.assignees,
        input.milestone,
      );
    }
    return this.get(repo, number);
  }

  /** PUT /repos/{owner}/{repo}/pulls/{number}/merge, then re-fetch (`pullRequests.merge`). */
  async merge(
    repo: string,
    number: number,
    input: MergePullRequestInput = {},
  ): Promise<PullRequest> {
    this.adapter.requireDestructive('pullRequests.merge', 'pullRequests.merge');
    if (input.deleteSourceBranch !== undefined) {
      this.adapter.warnDropped('pullRequests.merge', 'deleteSourceBranch');
    }
    const ref = this.adapter.ref(repo);
    await this.adapter.sendJson(
      'PUT',
      `/repos/${ref.owner}/${ref.name}/pulls/${number}/merge`,
      {
        ...(input.commitMessage === undefined ? {} : { commit_message: input.commitMessage }),
        ...(input.method === undefined ? {} : { merge_method: input.method }),
      },
      'pullRequests.merge',
    );
    return this.get(repo, number);
  }

  /** PATCH … {state:'closed'}, then re-fetch (`pullRequests.close`). */
  async close(repo: string, number: number): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${number}`,
      { state: 'closed' },
      'pullRequests.close',
    );
    return this.get(repo, number);
  }

  /** PATCH … {state:'open'}, then re-fetch (`pullRequests.reopen`). */
  async reopen(repo: string, number: number): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${number}`,
      { state: 'open' },
      'pullRequests.reopen',
    );
    return this.get(repo, number);
  }

  /** POST /repos/{owner}/{repo}/pulls/{number}/requested_reviewers (`pullRequests.requestReviewers`). */
  async requestReviewers(
    repo: string,
    number: number,
    reviewers: ActorSelector[],
  ): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    const logins = await this.adapter.logins('pullRequests.requestReviewers', reviewers);
    await this.adapter.sendJson(
      'POST',
      `/repos/${ref.owner}/${ref.name}/pulls/${number}/requested_reviewers`,
      { reviewers: logins },
      'pullRequests.requestReviewers',
    );
    return this.get(repo, number);
  }

  /** PUT /repos/{owner}/{repo}/issues/{number}/labels, replace-all (`pullRequests.setLabels`). */
  async setLabels(repo: string, number: number, labels: LabelSelector[]): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    await this.adapter.sendJson(
      'PUT',
      `/repos/${ref.owner}/${ref.name}/issues/${number}/labels`,
      { labels: labels.map(GitHubAdapter.labelName) },
      'pullRequests.setLabels',
    );
    return this.get(repo, number);
  }

  /**
   * POST/DELETE /repos/{owner}/{repo}/issues/{number}/assignees, diffed against the current
   * state so the result matches the canonical input exactly (`pullRequests.setAssignees`).
   */
  async setAssignees(
    repo: string,
    number: number,
    assignees: ActorSelector[],
  ): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    const wanted = await this.adapter.logins('pullRequests.setAssignees', assignees);
    const current = await this.adapter.getJson<GithubIssueDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/issues/${number}` },
      'pullRequests.setAssignees',
    );
    const currentLogins = (current.assignees ?? []).map((a) => a.login);
    const wantedSet = new Set(wanted);
    const add = wanted.filter((login) => !currentLogins.includes(login));
    const remove = currentLogins.filter((login) => !wantedSet.has(login));
    const base = `/repos/${ref.owner}/${ref.name}/issues/${number}/assignees`;
    if (add.length > 0) {
      await this.adapter.sendJson('POST', base, { assignees: add }, 'pullRequests.setAssignees');
    }
    if (remove.length > 0) {
      await this.adapter.request(
        { method: 'DELETE', path: base, body: JSON.stringify({ assignees: remove }) },
        'pullRequests.setAssignees',
      );
    }
    return this.get(repo, number);
  }

  /** PATCH /repos/{owner}/{repo}/issues/{number} {milestone} (`pullRequests.setMilestone`). */
  async setMilestone(
    repo: string,
    number: number,
    milestone: MilestoneSelector | null,
  ): Promise<PullRequest> {
    return this.setIssueMilestone(repo, number, milestone, 'pullRequests.setMilestone');
  }

  /** The shared milestone write — a pull request's milestone goes through the issue endpoint. */
  private async setIssueMilestone(
    repo: string,
    number: number,
    milestone: MilestoneSelector | null,
    operation: string,
  ): Promise<PullRequest> {
    const ref = this.adapter.ref(repo);
    const milestoneNumber = this.adapter.milestoneNumber(milestone);
    if (milestoneNumber === undefined) {
      throw new ValidationError('the milestone selector carries no number or id');
    }
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/issues/${number}`,
      { milestone: milestoneNumber },
      operation,
    );
    return this.get(repo, number);
  }

  /** The W15 side writes of a pull-request create/update. */
  private async applySideWrites(
    ref: { owner: string; name: string },
    number: number,
    reviewers: ActorSelector[] | undefined,
    labels: LabelSelector[] | undefined,
    assignees: ActorSelector[] | undefined,
    milestone: MilestoneSelector | null | undefined,
  ): Promise<void> {
    const base = `/repos/${ref.owner}/${ref.name}`;
    if (labels !== undefined) {
      await this.adapter.sendJson(
        'PUT',
        `${base}/issues/${number}/labels`,
        { labels: labels.map(GitHubAdapter.labelName) },
        'pullRequests.update',
      );
    }
    if (assignees !== undefined) {
      const logins = await this.adapter.logins('pullRequests.update', assignees);
      if (logins.length > 0) {
        await this.adapter.sendJson(
          'POST',
          `${base}/issues/${number}/assignees`,
          { assignees: logins },
          'pullRequests.update',
        );
      }
    }
    if (reviewers !== undefined) {
      const logins = await this.adapter.logins('pullRequests.update', reviewers);
      if (logins.length > 0) {
        await this.adapter.sendJson(
          'POST',
          `${base}/pulls/${number}/requested_reviewers`,
          { reviewers: logins },
          'pullRequests.update',
        );
      }
    }
    if (milestone !== undefined) {
      const milestoneNumber = this.adapter.milestoneNumber(milestone);
      if (milestoneNumber !== undefined) {
        await this.adapter.sendJson(
          'PATCH',
          `${base}/issues/${number}`,
          { milestone: milestoneNumber },
          'pullRequests.update',
        );
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* issues                                                                      */
/* -------------------------------------------------------------------------- */

class GitHubIssues implements IssueProvider {
  constructor(private readonly adapter: GitHubAdapter) {}

  private issueNumber(number: IssueNumber): number {
    return numericIssueNumber('github', number);
  }

  /** GET /repos/{owner}/{repo}/issues/{number} (`issues.get`). */
  async get(repo: string, number: IssueNumber): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    const dto = await this.adapter.getJson<GithubIssueDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/issues/${n}` },
      'issues.get',
    );
    return this.map(ref, dto, 'issues.get');
  }

  /** GET /repos/{owner}/{repo}/issues, PRs filtered out (`issues.list`). */
  async list(repo: string, options: IssueListOptions = {}): Promise<Page<Issue>> {
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    const sort = sortField(options.order?.field);
    const direction = options.order?.direction ?? 'desc';
    const page =
      options.search === undefined
        ? await this.adapter.listPage<GithubIssueDto>(
            (query) => ({
              method: 'GET',
              path: `/repos/${ref.owner}/${ref.name}/issues`,
              query: {
                ...query,
                state: options.state ?? 'open',
                ...(options.labels === undefined ? {} : { labels: options.labels.join(',') }),
                ...(options.assignee?.login === undefined
                  ? {}
                  : { assignee: options.assignee.login }),
                ...(options.since === undefined ? {} : { since: options.since }),
                ...(sort === undefined ? {} : { sort }),
                order: direction,
              },
            }),
            options,
            'issues.list',
          )
        : await this.search(ref, options);
    const items = page.items
      .filter((dto) => !isPullRequestPayload(dto))
      .map((dto) => mapIssue(dto, this.adapter.ctx(ref, dto)));
    return { items, ...(page.cursor === undefined ? {} : { cursor: page.cursor }) };
  }

  /** GET /search/issues?q=repo:{owner}/{name}+is:issue+{search} — `hostSideSearch`. */
  private async search(
    ref: { owner: string; name: string },
    options: IssueListOptions,
  ): Promise<Page<GithubIssueDto>> {
    const perPage = Math.min(Math.max(options.limit ?? 30, 1), 100);
    const page = options.cursor === undefined ? 1 : decodeCursor(options.cursor).page;
    const sort = sortField(options.order?.field);
    const response = await this.adapter.request(
      {
        method: 'GET',
        path: '/search/issues',
        query: {
          q: `repo:${ref.owner}/${ref.name} is:issue ${options.search ?? ''}`.trim(),
          per_page: String(perPage),
          page: String(page),
          ...(sort === undefined ? {} : { sort }),
          order: options.order?.direction ?? 'desc',
        },
      },
      'issues.list',
    );
    const payload = response.json<{ items?: GithubIssueDto[] }>();
    const items = payload.items ?? [];
    const result: Page<GithubIssueDto> = { items };
    if (items.length >= perPage) result.cursor = encodeCursor(page + 1, perPage);
    return result;
  }

  /** POST /repos/{owner}/{repo}/issues (`issues.create`). */
  async create(repo: string, input: CreateIssueInput): Promise<Issue> {
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    if (input.isInternal === true) {
      this.adapter.rejectField('issues.internal', 'isInternal', 'issues.create');
    }
    if (input.dueOn !== undefined) {
      this.adapter.rejectField('issues.dueDate', 'dueOn', 'issues.create');
    }
    const dto = await this.adapter.sendJson<GithubIssueDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/issues`,
      {
        title: input.title,
        ...(input.body === undefined ? {} : { body: input.body }),
        ...(input.assignees === undefined
          ? {}
          : {
              assignees: await this.adapter.logins('issues.create', input.assignees),
            }),
        ...(input.labels === undefined
          ? {}
          : { labels: input.labels.map(GitHubAdapter.labelName) }),
        ...(input.milestone === undefined
          ? {}
          : { milestone: this.adapter.milestoneNumber(input.milestone) }),
      },
      'issues.create',
    );
    if (dto === undefined) throw new ValidationError('the issue creation response has no body');
    return this.map(ref, dto, 'issues.create');
  }

  /** PATCH /repos/{owner}/{repo}/issues/{number}, then re-fetch (`issues.update`). */
  async update(repo: string, number: IssueNumber, input: UpdateIssueInput): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    if (input.isInternal === true) {
      this.adapter.rejectField('issues.internal', 'isInternal', 'issues.update');
    }
    if (input.dueOn !== undefined) {
      this.adapter.rejectField('issues.dueDate', 'dueOn', 'issues.update');
    }
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/issues/${n}`,
      {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.body === undefined ? {} : { body: input.body }),
        ...(input.state === undefined ? {} : { state: input.state }),
        ...(input.stateReason === undefined ? {} : { state_reason: input.stateReason }),
        ...(input.labels === undefined
          ? {}
          : { labels: input.labels.map(GitHubAdapter.labelName) }),
        ...(input.assignees === undefined
          ? {}
          : { assignees: await this.adapter.logins('issues.update', input.assignees) }),
        ...(input.milestone === undefined
          ? {}
          : { milestone: this.adapter.milestoneNumber(input.milestone) }),
      },
      'issues.update',
    );
    return this.get(repo, n);
  }

  /** PATCH … {state:'closed', state_reason}, then re-fetch (`issues.close`). */
  async close(repo: string, number: IssueNumber, reason?: StateReason): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/issues/${n}`,
      { state: 'closed', ...(reason === undefined ? {} : { state_reason: reason }) },
      'issues.close',
    );
    return this.get(repo, n);
  }

  /** PATCH … {state:'open'}, then re-fetch (`issues.reopen`). */
  async reopen(repo: string, number: IssueNumber): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/issues/${n}`,
      { state: 'open' },
      'issues.reopen',
    );
    return this.get(repo, n);
  }

  /** PUT /repos/{owner}/{repo}/issues/{number}/lock; DELETE unlocks (`issues.lock`). */
  async lock(repo: string, number: IssueNumber, locked: boolean): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    const path = `/repos/${ref.owner}/${ref.name}/issues/${n}/lock`;
    if (locked) {
      await this.adapter.sendJson('PUT', path, {}, 'issues.lock');
    } else {
      await this.adapter.request({ method: 'DELETE', path }, 'issues.lock');
    }
    return this.get(repo, n);
  }

  /** POST /repos/{owner}/{repo}/issues/{number}/transfer (`issues.transfer`). */
  async transfer(repo: string, number: IssueNumber, toRepo: string): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    const to = this.adapter.ref(toRepo);
    const dto = await this.adapter.sendJson<GithubIssueDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/issues/${n}/transfer`,
      { new_repository: to.name },
      'issues.transfer',
    );
    if (dto === undefined) throw new ValidationError('the issue transfer response has no body');
    return mapIssue(dto, this.adapter.ctx(to, dto));
  }

  /** PUT /repos/{owner}/{repo}/issues/{number}/labels, replace-all (`issues.setLabels`). */
  async setLabels(repo: string, number: IssueNumber, labels: LabelSelector[]): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    await this.adapter.sendJson(
      'PUT',
      `/repos/${ref.owner}/${ref.name}/issues/${n}/labels`,
      { labels: labels.map(GitHubAdapter.labelName) },
      'issues.setLabels',
    );
    return this.get(repo, n);
  }

  /** PATCH /repos/{owner}/{repo}/issues/{number} {assignees} (`issues.setAssignees`). */
  async setAssignees(
    repo: string,
    number: IssueNumber,
    assignees: ActorSelector[],
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/issues/${n}`,
      { assignees: await this.adapter.logins('issues.setAssignees', assignees) },
      'issues.setAssignees',
    );
    return this.get(repo, n);
  }

  /** PATCH /repos/{owner}/{repo}/issues/{number} {milestone} (`issues.setMilestone`). */
  async setMilestone(
    repo: string,
    number: IssueNumber,
    milestone: MilestoneSelector | null,
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = this.adapter.ref(repo);
    await this.requireIssuesEnabled(repo);
    const milestoneNumber = this.adapter.milestoneNumber(milestone);
    if (milestoneNumber === undefined) {
      throw new ValidationError('the milestone selector carries no number or id');
    }
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/issues/${n}`,
      { milestone: milestoneNumber },
      'issues.setMilestone',
    );
    return this.get(repo, n);
  }

  /** Map an issue payload, refusing the pull-request-shaped ones (`02` §5.3). */
  private map(ref: { owner: string; name: string }, dto: GithubIssueDto, operation: string): Issue {
    if (isPullRequestPayload(dto)) {
      throw new NotFoundError(`issue #${dto.number} is a pull request on github`, {
        host: 'github',
        remote: this.adapter.remote,
        operation,
        details: { uid: `${ref.owner}/${ref.name}#${dto.number}` },
      });
    }
    return mapIssue(dto, this.adapter.ctx(ref, dto));
  }

  /** The feature-detect gate of chapter 04 §5.2: issues must be enabled. */
  private async requireIssuesEnabled(repo: string): Promise<void> {
    const caps = await this.adapter.repositoryCapabilities(repo);
    if (caps.features.issues) return;
    throw new CapabilityUnsupportedError(`issues are disabled on ${caps.repo}`, {
      host: 'github',
      capability: 'issues.list',
      reason: 'unsupported',
      scope: 'repository',
      remote: this.adapter.remote,
      note: 'the repository has issues disabled',
    });
  }
}

/* -------------------------------------------------------------------------- */
/* comments                                                                    */
/* -------------------------------------------------------------------------- */

class GitHubComments implements CommentProvider {
  constructor(private readonly adapter: GitHubAdapter) {}

  /** GET /repos/{owner}/{repo}/issues/{number}/comments (`comments.list`). */
  async list(
    repo: string,
    parent: ItemRef,
    options: CommentListOptions = {},
  ): Promise<Page<Comment>> {
    const parentNumber = numericIssueNumber('github', parent.number);
    const ref = this.adapter.ref(repo);
    const page = await this.adapter.listPage<GithubCommentDto>(
      (query) => ({
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/issues/${parentNumber}/comments`,
        query,
      }),
      options,
      'comments.list',
    );
    const items = page.items.map((dto) =>
      mapComment(dto, { ...this.adapter.ctx(ref, dto), kind: parent.kind, number: parentNumber }),
    );
    return { items, ...(page.cursor === undefined ? {} : { cursor: page.cursor }) };
  }

  /** GET /repos/{owner}/{repo}/issues/comments/{id} (`comments.get`). */
  async get(repo: string, commentId: string): Promise<Comment> {
    const ref = this.adapter.ref(repo);
    const dto = await this.adapter.getJson<GithubCommentDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/issues/comments/${commentId}` },
      'comments.get',
    );
    return mapComment(dto, this.commentCtx(ref, dto));
  }

  /** POST /repos/{owner}/{repo}/issues/{number}/comments (`comments.create`). */
  async create(repo: string, parent: ItemRef, input: CreateCommentInput): Promise<Comment> {
    const parentNumber = numericIssueNumber('github', parent.number);
    const ref = this.adapter.ref(repo);
    if (input.isInternal === true) {
      this.adapter.rejectField('comments.internal', 'isInternal', 'comments.create');
    }
    if (input.inReplyToId !== undefined) {
      this.adapter.warnDropped('comments.create', 'inReplyToId');
    }
    const dto = await this.adapter.sendJson<GithubCommentDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/issues/${parentNumber}/comments`,
      { body: input.body },
      'comments.create',
    );
    if (dto === undefined) throw new ValidationError('the comment creation response has no body');
    return mapComment(dto, {
      ...this.commentCtx(ref, dto),
      kind: parent.kind,
      number: parentNumber,
    });
  }

  /** PATCH /repos/{owner}/{repo}/issues/comments/{id}, then re-fetch (`comments.update`). */
  async update(repo: string, commentId: string, input: UpdateCommentInput): Promise<Comment> {
    const ref = this.adapter.ref(repo);
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/issues/comments/${commentId}`,
      { body: input.body },
      'comments.update',
    );
    return this.get(repo, commentId);
  }

  /** DELETE /repos/{owner}/{repo}/issues/comments/{id}; destructive (`comments.delete`). */
  async delete(repo: string, commentId: string): Promise<void> {
    this.adapter.requireDestructive('comments.delete', 'comments.delete');
    const ref = this.adapter.ref(repo);
    await this.adapter.request(
      { method: 'DELETE', path: `/repos/${ref.owner}/${ref.name}/issues/comments/${commentId}` },
      'comments.delete',
    );
  }

  /** The comment context derived from the payload's own URLs (`02` §5.4). */
  private commentCtx(
    ref: { owner: string; name: string },
    dto: GithubCommentDto,
  ): GithubCommentContext {
    const kind =
      dto.pull_request_url === null || dto.pull_request_url === undefined
        ? 'issue'
        : 'pull_request';
    const number = parentNumber(dto.issue_url) ?? 0;
    return { ...this.adapter.ctx(ref, dto), kind, number };
  }
}

/** The number of the parent item, from `issue_url`'s last segment — chapter 02 §5.4. */
function parentNumber(issueUrl: string | null | undefined): number | null {
  if (issueUrl === null || issueUrl === undefined || issueUrl === '') return null;
  const last = issueUrl.split('/').at(-1);
  if (last === undefined || last === '') return null;
  const number = Number(last);
  return Number.isInteger(number) ? number : null;
}

/* -------------------------------------------------------------------------- */
/* labels                                                                      */
/* -------------------------------------------------------------------------- */

class GitHubLabels implements LabelProvider {
  constructor(private readonly adapter: GitHubAdapter) {}

  /** GET /repos/{owner}/{repo}/labels (`labels.list`). */
  async list(repo: string, options: LabelListOptions = {}): Promise<Page<Label>> {
    const ref = this.adapter.ref(repo);
    const page = await this.adapter.listPage<GithubLabelDto>(
      (query) => ({ method: 'GET', path: `/repos/${ref.owner}/${ref.name}/labels`, query }),
      options,
      'labels.list',
    );
    return {
      items: page.items.map((dto) => mapLabel(dto, this.adapter.ctx(ref, dto))),
      ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
    };
  }

  /** GET /repos/{owner}/{repo}/labels/{name} (`labels.get`). */
  async get(repo: string, label: LabelSelector): Promise<Label> {
    const ref = this.adapter.ref(repo);
    const dto = await this.adapter.getJson<GithubLabelDto>(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/labels/${encodeURIComponent(GitHubAdapter.labelName(label))}`,
      },
      'labels.get',
    );
    return mapLabel(dto, this.adapter.ctx(ref, dto));
  }

  /** POST /repos/{owner}/{repo}/labels (`labels.create`). */
  async create(repo: string, input: CreateLabelInput): Promise<Label> {
    const ref = this.adapter.ref(repo);
    const dto = await this.adapter.sendJson<GithubLabelDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/labels`,
      {
        name: GitHubAdapter.labelName(input.name),
        ...(GitHubAdapter.color(input.color) === undefined
          ? {}
          : { color: GitHubAdapter.color(input.color) }),
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.default === undefined ? {} : { default: input.default }),
      },
      'labels.create',
    );
    if (dto === undefined) throw new ValidationError('the label creation response has no body');
    return mapLabel(dto, this.adapter.ctx(ref, dto));
  }

  /**
   * PATCH /repos/{owner}/{repo}/labels/{name}, then re-fetch (`labels.update`).
   *
   * A rename moves the label: the re-fetch addresses the label by its new name, never by the
   * selector the caller passed in.
   */
  async update(repo: string, label: LabelSelector, input: UpdateLabelInput): Promise<Label> {
    const ref = this.adapter.ref(repo);
    const name = encodeURIComponent(GitHubAdapter.labelName(label));
    await this.adapter.sendJson(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/labels/${name}`,
      {
        ...(input.name === undefined ? {} : { new_name: GitHubAdapter.labelName(input.name) }),
        ...(GitHubAdapter.color(input.color) === undefined
          ? {}
          : { color: GitHubAdapter.color(input.color) }),
        ...(input.description === undefined ? {} : { description: input.description }),
      },
      'labels.update',
    );
    const dto = await this.adapter.getJson<GithubLabelDto>(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/labels/${encodeURIComponent(
          GitHubAdapter.labelName(input.name ?? label),
        )}`,
      },
      'labels.update',
    );
    return mapLabel(dto, this.adapter.ctx(ref, dto));
  }

  /** DELETE /repos/{owner}/{repo}/labels/{name}; destructive (`labels.delete`). */
  async delete(repo: string, label: LabelSelector): Promise<void> {
    this.adapter.requireDestructive('labels.delete', 'labels.delete');
    const ref = this.adapter.ref(repo);
    await this.adapter.request(
      {
        method: 'DELETE',
        path: `/repos/${ref.owner}/${ref.name}/labels/${encodeURIComponent(GitHubAdapter.labelName(label))}`,
      },
      'labels.delete',
    );
  }
}
