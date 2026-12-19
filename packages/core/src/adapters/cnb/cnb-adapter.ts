/**
 * The CNB adapter — host-expansion spec chapter 03 §3.2.5 and chapter 06 §6.5.
 *
 * CNB paths are unversioned and address repositories by their full `owner/name` slug. Lists
 * are bare JSON arrays with offset `page`/`page_size` paging (no Link or total headers). The
 * adapter owns:
 *
 * 1. The two-step repository-delete handshake (`x-cnb-identity-ticket`), never retrying a
 *    ticketless DELETE blindly.
 * 2. Companion reads: `/git/head` for repository branch state, `/pull-in-batch` for
 *    list-only pull-request fields, and `/users/{username}` with a per-Provider cache.
 * 3. Multi-call writes: label/assignee/reviewer subresources are not atomic with the parent
 *    write, so the adapter follows up and re-reads the canonical resource.
 * 4. Label get via list + exact match, because CNB has no single-label GET endpoint.
 * 5. Capability preflights (unsupported/partial-error rows) before any HTTP request.
 *
 * The transport owns auth (`Bearer`), the CNB Accept header (`application/vnd.cnb.api+json`),
 * User-Agent, retries, and redaction; the adapter only supplies host-specific request headers
 * such as the delete ticket.
 */

import {
  CapabilityUnsupportedError,
  NotFoundError,
  UpstreamError,
  ValidationError,
  assertNoLogicalFailure,
  normalizeHostError,
  requireJsonObject,
  fromTransportError,
} from '../../errors/index.js';
import type { BridgeError, TransportErrorLike } from '../../errors/index.js';
import type { ResolvedRemote } from '../../config/index.js';
import { resolveRepoRef } from '../../config/index.js';
import type {
  HttpRequest,
  HttpResponse,
  HttpTransport,
  QueryValue,
} from '../../transport/index.js';
import {
  buildNumericPage,
  resolveNumericPageRequest,
  resolveOffsetPageRequest,
  sliceLocalPage,
} from '../../provider/pagination.js';
import { capabilitiesFor } from '../../provider/capabilities.js';
import type { CapabilityId, RepositoryCapabilities } from '../../provider/capabilities.js';
import {
  createRepositoryCapabilitiesCache,
  resolveRepositoryCapabilities,
} from '../../provider/repository-features.js';
import { normalizeIssueNumber } from '../../provider/selectors.js';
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
  ProviderOptions,
  PullRequestListOptions,
  RepoListOptions,
  UpdateCommentInput,
  UpdateIssueInput,
  UpdateLabelInput,
  UpdatePullRequestInput,
  UpdateRepoInput,
} from '../../provider/types.js';
import type {
  Actor,
  Comment,
  Issue,
  Label,
  Page,
  PullRequest,
  RawEnvelope,
  Repo,
  RepoRef,
} from '../../model/index.js';
import { cnbRepoRef, mapActor, mapLabel, mapRepository } from '../../mapping/cnb/map-repository.js';
import type {
  CnbHeadDto,
  CnbLabelDto,
  CnbRepositoryDto,
  CnbUserDto,
} from '../../mapping/cnb/map-repository.js';
import { cnbNumber, mapPullRequest, stripCnbRef } from '../../mapping/cnb/map-pull-request.js';
import type { CnbPullRequestDto } from '../../mapping/cnb/map-pull-request.js';
import { mapIssue } from '../../mapping/cnb/map-issue.js';
import type { CnbIssueDto } from '../../mapping/cnb/map-issue.js';
import { mapComment } from '../../mapping/cnb/map-comment.js';
import type { CnbCommentDto } from '../../mapping/cnb/map-comment.js';

const MAX_ISSUE_ASSIGNEES = 8;
const MAX_ISSUE_LABELS = 10;
const MAX_PULL_ASSIGNEES = 8;
const MAX_PULL_REVIEWERS = 16;
const MAX_SEARCH_REPOS = 100;
const LABEL_FETCH_PAGE_SIZE = 100;

export type CnbRequest = Omit<HttpRequest, 'operation' | 'timeoutMs'>;

interface RepoAddress {
  fullName: string;
  ref: RepoRef;
}

interface CommentRoute {
  kind: 'issue' | 'pull_request';
  number: number;
}

interface PullReadOverrides {
  labels?: Label[] | undefined;
  mergeCommitSha?: string | null | undefined;
  baseDto?: CnbPullRequestDto | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTransportFailure(err: unknown): err is TransportErrorLike {
  return (
    typeof err === 'object' && err !== null && typeof (err as { kind?: unknown }).kind === 'string'
  );
}

function encodePath(value: string): string {
  return value
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

function normalizeLabelName(name: string): string {
  return name.replace(/^#/, '');
}

function dateOnly(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return match?.[1] ?? value;
}

function cnbWebBase(apiBaseUrl: string): string {
  try {
    const url = new URL(apiBaseUrl);
    const host = url.hostname.startsWith('api.') ? url.hostname.slice(4) : url.hostname;
    return `${url.protocol}//${host}${url.port === '' ? '' : `:${url.port}`}`;
  } catch {
    return 'https://cnb.cool';
  }
}

function pickUser(value: unknown): CnbUserDto | undefined {
  return isRecord(value) ? value : undefined;
}

function reviewerUsers(value: unknown): CnbUserDto[] {
  if (!Array.isArray(value)) return [];
  const users: CnbUserDto[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    if ('user' in entry) {
      const user = pickUser(entry.user);
      if (user !== undefined) users.push(user);
    } else {
      users.push(entry);
    }
  }
  return users;
}

function userUsernames(value: unknown): string[] {
  const users = Array.isArray(value) ? value : [];
  const logins: string[] = [];
  for (const entry of users) {
    const user = pickUser(entry);
    if (user !== undefined && typeof user.username === 'string' && user.username !== '') {
      logins.push(user.username);
    }
  }
  return logins;
}

function mergeDtos(...parts: Array<CnbPullRequestDto | undefined>): CnbPullRequestDto {
  const merged: Record<string, unknown> = {};
  for (const part of parts) {
    if (part === undefined) continue;
    for (const [key, value] of Object.entries(part)) {
      if (value !== undefined) merged[key] = value;
    }
  }
  return merged;
}

function decodeBody(response: HttpResponse, operation: string): { body: unknown; rawText: string } {
  if (response.body.length === 0) return { body: undefined, rawText: '' };
  const rawText = new TextDecoder().decode(response.body);
  try {
    return { body: JSON.parse(rawText) as unknown, rawText };
  } catch {
    // Keep the raw text for error context, but a malformed successful response is invalid.
    throw new ValidationError(`invalid JSON response body for ${operation}`, {
      host: 'cnb',
      details: { fields: { body: 'must be valid JSON' } },
    });
  }
}

function requireArray(value: unknown, operation: string, what = 'response body'): unknown[] {
  if (!Array.isArray(value)) {
    throw new ValidationError(`invalid ${what} for ${operation}: expected a JSON array`, {
      host: 'cnb',
      details: { fields: { body: 'must be a JSON array' } },
    });
  }
  return value;
}

function ticketFrom(response: HttpResponse, body: unknown): string | undefined {
  const header = response.headers['x-cnb-identity-ticket'];
  if (typeof header === 'string' && header.trim() !== '') return header.trim();
  if (typeof body === 'string' && body.trim() !== '') return body.trim();
  if (isRecord(body)) {
    for (const candidate of [
      body.ticket,
      body.identity_ticket,
      body.identityTicket,
      body['x-cnb-identity-ticket'],
    ]) {
      if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim();
    }
    if (isRecord(body.data)) {
      for (const candidate of [body.data.ticket, body.data.identity_ticket]) {
        if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim();
      }
    }
  }
  return undefined;
}

function parseOrder(order: ListOrder | undefined, allowed: readonly string[]): string | undefined {
  if (order === undefined) return undefined;
  const key =
    order.field === 'created'
      ? 'created_at'
      : order.field === 'updated'
        ? 'updated_at'
        : order.field === 'pushed'
          ? 'pushed_at'
          : order.field;
  if (!allowed.includes(key)) return undefined;
  const desc = (order.direction ?? 'desc') === 'desc';
  return desc ? `-${key}` : key;
}

function orderQuery(
  order: ListOrder | undefined,
  allowed: readonly string[],
  query: Record<string, QueryValue>,
): void {
  const orderBy = parseOrder(order, allowed);
  if (orderBy !== undefined) query.order_by = orderBy;
}

/**
 * The CNB provider for one remote. All sub-providers share the actor/label caches and the
 * repository-feature cache, so repeated reads within one Provider avoid duplicate HTTP calls.
 */
export class CnbAdapter implements Provider {
  readonly host = 'cnb' as const;
  readonly remote: string;

  readonly repos: RepoProvider;
  readonly pullRequests: PullRequestProvider;
  readonly issues: IssueProvider;
  readonly comments: CommentProvider;
  readonly labels: LabelProvider;

  private readonly config: ResolvedRemote;
  private readonly transport: HttpTransport;
  private readonly options: ProviderOptions;
  private readonly webBase: string;

  private readonly repoCapabilitiesCache = createRepositoryCapabilitiesCache();
  private readonly userCache = new Map<string, Promise<CnbUserDto | null>>();
  private readonly resolvedUsers = new Map<string, CnbUserDto | null>();
  private readonly loginById = new Map<string, string>();
  private readonly labelCache = new Map<string, Map<string, Label>>();
  private readonly labelCacheComplete = new Set<string>();
  private readonly commentRoutes = new Map<string, CommentRoute>();

  constructor(remote: ResolvedRemote, transport: HttpTransport, options: ProviderOptions = {}) {
    this.config = remote;
    this.remote = remote.name;
    this.transport = transport;
    this.options = options;
    this.webBase = cnbWebBase(remote.apiBaseUrl);

    this.repos = {
      get: (repo) => this.getRepo(repo),
      list: (options) => this.listRepos(options),
      create: (input) => this.createRepo(input),
      update: (repo, input) => this.updateRepo(repo, input),
      archive: (repo) => this.archiveRepo(repo, true),
      unarchive: (repo) => this.archiveRepo(repo, false),
      delete: (repo) => this.deleteRepo(repo),
      readme: () => Promise.reject(this.unsupported('repos.readme', 'repos.readme', 'unsupported')),
    };

    this.pullRequests = {
      get: (repo, number) => this.getPull(repo, number, 'pullRequests.get'),
      list: (repo, options) => this.listPulls(repo, options),
      create: (repo, input) => this.createPull(repo, input),
      update: (repo, number, input) => this.updatePull(repo, number, input),
      merge: (repo, number, input) => this.mergePull(repo, number, input),
      close: (repo, number) => this.setPullState(repo, number, 'closed', 'pullRequests.close'),
      reopen: (repo, number) => this.setPullState(repo, number, 'open', 'pullRequests.reopen'),
      requestReviewers: (repo, number, reviewers) => this.requestReviewers(repo, number, reviewers),
      setLabels: (repo, number, labels) => this.setPullLabels(repo, number, labels),
      setAssignees: (repo, number, assignees) => this.setPullAssignees(repo, number, assignees),
      setMilestone: () =>
        Promise.reject(
          this.unsupported('milestones.set', 'pullRequests.setMilestone', 'unsupported'),
        ),
    };

    this.issues = {
      get: (repo, number) => this.getIssue(repo, number),
      list: (repo, options) => this.listIssues(repo, options),
      create: (repo, input) => this.createIssue(repo, input),
      update: (repo, number, input) => this.updateIssue(repo, number, input),
      close: (repo, number, reason) => this.setIssueState(repo, number, 'closed', reason),
      reopen: (repo, number) => this.setIssueState(repo, number, 'open', undefined),
      lock: () => Promise.reject(this.unsupported('issues.lock', 'issues.lock', 'unsupported')),
      transfer: () =>
        Promise.reject(this.unsupported('issues.transfer', 'issues.transfer', 'unsupported')),
      setLabels: (repo, number, labels) => this.setIssueLabels(repo, number, labels),
      setAssignees: (repo, number, assignees) => this.setIssueAssignees(repo, number, assignees),
      setMilestone: () =>
        Promise.reject(this.unsupported('milestones.set', 'issues.setMilestone', 'unsupported')),
    };

    this.comments = {
      list: (repo, parent, options) => this.listComments(repo, parent, options),
      get: (repo, commentId) => this.getComment(repo, commentId),
      create: (repo, parent, input) => this.createComment(repo, parent, input),
      update: (repo, commentId, input) => this.updateComment(repo, commentId, input),
      delete: () =>
        Promise.reject(this.unsupported('comments.delete', 'comments.delete', 'unsupported')),
    };

    this.labels = {
      list: (repo, options) => this.listLabels(repo, options),
      get: (repo, label) => this.getLabel(repo, label),
      create: (repo, input) => this.createLabel(repo, input),
      update: (repo, label, input) => this.updateLabel(repo, label, input),
      delete: (repo, label) => this.deleteLabel(repo, label),
    };
  }

  capabilities() {
    return capabilitiesFor('cnb');
  }

  rateLimit() {
    return this.transport.rateLimit();
  }

  async repositoryCapabilities(repo: string): Promise<RepositoryCapabilities> {
    const { fullName } = this.address(repo);
    return this.repoCapabilitiesCache.get(fullName, async () => {
      const dto = await this.fetchRepoDto(fullName, 'repositoryCapabilities');
      return resolveRepositoryCapabilities('cnb', fullName, dto);
    });
  }

  // ---------------------------------------------------------------------------
  // Request / error / cache helpers
  // ---------------------------------------------------------------------------

  private address(repo: string): RepoAddress {
    const resolved = resolveRepoRef(repo, this.config);
    const fullName = `${resolved.owner}/${resolved.name}`;
    return {
      fullName,
      ref: cnbRepoRef(fullName, `${this.webBase}/${fullName}`),
    };
  }

  private async requestResponse(req: CnbRequest, operation: string): Promise<HttpResponse> {
    try {
      return await this.transport.request({
        ...req,
        operation,
        ...(this.options.timeoutMs === undefined ? {} : { timeoutMs: this.options.timeoutMs }),
      });
    } catch (err) {
      if (isTransportFailure(err)) {
        throw fromTransportError(err, { host: 'cnb', remote: this.remote, operation });
      }
      throw err;
    }
  }

  private hostError(req: CnbRequest, operation: string, response: HttpResponse): BridgeError {
    const rawText =
      response.body.length === 0 ? undefined : new TextDecoder().decode(response.body);
    let body: unknown;
    if (rawText !== undefined && rawText !== '') {
      try {
        body = JSON.parse(rawText) as unknown;
      } catch {
        body = undefined;
      }
    }
    return normalizeHostError({
      host: 'cnb',
      status: response.status,
      method: req.method,
      path: req.path,
      ...(body === undefined ? {} : { body }),
      ...(rawText === undefined ? {} : { rawText }),
      headers: response.headers,
      requestId: response.requestId,
      retryAfterMs: retryAfterMs(response),
      rateLimit: this.transport.rateLimit(),
      operation,
      remote: this.remote,
      attempts: response.attempts,
    });
  }

  private async exchange(
    req: CnbRequest,
    operation: string,
  ): Promise<{ response: HttpResponse; body: unknown; rawText: string }> {
    const response = await this.requestResponse(req, operation);
    if (response.status >= 400) throw this.hostError(req, operation, response);
    const decoded = decodeBody(response, operation);
    return { response, body: decoded.body, rawText: decoded.rawText };
  }

  private async getObject(
    path: string,
    operation: string,
    what = 'response body',
    query?: Record<string, QueryValue>,
  ): Promise<Record<string, unknown>> {
    const { body } = await this.exchange(
      { method: 'GET', path, ...(query === undefined ? {} : { query }) },
      operation,
    );
    return requireJsonObject(body, operation, what);
  }

  private async getOptionalObject(
    path: string,
    operation: string,
    query?: Record<string, QueryValue>,
  ): Promise<Record<string, unknown> | undefined> {
    const { body } = await this.exchange(
      { method: 'GET', path, ...(query === undefined ? {} : { query }) },
      operation,
    );
    return isRecord(body) ? body : undefined;
  }

  private async sendJson(
    method: HttpRequest['method'],
    path: string,
    body: unknown,
    operation: string,
    headers?: Record<string, string>,
  ): Promise<{ response: HttpResponse; body: unknown; rawText: string }> {
    return this.exchange(
      {
        method,
        path,
        body: JSON.stringify(body ?? {}),
        ...(headers === undefined ? {} : { headers }),
      },
      operation,
    );
  }

  private envelope(payload: unknown): RawEnvelope {
    return {
      host: 'cnb',
      source: 'cnb.rest',
      payload: isRecord(payload) ? payload : {},
      fetchedAt: new Date().toISOString(),
    };
  }

  private maybeEnvelope(payload: unknown): RawEnvelope | undefined {
    return this.options.includeRaw === true ? this.envelope(payload) : undefined;
  }

  private unsupported(
    capability: CapabilityId,
    operation: string,
    reason: 'unsupported' | 'disabled' | 'field' = 'unsupported',
    field?: string,
  ): CapabilityUnsupportedError {
    const message =
      reason === 'disabled'
        ? `${operation} is disabled; pass allowDestructive to enable it`
        : reason === 'field'
          ? `${operation} cannot represent host field ${field ?? 'unknown'} on CNB`
          : `${operation} is not supported on CNB`;
    return new CapabilityUnsupportedError(message, {
      host: 'cnb',
      capability,
      reason,
      scope: 'host',
      remote: this.remote,
      operation,
      ...(field === undefined ? {} : { field }),
    });
  }

  private requireDestructive(capability: CapabilityId, operation: string): void {
    if (this.options.allowDestructive === true) return;
    throw this.unsupported(capability, operation, 'disabled');
  }

  // ---------------------------------------------------------------------------
  // Actor resolution — GET /users/{username}, cached per Provider, never fabricated
  // ---------------------------------------------------------------------------

  private async lookupUser(username: string, operation: string): Promise<CnbUserDto | null> {
    const cached = this.userCache.get(username);
    if (cached !== undefined) return cached;
    const pending = (async (): Promise<CnbUserDto | null> => {
      try {
        const user = await this.getOptionalObject(
          `/users/${encodeURIComponent(username)}`,
          operation,
        );
        if (user === undefined) return null;
        const dto = user as CnbUserDto;
        if (typeof dto.id === 'string' || typeof dto.id === 'number') {
          this.loginById.set(String(dto.id), username);
        }
        return dto;
      } catch (err) {
        if (err instanceof NotFoundError) return null;
        throw err;
      }
    })();
    this.userCache.set(username, pending);
    try {
      const resolved = await pending;
      this.resolvedUsers.set(username, resolved);
      return resolved;
    } catch (err) {
      this.userCache.delete(username);
      throw err;
    }
  }

  private async resolveActor(
    dto: CnbUserDto | null | undefined,
    operation: string,
  ): Promise<Actor> {
    if (dto === null || dto === undefined) return mapActor(dto);
    const username = dto.username;
    const looked =
      typeof username === 'string' && username !== ''
        ? await this.lookupUser(username, operation)
        : null;
    return mapActor(dto, looked ?? undefined);
  }

  private actorFromCache(dto: CnbUserDto | null | undefined): Actor {
    if (dto === null || dto === undefined) return mapActor(dto);
    const username = dto.username;
    let looked: CnbUserDto | null | undefined;
    if (typeof username === 'string' && username !== '') {
      // Only resolved entries are usable synchronously. List operations never trigger a
      // lookup; a later single-object read may populate this cache for subsequent lists.
      looked = this.resolvedUsers.get(username);
    }
    return mapActor(dto, looked ?? undefined);
  }

  private async resolveActorList(
    dtos: CnbUserDto[] | null | undefined,
    operation: string,
  ): Promise<Actor[]> {
    if (!Array.isArray(dtos)) return [];
    const actors: Actor[] = [];
    for (const dto of dtos) actors.push(await this.resolveActor(dto, operation));
    return actors;
  }

  private actorListFromCache(dtos: CnbUserDto[] | null | undefined): Actor[] {
    if (!Array.isArray(dtos)) return [];
    return dtos.map((dto) => this.actorFromCache(dto));
  }

  private async resolveLogin(
    selector: ActorSelector,
    operation: string,
  ): Promise<string | undefined> {
    if (selector.login !== undefined && selector.login !== '') return selector.login;
    if (selector.id !== undefined && selector.id !== '') {
      const cached = this.loginById.get(selector.id);
      if (cached !== undefined) return cached;
      const looked = await this.lookupUser(selector.id, operation);
      if (looked !== null && typeof looked.username === 'string' && looked.username !== '') {
        return looked.username;
      }
      return selector.id;
    }
    return undefined;
  }

  private async resolveLogins(
    selectors: readonly ActorSelector[] | undefined,
    operation: string,
  ): Promise<string[]> {
    if (selectors === undefined) return [];
    const logins: string[] = [];
    for (const selector of selectors) {
      const login = await this.resolveLogin(selector, operation);
      if (login !== undefined) logins.push(login);
    }
    return logins;
  }

  // ---------------------------------------------------------------------------
  // Repository mappings / reads
  // ---------------------------------------------------------------------------

  private async fetchRepoDto(fullName: string, operation: string): Promise<CnbRepositoryDto> {
    const dto = await this.getObject(
      `/${encodePath(fullName)}`,
      operation,
      'repository response body',
    );
    return dto;
  }

  private async fetchHead(fullName: string, operation: string): Promise<CnbHeadDto> {
    const dto = await this.getObject(
      `/${encodePath(fullName)}/-/git/head`,
      operation,
      'git head response body',
    );
    return dto;
  }

  private async mapRepoFromDto(
    dto: CnbRepositoryDto,
    fullName: string,
    operation: string,
    head?: CnbHeadDto,
  ): Promise<Repo> {
    const ownerDto = dto.owner ?? {
      username: fullName.includes('/') ? fullName.slice(0, fullName.lastIndexOf('/')) : fullName,
    };
    const owner = await this.resolveActor(ownerDto, operation);
    const defaultBranch = head?.name ?? dto.default_branch ?? null;
    const protectedBranch = head?.protected ?? dto.default_branch_protected ?? null;
    const raw = this.maybeEnvelope(dto);
    return mapRepository(dto, {
      fullName,
      owner,
      defaultBranch,
      defaultBranchProtected: protectedBranch,
      webBase: this.webBase,
      ...(raw === undefined ? {} : { raw }),
    });
  }

  private async getRepo(repo: string): Promise<Repo> {
    const operation = 'repos.get';
    const { fullName } = this.address(repo);
    const dto = await this.fetchRepoDto(fullName, operation);
    const head = await this.fetchHead(fullName, operation);
    return this.mapRepoFromDto(dto, fullName, operation, head);
  }

  private async listRepos(options: RepoListOptions = {}): Promise<Page<Repo>> {
    const operation = 'repos.list';

    if (options.query !== undefined) {
      // CNB's only host-side repository search: GET /search/public-repos?key=…&topN=…
      const { offset, limit } = resolveOffsetPageRequest('cnb', {
        ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
        ...(options.limit === undefined ? {} : { limit: options.limit }),
      });
      const topN = Math.min(MAX_SEARCH_REPOS, offset + limit);
      const { body } = await this.exchange(
        {
          method: 'GET',
          path: '/search/public-repos',
          query: { key: options.query, topN },
        },
        operation,
      );
      const rawItems = Array.isArray(body)
        ? body
        : isRecord(body) && Array.isArray(body.items)
          ? body.items
          : requireArray(body, operation, 'repository search response body');
      const mapped: Repo[] = [];
      for (const item of rawItems) {
        if (!isRecord(item)) continue;
        const dto = item as CnbRepositoryDto;
        const fullName = dto.path ?? dto.name ?? '';
        const ownerDto = dto.owner ?? {
          username: fullName.includes('/')
            ? fullName.slice(0, fullName.lastIndexOf('/'))
            : fullName,
        };
        const raw = this.maybeEnvelope(dto);
        mapped.push(
          mapRepository(dto, {
            fullName,
            owner: this.actorFromCache(ownerDto),
            defaultBranch: dto.default_branch ?? null,
            defaultBranchProtected: dto.default_branch_protected ?? null,
            webBase: this.webBase,
            ...(raw === undefined ? {} : { raw }),
          }),
        );
      }
      return sliceLocalPage('cnb', mapped, {
        ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
        ...(options.limit === undefined ? {} : { limit: options.limit }),
      });
    }

    const account = options.account;
    let path: string;
    if (account !== undefined && account !== '') {
      // An explicit account uses the user-visible listing for owned scope and the group
      // slug listing otherwise; the authenticated listing is /user/repos.
      path =
        options.scope === 'owned'
          ? `/users/${encodeURIComponent(account)}/repos`
          : `/${encodePath(account)}/-/repos`;
    } else {
      path = '/user/repos';
    }

    const { page, limit } = resolveNumericPageRequest('cnb', {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const query: Record<string, QueryValue> = { page, page_size: limit };
    orderQuery(options.order, ['created_at', 'updated_at'], query);
    const { response, body } = await this.exchange({ method: 'GET', path, query }, operation);
    const items = requireArray(body, operation, 'repository list response body');
    const mapped: Repo[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const dto = item as CnbRepositoryDto;
      const fullName = dto.path ?? dto.name ?? '';
      const raw = this.maybeEnvelope(dto);
      mapped.push(
        mapRepository(dto, {
          fullName,
          webBase: this.webBase,
          ...(raw === undefined ? {} : { raw }),
        }),
      );
    }
    return buildNumericPage('cnb', mapped, {
      page,
      perPage: limit,
      headers: response.headers,
    });
  }

  private async createRepo(input: CreateRepoInput): Promise<Repo> {
    const operation = 'repos.create';
    if (input.visibility === 'internal') {
      throw this.unsupported('repos.internalVisibility', operation, 'unsupported');
    }
    const owner = input.owner ?? this.config.account;
    if (owner === undefined || owner === '') {
      throw new ValidationError('CNB repository creation requires an owner/group slug', {
        host: 'cnb',
        details: { fields: { owner: 'is required for CNB repository creation' } },
      });
    }
    const body: Record<string, unknown> = { name: input.name };
    if (input.description !== undefined) body.description = input.description;
    if (input.visibility === 'public' || input.visibility === 'private') {
      body.visibility = input.visibility;
    }
    // CNB has no template, README initialization, or default-branch create inputs; P·d drops them.
    const { body: responseBody } = await this.sendJson(
      'POST',
      `/${encodePath(owner)}/-/repos`,
      body,
      operation,
    );
    const dto =
      isRecord(responseBody) && typeof responseBody.path === 'string'
        ? (responseBody as CnbRepositoryDto)
        : undefined;
    if (dto !== undefined) {
      const fullName = dto.path ?? `${owner}/${input.name}`;
      return this.mapRepoFromDto(dto, fullName, operation);
    }
    const fullName = `${owner}/${input.name}`;
    const fetched = await this.fetchRepoDto(fullName, operation);
    const head = await this.fetchHead(fullName, operation);
    return this.mapRepoFromDto(fetched, fullName, operation, head);
  }

  private async updateRepo(repo: string, input: UpdateRepoInput): Promise<Repo> {
    const operation = 'repos.update';
    const { fullName } = this.address(repo);
    const body: Record<string, unknown> = {};
    if (input.description !== undefined) body.description = input.description;
    if (input.homepage !== undefined) body.site = input.homepage;
    if (input.topics !== undefined) body.topics = input.topics;
    // visibility, defaultBranch (and name) have no CNB PATCH inputs; P·d drops them.
    await this.sendJson('PATCH', `/${encodePath(fullName)}`, body, operation);
    const dto = await this.fetchRepoDto(fullName, operation);
    const head = await this.fetchHead(fullName, operation);
    return this.mapRepoFromDto(dto, fullName, operation, head);
  }

  private async archiveRepo(repo: string, archive: boolean): Promise<Repo> {
    const operation = archive ? 'repos.archive' : 'repos.unarchive';
    const { fullName } = this.address(repo);
    await this.sendJson(
      'POST',
      `/${encodePath(fullName)}/-/settings/${archive ? 'archive' : 'unarchive'}`,
      {},
      operation,
    );
    const dto = await this.fetchRepoDto(fullName, operation);
    const head = await this.fetchHead(fullName, operation);
    return this.mapRepoFromDto(dto, fullName, operation, head);
  }

  private async deleteRepo(repo: string): Promise<void> {
    const operation = 'repos.delete';
    this.requireDestructive('repos.delete', operation);
    const { fullName } = this.address(repo);
    const path = `/${encodePath(fullName)}`;
    const first = await this.exchange({ method: 'DELETE', path }, operation);
    const ticket = ticketFrom(first.response, first.body);
    if (ticket === undefined) {
      throw new UpstreamError('CNB repository deletion did not return an x-cnb-identity-ticket', {
        host: 'cnb',
        remote: this.remote,
        operation,
        status: first.response.status,
        ...(first.rawText === '' ? {} : { raw: first.rawText }),
      });
    }
    await this.exchange(
      {
        method: 'DELETE',
        path,
        headers: { 'x-cnb-identity-ticket': ticket },
      },
      operation,
    );
  }

  // ---------------------------------------------------------------------------
  // Pull requests
  // ---------------------------------------------------------------------------

  private async fetchPullDetail(
    fullName: string,
    number: number,
    operation: string,
  ): Promise<CnbPullRequestDto> {
    const dto = await this.getObject(
      `/${encodePath(fullName)}/-/pulls/${number}`,
      operation,
      'pull request response body',
    );
    return dto;
  }

  private async fetchPullBatch(
    fullName: string,
    number: number,
    operation: string,
  ): Promise<CnbPullRequestDto | undefined> {
    const { body } = await this.exchange(
      {
        method: 'GET',
        path: `/${encodePath(fullName)}/-/pull-in-batch`,
        query: { n: String(number) },
      },
      operation,
    );
    const items = requireArray(body, operation, 'pull-in-batch response body');
    for (const item of items) {
      if (!isRecord(item)) continue;
      const candidate = item as CnbPullRequestDto;
      const candidateNumber = candidate.number ?? candidate.id;
      if (candidateNumber !== undefined && String(candidateNumber) === String(number)) {
        return candidate;
      }
    }
    const first = items.find((item) => isRecord(item));
    return first;
  }

  private async mapPullFromDtos(
    fullName: string,
    ref: RepoRef,
    number: number,
    dto: CnbPullRequestDto,
    operation: string,
    overrides: PullReadOverrides = {},
  ): Promise<PullRequest> {
    const authorDto = pickUser(dto.author ?? dto.user);
    const author = await this.resolveActor(authorDto, operation);
    const assignees = await this.resolveActorList(
      Array.isArray(dto.assignees) ? dto.assignees : undefined,
      operation,
    );
    const reviewers = await this.resolveActorList(reviewerUsers(dto.reviewers), operation);
    const rawPayload = mergeDtos(dto, overrides.baseDto);
    const raw = this.maybeEnvelope(rawPayload);
    return mapPullRequest(dto, {
      repo: ref,
      number,
      author,
      assignees,
      reviewers,
      ...(overrides.labels === undefined ? {} : { labels: overrides.labels }),
      ...(overrides.mergeCommitSha === undefined
        ? {}
        : { mergeCommitSha: overrides.mergeCommitSha }),
      ...(raw === undefined ? {} : { raw }),
    });
  }

  private async getPull(
    repo: string,
    number: number,
    operation: string,
    overrides: PullReadOverrides = {},
  ): Promise<PullRequest> {
    const { fullName, ref } = this.address(repo);
    const n = cnbNumber(number, 'number');
    const detail = await this.fetchPullDetail(fullName, n, operation);
    const batch = await this.fetchPullBatch(fullName, n, operation);
    const combined = mergeDtos(batch, overrides.baseDto, detail);
    return this.mapPullFromDtos(fullName, ref, n, combined, operation, overrides);
  }

  private async readPullDetailOnly(
    repo: string,
    number: number,
    operation: string,
    overrides: PullReadOverrides = {},
  ): Promise<PullRequest> {
    const { fullName, ref } = this.address(repo);
    const n = cnbNumber(number, 'number');
    const detail = await this.fetchPullDetail(fullName, n, operation);
    const combined = mergeDtos(overrides.baseDto, detail);
    return this.mapPullFromDtos(fullName, ref, n, combined, operation, overrides);
  }

  private async listPulls(
    repo: string,
    options: PullRequestListOptions = {},
  ): Promise<Page<PullRequest>> {
    const operation = 'pullRequests.list';
    const { fullName, ref } = this.address(repo);
    const { page, limit } = resolveNumericPageRequest('cnb', {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const query: Record<string, QueryValue> = { page, page_size: limit };
    if (options.state !== undefined) {
      query.state = options.state === 'merged' ? 'closed' : options.state;
    }
    if (options.labels !== undefined && options.labels.length > 0) {
      query.labels = options.labels.map(normalizeLabelName).join(',');
    }
    if (options.base !== undefined && options.base !== '') query.base_ref = options.base;
    if (options.author !== undefined && options.author !== '') query.authors = options.author;
    orderQuery(options.order, ['created_at', 'updated_at'], query);
    const { response, body } = await this.exchange(
      {
        method: 'GET',
        path: `/${encodePath(fullName)}/-/pulls`,
        query,
      },
      operation,
    );
    const items = requireArray(body, operation, 'pull request list response body');
    const mapped: PullRequest[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const dto = item as CnbPullRequestDto;
      const raw = this.maybeEnvelope(dto);
      const authorDto = pickUser(dto.author ?? dto.user);
      mapped.push(
        mapPullRequest(dto, {
          repo: ref,
          author: this.actorFromCache(authorDto),
          assignees: this.actorListFromCache(
            Array.isArray(dto.assignees) ? dto.assignees : undefined,
          ),
          ...(raw === undefined ? {} : { raw }),
        }),
      );
    }
    return buildNumericPage('cnb', mapped, {
      page,
      perPage: limit,
      headers: response.headers,
    });
  }

  private async fetchItemLabels(
    fullName: string,
    kind: 'issue' | 'pull_request',
    number: number,
    operation: string,
  ): Promise<Label[]> {
    const segment = kind === 'issue' ? 'issues' : 'pulls';
    const { body } = await this.exchange(
      {
        method: 'GET',
        path: `/${encodePath(fullName)}/-/${segment}/${number}/labels`,
      },
      operation,
    );
    const items = requireArray(body, operation, 'item label response body');
    const labels: Label[] = [];
    for (const item of items) {
      const dto = isRecord(item)
        ? (item as CnbLabelDto)
        : typeof item === 'string'
          ? { name: item }
          : undefined;
      if (dto === undefined) continue;
      const label = mapLabel(dto, fullName);
      this.cacheLabel(fullName, label);
      labels.push(label);
    }
    return labels;
  }

  private async writeItemLabels(
    fullName: string,
    kind: 'issue' | 'pull_request',
    number: number,
    labels: LabelSelector[],
    operation: string,
  ): Promise<Label[]> {
    const segment = kind === 'issue' ? 'issues' : 'pulls';
    const names = labels.map((label) => normalizeLabelName(String(label)));
    const limited = kind === 'issue' ? names.slice(0, MAX_ISSUE_LABELS) : names;
    await this.sendJson(
      'PUT',
      `/${encodePath(fullName)}/-/${segment}/${number}/labels`,
      { labels: limited },
      operation,
    );
    // CNB declarations are singular for this mutation even though it writes a set; always
    // re-fetch the association list rather than trusting the write response.
    return this.fetchItemLabels(fullName, kind, number, operation);
  }

  private async getCurrentPullAssignees(
    fullName: string,
    number: number,
    operation: string,
  ): Promise<string[]> {
    const { body } = await this.exchange(
      {
        method: 'GET',
        path: `/${encodePath(fullName)}/-/pulls/${number}/assignees`,
      },
      operation,
    );
    const users = Array.isArray(body)
      ? body
      : isRecord(body) && Array.isArray(body.assignees)
        ? body.assignees
        : requireArray(body, operation, 'pull request assignees response body');
    return userUsernames(users);
  }

  private async diffPullAssignees(
    fullName: string,
    number: number,
    desired: string[],
    operation: string,
  ): Promise<void> {
    const current = await this.getCurrentPullAssignees(fullName, number, operation);
    const desiredSet = new Set(desired);
    const currentSet = new Set(current);
    const add = desired.filter((login) => !currentSet.has(login));
    const remove = current.filter((login) => !desiredSet.has(login));
    const path = `/${encodePath(fullName)}/-/pulls/${number}/assignees`;
    if (add.length > 0) await this.sendJson('POST', path, { assignees: add }, operation);
    if (remove.length > 0) await this.sendJson('DELETE', path, { assignees: remove }, operation);
  }

  private async createPull(repo: string, input: CreatePullRequestInput): Promise<PullRequest> {
    const operation = 'pullRequests.create';
    if (input.isDraft === true) {
      throw this.unsupported('pullRequests.draft', operation, 'unsupported');
    }
    const { fullName } = this.address(repo);
    let base = input.targetRef;
    if (base === undefined) {
      const repoDto = await this.fetchRepoDto(fullName, operation);
      base = repoDto.default_branch ?? 'main';
    }
    const body: Record<string, unknown> = {
      base: stripCnbRef(base),
      head: stripCnbRef(input.sourceRef),
      title: input.title,
      head_repo: fullName,
    };
    if (input.body !== undefined) body.body = input.body ?? '';
    const { body: createdBody } = await this.sendJson(
      'POST',
      `/${encodePath(fullName)}/-/pulls`,
      body,
      operation,
    );
    const created = requireJsonObject(
      createdBody,
      operation,
      'pull request response body',
    ) as CnbPullRequestDto;
    const n = cnbNumber(created.number ?? created.id, 'number');
    let labelsOverride: Label[] | undefined;
    if (input.labels !== undefined) {
      labelsOverride = await this.writeItemLabels(
        fullName,
        'pull_request',
        n,
        input.labels,
        operation,
      );
    }
    if (input.assignees !== undefined) {
      const logins = (await this.resolveLogins(input.assignees, operation)).slice(
        0,
        MAX_PULL_ASSIGNEES,
      );
      if (logins.length > 0) {
        await this.sendJson(
          'POST',
          `/${encodePath(fullName)}/-/pulls/${n}/assignees`,
          { assignees: logins },
          operation,
        );
      }
    }
    if (input.reviewers !== undefined) {
      const logins = (await this.resolveLogins(input.reviewers, operation)).slice(
        0,
        MAX_PULL_REVIEWERS,
      );
      if (logins.length > 0) {
        await this.sendJson(
          'POST',
          `/${encodePath(fullName)}/-/pulls/${n}/reviewers`,
          { reviewers: logins },
          operation,
        );
      }
    }
    // milestone has no CNB representation; P·d drops it.
    return this.getPull(repo, n, operation, {
      baseDto: created,
      ...(labelsOverride === undefined ? {} : { labels: labelsOverride }),
    });
  }

  private async updatePull(
    repo: string,
    number: number,
    input: UpdatePullRequestInput,
  ): Promise<PullRequest> {
    const operation = 'pullRequests.update';
    if (input.isDraft !== undefined) {
      throw this.unsupported('pullRequests.draft', operation, 'unsupported');
    }
    if (input.targetRef !== undefined) {
      throw this.unsupported('pullRequests.setTargetBranch', operation, 'unsupported');
    }
    const { fullName } = this.address(repo);
    const n = cnbNumber(number, 'number');
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.body = input.body;
    if (input.state !== undefined) body.state = input.state;
    // milestone has no CNB representation; P·d drops it.
    const { body: patchBody } = await this.sendJson(
      'PATCH',
      `/${encodePath(fullName)}/-/pulls/${n}`,
      body,
      operation,
    );
    const patched = isRecord(patchBody) ? (patchBody as CnbPullRequestDto) : undefined;
    let labelsOverride: Label[] | undefined;
    if (input.labels !== undefined) {
      labelsOverride = await this.writeItemLabels(
        fullName,
        'pull_request',
        n,
        input.labels,
        operation,
      );
    }
    if (input.assignees !== undefined) {
      const logins = (await this.resolveLogins(input.assignees, operation)).slice(
        0,
        MAX_PULL_ASSIGNEES,
      );
      await this.diffPullAssignees(fullName, n, logins, operation);
    }
    return this.getPull(repo, n, operation, {
      ...(patched === undefined ? {} : { baseDto: patched }),
      ...(labelsOverride === undefined ? {} : { labels: labelsOverride }),
    });
  }

  private async setPullState(
    repo: string,
    number: number,
    state: 'open' | 'closed',
    operation: string,
  ): Promise<PullRequest> {
    const { fullName } = this.address(repo);
    const n = cnbNumber(number, 'number');
    const { body } = await this.sendJson(
      'PATCH',
      `/${encodePath(fullName)}/-/pulls/${n}`,
      { state },
      operation,
    );
    const patched = isRecord(body) ? (body as CnbPullRequestDto) : undefined;
    const result = await this.getPull(
      repo,
      n,
      operation,
      patched === undefined ? {} : { baseDto: patched },
    );
    if (result.state !== state) {
      throw new UpstreamError(
        `CNB ${operation} read back state "${result.state}" instead of "${state}"`,
        {
          host: 'cnb',
          remote: this.remote,
          operation,
          details: { fields: { state: `expected ${state}, got ${result.state}` } },
        },
      );
    }
    return result;
  }

  private async mergePull(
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
    const { fullName } = this.address(repo);
    const n = cnbNumber(number, 'number');
    const body: Record<string, unknown> = { merge_style: method };
    if (input.commitMessage !== undefined) body.commit_message = input.commitMessage;
    const {
      response,
      body: responseBody,
      rawText,
    } = await this.sendJson('PUT', `/${encodePath(fullName)}/-/pulls/${n}/merge`, body, operation);
    const mergeBody = requireJsonObject(responseBody, operation, 'merge response body');
    assertNoLogicalFailure({
      host: 'cnb',
      operation,
      status: response.status,
      body: mergeBody,
      ...(rawText === '' ? {} : { rawText }),
      remote: this.remote,
      requestId: response.requestId,
      headers: response.headers,
    });
    const sha = typeof mergeBody.sha === 'string' ? mergeBody.sha : null;
    return this.getPull(repo, n, operation, { mergeCommitSha: sha });
  }

  private async requestReviewers(
    repo: string,
    number: number,
    reviewers: readonly ActorSelector[],
  ): Promise<PullRequest> {
    const operation = 'pullRequests.requestReviewers';
    const { fullName } = this.address(repo);
    const n = cnbNumber(number, 'number');
    const desired = (await this.resolveLogins(reviewers, operation)).slice(0, MAX_PULL_REVIEWERS);
    const currentDetail = await this.fetchPullDetail(fullName, n, operation);
    const current = userUsernames(
      Array.isArray(currentDetail.reviewers)
        ? currentDetail.reviewers.map((entry) =>
            isRecord(entry) && 'user' in entry ? entry.user : entry,
          )
        : [],
    );
    const desiredSet = new Set(desired);
    const currentSet = new Set(current);
    const add = desired.filter((login) => !currentSet.has(login));
    const remove = current.filter((login) => !desiredSet.has(login));
    const path = `/${encodePath(fullName)}/-/pulls/${n}/reviewers`;
    if (add.length > 0) await this.sendJson('POST', path, { reviewers: add }, operation);
    if (remove.length > 0) await this.sendJson('DELETE', path, { reviewers: remove }, operation);
    return this.getPull(repo, n, operation);
  }

  private async setPullLabels(
    repo: string,
    number: number,
    labels: readonly LabelSelector[],
  ): Promise<PullRequest> {
    const operation = 'pullRequests.setLabels';
    const { fullName } = this.address(repo);
    const n = cnbNumber(number, 'number');
    const relabeled = await this.writeItemLabels(
      fullName,
      'pull_request',
      n,
      labels as LabelSelector[],
      operation,
    );
    return this.getPull(repo, n, operation, { labels: relabeled });
  }

  private async setPullAssignees(
    repo: string,
    number: number,
    assignees: readonly ActorSelector[],
  ): Promise<PullRequest> {
    const operation = 'pullRequests.setAssignees';
    const { fullName } = this.address(repo);
    const n = cnbNumber(number, 'number');
    const logins = (await this.resolveLogins(assignees, operation)).slice(0, MAX_PULL_ASSIGNEES);
    await this.diffPullAssignees(fullName, n, logins, operation);
    return this.getPull(repo, n, operation);
  }

  // ---------------------------------------------------------------------------
  // Issues
  // ---------------------------------------------------------------------------

  private issueNumber(value: number | string, what = 'number'): number {
    return cnbNumber(normalizeIssueNumber('cnb', value), what);
  }

  private async mapIssueSingle(
    dto: CnbIssueDto,
    ref: RepoRef,
    operation: string,
    options: {
      lookupActors: boolean;
      labels?: Label[];
      rawPayload?: unknown;
      bodyOverride?: string | null | undefined;
    } = { lookupActors: false },
  ): Promise<Issue> {
    const authorDto = pickUser(dto.author ?? dto.user);
    const assigneesDtos = Array.isArray(dto.assignees) ? dto.assignees : undefined;
    const author = options.lookupActors
      ? await this.resolveActor(authorDto, operation)
      : this.actorFromCache(authorDto);
    const assignees = options.lookupActors
      ? await this.resolveActorList(assigneesDtos, operation)
      : this.actorListFromCache(assigneesDtos);
    const payload = options.rawPayload ?? dto;
    const raw = this.maybeEnvelope(payload);
    return mapIssue(dto, {
      repo: ref,
      author,
      assignees,
      ...(options.bodyOverride === undefined ? {} : { body: options.bodyOverride }),
      ...(options.labels === undefined ? {} : { labels: options.labels }),
      ...(raw === undefined ? {} : { raw }),
    });
  }

  private async getIssue(repo: string, number: number | string): Promise<Issue> {
    const operation = 'issues.get';
    const { fullName, ref } = this.address(repo);
    const n = this.issueNumber(number);
    const dto = (await this.getObject(
      `/${encodePath(fullName)}/-/issues/${n}`,
      operation,
      'issue response body',
    )) as CnbIssueDto;
    return this.mapIssueSingle(dto, ref, operation, { lookupActors: true });
  }

  private async listIssues(repo: string, options: IssueListOptions = {}): Promise<Page<Issue>> {
    const operation = 'issues.list';
    const { fullName, ref } = this.address(repo);
    const { page, limit } = resolveNumericPageRequest('cnb', {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const query: Record<string, QueryValue> = { page, page_size: limit };
    const state = options.state ?? 'open';
    if (state !== 'all') query.state = state;
    if (options.labels !== undefined && options.labels.length > 0) {
      query.labels = options.labels.map(normalizeLabelName).join(',');
    }
    if (options.assignee !== undefined) {
      const login = await this.resolveLogin(options.assignee, operation);
      if (login !== undefined) query.assignees = login;
    }
    if (options.since !== undefined && options.since !== '') {
      query.updated_time_begin = dateOnly(options.since);
    }
    if (options.search !== undefined && options.search !== '') query.keyword = options.search;
    orderQuery(options.order, ['created_at', 'updated_at'], query);
    const { response, body } = await this.exchange(
      {
        method: 'GET',
        path: `/${encodePath(fullName)}/-/issues`,
        query,
      },
      operation,
    );
    const items = requireArray(body, operation, 'issue list response body');
    const mapped: Issue[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const dto = item as CnbIssueDto;
      const raw = this.maybeEnvelope(dto);
      const authorDto = pickUser(dto.author ?? dto.user);
      mapped.push(
        mapIssue(dto, {
          repo: ref,
          body: null,
          author: this.actorFromCache(authorDto),
          assignees: this.actorListFromCache(
            Array.isArray(dto.assignees) ? dto.assignees : undefined,
          ),
          ...(raw === undefined ? {} : { raw }),
        }),
      );
    }
    return buildNumericPage('cnb', mapped, {
      page,
      perPage: limit,
      headers: response.headers,
    });
  }

  private async createIssue(repo: string, input: CreateIssueInput): Promise<Issue> {
    const operation = 'issues.create';
    const { fullName, ref } = this.address(repo);
    const body: Record<string, unknown> = { title: input.title };
    if (input.body !== undefined) body.body = input.body ?? '';
    if (input.assignees !== undefined) {
      const logins = (await this.resolveLogins(input.assignees, operation)).slice(
        0,
        MAX_ISSUE_ASSIGNEES,
      );
      body.assignees = logins;
    }
    if (input.labels !== undefined) {
      body.labels = input.labels.map(normalizeLabelName).slice(0, MAX_ISSUE_LABELS);
    }
    if (input.isInternal !== undefined) body.invisible = input.isInternal;
    if (input.dueOn !== undefined && input.dueOn !== null) body.end_date = dateOnly(input.dueOn);
    // milestone has no CNB representation; P·d drops it.
    const { body: responseBody } = await this.sendJson(
      'POST',
      `/${encodePath(fullName)}/-/issues`,
      body,
      operation,
    );
    const dto = requireJsonObject(responseBody, operation, 'issue response body') as CnbIssueDto;
    return this.mapIssueSingle(dto, ref, operation, { lookupActors: false });
  }

  private async updateIssue(
    repo: string,
    number: number | string,
    input: UpdateIssueInput,
  ): Promise<Issue> {
    const operation = 'issues.update';
    const { fullName, ref } = this.address(repo);
    const n = this.issueNumber(number);
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.body = input.body;
    if (input.dueOn !== undefined)
      body.end_date = input.dueOn === null ? null : dateOnly(input.dueOn);
    if (input.isInternal !== undefined) body.invisible = input.isInternal;
    if (input.state !== undefined) body.state = input.state;
    if (input.stateReason !== undefined) body.state_reason = input.stateReason;
    // milestone has no CNB representation; P·d drops it.
    await this.sendJson('PATCH', `/${encodePath(fullName)}/-/issues/${n}`, body, operation);
    let labelsOverride: Label[] | undefined;
    if (input.labels !== undefined) {
      labelsOverride = await this.writeItemLabels(fullName, 'issue', n, input.labels, operation);
    }
    if (input.assignees !== undefined) {
      const logins = (await this.resolveLogins(input.assignees, operation)).slice(
        0,
        MAX_ISSUE_ASSIGNEES,
      );
      await this.sendJson(
        'PATCH',
        `/${encodePath(fullName)}/-/issues/${n}/assignees`,
        { assignees: logins },
        operation,
      );
    }
    const detail = (await this.getObject(
      `/${encodePath(fullName)}/-/issues/${n}`,
      operation,
      'issue response body',
    )) as CnbIssueDto;
    return this.mapIssueSingle(detail, ref, operation, {
      lookupActors: false,
      ...(labelsOverride === undefined ? {} : { labels: labelsOverride }),
    });
  }

  private async setIssueState(
    repo: string,
    number: number | string,
    state: 'open' | 'closed',
    reason: string | undefined,
  ): Promise<Issue> {
    const operation = state === 'closed' ? 'issues.close' : 'issues.reopen';
    const { fullName, ref } = this.address(repo);
    const n = this.issueNumber(number);
    const body: Record<string, unknown> = { state };
    if (state === 'closed' && reason !== undefined) body.state_reason = reason;
    await this.sendJson('PATCH', `/${encodePath(fullName)}/-/issues/${n}`, body, operation);
    // Close/reopen re-fetches the issue and verifies the read-back state so a host that
    // silently ignores the transition never looks like a successful close or reopen.
    const dto = (await this.getObject(
      `/${encodePath(fullName)}/-/issues/${n}`,
      operation,
      'issue response body',
    )) as CnbIssueDto;
    const result = await this.mapIssueSingle(dto, ref, operation, { lookupActors: false });
    if (result.state !== state) {
      throw new UpstreamError(
        `CNB ${operation} read back state "${result.state}" instead of "${state}"`,
        {
          host: 'cnb',
          remote: this.remote,
          operation,
          details: { fields: { state: `expected ${state}, got ${result.state}` } },
        },
      );
    }
    return result;
  }

  private async setIssueLabels(
    repo: string,
    number: number | string,
    labels: readonly LabelSelector[],
  ): Promise<Issue> {
    const operation = 'issues.setLabels';
    const { fullName, ref } = this.address(repo);
    const n = this.issueNumber(number);
    const relabeled = await this.writeItemLabels(
      fullName,
      'issue',
      n,
      labels as LabelSelector[],
      operation,
    );
    const detail = (await this.getObject(
      `/${encodePath(fullName)}/-/issues/${n}`,
      operation,
      'issue response body',
    )) as CnbIssueDto;
    return this.mapIssueSingle(detail, ref, operation, {
      lookupActors: false,
      labels: relabeled,
    });
  }

  private async setIssueAssignees(
    repo: string,
    number: number | string,
    assignees: readonly ActorSelector[],
  ): Promise<Issue> {
    const operation = 'issues.setAssignees';
    const { fullName, ref } = this.address(repo);
    const n = this.issueNumber(number);
    const logins = (await this.resolveLogins(assignees, operation)).slice(0, MAX_ISSUE_ASSIGNEES);
    await this.sendJson(
      'PATCH',
      `/${encodePath(fullName)}/-/issues/${n}/assignees`,
      { assignees: logins },
      operation,
    );
    const detail = (await this.getObject(
      `/${encodePath(fullName)}/-/issues/${n}`,
      operation,
      'issue response body',
    )) as CnbIssueDto;
    return this.mapIssueSingle(detail, ref, operation, { lookupActors: false });
  }

  // ---------------------------------------------------------------------------
  // Comments
  // ---------------------------------------------------------------------------

  private commentRouteKey(fullName: string, commentId: string): string {
    return `${fullName}#${commentId}`;
  }

  private normalizeParent(parent: ItemRef): { kind: 'issue' | 'pull_request'; number: number } {
    const number =
      parent.kind === 'issue'
        ? this.issueNumber(parent.number)
        : cnbNumber(parent.number, 'number');
    return { kind: parent.kind, number };
  }

  private commentSegment(kind: 'issue' | 'pull_request'): string {
    return kind === 'issue' ? 'issues' : 'pulls';
  }

  private async mapCommentSingle(
    dto: CnbCommentDto,
    ref: RepoRef,
    route: CommentRoute,
    operation: string,
  ): Promise<Comment> {
    const authorDto = pickUser(dto.author ?? dto.user);
    const author = await this.resolveActor(authorDto, operation);
    const raw = this.maybeEnvelope(dto);
    return mapComment(dto, {
      repo: ref,
      parent: { kind: route.kind, number: route.number },
      author,
      ...(raw === undefined ? {} : { raw }),
    });
  }

  private async listComments(
    repo: string,
    parent: ItemRef,
    options: CommentListOptions = {},
  ): Promise<Page<Comment>> {
    const operation = 'comments.list';
    const { fullName, ref } = this.address(repo);
    const route = this.normalizeParent(parent);
    const { page, limit } = resolveNumericPageRequest('cnb', {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const { response, body } = await this.exchange(
      {
        method: 'GET',
        path: `/${encodePath(fullName)}/-/${this.commentSegment(route.kind)}/${route.number}/comments`,
        query: { page, page_size: limit },
      },
      operation,
    );
    const items = requireArray(body, operation, 'comment list response body');
    const mapped: Comment[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const dto = item as CnbCommentDto;
      if (typeof dto.id === 'string' || typeof dto.id === 'number') {
        this.commentRoutes.set(this.commentRouteKey(fullName, String(dto.id)), route);
      }
      const raw = this.maybeEnvelope(dto);
      const authorDto = pickUser(dto.author ?? dto.user);
      mapped.push(
        mapComment(dto, {
          repo: ref,
          parent: { kind: route.kind, number: route.number },
          author: this.actorFromCache(authorDto),
          ...(raw === undefined ? {} : { raw }),
        }),
      );
    }
    return buildNumericPage('cnb', mapped, {
      page,
      perPage: limit,
      headers: response.headers,
    });
  }

  private async createComment(
    repo: string,
    parent: ItemRef,
    input: CreateCommentInput,
  ): Promise<Comment> {
    const operation = 'comments.create';
    if (input.isInternal === true) {
      throw this.unsupported('comments.internal', operation, 'unsupported');
    }
    const { fullName, ref } = this.address(repo);
    const route = this.normalizeParent(parent);
    // CNB has no reply linkage; P·d creates a top-level comment and drops inReplyToId.
    const { body } = await this.sendJson(
      'POST',
      `/${encodePath(fullName)}/-/${this.commentSegment(route.kind)}/${route.number}/comments`,
      { body: input.body },
      operation,
    );
    const dto = requireJsonObject(body, operation, 'comment response body') as CnbCommentDto;
    if (typeof dto.id === 'string' || typeof dto.id === 'number') {
      this.commentRoutes.set(this.commentRouteKey(fullName, String(dto.id)), route);
    }
    return this.mapCommentSingle(dto, ref, route, operation);
  }

  private async getComment(repo: string, commentId: string): Promise<Comment> {
    const operation = 'comments.get';
    const { fullName, ref } = this.address(repo);
    const route = this.commentRoutes.get(this.commentRouteKey(fullName, String(commentId)));
    if (route === undefined) {
      throw new ValidationError(
        `CNB comment ${commentId} has no known parent; list the parent comments first`,
        { host: 'cnb', details: { fields: { commentId: 'unknown comment parent' } } },
      );
    }
    const dto = (await this.getObject(
      `/${encodePath(fullName)}/-/${this.commentSegment(route.kind)}/${route.number}/comments/${encodeURIComponent(String(commentId))}`,
      operation,
      'comment response body',
    )) as CnbCommentDto;
    return this.mapCommentSingle(dto, ref, route, operation);
  }

  private async updateComment(
    repo: string,
    commentId: string,
    input: UpdateCommentInput,
  ): Promise<Comment> {
    const operation = 'comments.update';
    const { fullName, ref } = this.address(repo);
    const route = this.commentRoutes.get(this.commentRouteKey(fullName, String(commentId)));
    if (route === undefined) {
      throw new ValidationError(
        `CNB comment ${commentId} has no known parent; get or list the comment first`,
        { host: 'cnb', details: { fields: { commentId: 'unknown comment parent' } } },
      );
    }
    const { body } = await this.sendJson(
      'PATCH',
      `/${encodePath(fullName)}/-/${this.commentSegment(route.kind)}/${route.number}/comments/${encodeURIComponent(String(commentId))}`,
      { body: input.body },
      operation,
    );
    const dto = requireJsonObject(body, operation, 'comment response body') as CnbCommentDto;
    this.commentRoutes.set(this.commentRouteKey(fullName, String(commentId)), route);
    return this.mapCommentSingle(dto, ref, route, operation);
  }

  // ---------------------------------------------------------------------------
  // Labels
  // ---------------------------------------------------------------------------

  private labelCacheFor(fullName: string): Map<string, Label> {
    let cache = this.labelCache.get(fullName);
    if (cache === undefined) {
      cache = new Map<string, Label>();
      this.labelCache.set(fullName, cache);
    }
    return cache;
  }

  private cacheLabel(fullName: string, label: Label): void {
    this.labelCacheFor(fullName).set(normalizeLabelName(label.name), label);
  }

  private async fetchAllLabels(fullName: string, operation: string): Promise<Map<string, Label>> {
    const cache = this.labelCacheFor(fullName);
    let page = 1;
    for (;;) {
      const { body } = await this.exchange(
        {
          method: 'GET',
          path: `/${encodePath(fullName)}/-/labels`,
          query: { page, page_size: LABEL_FETCH_PAGE_SIZE },
        },
        operation,
      );
      const items = requireArray(body, operation, 'label list response body');
      for (const item of items) {
        if (!isRecord(item)) continue;
        const label = mapLabel(item, fullName);
        cache.set(normalizeLabelName(label.name), label);
      }
      if (items.length < LABEL_FETCH_PAGE_SIZE) break;
      page += 1;
    }
    this.labelCacheComplete.add(fullName);
    return cache;
  }

  private async listLabels(repo: string, options: LabelListOptions = {}): Promise<Page<Label>> {
    const operation = 'labels.list';
    const { fullName } = this.address(repo);
    const { page, limit } = resolveNumericPageRequest('cnb', {
      ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    });
    const { response, body } = await this.exchange(
      {
        method: 'GET',
        path: `/${encodePath(fullName)}/-/labels`,
        query: { page, page_size: limit },
      },
      operation,
    );
    const items = requireArray(body, operation, 'label list response body');
    const mapped: Label[] = [];
    for (const item of items) {
      if (!isRecord(item)) continue;
      const label = mapLabel(item, fullName);
      this.cacheLabel(fullName, label);
      mapped.push(label);
    }
    const pageResult = buildNumericPage('cnb', mapped, {
      page,
      perPage: limit,
      headers: response.headers,
    });
    if (page === 1 && pageResult.cursor === undefined) {
      this.labelCacheComplete.add(fullName);
    }
    return pageResult;
  }

  private async getLabel(repo: string, label: LabelSelector): Promise<Label> {
    const operation = 'labels.get';
    const { fullName } = this.address(repo);
    const name = normalizeLabelName(String(label));
    const cache = this.labelCacheFor(fullName);
    const cached = cache.get(name);
    if (cached !== undefined) return cached;
    if (this.labelCacheComplete.has(fullName)) {
      throw new NotFoundError(`CNB label ${name} was not found`, {
        host: 'cnb',
        remote: this.remote,
        operation,
        status: 404,
      });
    }
    // CNB has no single-label GET: list all pages and match the name exactly.
    const all = await this.fetchAllLabels(fullName, operation);
    const found = all.get(name);
    if (found !== undefined) return found;
    throw new NotFoundError(`CNB label ${name} was not found`, {
      host: 'cnb',
      remote: this.remote,
      operation,
      status: 404,
    });
  }

  private mapLabelFromResponse(
    value: unknown,
    fullName: string,
    fallbackName: string,
  ): Label | undefined {
    if (!isRecord(value)) return undefined;
    const dto = value as CnbLabelDto;
    if ((dto.name === undefined || dto.name === '') && (dto.id === undefined || dto.id === '')) {
      return undefined;
    }
    const effective: CnbLabelDto = {
      ...dto,
      ...(dto.name === undefined ? { name: fallbackName } : {}),
    };
    return mapLabel(effective, fullName);
  }

  private async createLabel(repo: string, input: CreateLabelInput): Promise<Label> {
    const operation = 'labels.create';
    const { fullName } = this.address(repo);
    const body: Record<string, unknown> = { name: input.name };
    if (input.color !== undefined) {
      const color = cnbColorOrEmpty(input.color);
      if (color !== undefined) body.color = color;
    }
    if (input.description !== undefined) body.description = input.description;
    // `default` is not a CNB label concept; P·d drops it.
    const { body: responseBody } = await this.sendJson(
      'POST',
      `/${encodePath(fullName)}/-/labels`,
      body,
      operation,
    );
    const mapped = this.mapLabelFromResponse(responseBody, fullName, input.name);
    if (mapped !== undefined) {
      this.cacheLabel(fullName, mapped);
      return mapped;
    }
    const all = await this.fetchAllLabels(fullName, operation);
    const found = all.get(normalizeLabelName(input.name));
    if (found === undefined) {
      throw new NotFoundError(`CNB label ${input.name} was not found after creation`, {
        host: 'cnb',
        remote: this.remote,
        operation,
      });
    }
    return found;
  }

  private async updateLabel(
    repo: string,
    label: LabelSelector,
    input: UpdateLabelInput,
  ): Promise<Label> {
    const operation = 'labels.update';
    const { fullName } = this.address(repo);
    const oldName = normalizeLabelName(String(label));
    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.new_name = input.name;
    if (input.color !== undefined) {
      const color = cnbColorOrEmpty(input.color);
      if (color !== undefined) body.color = color;
    }
    if (input.description !== undefined) body.description = input.description;
    const { body: responseBody } = await this.sendJson(
      'PATCH',
      `/${encodePath(fullName)}/-/labels/${encodeURIComponent(oldName)}`,
      body,
      operation,
    );
    const fallbackName = input.name ?? oldName;
    const mapped = this.mapLabelFromResponse(responseBody, fullName, fallbackName);
    const result = mapped ?? (await this.getLabel(repo, fallbackName));
    const cache = this.labelCacheFor(fullName);
    cache.delete(oldName);
    cache.set(normalizeLabelName(result.name), result);
    return result;
  }

  private async deleteLabel(repo: string, label: LabelSelector): Promise<void> {
    const operation = 'labels.delete';
    this.requireDestructive('labels.delete', operation);
    const { fullName } = this.address(repo);
    const name = normalizeLabelName(String(label));
    await this.exchange(
      {
        method: 'DELETE',
        path: `/${encodePath(fullName)}/-/labels/${encodeURIComponent(name)}`,
      },
      operation,
    );
    this.labelCacheFor(fullName).delete(name);
  }
}

function retryAfterMs(response: HttpResponse): number | undefined {
  const raw = response.headers['retry-after'];
  if (raw === undefined || raw.trim() === '') return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(raw);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return undefined;
}

function cnbColorOrEmpty(value: string | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  const stripped = value.trim().replace(/^#/, '');
  return stripped === '' ? undefined : stripped;
}

/** The CNB adapter factory — spec chapter 04 §5, chapter 06 §6.5. */
export const cnbAdapterFactory: AdapterFactory = {
  host: 'cnb',
  capabilities() {
    return capabilitiesFor('cnb');
  },
  create(remote, transport, options) {
    return new CnbAdapter(remote, transport, options);
  },
};
