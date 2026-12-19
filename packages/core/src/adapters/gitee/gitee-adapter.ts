/**
 * The Gitee adapter — Gitee.com OpenAPI v5 only (host-expansion spec chapter 6.3).
 *
 * Auth placement is entirely owned by the profile-driven transport: `access_token` is a
 * query parameter on GET/DELETE, a form field on form-encoded writes, and a query fallback
 * on JSON-bodied writes (the label-array endpoints). This adapter never adds auth headers.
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
  GITEE_CAPABILITIES,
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
import type { GiteeCommentContext, GiteeCommentDto } from '../../mapping/gitee/map-comment.js';
import { mapComment } from '../../mapping/gitee/map-comment.js';
import { type GiteeIssueDto, mapIssue, mapIssueState } from '../../mapping/gitee/map-issue.js';
import {
  type GiteeLabelDto,
  mapLabel,
  normalizeGiteeColor,
} from '../../mapping/gitee/map-label.js';
import {
  type GiteePullRequestDto,
  giteeRepoUrlFromItemUrl,
  mapPullRequest,
} from '../../mapping/gitee/map-pull-request.js';
import { mapReadme, type GiteeReadmeDto } from '../../mapping/gitee/map-readme.js';
import {
  type GiteeMilestoneDto,
  type GiteeRepoContext,
  type GiteeRepositoryDto,
  giteeTimestamp,
  giteeWebUrl,
  mapRepository,
} from '../../mapping/gitee/map-repository.js';

const HOST = 'gitee' as const;
const SOURCE = 'gitee.rest' as const;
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

function formString(value: boolean | number | string): string {
  return String(value);
}

function defaultDirection(field: ListOrder['field']): 'asc' | 'desc' {
  return field === 'number' || field === 'title' ? 'asc' : 'desc';
}

function labelName(label: LabelSelector): string {
  return label.replace(/^#/, '');
}

function isSafeSegment(value: string): boolean {
  return value.length > 0 && value !== '.' && value !== '..' && !/[\/?#\s]/.test(value);
}

/** The Gitee adapter — one `Provider` bound to one remote. */
export class GiteeAdapter implements Provider {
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
  private readonly repositoryCache = new Map<string, GiteeRepositoryDto>();
  private readonly capabilitiesCache = createRepositoryCapabilitiesCache();
  /** Comment id → parent kind/number, learned from list/create calls (Gitee has split endpoints). */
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
      archive: () =>
        Promise.reject(
          this.unsupported('repos.archive', 'Gitee has no repository archive operation'),
        ),
      unarchive: () =>
        Promise.reject(
          this.unsupported('repos.unarchive', 'Gitee has no repository unarchive operation'),
        ),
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
      setAssignees: () =>
        Promise.reject(
          new CapabilityUnsupportedError(
            'Gitee pull-request assignees are reviewers; canonical PullRequest.assignees is not writable',
            {
              host: HOST,
              capability: 'assignees.set',
              reason: 'field',
              scope: 'host',
              remote: this.remote,
              operation: 'pullRequests.setAssignees',
              field: 'PullRequest.assignees',
              note: 'Gitee /pulls/{n}/assignees manages reviewers, not canonical assignees',
            },
          ),
        ),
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
        Promise.reject(this.unsupported('issues.lock', 'Gitee has no issue lock endpoint')),
      transfer: () =>
        Promise.reject(
          this.unsupported('issues.transfer', 'Gitee has no issue transfer operation'),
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
    return GITEE_CAPABILITIES;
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

  private rawOptions(): { includeRaw?: boolean; fetchedAt: string } {
    return this.includeRaw
      ? { includeRaw: true, fetchedAt: new Date().toISOString() }
      : { fetchedAt: new Date().toISOString() };
  }

  private unsupported(capability: CapabilityId, note: string): CapabilityUnsupportedError {
    return new CapabilityUnsupportedError(`Gitee does not support ${capability}`, {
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
    return new CapabilityUnsupportedError(`${field} is not supported on gitee`, {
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
          reason: 'Gitee repositories use a single owner/name path with no extra segments',
        },
      });
    }
    return { owner: resolved.owner, name: resolved.name, account: resolved.account };
  }

  private contextFor(ref: { owner: string; name: string }): GiteeRepoContext {
    const fullName = `${ref.owner}/${ref.name}`;
    const cached = this.repositoryCache.get(fullName);
    const id = cached?.id === undefined || cached?.id === null ? null : String(cached.id);
    const webUrl = cached === undefined ? null : giteeWebUrl(cached.html_url);
    return {
      owner: ref.owner,
      name: ref.name,
      fullName,
      id,
      webUrl,
    };
  }

  private async repositoryDto(ref: { owner: string; name: string }): Promise<GiteeRepositoryDto> {
    const uid = `${ref.owner}/${ref.name}`;
    const cached = this.repositoryCache.get(uid);
    if (cached !== undefined) return cached;
    const dto = await this.getJson<GiteeRepositoryDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}` },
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
        host: HOST,
        capability: 'issues.list',
        reason: 'unsupported',
        scope: 'repository',
        remote: this.remote,
        operation,
        note: 'the repository has issues disabled on gitee',
      });
    }
    return ref;
  }

  private validateIssueNumber(number: IssueNumber): IssueNumber {
    const normalized = normalizeIssueNumber(HOST, number);
    if (typeof normalized === 'number') {
      if (!Number.isSafeInteger(normalized) || normalized <= 0) {
        throw new ValidationError(`invalid issue number "${String(number)}" for gitee`, {
          details: { fields: { number: 'must be a host-native alphanumeric string' } },
        });
      }
      return normalized;
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(normalized)) {
      throw new ValidationError(`invalid issue number "${normalized}" for gitee`, {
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
      throw new ValidationError(`invalid pull request number "${String(number)}" for gitee`, {
        details: { fields: { number: 'must be a positive integer' } },
      });
    }
    return number;
  }

  private commentId(commentId: string): string {
    if (!isSafeSegment(commentId)) {
      throw new ValidationError(`invalid comment id "${commentId}" for gitee`, {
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
      // Gitee's form writes accept usernames; an id-only selector cannot be mapped without an
      // unverified lookup path, so reject it preflight rather than guessing.
      throw new ValidationError(
        `the ${operation} selector for "${selector.id}" has no login; Gitee form writes need a username`,
        {
          details: {
            fields: { assignees: 'provide ActorSelector.login (Gitee writes need a username)' },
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
        `Gitee issues accept at most one assignee; received ${assignees.length}`,
        {
          details: {
            fields: { assignees: 'Gitee machinery only supports a single issue assignee' },
          },
        },
      );
    }
    const first = assignees[0];
    return first === undefined ? null : this.actorLogin(first, operation);
  }

  private async milestoneNumber(
    ref: { owner: string; name: string },
    selector: MilestoneSelector,
    operation: string,
  ): Promise<number> {
    this.validateMilestoneSelector(selector);
    if (selector.number !== undefined) {
      return selector.number;
    }
    if (selector.id !== undefined && /^\d+$/.test(selector.id)) {
      const parsed = Number(selector.id);
      if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
    }
    if (selector.title !== undefined) {
      const dto = await this.getJson<GiteeMilestoneDto[]>(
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
        `no Gitee milestone titled ${selector.title} in ${ref.owner}/${ref.name}`,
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

  /**
   * Pure milestone selector validation: rejects unusable selectors before any HTTP request so
   * P·e preflight and repository-feature checks stay zero-request.
   */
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
    if (selector.title !== undefined) return;
    throw new ValidationError('the milestone selector carries no usable number, id or title', {
      details: { fields: { milestone: 'must identify a milestone' } },
    });
  }

  /* ------------------------------------------------------------------ */
  /* repositories                                                        */
  /* ------------------------------------------------------------------ */

  private async getRepository(repo: string): Promise<Repo> {
    const ref = this.ref(repo);
    const dto = await this.getJson<GiteeRepositoryDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}` },
      'repos.get',
    );
    this.repositoryCache.set(`${ref.owner}/${ref.name}`, dto);
    let protectedBranch: boolean | null = null;
    if (typeof dto.default_branch === 'string' && dto.default_branch.length > 0) {
      try {
        const branch = await this.getJson<{ protected?: boolean | null }>(
          {
            method: 'GET',
            path: `/repos/${ref.owner}/${ref.name}/branches/${encodeURIComponent(dto.default_branch)}`,
          },
          'repos.get',
        );
        protectedBranch = typeof branch.protected === 'boolean' ? branch.protected : null;
      } catch {
        protectedBranch = null;
      }
    }
    return mapRepository(dto, {
      ...this.rawOptions(),
      defaultBranchProtected: protectedBranch,
    });
  }

  private async listRepositories(options: RepoListOptions = {}): Promise<Page<Repo>> {
    const scope = options.scope ?? 'all';
    const request = resolveNumericPageRequest(HOST, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const account = options.account;
    const path =
      account !== undefined && account !== this.resolved.account
        ? `/users/${encodeURIComponent(account)}/repos`
        : '/user/repos';
    const affiliation =
      scope === 'owned'
        ? 'owner'
        : scope === 'member'
          ? 'collaborator,organization_member'
          : 'owner,collaborator,organization_member';
    const query: Record<string, QueryValue> = {
      page: String(request.page),
      per_page: String(request.limit),
    };
    if (path === '/user/repos') query.affiliation = affiliation;
    if (options.query !== undefined) query.q = options.query;
    if (options.order !== undefined) {
      const sort =
        options.order.field === 'created' ||
        options.order.field === 'updated' ||
        options.order.field === 'pushed'
          ? options.order.field
          : undefined;
      if (sort !== undefined) query.sort = sort;
      query.direction = options.order.direction ?? defaultDirection(options.order.field);
    }
    const response = await this.request({ method: 'GET', path, query }, 'repos.list');
    const dtos = parseJson<GiteeRepositoryDto[]>(response, 'repos.list');
    const items = dtos.map((dto) => mapRepository(dto, this.rawOptions()));
    return {
      items,
      ...this.numericPage(response, dtos, request),
    };
  }

  private async createRepository(input: CreateRepoInput): Promise<Repo> {
    const path =
      input.owner === undefined ? '/user/repos' : `/orgs/${encodeURIComponent(input.owner)}/repos`;
    const form: Record<string, QueryValue> = { name: input.name };
    if (input.description !== undefined) form.description = input.description;
    if (input.visibility === 'internal') {
      // Create supports public=2 for internal repositories.
      form.public = '2';
    } else if (input.visibility === 'private') {
      form.private = 'true';
    } else if (input.visibility === 'public') {
      form.private = 'false';
    }
    if (input.initializeWithReadme !== undefined) {
      form.auto_init = formString(input.initializeWithReadme);
    }
    if (input.isTemplate !== undefined) {
      this.warnDropped('repos.create', 'isTemplate');
    }
    const dto = await this.sendForm<GiteeRepositoryDto>('POST', path, form, 'repos.create');
    if (dto === undefined) {
      throw new ValidationError('the repository creation response has no body');
    }
    if (dto.id !== undefined && dto.id !== null && dto.full_name !== undefined) {
      this.repositoryCache.set(dto.full_name ?? '', dto);
    }
    return mapRepository(dto, this.rawOptions());
  }

  private async updateRepository(repo: string, input: UpdateRepoInput): Promise<Repo> {
    const ref = this.ref(repo);
    const form: Record<string, QueryValue> = { name: ref.name };
    if (input.description !== undefined) form.description = input.description ?? '';
    if (input.homepage !== undefined) form.homepage = input.homepage ?? '';
    if (input.defaultBranch !== undefined) form.default_branch = input.defaultBranch;
    if (input.topics !== undefined) {
      // Gitee exposes no canonical topics write on this endpoint.
      this.warnDropped('repos.update', 'topics');
    }
    if (input.visibility !== undefined) {
      if (input.visibility === 'internal') {
        // Only `private` is writable on PATCH; internal degrades to private with a warning.
        form.private = 'true';
        this.warnDropped('repos.update', 'Visibility.internal');
      } else {
        form.private = input.visibility === 'private' ? 'true' : 'false';
      }
    }
    const dto = await this.sendForm<GiteeRepositoryDto>(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}`,
      form,
      'repos.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the repository update response has no body');
    }
    this.repositoryCache.set(`${ref.owner}/${ref.name}`, dto);
    return mapRepository(dto, this.rawOptions());
  }

  private async deleteRepository(repo: string): Promise<void> {
    this.requireDestructive('repos.delete', 'repos.delete');
    const ref = this.ref(repo);
    await this.request(
      { method: 'DELETE', path: `/repos/${ref.owner}/${ref.name}` },
      'repos.delete',
    );
  }

  private async getReadme(repo: string, options: ReadmeOptions = {}): Promise<RepoReadme> {
    const ref = this.ref(repo);
    const dto = await this.getJson<GiteeReadmeDto>(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/readme`,
        ...(options.ref === undefined ? {} : { query: { ref: options.ref } }),
      },
      'repos.readme',
    );
    return mapReadme(dto);
  }

  /* ------------------------------------------------------------------ */
  /* pull requests                                                       */
  /* ------------------------------------------------------------------ */

  private async getPullRequest(repo: string, number: number): Promise<PullRequest> {
    const ref = this.ref(repo);
    const n = this.pullRequestNumber(number);
    const dto = await this.getJson<GiteePullRequestDto>(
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
      const sort =
        options.order.field === 'created' || options.order.field === 'updated'
          ? options.order.field
          : undefined;
      if (sort !== undefined) query.sort = sort;
      query.direction = options.order.direction ?? defaultDirection(options.order.field);
    }
    const response = await this.request(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/pulls`,
        query,
      },
      'pullRequests.list',
    );
    const dtos = parseJson<GiteePullRequestDto[]>(response, 'pullRequests.list');
    const context = this.contextFor(ref);
    let items = dtos.map((dto) => mapPullRequest(dto, context, this.rawOptions()));
    // Gitee has no draft filter parameter; apply the canonical filter client-side.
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
    let reviewerLogins: string[] = [];
    if (input.reviewers !== undefined) {
      reviewerLogins = input.reviewers.map((actor) =>
        this.actorLogin(actor, 'pullRequests.create'),
      );
    }
    if (input.milestone !== undefined) {
      this.validateMilestoneSelector(input.milestone);
    }
    const targetRef =
      input.targetRef ?? (await this.repositoryDto(ref)).default_branch ?? undefined;
    if (targetRef === undefined || targetRef === '') {
      throw new ValidationError('the pull request needs a target branch', {
        details: {
          fields: { targetRef: 'must be provided when the repository has no default branch' },
        },
      });
    }
    const form: Record<string, QueryValue> = {
      title: input.title,
      head: input.sourceRef,
      base: targetRef,
    };
    if (input.body !== undefined) form.body = input.body ?? '';
    if (input.isDraft !== undefined) form.draft = formString(input.isDraft);
    if (input.milestone !== undefined) {
      form.milestone_number = formString(
        await this.milestoneNumber(ref, input.milestone, 'pullRequests.create'),
      );
    }
    if (input.labels !== undefined) {
      form.labels = input.labels.map(labelName).join(',');
    }
    if (input.assignees !== undefined) {
      // Host assignees are reviewers/tests; canonical assignees cannot be represented.
      this.warnDropped('pullRequests.create', 'assignees');
    }
    if (reviewerLogins.length > 0) form.assignees = reviewerLogins.join(',');
    const dto = await this.sendForm<GiteePullRequestDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/pulls`,
      form,
      'pullRequests.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the pull request creation response has no body');
    }
    const number = this.pullRequestNumber(Number(dto.number));
    if (reviewerLogins.length > 0) {
      await this.sendForm(
        'POST',
        `/repos/${ref.owner}/${ref.name}/pulls/${number}/assignees`,
        { assignees: reviewerLogins.join(',') },
        'pullRequests.create',
        false,
      );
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
      throw new CapabilityUnsupportedError('Gitee cannot change a pull request target branch', {
        host: HOST,
        capability: 'pullRequests.setTargetBranch',
        reason: 'unsupported',
        scope: 'host',
        remote: this.remote,
        operation: 'pullRequests.update',
        field: 'PullRequest.targetBranch',
        note: 'PATCH /pulls/{number} has no base/target field; base is create-only',
      });
    }
    if (input.assignees !== undefined) {
      throw this.rejectField(
        'assignees.set',
        'PullRequest.assignees',
        'pullRequests.update',
        'Gitee host assignees are reviewers; canonical PR assignees are not writable',
      );
    }
    if (input.milestone === null) {
      throw new ValidationError('Gitee does not support clearing a pull request milestone', {
        details: { fields: { milestone: 'clearing a milestone is not supported on gitee' } },
      });
    }
    const form: Record<string, QueryValue> = {};
    if (input.title !== undefined) form.title = input.title;
    if (input.body !== undefined) form.body = input.body ?? '';
    if (input.state !== undefined) form.state = input.state;
    if (input.isDraft !== undefined) form.draft = formString(input.isDraft);
    if (input.labels !== undefined) form.labels = input.labels.map(labelName).join(',');
    if (input.milestone !== undefined) {
      form.milestone_number = formString(
        await this.milestoneNumber(ref, input.milestone, 'pullRequests.update'),
      );
    }
    await this.sendForm(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}`,
      form,
      'pullRequests.update',
      false,
    );
    return this.getPullRequest(repo, n);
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
    const form: Record<string, QueryValue> = {
      merge_method: method,
    };
    if (input.deleteSourceBranch !== undefined) {
      form.prune_source_branch = formString(input.deleteSourceBranch);
    }
    if (input.commitMessage !== undefined) {
      const newline = input.commitMessage.indexOf('\n');
      if (newline === -1) {
        form.title = input.commitMessage;
      } else {
        form.title = input.commitMessage.slice(0, newline);
        form.description = input.commitMessage.slice(newline + 1);
      }
    }
    await this.sendForm(
      'PUT',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}/merge`,
      form,
      operation,
      false,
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
    await this.sendForm(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}`,
      { state },
      operation,
      false,
    );
    return this.getPullRequest(repo, n);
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
    if (logins.length === 0) {
      return this.getPullRequest(repo, n);
    }
    await this.sendForm(
      'POST',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}/assignees`,
      { assignees: logins.join(',') },
      'pullRequests.requestReviewers',
      false,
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
        names,
        'pullRequests.setLabels',
      );
    }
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
      throw new ValidationError('Gitee does not support clearing a pull request milestone', {
        details: { fields: { milestone: 'clearing a milestone is not supported on gitee' } },
      });
    }
    const milestoneNumber = await this.milestoneNumber(ref, milestone, 'pullRequests.setMilestone');
    await this.sendForm(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/pulls/${n}`,
      { milestone_number: formString(milestoneNumber) },
      'pullRequests.setMilestone',
      false,
    );
    return this.getPullRequest(repo, n);
  }

  /* ------------------------------------------------------------------ */
  /* issues                                                              */
  /* ------------------------------------------------------------------ */

  private async getIssue(repo: string, number: IssueNumber): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = await this.requireIssuesEnabled(repo, 'issues.get');
    const dto = await this.getJson<GiteeIssueDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/issues/${n}` },
      'issues.get',
    );
    return mapIssue(dto, this.contextFor(ref), this.rawOptions());
  }

  private async listIssues(repo: string, options: IssueListOptions = {}): Promise<Page<Issue>> {
    const ref = await this.requireIssuesEnabled(repo, 'issues.list');
    const request = resolveNumericPageRequest(HOST, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const canonicalState = options.state ?? 'open';
    // Default interpretation: query state=all and client-filter open|progressing / closed|rejected.
    const query: Record<string, QueryValue> = {
      state: 'all',
      page: String(request.page),
      per_page: String(request.limit),
    };
    if (options.labels !== undefined && options.labels.length > 0) {
      query.labels = options.labels.map(labelName).join(',');
    }
    if (options.assignee !== undefined) {
      if (options.assignee.login !== undefined && options.assignee.login !== '') {
        query.assignee = options.assignee.login;
      } else if (options.assignee.id !== undefined) {
        query.assignee = options.assignee.id;
      }
    }
    if (options.since !== undefined) query.since = options.since;
    if (options.search !== undefined) query.q = options.search;
    if (options.order !== undefined) {
      const sort =
        options.order.field === 'created' || options.order.field === 'updated'
          ? options.order.field
          : undefined;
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
    const dtos = parseJson<GiteeIssueDto[]>(response, 'issues.list');
    const context = this.contextFor(ref);
    let items = dtos.map((dto) => mapIssue(dto, context, this.rawOptions()));
    if (canonicalState === 'open') {
      items = items.filter((item) => mapIssueState(rawStateOf(dtos, item)) === 'open');
    } else if (canonicalState === 'closed') {
      items = items.filter((item) => mapIssueState(rawStateOf(dtos, item)) === 'closed');
    }
    return {
      items,
      ...this.numericPage(response, dtos, request),
    };
  }

  private async createIssue(repo: string, input: CreateIssueInput): Promise<Issue> {
    if (input.dueOn !== undefined) {
      this.warnDropped('issues.create', 'dueOn');
    }
    if (input.milestone !== undefined) {
      this.validateMilestoneSelector(input.milestone);
    }
    const assignee =
      input.assignees === undefined
        ? undefined
        : this.singleAssignee(input.assignees, 'issues.create');
    const ref = await this.requireIssuesEnabled(repo, 'issues.create');
    const form: Record<string, QueryValue> = {
      repo: ref.name,
      title: input.title,
    };
    if (input.body !== undefined) form.body = input.body ?? '';
    if (input.labels !== undefined) form.labels = input.labels.map(labelName).join(',');
    if (assignee !== null && assignee !== undefined) form.assignee = assignee;
    if (input.milestone !== undefined) {
      form.milestone = formString(
        await this.milestoneNumber(ref, input.milestone, 'issues.create'),
      );
    }
    if (input.isInternal !== undefined) form.security_hole = formString(input.isInternal);
    const dto = await this.sendForm<GiteeIssueDto>(
      'POST',
      `/repos/${ref.owner}/issues`,
      form,
      'issues.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the issue creation response has no body');
    }
    return mapIssue(dto, this.contextFor(ref), this.rawOptions());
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
        'security_hole is create-time only; toggling it via update errors on Gitee',
      );
    }
    if (input.milestone === null) {
      throw new ValidationError('Gitee does not support clearing an issue milestone', {
        details: { fields: { milestone: 'clearing a milestone is not supported on gitee' } },
      });
    }
    if (input.milestone !== undefined) {
      this.validateMilestoneSelector(input.milestone);
    }
    if (input.dueOn !== undefined) this.warnDropped('issues.update', 'dueOn');
    if (input.stateReason !== undefined) this.warnDropped('issues.update', 'stateReason');
    const assignee =
      input.assignees === undefined
        ? undefined
        : this.singleAssignee(input.assignees, 'issues.update');
    const ref = await this.requireIssuesEnabled(repo, 'issues.update');
    const form: Record<string, QueryValue> = { repo: ref.name };
    if (input.title !== undefined) form.title = input.title;
    if (input.body !== undefined) form.body = input.body ?? '';
    if (input.state !== undefined) form.state = input.state;
    if (input.labels !== undefined) form.labels = input.labels.map(labelName).join(',');
    if (assignee !== undefined) form.assignee = assignee ?? '';
    if (input.milestone !== undefined) {
      form.milestone = formString(
        await this.milestoneNumber(ref, input.milestone, 'issues.update'),
      );
    }
    await this.sendForm('PATCH', `/repos/${ref.owner}/issues/${n}`, form, 'issues.update', false);
    return this.fetchIssueAfterWrite(repo, n);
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
    const n = this.issueNumber(number);
    const ref = await this.requireIssuesEnabled(repo, operation);
    await this.sendForm(
      'PATCH',
      `/repos/${ref.owner}/issues/${n}`,
      { repo: ref.name, state },
      operation,
      false,
    );
    return this.fetchIssueAfterWrite(repo, n);
  }

  private async fetchIssueAfterWrite(repo: string, number: string): Promise<Issue> {
    const ref = this.ref(repo);
    const dto = await this.getJson<GiteeIssueDto>(
      { method: 'GET', path: `/repos/${ref.owner}/${ref.name}/issues/${number}` },
      'issues.get',
    );
    return mapIssue(dto, this.contextFor(ref), this.rawOptions());
  }

  private async setIssueLabels(
    repo: string,
    number: IssueNumber,
    labels: LabelSelector[],
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    const ref = await this.requireIssuesEnabled(repo, 'issues.setLabels');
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
        names,
        'issues.setLabels',
      );
    }
    return this.fetchIssueAfterWrite(repo, n);
  }

  private async setIssueAssignees(
    repo: string,
    number: IssueNumber,
    assignees: ActorSelector[],
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    const assignee = this.singleAssignee(assignees, 'issues.setAssignees');
    const ref = await this.requireIssuesEnabled(repo, 'issues.setAssignees');
    await this.sendForm(
      'PATCH',
      `/repos/${ref.owner}/issues/${n}`,
      { repo: ref.name, assignee: assignee ?? '' },
      'issues.setAssignees',
      false,
    );
    return this.fetchIssueAfterWrite(repo, n);
  }

  private async setIssueMilestone(
    repo: string,
    number: IssueNumber,
    milestone: MilestoneSelector | null,
  ): Promise<Issue> {
    const n = this.issueNumber(number);
    if (milestone === null) {
      throw new ValidationError('Gitee does not support clearing an issue milestone', {
        details: { fields: { milestone: 'clearing a milestone is not supported on gitee' } },
      });
    }
    this.validateMilestoneSelector(milestone);
    const ref = await this.requireIssuesEnabled(repo, 'issues.setMilestone');
    const milestoneNumber = await this.milestoneNumber(ref, milestone, 'issues.setMilestone');
    await this.sendForm(
      'PATCH',
      `/repos/${ref.owner}/issues/${n}`,
      { repo: ref.name, milestone: formString(milestoneNumber) },
      'issues.setMilestone',
      false,
    );
    return this.fetchIssueAfterWrite(repo, n);
  }

  /* ------------------------------------------------------------------ */
  /* comments                                                            */
  /* ------------------------------------------------------------------ */

  private parentInfo(parent: ItemRef): { kind: 'issue' | 'pull_request'; number: number | string } {
    if (parent.kind !== 'issue' && parent.kind !== 'pull_request') {
      throw new ValidationError(`invalid comment parent kind "${String(parent.kind)}"`, {
        details: { fields: { parent: 'must be issue or pull_request' } },
      });
    }
    if (parent.kind === 'pull_request') {
      return { kind: 'pull_request', number: this.pullRequestNumber(Number(parent.number)) };
    }
    return { kind: 'issue', number: this.validateIssueNumber(parent.number) };
  }

  private commentParentKey(ref: { owner: string; name: string }, id: string): string {
    return `${ref.owner}/${ref.name}:${id}`;
  }

  private rememberComment(
    ref: { owner: string; name: string },
    id: string,
    parent: { kind: 'issue' | 'pull_request'; number: number | string },
  ): void {
    if (id !== '') this.commentParents.set(this.commentParentKey(ref, id), parent);
  }

  private async listComments(
    repo: string,
    parent: ItemRef,
    options: CommentListOptions = {},
  ): Promise<Page<Comment>> {
    const ref = this.ref(repo);
    const info = this.parentInfo(parent);
    const request = resolveNumericPageRequest(HOST, {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const path =
      info.kind === 'pull_request'
        ? `/repos/${ref.owner}/${ref.name}/pulls/${String(info.number)}/comments`
        : `/repos/${ref.owner}/${ref.name}/issues/${String(info.number)}/comments`;
    const query: Record<string, QueryValue> = {
      page: String(request.page),
      per_page: String(request.limit),
    };
    if (info.kind === 'pull_request') query.comment_type = 'pr_comment';
    const response = await this.request({ method: 'GET', path, query }, 'comments.list');
    let dtos = parseJson<GiteeCommentDto[]>(response, 'comments.list');
    if (info.kind === 'pull_request') {
      // Exclude diff-anchored review comments defensively even if the host ignores the filter.
      dtos = dtos.filter((dto) => dto.comment_type !== 'diff_comment');
    }
    const context = this.contextFor(ref);
    const items = dtos.map((dto) => {
      const comment = mapComment(
        dto,
        { ...context, kind: info.kind, number: info.number },
        this.rawOptions(),
      );
      this.rememberComment(ref, comment.id, info);
      return comment;
    });
    return {
      items,
      ...this.numericPage(response, dtos, request),
    };
  }

  private commentContext(
    ref: { owner: string; name: string },
    commentId: string,
    dto: GiteeCommentDto,
  ): GiteeCommentContext {
    const known = this.commentParents.get(this.commentParentKey(ref, commentId));
    const kind =
      known?.kind ??
      (dto.pull_request_url !== undefined && dto.pull_request_url !== null
        ? 'pull_request'
        : 'issue');
    const number =
      known?.number ??
      parentNumberFromUrl(kind === 'pull_request' ? dto.pull_request_url : dto.issue_url, kind) ??
      (kind === 'pull_request' ? 0 : '');
    return { ...this.contextFor(ref), kind, number };
  }

  private async getComment(repo: string, commentId: string): Promise<Comment> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    const known = this.commentParents.get(this.commentParentKey(ref, id));
    const kind = known?.kind ?? 'issue';
    const path =
      kind === 'pull_request'
        ? `/repos/${ref.owner}/${ref.name}/pulls/comments/${id}`
        : `/repos/${ref.owner}/${ref.name}/issues/comments/${id}`;
    const dto = await this.getJson<GiteeCommentDto>({ method: 'GET', path }, 'comments.get');
    const context = this.commentContext(ref, id, dto);
    const comment = mapComment(dto, { ...context, kind }, this.rawOptions());
    this.rememberComment(ref, id, { kind, number: comment.parent.number });
    return comment;
  }

  private async createComment(
    repo: string,
    parent: ItemRef,
    input: CreateCommentInput,
  ): Promise<Comment> {
    const ref = this.ref(repo);
    const info = this.parentInfo(parent);
    if (input.isInternal === true) {
      throw this.rejectField(
        'comments.internal',
        'Comment.isInternal',
        'comments.create',
        'Gitee has no internal/confidential comment flag',
      );
    }
    if (input.inReplyToId !== undefined) {
      // No documented create parameter for reply linkage: create top-level + warning.
      this.warnDropped('comments.create', 'inReplyToId');
    }
    const path =
      info.kind === 'pull_request'
        ? `/repos/${ref.owner}/${ref.name}/pulls/${String(info.number)}/comments`
        : `/repos/${ref.owner}/${ref.name}/issues/${String(info.number)}/comments`;
    const dto = await this.sendForm<GiteeCommentDto>(
      'POST',
      path,
      { body: input.body },
      'comments.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the comment creation response has no body');
    }
    const comment = mapComment(
      dto,
      { ...this.contextFor(ref), kind: info.kind, number: info.number, topLevel: true },
      this.rawOptions(),
    );
    this.rememberComment(ref, comment.id, info);
    return comment;
  }

  private async updateComment(
    repo: string,
    commentId: string,
    input: UpdateCommentInput,
  ): Promise<Comment> {
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    const known = this.commentParents.get(this.commentParentKey(ref, id));
    const kind = known?.kind ?? 'issue';
    const path =
      kind === 'pull_request'
        ? `/repos/${ref.owner}/${ref.name}/pulls/comments/${id}`
        : `/repos/${ref.owner}/${ref.name}/issues/comments/${id}`;
    const dto = await this.sendForm<GiteeCommentDto>(
      'PATCH',
      path,
      { body: input.body },
      'comments.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the comment update response has no body');
    }
    const context = this.commentContext(ref, id, dto);
    const comment = mapComment(dto, { ...context, kind }, this.rawOptions());
    this.rememberComment(ref, id, { kind, number: comment.parent.number });
    return comment;
  }

  private async deleteComment(repo: string, commentId: string): Promise<void> {
    this.requireDestructive('comments.delete', 'comments.delete');
    const ref = this.ref(repo);
    const id = this.commentId(commentId);
    const known = this.commentParents.get(this.commentParentKey(ref, id));
    const kind = known?.kind ?? 'issue';
    const path =
      kind === 'pull_request'
        ? `/repos/${ref.owner}/${ref.name}/pulls/comments/${id}`
        : `/repos/${ref.owner}/${ref.name}/issues/comments/${id}`;
    await this.request({ method: 'DELETE', path }, 'comments.delete');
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
    return labelName(label);
  }

  private async listLabels(repo: string, options: LabelListOptions = {}): Promise<Page<Label>> {
    const ref = this.ref(repo);
    if (options.cursor !== undefined) {
      // Validate a local-offset cursor before issuing the unpaginated labels request.
      decodeOffsetCursor(options.cursor, HOST);
    }
    // GET /labels ignores pagination (returns all labels); fetch once and slice locally.
    const dtos = await this.getJson<GiteeLabelDto[]>(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/labels`,
      },
      'labels.list',
    );
    const fullName = `${ref.owner}/${ref.name}`;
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
    const dto = await this.getJson<GiteeLabelDto>(
      {
        method: 'GET',
        path: `/repos/${ref.owner}/${ref.name}/labels/${encodeURIComponent(name)}`,
      },
      'labels.get',
    );
    return mapLabel(dto, `${ref.owner}/${ref.name}`);
  }

  private async createLabel(repo: string, input: CreateLabelInput): Promise<Label> {
    const ref = this.ref(repo);
    if (input.name.trim() === '') {
      throw new ValidationError('the label name must not be empty', {
        details: { fields: { name: 'must be a non-empty string' } },
      });
    }
    const color = normalizeGiteeColor(input.color);
    if (color === null || !/^[0-9A-F]{6}$/.test(color)) {
      throw new ValidationError('Gitee requires a 6-hex colour when creating a label', {
        details: { fields: { color: 'color is required and must be 6 hex digits on Gitee' } },
      });
    }
    if (input.description !== undefined) {
      this.warnDropped('labels.create', 'description');
    }
    if (input.default !== undefined) {
      this.warnDropped('labels.create', 'default');
    }
    const dto = await this.sendForm<GiteeLabelDto>(
      'POST',
      `/repos/${ref.owner}/${ref.name}/labels`,
      { name: labelName(input.name), color },
      'labels.create',
    );
    if (dto === undefined) {
      throw new ValidationError('the label creation response has no body');
    }
    return mapLabel(dto, `${ref.owner}/${ref.name}`);
  }

  private async updateLabel(
    repo: string,
    label: LabelSelector,
    input: UpdateLabelInput,
  ): Promise<Label> {
    const ref = this.ref(repo);
    const originalName = this.labelSelectorName(label);
    const form: Record<string, QueryValue> = {};
    if (input.name !== undefined) form.name = labelName(input.name);
    if (input.color !== undefined) {
      const color = normalizeGiteeColor(input.color);
      if (color === null || !/^[0-9A-F]{6}$/.test(color)) {
        throw new ValidationError('the label colour must be 6 hex digits on Gitee', {
          details: { fields: { color: 'must be 6 hex digits' } },
        });
      }
      form.color = color;
    }
    if (input.description !== undefined) {
      this.warnDropped('labels.update', 'description');
    }
    const dto = await this.sendForm<GiteeLabelDto>(
      'PATCH',
      `/repos/${ref.owner}/${ref.name}/labels/${encodeURIComponent(originalName)}`,
      form,
      'labels.update',
    );
    if (dto === undefined) {
      throw new ValidationError('the label update response has no body');
    }
    return mapLabel(dto, `${ref.owner}/${ref.name}`);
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
  }
}

/** Parse a parent number from an issue/PR URL; issues may carry alphanumeric codes. */
function parentNumberFromUrl(
  url: string | null | undefined,
  kind: 'issue' | 'pull_request',
): number | string | null {
  if (url === null || url === undefined || url === '') return null;
  const last = url
    .split('/')
    .filter((part) => part !== '')
    .at(-1);
  if (last === undefined) return null;
  if (kind === 'pull_request') {
    const parsed = Number(last);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return last;
}

/** Read the raw state string back for a mapped issue (used for state filtering). */
function rawStateOf(dtos: readonly GiteeIssueDto[], item: Issue): string | undefined {
  return dtos.find((dto) => String(dto.number ?? '') === String(item.number))?.state ?? undefined;
}

/** The factory of the Gitee adapter. */
export const giteeAdapterFactory: AdapterFactory = {
  host: HOST,
  capabilities() {
    return GITEE_CAPABILITIES;
  },
  create(remote, transport, options) {
    return new GiteeAdapter({ remote, transport, options });
  },
};

/** Re-export the raw envelope source used by this adapter. */
export { SOURCE as GITEE_RAW_SOURCE };

// Keep giteeTimestamp and giteeRepoUrlFromItemUrl referenced for consumers of this module.
giteeTimestamp;
giteeRepoUrlFromItemUrl;
