/**
 * The GitCode adapter — atomgit/GitCode v5 REST API only (host-expansion spec chapter 6.4).
 *
 * Auth placement is owned by the profile-driven transport (Bearer for pat/oauth). This
 * adapter never adds auth headers. Most writes are JSON; label create/update use the
 * documented form-urlencoded shape.
 */

import { resolveRepoRef, type ResolvedRemote } from '../../config/index.js';
import {
  CapabilityUnsupportedError,
  ConflictError,
  NotFoundError,
  RepoRefInvalidError,
  UpstreamError,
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
  GITCODE_CAPABILITIES,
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
  decodeOffsetCursor,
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
  gitcodeWebUrl,
  mapComment,
  mapIssue,
  mapLabel,
  mapPullRequest,
  mapRepository,
  normalizeGitCodeColor,
  type GitCodeCommentContext,
  type GitCodeCommentDto,
  type GitCodeIssueDto,
  type GitCodeLabelDto,
  type GitCodeMappingOptions,
  type GitCodeMilestoneDto,
  type GitCodePullRequestDto,
  type GitCodeRepoContext,
  type GitCodeRepositoryDto,
} from '../../mapping/gitcode/index.js';

const HOST = 'gitcode' as const;
const SOURCE = 'gitcode.rest' as const;
const REPOSITORY_FEATURES_OPERATION = 'provider.repositoryCapabilities';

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

function gitCodeSort(field: ListOrder['field']): string | undefined {
  if (field === 'created') return 'created_at';
  if (field === 'updated' || field === 'pushed') return 'updated_at';
  return undefined;
}

function labelName(label: LabelSelector): string {
  return label.replace(/^#/, '');
}

function isSafeSegment(value: string): boolean {
  return value.length > 0 && value !== '.' && value !== '..' && !/[\/?#\s]/.test(value);
}

function isPartialRepositoryDto(dto: GitCodeRepositoryDto | undefined): boolean {
  if (dto === undefined || dto === null) return true;
  if (dto.id === undefined || dto.id === null) return true;
  return (
    (dto.full_name === undefined || dto.full_name === null) &&
    (dto.path_with_namespace === undefined || dto.path_with_namespace === null) &&
    (dto.name === undefined || dto.name === null)
  );
}

function isPartialPullRequestDto(dto: GitCodePullRequestDto | undefined): boolean {
  if (dto === undefined || dto === null) return true;
  if (dto.state === undefined || dto.state === null) return true;
  if (dto.user === undefined && dto.author === undefined) return true;
  return dto.head === undefined && dto.source_branch === undefined;
}

function mergedIsFalse(value: unknown): boolean {
  return value === false || value === 0 || value === '0' || value === 'false';
}

/** The GitCode adapter — one `Provider` bound to one remote. */
export class GitCodeAdapter implements Provider {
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
  private readonly repositoryCache = new Map<string, GitCodeRepositoryDto>();
  private readonly capabilitiesCache = createRepositoryCapabilitiesCache();
  private readonly labelCache = new Map<string, GitCodeLabelDto[]>();
  private readonly commentParents = new Map<
    string,
    { kind: 'issue' | 'pull_request'; number: number | string }
  >();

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
      lock: () =>
        Promise.reject(
          this.unsupported('issues.lock', 'GitCode has no documented issue lock endpoint'),
        ),
      transfer: () =>
        Promise.reject(
          this.unsupported('issues.transfer', 'GitCode has no issue transfer endpoint'),
        ),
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
    return GITCODE_CAPABILITIES;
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

  private rawOptions(): GitCodeMappingOptions {
    return this.includeRaw
      ? { includeRaw: true, fetchedAt: new Date().toISOString() }
      : { fetchedAt: new Date().toISOString() };
  }

  private unsupported(capability: CapabilityId, note: string): CapabilityUnsupportedError {
    return new CapabilityUnsupportedError(`GitCode does not support ${capability}`, {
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
    return new CapabilityUnsupportedError(`${field} is not supported on gitcode`, {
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
          reason: 'GitCode repositories use a single owner/name path with no extra segments',
        },
      });
    }
    return { owner: resolved.owner, name: resolved.name, account: resolved.account };
  }

  private contextFor(ref: { owner: string; name: string }): GitCodeRepoContext {
    const fullName = `${ref.owner}/${ref.name}`;
    const cached = this.repositoryCache.get(fullName);
    const id = cached?.id === undefined || cached?.id === null ? null : String(cached.id);
    const webUrl =
      cached === undefined
        ? null
        : gitcodeWebUrl(cached.web_url ?? cached.html_url ?? cached.url ?? null);
    return {
      owner: ref.owner,
      name: ref.name,
      fullName,
      id,
      webUrl,
    };
  }

  private repositoryContextForDto(dto: GitCodeRepositoryDto): GitCodeRepoContext {
    const fullName = dto.full_name ?? dto.path_with_namespace ?? '';
    const parts = fullName.split('/');
    const owner = parts[0] ?? '';
    const nameFromPath = parts[1] ?? '';
    const name = dto.name ?? dto.path ?? nameFromPath;
    return {
      owner,
      name,
      fullName:
        fullName !== '' ? fullName : owner !== '' && name !== '' ? `${owner}/${name}` : name,
      id: dto.id === undefined || dto.id === null ? null : String(dto.id),
      webUrl: gitcodeWebUrl(dto.web_url ?? dto.html_url ?? dto.url ?? null),
    };
  }

  private async fetchRepositoryDto(
    ref: { owner: string; name: string },
    operation: string,
  ): Promise<GitCodeRepositoryDto> {
    const oldUid = `${ref.owner}/${ref.name}`;
    const dto = await this.getJson<GitCodeRepositoryDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}` },
      operation,
    );
    const newUid = dto.full_name ?? dto.path_with_namespace ?? oldUid;
    this.repositoryCache.set(newUid, dto);
    if (newUid !== oldUid) this.repositoryCache.set(oldUid, dto);
    return dto;
  }

  private async repositoryDto(ref: { owner: string; name: string }): Promise<GitCodeRepositoryDto> {
    const uid = `${ref.owner}/${ref.name}`;
    const cached = this.repositoryCache.get(uid);
    if (cached !== undefined) return cached;
    return this.fetchRepositoryDto(ref, REPOSITORY_FEATURES_OPERATION);
  }

  private validateIssueNumber(number: IssueNumber): IssueNumber {
    const normalized = normalizeIssueNumber(HOST, number);
    if (typeof normalized === 'number') {
      if (!Number.isSafeInteger(normalized) || normalized <= 0) {
        throw new ValidationError(`invalid issue number "${String(number)}" for gitcode`, {
          details: { fields: { number: 'must be a positive integer or issue code' } },
        });
      }
      return normalized;
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(normalized)) {
      throw new ValidationError(`invalid issue number "${normalized}" for gitcode`, {
        details: {
          fields: {
            number: 'must be a case-sensitive alphanumeric issue code without # or slashes',
          },
        },
      });
    }
    return normalized;
  }

  private issueNumber(number: IssueNumber): string {
    return String(this.validateIssueNumber(number));
  }

  private pullRequestNumber(number: number): number {
    if (!Number.isSafeInteger(number) || number <= 0) {
      throw new ValidationError(`invalid pull request number "${String(number)}" for gitcode`, {
        details: { fields: { number: 'must be a positive integer' } },
      });
    }
    return number;
  }

  private commentId(commentId: string): string {
    if (!isSafeSegment(commentId)) {
      throw new ValidationError(`invalid comment id "${commentId}" for gitcode`, {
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
      body = undefined;
      try {
        rawText = new TextDecoder().decode(response.body);
      } catch {
        rawText = undefined;
      }
    }
    const retryAfter = retryAfterMs(response);
    return normalizeHostError({
      host: HOST,
      status: response.status,
      method: req.method,
      path: req.path,
      body,
      ...(rawText === undefined ? {} : { rawText }),
      headers: response.headers,
      requestId: response.requestId,
      ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter }),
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

  private async sendForm<T>(
    method: HttpRequest['method'],
    path: string,
    form: Record<string, QueryValue>,
    operation: string,
    parse = true,
  ): Promise<T | undefined> {
    const response = await this.request({ method, path, encoding: 'form', form }, operation);
    if (response.body.length === 0) return undefined;
    if (!parse) return undefined;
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
      ? { cursor: encodePageCursor(HOST, detection.nextPage, request.limit) }
      : {};
  }

  private actorLogin(selector: ActorSelector, operation: string): string {
    if (selector.login !== undefined && selector.login !== '') return selector.login;
    if (selector.id !== undefined && selector.id !== '') {
      throw new ValidationError(
        `the ${operation} selector for "${selector.id}" has no login; GitCode writes need a username`,
        {
          details: {
            fields: { assignees: 'provide ActorSelector.login (GitCode writes need a username)' },
          },
        },
      );
    }
    throw new ValidationError(`the ${operation} actor selector has neither login nor id`, {
      details: { fields: { assignees: 'must provide login' } },
    });
  }

  private singleAssignee(assignees: readonly ActorSelector[], operation: string): string | null {
    if (assignees.length > 1) {
      throw new ValidationError(
        `GitCode issues accept at most one assignee; received ${assignees.length}`,
        {
          details: {
            fields: { assignees: 'GitCode issues only support a single assignee' },
          },
        },
      );
    }
    const first = assignees[0];
    return first === undefined ? null : this.actorLogin(first, operation);
  }

  private validateMilestoneSelector(selector: MilestoneSelector): void {
    if (selector.number !== undefined) {
      if (!Number.isSafeInteger(selector.number) || selector.number <= 0) {
        throw new ValidationError('the milestone selector carries an invalid number', {
          details: { fields: { milestone: 'number must be a positive integer' } },
        });
      }
      return;
    }
    if (selector.id !== undefined && /^\d+$/.test(selector.id)) {
      const parsed = Number(selector.id);
      if (Number.isSafeInteger(parsed) && parsed > 0) return;
    }
    if (selector.title !== undefined && selector.title !== '') return;
    throw new ValidationError('the milestone selector carries no usable number, id or title', {
      details: { fields: { milestone: 'must identify a milestone' } },
    });
  }

  private async milestoneNumber(
    ref: { owner: string; name: string },
    selector: MilestoneSelector,
    operation: string,
  ): Promise<number> {
    this.validateMilestoneSelector(selector);
    if (selector.number !== undefined) return selector.number;
    if (selector.id !== undefined && /^\d+$/.test(selector.id)) {
      const parsed = Number(selector.id);
      if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
    }
    if (selector.title !== undefined) {
      const dto = await this.getJson<GitCodeMilestoneDto[]>(
        {
          method: 'GET',
          path: `/repos/${ref.owner}/${ref.name}/milestones`,
          query: {
            state: 'all',
            sort: 'due_on',
            direction: 'asc',
            page: '1',
            per_page: '100',
          },
        },
        operation,
      );
      const match = dto.find((entry) => entry.title === selector.title);
      const number = match?.number ?? match?.id;
      if (number !== undefined && number !== null && /^\d+$/.test(String(number))) {
        return Number(number);
      }
      throw new NotFoundError(
        `no GitCode milestone titled ${selector.title} in ${ref.owner}/${ref.name}`,
        {
          host: HOST,
          remote: this.remote,
          operation,
          details: { resource: 'repository', uid: `${ref.owner}/${ref.name}` },
        },
      );
    }
    throw new ValidationError('the milestone selector carries no usable number, id or title', {
      details: { fields: { milestone: 'must identify a milestone' } },
    });
  }

  private assertState(operation: string, expected: string, actual: string): void {
    if (actual === expected) return;
    throw new UpstreamError(
      `GitCode ${operation} read back state "${actual}" instead of "${expected}"`,
      {
        host: HOST,
        remote: this.remote,
        operation,
        details: { fields: { state: `expected ${expected}, got ${actual}` } },
      },
    );
  }

  /* ------------------------------------------------------------------ */
  /* repositories                                                        */
  /* ------------------------------------------------------------------ */

  private async getRepository(repo: string): Promise<Repo> {
    const ref = this.ref(repo);
    const dto = await this.fetchRepositoryDto(ref, 'repos.get');
    return mapRepository(dto, this.contextFor(ref), this.rawOptions());
  }

  private async listRepositories(options: RepoListOptions = {}): Promise<Page<Repo>> {
    const request = resolveNumericPageRequest(HOST, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const searching = options.query !== undefined;
    const account = options.account;
    const path = searching
      ? '/search/repositories'
      : account !== undefined && account !== this.resolved.account
        ? `/users/${encodeURIComponent(account)}/repos`
        : '/user/repos';
    const query: Record<string, QueryValue> = {
      page: String(request.page),
      per_page: String(request.limit),
    };
    if (searching) query.q = options.query ?? '';
    if (options.order !== undefined) {
      const sort = gitCodeSort(options.order.field);
      if (sort !== undefined) query.sort = sort;
      query.direction = options.order.direction ?? defaultDirection(options.order.field);
    }
    const response = await this.request({ method: 'GET', path, query }, 'repos.list');
    const dtos = parseJson<GitCodeRepositoryDto[]>(response, 'repos.list');
    const items = dtos.map((dto) => {
      const context = this.repositoryContextForDto(dto);
      const fullName = context.fullName;
      if (fullName !== '') this.repositoryCache.set(fullName, dto);
      return mapRepository(dto, context, this.rawOptions());
    });
    return {
      items,
      ...this.numericPage(response, dtos, request),
    };
  }

  private async createRepository(input: CreateRepoInput): Promise<Repo> {
    if (input.name.trim() === '') {
      throw new ValidationError('the repository name must not be empty', {
        details: { fields: { name: 'must be a non-empty string' } },
      });
    }
    const path =
      input.owner === undefined ? '/user/repos' : `/orgs/${encodeURIComponent(input.owner)}/repos`;
    const body: Record<string, unknown> = {
      name: input.name,
      default_branch: 'main',
      repository_type: 'code',
    };
    if (input.description !== undefined) body.description = input.description;
    if (input.visibility !== undefined) {
      if (input.visibility === 'internal') {
        body.private = true;
        body.public = false;
        this.warnDropped('repos.create', 'Visibility.internal');
      } else if (input.visibility === 'private') {
        body.private = true;
        body.public = false;
      } else {
        body.private = false;
        body.public = true;
      }
    }
    if (input.initializeWithReadme !== undefined) {
      this.warnDropped('repos.create', 'initializeWithReadme');
    }
    if (input.isTemplate !== undefined) {
      this.warnDropped('repos.create', 'isTemplate');
    }
    const dto = await this.sendJsonBody<GitCodeRepositoryDto>('POST', path, body, 'repos.create');
    if (dto === undefined) {
      throw new ValidationError('the repository creation response has no body');
    }
    const context = this.repositoryContextForDto(dto);
    if (context.fullName !== '') this.repositoryCache.set(context.fullName, dto);
    return mapRepository(dto, context, this.rawOptions());
  }

  private async updateRepository(repo: string, input: UpdateRepoInput): Promise<Repo> {
    const ref = this.ref(repo);
    const body: Record<string, unknown> = { name: ref.name };
    if (input.description !== undefined) body.description = input.description ?? '';
    if (input.homepage !== undefined) body.homepage = input.homepage ?? '';
    if (input.defaultBranch !== undefined) body.default_branch = input.defaultBranch;
    if (input.topics !== undefined) body.tags = input.topics;
    if (input.visibility !== undefined) {
      if (input.visibility === 'internal') {
        body.visibility = 'private';
        body.private = true;
        this.warnDropped('repos.update', 'Visibility.internal');
      } else {
        body.visibility = input.visibility;
        body.private = input.visibility === 'private';
      }
    }
    const dto = await this.sendJsonBody<GitCodeRepositoryDto>(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}`,
      body,
      'repos.update',
    );
    if (isPartialRepositoryDto(dto)) {
      const fresh = await this.fetchRepositoryDto(ref, 'repos.get');
      return mapRepository(fresh, this.contextFor(ref), this.rawOptions());
    }
    const context = this.repositoryContextForDto(dto as GitCodeRepositoryDto);
    const fullName = context.fullName !== '' ? context.fullName : `${ref.owner}/${ref.name}`;
    this.repositoryCache.set(fullName, dto as GitCodeRepositoryDto);
    return mapRepository(dto as GitCodeRepositoryDto, { ...context, fullName }, this.rawOptions());
  }

  private isKnownPersonalOwner(ref: { owner: string; name: string }): boolean {
    const cached = this.repositoryCache.get(`${ref.owner}/${ref.name}`);
    if (cached === undefined) return false;
    const ownerType = cached.owner?.type ?? cached.namespace?.type ?? cached.namespace?.kind;
    if (typeof ownerType !== 'string' || ownerType === '') return false;
    const normalized = ownerType.toLowerCase();
    return normalized === 'user' || normalized === 'personal';
  }

  private async setRepositoryArchived(repo: string, archived: boolean): Promise<Repo> {
    const operation = archived ? 'repos.archive' : 'repos.unarchive';
    const ref = this.ref(repo);
    if (this.isKnownPersonalOwner(ref)) {
      throw new CapabilityUnsupportedError(
        `GitCode only exposes the organization archive endpoint for repositories; ${ref.owner}/${ref.name} is personal`,
        {
          host: HOST,
          capability: operation,
          reason: 'unsupported',
          scope: 'repository',
          remote: this.remote,
          operation,
          note: 'GitCode archive/unarchive uses PUT /org/{org}/repo/{repo}/status and is organization-only',
        },
      );
    }
    await this.sendJsonBody(
      'PUT',
      `/org/${encodeURIComponent(ref.owner)}/repo/${encodeURIComponent(ref.name)}/status`,
      { status: archived ? 2 : 0 },
      operation,
    );
    const fresh = await this.fetchRepositoryDto(ref, 'repos.get');
    const mapped = mapRepository(fresh, this.contextFor(ref), this.rawOptions());
    if (mapped.isArchived !== archived) {
      throw new UpstreamError(
        `GitCode ${operation} read back isArchived=${String(mapped.isArchived)} instead of ${String(archived)}`,
        {
          host: HOST,
          remote: this.remote,
          operation,
          details: {
            fields: {
              isArchived: `expected ${String(archived)}, got ${String(mapped.isArchived)}`,
            },
          },
        },
      );
    }
    return mapped;
  }

  private async deleteRepository(repo: string): Promise<void> {
    this.requireDestructive('repos.delete', 'repos.delete');
    const ref = this.ref(repo);
    await this.request(
      { method: 'DELETE', path: `/repos/${ref.owner}/${ref.name}` },
      'repos.delete',
    );
  }

  private getReadme(repo: string, _options: ReadmeOptions = {}): Promise<RepoReadme> {
    void this.ref(repo);
    return Promise.reject(
      this.unsupported('repos.readme', 'GitCode has no README content endpoint'),
    );
  }

  /* ------------------------------------------------------------------ */
  /* pull requests                                                       */
  /* ------------------------------------------------------------------ */

  private async getPullRequest(repo: string, number: number): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const dto = await this.getJson<GitCodePullRequestDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/pulls/${n}` },
      'pullRequests.get',
    );
    return mapPullRequest(dto, this.contextFor(ref), this.rawOptions());
  }

  private async listPullRequests(
    repo: string,
    options: PullRequestListOptions = {},
  ): Promise<Page<PullRequest>> {
    const ref = this.ref(repo);
    const request = resolveNumericPageRequest(HOST, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const query: Record<string, QueryValue> = {
      state: options.state ?? 'open',
      page: String(request.page),
      per_page: String(request.limit),
    };
    if (options.head !== undefined) query.head = options.head;
    if (options.base !== undefined) query.base = options.base;
    if (options.labels !== undefined && options.labels.length > 0) {
      query.labels = options.labels.map(labelName).join(',');
    }
    if (options.author !== undefined) query.author = options.author;
    if (options.order !== undefined) {
      const sort = gitCodeSort(options.order.field);
      if (sort !== undefined) query.sort = sort;
      query.direction = options.order.direction ?? defaultDirection(options.order.field);
    }
    const response = await this.request(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/pulls`, query },
      'pullRequests.list',
    );
    const dtos = parseJson<GitCodePullRequestDto[]>(response, 'pullRequests.list');
    const context = this.contextFor(ref);
    let items = dtos.map((dto) => mapPullRequest(dto, context, this.rawOptions()));
    if (options.draft !== undefined) {
      items = items.filter((item) => item.isDraft === options.draft);
    }
    return {
      items,
      ...this.numericPage(response, dtos, request),
    };
  }

  private async createPullRequest(
    repo: string,
    input: CreatePullRequestInput,
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const labelNames = input.labels === undefined ? undefined : input.labels.map(labelName);
    const assigneeLogins =
      input.assignees === undefined
        ? undefined
        : input.assignees.map((actor) => this.actorLogin(actor, 'pullRequests.create'));
    const reviewerLogins =
      input.reviewers === undefined
        ? []
        : input.reviewers.map((actor) => this.actorLogin(actor, 'pullRequests.create'));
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
    const body: Record<string, unknown> = {
      title: input.title,
      head: input.sourceRef,
      base: targetRef,
    };
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.isDraft !== undefined) body.draft = input.isDraft;
    if (labelNames !== undefined) body.labels = labelNames;
    if (assigneeLogins !== undefined) body.assignees = assigneeLogins;
    if (input.milestone !== undefined) {
      body.milestone = await this.milestoneNumber(ref, input.milestone, 'pullRequests.create');
    }
    const dto = await this.sendJsonBody<GitCodePullRequestDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/pulls`,
      body,
      'pullRequests.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the pull request creation response has no body');
    }
    const rawNumber = dto.number ?? dto.iid ?? dto.id;
    if (rawNumber === undefined || rawNumber === null) {
      throw new ValidationError('the GitCode pull request creation response carries no number');
    }
    const number = this.pullRequestNumber(Number(rawNumber));
    if (reviewerLogins.length > 0) {
      await this.sendJsonBody(
        'POST',
        `/repos/${ref.owner}/${ref.name}/pulls/${number}/reviewers`,
        { reviewers: reviewerLogins },
        'pullRequests.create',
      );
    }
    if (reviewerLogins.length > 0 || isPartialPullRequestDto(dto)) {
      return this.getPullRequest(repo, number);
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
    if (input.targetRef !== undefined) {
      throw new CapabilityUnsupportedError('GitCode cannot change a pull request target branch', {
        host: HOST,
        capability: 'pullRequests.setTargetBranch',
        reason: 'unsupported',
        scope: 'host',
        remote: this.remote,
        operation: 'pullRequests.update',
        field: 'PullRequest.targetBranch',
        note: 'GitCode update has no documented base/target-branch field; base is create-only',
      });
    }
    if (input.milestone === null) {
      throw new ValidationError('GitCode does not support clearing a pull request milestone', {
        details: { fields: { milestone: 'clearing a milestone is not supported on GitCode' } },
      });
    }
    if (input.milestone !== undefined) this.validateMilestoneSelector(input.milestone);
    const assigneeLogins =
      input.assignees === undefined
        ? undefined
        : input.assignees.map((actor) => this.actorLogin(actor, 'pullRequests.update'));
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.state !== undefined) body.state = input.state === 'closed' ? 'close' : 'reopen';
    if (input.isDraft !== undefined) body.draft = input.isDraft;
    if (input.labels !== undefined) body.labels = input.labels.map(labelName);
    if (input.milestone !== undefined) {
      body.milestone = await this.milestoneNumber(ref, input.milestone, 'pullRequests.update');
    }
    if (Object.keys(body).length > 0) {
      await this.sendJsonBody(
        'PATCH',
        `/repos/${ref.owner}/${ref.name}/pulls/${n}`,
        body,
        'pullRequests.update',
      );
    }
    if (assigneeLogins !== undefined) {
      await this.sendJsonBody(
        'PATCH',
        `/repos/${ref.owner}/${ref.name}/pulls/${n}/assignees`,
        { assignees: assigneeLogins },
        'pullRequests.update',
      );
    }
    const result = await this.getPullRequest(repo, n);
    if (input.state !== undefined)
      this.assertState('pullRequests.update', input.state, result.state);
    return result;
  }

  private async mergePullRequest(
    repo: string,
    number: number,
    input: MergePullRequestInput = {},
  ): Promise<PullRequest> {
    const method = input.method ?? 'merge';
    const operation =
      method === 'squash'
        ? 'pullRequests.mergeSquash'
        : method === 'rebase'
          ? 'pullRequests.mergeRebase'
          : 'pullRequests.merge';
    this.requireDestructive('pullRequests.merge', operation);
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const body: Record<string, unknown> = {
      merge_method: method === 'rebase' ? 'rebase' : 'merge',
    };
    if (method === 'squash') body.squash = true;
    if (input.commitMessage !== undefined) body.squash_commit_message = input.commitMessage;
    if (input.deleteSourceBranch !== undefined) {
      this.warnDropped(operation, 'deleteSourceBranch');
    }
    const dto = await this.sendJsonBody<{
      sha?: string | null;
      merged?: boolean | number | string | null;
      message?: string | null;
    }>('PUT', `/repos/${ref.owner}/${ref.name}/pulls/${n}/merge`, body, operation);
    if (dto === undefined) {
      throw new ValidationError('the GitCode merge response has no body');
    }
    if (mergedIsFalse(dto.merged)) {
      throw new ConflictError(dto.message ?? `GitCode did not merge pull request ${n}`, {
        host: HOST,
        remote: this.remote,
        operation,
        details: { reason: 'not_merged' },
      });
    }
    const merged = await this.getPullRequest(repo, n);
    const sha = typeof dto.sha === 'string' && dto.sha !== '' ? dto.sha : null;
    return { ...merged, mergeCommitSha: sha };
  }

  private async transitionPullRequest(
    repo: string,
    number: number,
    state: 'open' | 'closed',
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const operation = state === 'closed' ? 'pullRequests.close' : 'pullRequests.reopen';
    await this.sendJsonBody(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}`,
      { state: state === 'closed' ? 'close' : 'reopen' },
      operation,
    );
    const result = await this.getPullRequest(repo, n);
    this.assertState(operation, state, result.state);
    return result;
  }

  private async requestReviewers(
    repo: string,
    number: number,
    reviewers: ActorSelector[],
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const logins = reviewers.map((actor) =>
      this.actorLogin(actor, 'pullRequests.requestReviewers'),
    );
    if (logins.length === 0) return this.getPullRequest(repo, n);
    await this.sendJsonBody(
      'POST',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}/reviewers`,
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
    const names = labels.map(labelName);
    if (names.length === 0) {
      await this.request(
        {
          method: 'DELETE',
          path: `/repos/${ref.owner}/${ref.name}/pulls/${n}/labels`,
        },
        'pullRequests.setLabels',
      );
    } else {
      await this.sendJsonBody(
        'PUT',
        `/repos/${ref.owner}/${ref.name}/pulls/${n}/labels`,
        { labels: names },
        'pullRequests.setLabels',
      );
    }
    return this.getPullRequest(repo, n);
  }

  private async setPullRequestAssignees(
    repo: string,
    number: number,
    assignees: ActorSelector[],
  ): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const logins = assignees.map((actor) => this.actorLogin(actor, 'pullRequests.setAssignees'));
    await this.sendJsonBody(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}/assignees`,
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
      throw new ValidationError('GitCode does not support clearing a pull request milestone', {
        details: { fields: { milestone: 'clearing a milestone is not supported on GitCode' } },
      });
    }
    const milestoneId = await this.milestoneNumber(ref, milestone, 'pullRequests.setMilestone');
    await this.sendJsonBody(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}`,
      { milestone: milestoneId },
      'pullRequests.setMilestone',
    );
    return this.getPullRequest(repo, n);
  }

  /* ------------------------------------------------------------------ */
  /* issues                                                              */
  /* ------------------------------------------------------------------ */

  private async getIssue(repo: string, number: IssueNumber): Promise<Issue> {
    const ref = this.ref(repo);
    const n = this.issueNumber(number);
    const dto = await this.getJson<GitCodeIssueDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/issues/${n}` },
      'issues.get',
    );
    return mapIssue(dto, this.contextFor(ref), this.rawOptions());
  }

  private async listIssues(repo: string, options: IssueListOptions = {}): Promise<Page<Issue>> {
    const ref = this.ref(repo);
    const state = options.state ?? 'open';
    if (state !== 'open' && state !== 'closed' && state !== 'all') {
      throw new ValidationError(`invalid issue state filter "${String(state)}" for gitcode`, {
        details: { fields: { state: 'must be open, closed or all' } },
      });
    }
    const request = resolveNumericPageRequest(HOST, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const query: Record<string, QueryValue> = {
      state,
      page: String(request.page),
      per_page: String(request.limit),
    };
    if (options.labels !== undefined && options.labels.length > 0) {
      query.labels = options.labels.map(labelName).join(',');
    }
    if (options.assignee !== undefined) {
      if (options.assignee.id !== undefined && options.assignee.id !== '') {
        query.assignee = options.assignee.id;
      } else if (options.assignee.login !== undefined && options.assignee.login !== '') {
        query.assignee = options.assignee.login;
      }
    }
    if (options.since !== undefined) query.since = options.since;
    if (options.search !== undefined) query.search = options.search;
    if (options.order !== undefined) {
      const sort = gitCodeSort(options.order.field);
      if (sort !== undefined) query.sort = sort;
      query.direction = options.order.direction ?? defaultDirection(options.order.field);
    }
    const response = await this.request(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/issues`,
        query,
      },
      'issues.list',
    );
    const dtos = parseJson<GitCodeIssueDto[]>(response, 'issues.list');
    const context = this.contextFor(ref);
    const items = dtos.map((dto) => mapIssue(dto, context, this.rawOptions()));
    return {
      items,
      ...this.numericPage(response, dtos, request),
    };
  }

  private async createIssue(repo: string, input: CreateIssueInput): Promise<Issue> {
    if (input.dueOn !== undefined) {
      throw this.rejectField(
        'issues.dueDate',
        'Issue.dueOn',
        'issues.create',
        'GitCode has no issue due date field',
      );
    }
    if (input.isInternal === true) {
      throw this.rejectField(
        'issues.internal',
        'Issue.isInternal',
        'issues.create',
        'security_hole semantics are too ambiguous to map to canonical isInternal',
      );
    }
    if (input.milestone !== undefined) this.validateMilestoneSelector(input.milestone);
    const assignee =
      input.assignees === undefined
        ? undefined
        : this.singleAssignee(input.assignees, 'issues.create');
    const ref = this.ref(repo);
    const body: Record<string, unknown> = {
      repo: ref.name,
      title: input.title,
    };
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.labels !== undefined) {
      body.labels = input.labels.map(labelName).join(',');
    }
    if (assignee !== undefined) body.assignee = assignee;
    if (input.milestone !== undefined) {
      body.milestone = await this.milestoneNumber(ref, input.milestone, 'issues.create');
    }
    const dto = await this.sendJsonBody<GitCodeIssueDto>(
      'POST',
      `/repos/${ref.owner}/issues`,
      body,
      'issues.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the issue creation response has no body');
    }
    return mapIssue(dto, this.contextFor(ref), this.rawOptions());
  }

  private async fetchIssueAfterWrite(
    ref: { owner: string; name: string },
    number: string,
  ): Promise<Issue> {
    const dto = await this.getJson<GitCodeIssueDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/issues/${number}` },
      'issues.get',
    );
    return mapIssue(dto, this.contextFor(ref), this.rawOptions());
  }

  private async updateIssue(
    repo: string,
    number: IssueNumber,
    input: UpdateIssueInput,
  ): Promise<Issue> {
    if (input.dueOn !== undefined) {
      throw this.rejectField(
        'issues.dueDate',
        'Issue.dueOn',
        'issues.update',
        'GitCode has no issue due date field',
      );
    }
    if (input.isInternal === true) {
      throw this.rejectField(
        'issues.internal',
        'Issue.isInternal',
        'issues.update',
        'security_hole semantics are too ambiguous to map to canonical isInternal',
      );
    }
    if (input.milestone === null) {
      throw new ValidationError('GitCode does not support clearing an issue milestone', {
        details: { fields: { milestone: 'clearing a milestone is not supported on GitCode' } },
      });
    }
    if (input.milestone !== undefined) this.validateMilestoneSelector(input.milestone);
    if (input.stateReason !== undefined) this.warnDropped('issues.update', 'stateReason');
    const assignee =
      input.assignees === undefined
        ? undefined
        : this.singleAssignee(input.assignees, 'issues.update');
    const ref = this.ref(repo);
    const n = this.issueNumber(number);
    const body: Record<string, unknown> = { repo: ref.name };
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.state !== undefined) body.state = input.state === 'closed' ? 'close' : 'reopen';
    if (input.labels !== undefined) body.labels = input.labels.map(labelName).join(',');
    if (assignee !== undefined) body.assignee = assignee;
    if (input.milestone !== undefined) {
      body.milestone = await this.milestoneNumber(ref, input.milestone, 'issues.update');
    }
    await this.sendJsonBody('PATCH', `/repos/${ref.owner}/issues/${n}`, body, 'issues.update');
    const result = await this.fetchIssueAfterWrite(ref, n);
    if (input.state !== undefined) this.assertState('issues.update', input.state, result.state);
    return result;
  }

  private async closeIssue(
    repo: string,
    number: IssueNumber,
    reason?: StateReason,
  ): Promise<Issue> {
    if (reason !== undefined) this.warnDropped('issues.close', 'stateReason');
    return this.transitionIssue(repo, number, 'closed', 'issues.close');
  }

  private async transitionIssue(
    repo: string,
    number: IssueNumber,
    state: 'open' | 'closed',
    operation: 'issues.close' | 'issues.reopen',
  ): Promise<Issue> {
    const ref = this.ref(repo);
    const n = this.issueNumber(number);
    await this.sendJsonBody(
      'PATCH',
      `/repos/${ref.owner}/issues/${n}`,
      { repo: ref.name, state: state === 'closed' ? 'close' : 'reopen' },
      operation,
    );
    const result = await this.fetchIssueAfterWrite(ref, n);
    this.assertState(operation, state, result.state);
    return result;
  }

  private async setIssueLabels(
    repo: string,
    number: IssueNumber,
    labels: LabelSelector[],
  ): Promise<Issue> {
    const ref = this.ref(repo);
    const n = this.issueNumber(number);
    const names = labels.map(labelName);
    if (names.length === 0) {
      await this.request(
        {
          method: 'DELETE',
          path: `/repos/${ref.owner}/${ref.name}/issues/${n}/labels`,
        },
        'issues.setLabels',
      );
    } else {
      await this.sendJsonBody(
        'PUT',
        `/repos/${ref.owner}/${ref.name}/issues/${n}/labels`,
        { labels: names },
        'issues.setLabels',
      );
    }
    return this.fetchIssueAfterWrite(ref, n);
  }

  private async setIssueAssignees(
    repo: string,
    number: IssueNumber,
    assignees: ActorSelector[],
  ): Promise<Issue> {
    const assignee = this.singleAssignee(assignees, 'issues.setAssignees');
    const ref = this.ref(repo);
    const n = this.issueNumber(number);
    await this.sendJsonBody(
      'PATCH',
      `/repos/${ref.owner}/issues/${n}`,
      { repo: ref.name, assignee },
      'issues.setAssignees',
    );
    return this.fetchIssueAfterWrite(ref, n);
  }

  private async setIssueMilestone(
    repo: string,
    number: IssueNumber,
    milestone: MilestoneSelector | null,
  ): Promise<Issue> {
    if (milestone === null) {
      throw new ValidationError('GitCode does not support clearing an issue milestone', {
        details: { fields: { milestone: 'clearing a milestone is not supported on GitCode' } },
      });
    }
    this.validateMilestoneSelector(milestone);
    const ref = this.ref(repo);
    const n = this.issueNumber(number);
    const milestoneId = await this.milestoneNumber(ref, milestone, 'issues.setMilestone');
    await this.sendJsonBody(
      'PATCH',
      `/repos/${ref.owner}/issues/${n}`,
      { repo: ref.name, milestone: milestoneId },
      'issues.setMilestone',
    );
    return this.fetchIssueAfterWrite(ref, n);
  }

  /* ------------------------------------------------------------------ */
  /* comments                                                            */
  /* ------------------------------------------------------------------ */

  private issueParentNumber(
    parent: ItemRef,
    capability: 'comments.list' | 'comments.create',
    operation: string,
  ): string {
    if (parent.kind === 'pull_request') {
      throw this.rejectField(
        capability,
        'Comment.parent',
        operation,
        'GitCode canonical comments are issue comments only; PR discussion/diff threads are host-only review data',
      );
    }
    if (parent.kind !== 'issue') {
      throw new ValidationError(`invalid comment parent kind "${String(parent.kind)}"`, {
        details: { fields: { parent: 'must be issue or pull_request' } },
      });
    }
    return this.issueNumber(parent.number);
  }

  private commentParentKey(ref: { owner: string; name: string }, id: string): string {
    return `${ref.owner}/${ref.name}:${id}`;
  }

  private rememberComment(
    ref: { owner: string; name: string },
    id: string,
    number: number | string,
  ): void {
    if (id !== '')
      this.commentParents.set(this.commentParentKey(ref, id), { kind: 'issue', number });
  }

  private commentParentNumber(
    ref: { owner: string; name: string },
    id: string,
    dto: GitCodeCommentDto,
  ): number | string {
    const known = this.commentParents.get(this.commentParentKey(ref, id));
    if (known !== undefined) return known.number;
    const raw = dto as Record<string, unknown>;
    const fromDto = parentNumberFromDto(raw);
    if (fromDto !== null) return fromDto;
    const fromUrl = parentNumberFromUrl(
      typeof raw.html_url === 'string'
        ? raw.html_url
        : typeof raw.url === 'string'
          ? raw.url
          : null,
    );
    return fromUrl ?? '';
  }

  private async listComments(
    repo: string,
    parent: ItemRef,
    options: CommentListOptions = {},
  ): Promise<Page<Comment>> {
    const ref = this.ref(repo);
    const number = this.issueParentNumber(parent, 'comments.list', 'comments.list');
    const request = resolveNumericPageRequest(HOST, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const response = await this.request(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/issues/${number}/comments`,
        query: { page: String(request.page), per_page: String(request.limit) },
      },
      'comments.list',
    );
    const dtos = parseJson<GitCodeCommentDto[]>(response, 'comments.list');
    const context: GitCodeCommentContext = {
      ...this.contextFor(ref),
      kind: 'issue',
      number,
    };
    const items = dtos.map((dto) => {
      const comment = mapComment(dto, context, this.rawOptions());
      this.rememberComment(ref, comment.id, number);
      return comment;
    });
    return {
      items,
      ...this.numericPage(response, dtos, request),
    };
  }

  private async getComment(repo: string, commentId: string): Promise<Comment> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    const dto = await this.getJson<GitCodeCommentDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/issues/comments/${id}` },
      'comments.get',
    );
    const number = this.commentParentNumber(ref, id, dto);
    const comment = mapComment(
      dto,
      { ...this.contextFor(ref), kind: 'issue', number },
      this.rawOptions(),
    );
    this.rememberComment(ref, id, comment.parent.number);
    return comment;
  }

  private async createComment(
    repo: string,
    parent: ItemRef,
    input: CreateCommentInput,
  ): Promise<Comment> {
    const ref = this.ref(repo);
    const number = this.issueParentNumber(parent, 'comments.create', 'comments.create');
    if (input.isInternal === true) {
      throw this.rejectField(
        'comments.internal',
        'Comment.isInternal',
        'comments.create',
        'GitCode has no internal/confidential comment flag',
      );
    }
    if (input.inReplyToId !== undefined) {
      this.warnDropped('comments.create', 'inReplyToId');
    }
    const dto = await this.sendJsonBody<GitCodeCommentDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/issues/${number}/comments`,
      { body: input.body },
      'comments.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the comment creation response has no body');
    }
    const comment = mapComment(
      dto,
      { ...this.contextFor(ref), kind: 'issue', number, topLevel: true },
      this.rawOptions(),
    );
    this.rememberComment(ref, comment.id, number);
    return comment;
  }

  private async updateComment(
    repo: string,
    commentId: string,
    input: UpdateCommentInput,
  ): Promise<Comment> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    const dto = await this.sendJsonBody<GitCodeCommentDto>(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/issues/comments/${id}`,
      { body: input.body },
      'comments.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the comment update response has no body');
    }
    const number = this.commentParentNumber(ref, id, dto);
    const comment = mapComment(
      dto,
      { ...this.contextFor(ref), kind: 'issue', number },
      this.rawOptions(),
    );
    this.rememberComment(ref, id, comment.parent.number);
    return comment;
  }

  private async deleteComment(repo: string, commentId: string): Promise<void> {
    this.requireDestructive('comments.delete', 'comments.delete');
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    await this.request(
      { method: 'DELETE', path: `/repos/${ref.owner}/${ref.name}/issues/comments/${id}` },
      'comments.delete',
    );
  }

  /* ------------------------------------------------------------------ */
  /* labels                                                              */
  /* ------------------------------------------------------------------ */

  private labelSelectorName(label: LabelSelector): string {
    if (typeof label !== 'string' || label.trim() === '') {
      throw new ValidationError('the label selector must be a non-empty name', {
        details: { fields: { label: 'must be a non-empty string' } },
      });
    }
    const normalized = labelName(label);
    if (normalized === '') {
      throw new ValidationError('the label selector must be a non-empty name', {
        details: { fields: { label: 'must be a non-empty string' } },
      });
    }
    return normalized;
  }

  private async loadLabelDtos(
    ref: { owner: string; name: string },
    operation: string,
  ): Promise<GitCodeLabelDto[]> {
    const fullName = `${ref.owner}/${ref.name}`;
    const cached = this.labelCache.get(fullName);
    if (cached !== undefined) return cached;
    const dtos = await this.getJson<GitCodeLabelDto[]>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/labels` },
      operation,
    );
    this.labelCache.set(fullName, dtos);
    return dtos;
  }

  private async listLabels(repo: string, options: LabelListOptions = {}): Promise<Page<Label>> {
    const ref = this.ref(repo);
    if (options.cursor !== undefined) {
      decodeOffsetCursor(options.cursor, HOST);
    }
    const fullName = `${ref.owner}/${ref.name}`;
    const dtos = await this.loadLabelDtos(ref, 'labels.list');
    const mapped = dtos.map((dto) => mapLabel(dto, fullName));
    const slice = sliceLocalPage(HOST, mapped, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    return {
      items: slice.items,
      ...(slice.cursor === undefined ? {} : { cursor: slice.cursor }),
    };
  }

  private async getLabel(repo: string, label: LabelSelector): Promise<Label> {
    const ref = this.ref(repo);
    const name = this.labelSelectorName(label);
    const fullName = `${ref.owner}/${ref.name}`;
    const dtos = await this.loadLabelDtos(ref, 'labels.get');
    const match = dtos.find((dto) => labelName(String(dto.name ?? '')) === name);
    if (match === undefined) {
      throw new NotFoundError(`no GitCode label named ${name} in ${fullName}`, {
        host: HOST,
        remote: this.remote,
        operation: 'labels.get',
        details: { resource: 'label', uid: `${fullName}#labels/${encodeURIComponent(name)}` },
      });
    }
    return mapLabel(match, fullName);
  }

  private async createLabel(repo: string, input: CreateLabelInput): Promise<Label> {
    const ref = this.ref(repo);
    const name = labelName(input.name);
    if (name.trim() === '') {
      throw new ValidationError('the label name must not be empty', {
        details: { fields: { name: 'must be a non-empty string' } },
      });
    }
    const color = normalizeGitCodeColor(input.color);
    if (color === null) {
      throw new ValidationError('GitCode requires a 6-hex colour when creating a label', {
        details: { fields: { color: 'color is required and must be hex on GitCode' } },
      });
    }
    if (input.description !== undefined) this.warnDropped('labels.create', 'description');
    if (input.default !== undefined) this.warnDropped('labels.create', 'default');
    const dto = await this.sendForm<GitCodeLabelDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/labels`,
      { name, color },
      'labels.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the label creation response has no body');
    }
    const fullName = `${ref.owner}/${ref.name}`;
    this.labelCache.delete(fullName);
    return mapLabel(dto, fullName);
  }

  private async updateLabel(
    repo: string,
    label: LabelSelector,
    input: UpdateLabelInput,
  ): Promise<Label> {
    const ref = this.ref(repo);
    const originalName = this.labelSelectorName(label);
    const form: Record<string, QueryValue> = {};
    if (input.name !== undefined) {
      const newName = labelName(input.name);
      if (newName.trim() === '') {
        throw new ValidationError('the label name must not be empty', {
          details: { fields: { name: 'must be a non-empty string' } },
        });
      }
      form.name = newName;
    }
    if (input.color !== undefined) {
      const color = normalizeGitCodeColor(input.color);
      if (color === null) {
        throw new ValidationError('the label colour must be hex on GitCode', {
          details: { fields: { color: 'must be hex' } },
        });
      }
      form.color = color;
    }
    if (input.description !== undefined) this.warnDropped('labels.update', 'description');
    const dto = await this.sendForm<GitCodeLabelDto>(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/labels/${encodeURIComponent(originalName)}`,
      form,
      'labels.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the label update response has no body');
    }
    const fullName = `${ref.owner}/${ref.name}`;
    this.labelCache.delete(fullName);
    return mapLabel(dto, fullName);
  }

  private async deleteLabel(repo: string, label: LabelSelector): Promise<void> {
    this.requireDestructive('labels.delete', 'labels.delete');
    const ref = this.ref(repo);
    const name = this.labelSelectorName(label);
    await this.request(
      {
        method: 'DELETE',
        path: `/repos/${ref.owner}/${ref.name}/labels/${encodeURIComponent(name)}`,
      },
      'labels.delete',
    );
    this.labelCache.delete(`${ref.owner}/${ref.name}`);
  }
}

function parentNumberFromDto(raw: Record<string, unknown>): number | string | null {
  const target = raw.target;
  if (typeof target === 'object' && target !== null) {
    const targetRecord = target as Record<string, unknown>;
    const issue = targetRecord.issue;
    if (typeof issue === 'object' && issue !== null) {
      const issueRecord = issue as Record<string, unknown>;
      for (const key of ['number', 'nubmer', 'iid']) {
        const value = issueRecord[key];
        if (typeof value === 'number' || (typeof value === 'string' && value !== '')) return value;
      }
    } else if (typeof issue === 'number' || (typeof issue === 'string' && issue !== '')) {
      return issue;
    }
    for (const key of ['issue_iid', 'noteable_iid', 'number']) {
      const value = targetRecord[key];
      if (typeof value === 'number' || (typeof value === 'string' && value !== '')) return value;
    }
  }
  const directIssue = raw.issue;
  if (typeof directIssue === 'object' && directIssue !== null) {
    const issueRecord = directIssue as Record<string, unknown>;
    for (const key of ['number', 'iid', 'nubmer']) {
      const value = issueRecord[key];
      if (typeof value === 'number' || (typeof value === 'string' && value !== '')) return value;
    }
  }
  for (const key of ['issue_iid', 'issue_number', 'noteable_iid']) {
    const value = raw[key];
    if (typeof value === 'number' || (typeof value === 'string' && value !== '')) return value;
  }
  return null;
}

function parentNumberFromUrl(url: string | null | undefined): number | string | null {
  if (url === null || url === undefined || url === '') return null;
  const match = /\/issues\/([^/?#]+)/.exec(url);
  if (match === null) return null;
  const value = decodeURIComponent(match[1] ?? '');
  return value === '' ? null : value;
}

/** The factory of the GitCode adapter. */
export const gitcodeAdapterFactory: AdapterFactory = {
  host: HOST,
  capabilities() {
    return GITCODE_CAPABILITIES;
  },
  create(remote, transport, options) {
    return new GitCodeAdapter({ remote, transport, options });
  },
};

/** Re-export the raw envelope source used by this adapter. */
export { SOURCE as GITCODE_RAW_SOURCE };
