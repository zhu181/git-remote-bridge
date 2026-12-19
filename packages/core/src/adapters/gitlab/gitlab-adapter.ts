/**
 * The GitLab adapter — spec chapter 04 §5–§7 and chapter 02 §5/§6.
 *
 * The adapter owns three things the mapping must not know about:
 *
 * 1. **Project addressing** — GitLab addresses a project by numeric id, or by
 *    the URL-encoded `namespace%2Fpath` when the id is unknown; the adapter
 *    performs the encoding (spec chapter 02 §6).
 * 2. **Label resolution** — label names are matched case-sensitively against
 *    the project label list, fetched once and cached per Provider; the
 *    canonical color is always bare 6-hex (spec chapter 02 §5.6).
 * 3. **Selector resolution** — `ActorSelector` → `assignee_ids` via
 *    `GET /users?username=…` (cached), `MilestoneSelector` → `milestone_id`
 *    via the project milestones (spec chapter 04 §7.1 W2/W16).
 *
 * Every method documents the operation id it implements (the S5 convention).
 */

import { Buffer } from 'node:buffer';

import {
  CapabilityUnsupportedError,
  NotFoundError,
  ValidationError,
  fromHostError,
  fromTransportError,
} from '../../errors/index.js';
import type { TransportErrorLike } from '../../errors/index.js';
import type { BridgeError } from '../../errors/index.js';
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
  RepoListOptions,
  UpdateCommentInput,
  UpdateIssueInput,
  UpdateLabelInput,
  UpdatePullRequestInput,
  UpdateRepoInput,
} from '../../provider/types.js';
import type {
  AdapterFactory,
  CommentProvider,
  IssueProvider,
  LabelProvider,
  Provider,
  PullRequestProvider,
  RepoProvider,
} from '../../provider/provider.js';
import { GITLAB_CAPABILITIES } from '../../provider/capabilities.js';
import type { CapabilityId, RepositoryCapabilities } from '../../provider/capabilities.js';
import { numericIssueNumber, type IssueNumber } from '../../provider/selectors.js';
import type { ResolvedRemote } from '../../config/index.js';
import type {
  HttpTransport,
  HttpRequest,
  HttpResponse,
  QueryValue,
} from '../../transport/index.js';
import type {
  Comment,
  Issue,
  Label,
  Page,
  PullRequest,
  Repo,
  StateReason,
} from '../../model/index.js';
import type {
  GitLabMappingOptions,
  GitLabMilestoneDto,
  GitLabProjectContext,
  GitLabRepositoryDto,
} from '../../mapping/gitlab/map-repository.js';
import { mapRepository } from '../../mapping/gitlab/map-repository.js';
import type { GitLabLabelDto } from '../../mapping/gitlab/map-label.js';
import { mapLabel } from '../../mapping/gitlab/map-label.js';
import type { GitLabIssueDto } from '../../mapping/gitlab/map-issue.js';
import type { GitLabMergeRequestDto } from '../../mapping/gitlab/map-pull-request.js';
import type { GitLabNoteDto } from '../../mapping/gitlab/map-comment.js';
import { mapIssue } from '../../mapping/gitlab/map-issue.js';
import { mapPullRequest } from '../../mapping/gitlab/map-pull-request.js';
import { mapComment } from '../../mapping/gitlab/map-comment.js';

/** Whether a failure carries the transport error shape. */
function isTransportFailure(err: unknown): err is TransportErrorLike {
  return (
    typeof err === 'object' && err !== null && typeof (err as { kind?: unknown }).kind === 'string'
  );
}

/** Prefix of every cursor this adapter issues — spec chapter 06 §9.3. */
const CURSOR_PREFIX = 'grb_';

/** The default page size of list operations — spec chapter 04 §4.1. */
const DEFAULT_PAGE_SIZE = 30;

/** The page size of the project label list — spec chapter 02 §5.6. */
const LABEL_PAGE_SIZE = 100;

/** The serialized cursor payload — spec chapter 06 §9.3. */
interface CursorPayload {
  page: number;
  perPage: number;
}

/**
 * Encode a pagination cursor — spec chapter 06 §9.3: `grb_<base64url-json>`
 * holding `{ page, perPage }`.
 *
 * The payload is host-bound: a cursor issued for one host is never valid for
 * another (spec chapter 06 §9.3). The payload itself is undocumented, so the
 * binding stays an implementation detail of the adapter.
 */
export function encodeCursor(payload: CursorPayload): string {
  return `${CURSOR_PREFIX}${Buffer.from(
    JSON.stringify({ host: 'gitlab', page: payload.page, perPage: payload.perPage }),
  ).toString('base64url')}`;
}

/**
 * Decode a pagination cursor — spec chapter 06 §9.3. A malformed cursor — or a
 * cursor issued by another host — is a client error (`invalid_input`).
 */
export function decodeCursor(cursor: string): CursorPayload {
  if (!cursor.startsWith(CURSOR_PREFIX)) {
    throw new ValidationError('malformed cursor', {
      details: { fields: { cursor: 'must start with grb_' } },
    });
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor.slice(CURSOR_PREFIX.length), 'base64url').toString(),
    ) as Partial<CursorPayload> & { host?: unknown };
    if (typeof parsed.page !== 'number' || typeof parsed.perPage !== 'number') {
      throw new Error('not numbers');
    }
    if (parsed.host !== undefined && parsed.host !== 'gitlab') {
      throw new Error('foreign cursor');
    }
    return { page: parsed.page, perPage: parsed.perPage };
  } catch {
    throw new ValidationError('malformed cursor', {
      details: { fields: { cursor: 'must be grb_ followed by base64url JSON' } },
    });
  }
}

/**
 * The project path segment of a request — spec chapter 02 §6.
 *
 * A numeric id is used as-is; anything else is the `namespace/project` path
 * and must be URL-encoded (`group%2Fproject`). The adapter performs the
 * encoding; the mapping never sees an encoded path.
 */
export function projectRef(repo: string): string {
  return /^\d+$/.test(repo) ? repo : encodeURIComponent(repo);
}

/**
 * The parsed body of a response, or `undefined` when there is none.
 *
 * The transport exposes the raw bytes; a body that is not JSON is not parsed.
 */
function parsedBody(response: HttpResponse): unknown {
  if (response.body.length === 0) return undefined;
  try {
    return response.json();
  } catch {
    return undefined;
  }
}

/**
 * The wait instruction of a response, in milliseconds.
 *
 * The transport does not expose a `retryAfterMs` on the response; GitLab sends
 * the hint in the `Retry-After` header, which the response does carry.
 */
function retryAfterMs(response: HttpResponse): number | undefined {
  const header = response.headers['retry-after'];
  if (header === undefined) return undefined;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.round(seconds * 1000);
}

/** The default sort direction — spec chapter 04 §3. */
function defaultDirection(field: ListOrder['field']): 'asc' | 'desc' {
  return field === 'number' || field === 'title' ? 'asc' : 'desc';
}

/** Map a canonical list order to GitLab query values. */
function orderQuery(
  order: ListOrder | undefined,
  fields: Partial<Record<ListOrder['field'], string>>,
): { order_by?: string; sort?: string } {
  if (order === undefined) return {};
  const orderBy = fields[order.field];
  const query: { order_by?: string; sort?: string } = {};
  if (orderBy !== undefined) query.order_by = orderBy;
  query.sort = order.direction ?? defaultDirection(order.field);
  return query;
}

/** Pagination query of a list request. */
function pageQuery(limit: number | undefined, cursor: string | undefined): CursorPayload {
  if (cursor !== undefined) return decodeCursor(cursor);
  return { page: 1, perPage: limit ?? DEFAULT_PAGE_SIZE };
}

/**
 * The pagination state of a list request that carries its own default page size.
 *
 * The cursor carries the page number and the page size (spec chapter 06 §9.3); an explicit
 * `limit` overrides the page size of the cursor, so a cursor round-trips on its own.
 */
function pageOf(
  options: { limit?: number | undefined; cursor?: string | undefined } | undefined,
  defaultPerPage: number,
): CursorPayload {
  const decoded = options?.cursor === undefined ? undefined : decodeCursor(options.cursor);
  return {
    page: decoded?.page ?? 1,
    perPage: options?.limit ?? decoded?.perPage ?? defaultPerPage,
  };
}

/**
 * The next-page cursor, or `undefined` on the last page — spec chapter 06 §9.3.
 *
 * GitLab announces the next page with the `x-next-page` header; a `Link` header with
 * `rel="next"` is honoured as well, so a host that only sends the RFC 5988 form still pages.
 */
function nextCursor(response: HttpResponse, page: CursorPayload): string | undefined {
  const header = response.headers['x-next-page'];
  if (header !== undefined && header !== '') {
    const nextPage = Number(header);
    if (!Number.isInteger(nextPage)) return undefined;
    return encodeCursor({ page: nextPage, perPage: page.perPage });
  }
  const next = linkNextPage(response.headers['link']);
  if (next === undefined) return undefined;
  return encodeCursor({ page: next, perPage: page.perPage });
}

/** The page number of a `Link` header with `rel="next"`, if there is one. */
function linkNextPage(header: string | undefined): number | undefined {
  if (header === undefined || header === '') return undefined;
  for (const part of header.split(',')) {
    if (!/rel\s*=\s*"?next"?/i.test(part)) continue;
    const match = /[?&]page=(\d+)/.exec(part);
    const page = match?.[1] === undefined ? Number.NaN : Number(match[1]);
    if (Number.isInteger(page)) return page;
  }
  return undefined;
}

/** Body of a JSON request. */
function jsonBody(body: Record<string, unknown>): string {
  return JSON.stringify(body);
}

/** The GitLab adapter — spec chapter 04 §5. */
export class GitLabAdapter implements Provider {
  readonly host = 'gitlab' as const;
  readonly remote: string;
  private readonly config: ResolvedRemote;
  readonly repos: RepoProvider;
  readonly pullRequests: PullRequestProvider;
  readonly issues: IssueProvider;
  readonly comments: CommentProvider;
  readonly labels: LabelProvider;

  private readonly transport: HttpTransport;
  private readonly options: ProviderOptions;

  /** Canonical project labels per repository, fetched once — spec 02 §5.6. */
  private readonly labelIndexes = new Map<string, Map<string, Label>>();
  /** Label name → numeric label id per repository — spec 04 §7.1 W16. */
  private readonly labelIds = new Map<string, Map<string, string>>();
  /** Username → numeric user id — spec 04 §7.1 W2. */
  private readonly actorIds = new Map<string, string>();
  /** Projects resolved by numeric id, for uid construction. */
  private readonly projects = new Map<string, GitLabProjectContext>();

  constructor(remote: ResolvedRemote, transport: HttpTransport, options: ProviderOptions) {
    this.config = remote;
    this.remote = remote.name;
    this.transport = transport;
    this.options = options;
    this.repos = {
      get: (repo) => this.getRepository(repo),
      list: (options) => this.listRepositories(options),
      create: (input) => this.createRepository(input),
      update: (repo, input) => this.updateRepository(repo, input),
      archive: (repo) => this.archiveRepository(repo, 'archive'),
      unarchive: (repo) => this.archiveRepository(repo, 'unarchive'),
      delete: (repo) => this.deleteRepository(repo),
      readme: () => Promise.reject(this.unsupported('repos.readme', 'unsupported', 'host')),
    };
    this.pullRequests = {
      get: (repo, number) => this.getMergeRequest(repo, number),
      list: (repo, options) => this.listMergeRequests(repo, options),
      create: (repo, input) => this.createMergeRequest(repo, input),
      update: (repo, number, input) => this.updateMergeRequest(repo, number, input),
      merge: (repo, number, input) => this.mergeMergeRequest(repo, number, input),
      close: (repo, number) => this.transitionMergeRequest(repo, number, 'close'),
      reopen: (repo, number) => this.transitionMergeRequest(repo, number, 'reopen'),
      requestReviewers: async (repo, number, reviewers) =>
        this.setMergeRequestField(repo, number, {
          reviewer_ids: await this.actorIdsOf(reviewers),
        }),
      setLabels: (repo, number, labels) => this.setMergeRequestLabels(repo, number, labels),
      setAssignees: async (repo, number, assignees) =>
        this.setMergeRequestField(repo, number, {
          assignee_ids: await this.actorIdsOf(assignees),
        }),
      setMilestone: (repo, number, milestone) =>
        this.setMergeRequestMilestone(repo, number, milestone),
    };
    this.issues = {
      get: (repo, number) => this.getIssue(repo, numericIssueNumber('gitlab', number)),
      list: (repo, options) => this.listIssues(repo, options),
      create: (repo, input) => this.createIssue(repo, input),
      update: (repo, number, input) =>
        this.updateIssue(repo, numericIssueNumber('gitlab', number), input),
      close: (repo, number, reason) =>
        this.closeIssue(repo, numericIssueNumber('gitlab', number), reason),
      reopen: (repo, number) =>
        this.transitionIssue(repo, numericIssueNumber('gitlab', number), 'reopen'),
      lock: () => Promise.reject(this.unsupported('issues.lock', 'unsupported', 'host')),
      transfer: () => Promise.reject(this.unsupported('issues.transfer', 'unsupported', 'host')),
      setLabels: (repo, number, labels) =>
        this.setIssueLabels(repo, numericIssueNumber('gitlab', number), labels),
      setAssignees: async (repo, number, assignees) =>
        this.setIssueField(repo, numericIssueNumber('gitlab', number), {
          assignee_ids: await this.actorIdsOf(assignees),
        }),
      setMilestone: (repo, number, milestone) =>
        this.setIssueMilestone(repo, numericIssueNumber('gitlab', number), milestone),
    };
    this.comments = {
      list: (repo, parent, options) => this.listNotes(repo, parent, options),
      get: (repo, commentId) => this.getNote(repo, commentId),
      create: (repo, parent, input) => this.createNote(repo, parent, input),
      update: (repo, commentId, input) => this.updateNote(repo, commentId, input),
      delete: (repo, commentId) => this.deleteNote(repo, commentId),
    };
    this.labels = {
      list: (repo, options) => this.listLabels(repo, options),
      get: (repo, label) => this.getLabel(repo, label),
      create: (repo, input) => this.createLabel(repo, input),
      update: (repo, label, input) => this.updateLabel(repo, label, input),
      delete: (repo, label) => this.deleteLabel(repo, label),
    };
  }

  /** Operation `capabilities` — the static GitLab table, no network. */
  capabilities() {
    return GITLAB_CAPABILITIES;
  }

  /**
   * Operation `repositoryCapabilities` — spec chapter 04 §5.2: resolved from
   * the project's `issues_enabled` / `merge_requests_enabled` /
   * `wiki_enabled`; labels, milestones and discussions are always available.
   */
  async repositoryCapabilities(repo: string): Promise<RepositoryCapabilities> {
    const dto = await this.request<GitLabRepositoryDto>({
      method: 'GET',
      path: `/projects/${projectRef(repo)}`,
      operation: 'repositoryCapabilities',
    });
    const features = {
      issues: dto.issues_enabled !== false,
      pullRequests: dto.merge_requests_enabled !== false,
      labels: true,
      milestones: true,
      discussions: true,
      wiki: dto.wiki_enabled !== false,
    } as const;
    const unavailable = (Object.keys(features) as Array<keyof typeof features>)
      .filter((feature) => features[feature] === false)
      .map((feature) => ({ feature, reason: 'disabled in the GitLab project settings' }));
    return { host: 'gitlab', repo, features, unavailable };
  }

  /** The transport's rate-limit state — spec chapter 05 §6. */
  rateLimit() {
    return this.transport.rateLimit();
  }

  /* ------------------------------------------------------------------ */
  /* transport                                                           */
  /* ------------------------------------------------------------------ */

  private raw(): GitLabMappingOptions {
    return {
      includeRaw: this.options.includeRaw === true,
      fetchedAt: new Date().toISOString(),
    };
  }

  private rawOptions(): GitLabMappingOptions {
    return this.raw();
  }

  private unsupported(
    capability: CapabilityId,
    reason: 'unsupported' | 'disabled',
    scope: 'host' | 'repository',
    field?: string,
  ): CapabilityUnsupportedError {
    return new CapabilityUnsupportedError(`GitLab does not support ${capability}`, {
      host: 'gitlab',
      capability,
      reason,
      scope,
      ...(field === undefined ? {} : { field }),
    });
  }

  private requireDestructive(
    capability: 'repos.delete' | 'pullRequests.merge' | 'labels.delete' | 'comments.delete',
  ): void {
    if (this.options.allowDestructive !== true) {
      throw new CapabilityUnsupportedError(`${capability} requires allowDestructive`, {
        host: 'gitlab',
        capability,
        reason: 'disabled',
        scope: 'host',
      });
    }
  }

  /**
   * The transport call of one request, with the transport failures translated into the canonical
   * taxonomy of chapter 09 — same contract as the GitHub adapter (chapter 06 §9.2/§10).
   */
  private async requestResponse(req: HttpRequest): Promise<HttpResponse> {
    try {
      return await this.transport.request({
        ...(this.options.timeoutMs === undefined ? {} : { timeoutMs: this.options.timeoutMs }),
        ...req,
      });
    } catch (err) {
      // The retry policy of the transport turns a non-2xx answer into a transport failure — the
      // adapter translates it into the canonical taxonomy exactly like the GitHub adapter does,
      // so both hosts fail the contract the same way (chapter 06 §9.2/§10).
      if (isTransportFailure(err)) {
        throw fromTransportError(err, {
          host: 'gitlab',
          remote: this.config.name,
          operation: req.operation,
        });
      }
      throw err;
    }
  }

  private async request<T>(req: HttpRequest): Promise<T> {
    const response = await this.requestResponse(req);
    if (response.status >= 400) throw this.hostError(req, response);
    // A 204 (or any empty body) carries no JSON — the write succeeded, there is nothing to map.
    if (response.body.length === 0) return undefined as T;
    return response.json<T>();
  }

  /**
   * Translate a non-2xx GitLab response into a bridge error — spec chapter 09 §5.
   *
   * The translation itself belongs to {@link fromHostError}; the adapter only
   * hands over what the transport exposes (status, headers, body, rate-limit
   * state) plus the operation id and the remote name.
   */
  private hostError(req: HttpRequest, response: HttpResponse): BridgeError {
    return fromHostError({
      host: 'gitlab',
      status: response.status,
      method: req.method,
      path: req.path,
      body: parsedBody(response),
      retryAfterMs: retryAfterMs(response),
      rateLimit: this.transport.rateLimit(),
      operation: req.operation,
      remote: this.config.name,
      requestId: response.requestId,
      attempts: response.attempts,
    });
  }

  /* ------------------------------------------------------------------ */
  /* project context and label cache                                     */
  /* ------------------------------------------------------------------ */

  /**
   * The project context of a repository argument — spec chapter 02 §3.1/§5.3.
   *
   * A `namespace/project` argument is used as the canonical fullName directly;
   * a numeric id is resolved with one `GET /projects/{id}` (cached).
   */
  private async projectFor(repo: string): Promise<GitLabProjectContext> {
    if (!/^\d+$/.test(repo)) {
      return { id: null, fullName: repo, webUrl: null };
    }
    const cached = this.projects.get(repo);
    if (cached !== undefined) return cached;
    const dto = await this.request<GitLabRepositoryDto>({
      method: 'GET',
      path: `/projects/${repo}`,
      operation: 'repos.get',
    });
    const project: GitLabProjectContext = {
      id: dto.id === undefined ? null : String(dto.id),
      fullName: dto.path_with_namespace ?? '',
      webUrl: dto.web_url ?? null,
    };
    this.projects.set(repo, project);
    return project;
  }

  /**
   * The canonical project labels of a repository, fetched once and cached per
   * Provider — spec chapter 02 §5.6 and chapter 04 §7.1 W16.
   */
  private async labelIndex(
    repo: string,
    project: GitLabProjectContext,
  ): Promise<Map<string, Label>> {
    const cached = this.labelIndexes.get(project.fullName);
    if (cached !== undefined) return cached;
    const dtos = await this.request<GitLabLabelDto[]>({
      method: 'GET',
      path: `/projects/${projectRef(repo)}/labels`,
      query: { per_page: LABEL_PAGE_SIZE },
      operation: 'labels.list',
    });
    const index = new Map<string, Label>();
    const ids = new Map<string, string>();
    for (const dto of dtos) {
      const label = mapLabel(dto, project.fullName);
      index.set(label.name, label);
      if (dto.id !== undefined) ids.set(label.name, String(dto.id));
    }
    this.labelIndexes.set(project.fullName, index);
    this.labelIds.set(project.fullName, ids);
    return index;
  }

  /** Fetch the label index only when there are label names to resolve. */
  private async labelsFor(
    repo: string,
    project: GitLabProjectContext,
    names: readonly string[] | undefined,
  ): Promise<Map<string, Label> | undefined> {
    if (names === undefined || names.length === 0) return undefined;
    // Spec chapter 02 §5.6 (3): when the list is not cached and the caller did not
    // ask for raw payloads, synthesize partial labels instead of fetching the list.
    if (this.options.includeRaw !== true && this.labelIndexes.get(project.fullName) === undefined) {
      return undefined;
    }
    return this.labelIndex(repo, project);
  }

  /**
   * Resolve label names to the numeric label ids the write path sends —
   * spec chapter 04 §7.1 W16. A name that is not in the project list is sent
   * as-is (GitLab creates it).
   */
  private async labelIdsFor(repo: string, names: readonly string[]): Promise<string> {
    if (names.length === 0) return '';
    const project = await this.projectFor(repo);
    await this.labelIndex(repo, project);
    const ids = this.labelIds.get(project.fullName) ?? new Map<string, string>();
    return names.map((name) => ids.get(name) ?? name).join(',');
  }

  /* ------------------------------------------------------------------ */
  /* selectors                                                           */
  /* ------------------------------------------------------------------ */

  /** Resolve one actor selector to a GitLab user id — spec 04 §7.1 W2. */
  private async actorIdOf(selector: ActorSelector): Promise<number> {
    if (selector.id !== undefined) return Number(selector.id);
    if (selector.login === undefined) {
      throw new ValidationError('an actor selector needs a login or an id');
    }
    const cached = this.actorIds.get(selector.login);
    if (cached !== undefined) return Number(cached);
    const users = await this.request<Array<{ id?: number }>>({
      method: 'GET',
      path: '/users',
      query: { username: selector.login },
      operation: 'actors.resolve',
    });
    const id = users[0]?.id;
    if (id === undefined) {
      throw new NotFoundError(`no GitLab user named ${selector.login}`);
    }
    this.actorIds.set(selector.login, String(id));
    return id;
  }

  private async actorIdsOf(selectors: readonly ActorSelector[]): Promise<number[]> {
    return Promise.all(selectors.map((selector) => this.actorIdOf(selector)));
  }

  /**
   * Resolve a milestone selector to a GitLab `milestone_id` — spec 04 §7.1 W2;
   * `null` clears the milestone.
   */
  private async milestoneIdOf(
    repo: string,
    selector: MilestoneSelector | null,
  ): Promise<number | null> {
    if (selector === null) return null;
    if (selector.id !== undefined) return Number(selector.id);
    const project = await this.projectFor(repo);
    const query: Record<string, QueryValue> = {};
    if (selector.title !== undefined) query.title = selector.title;
    if (selector.number !== undefined) query['iids[]'] = selector.number;
    const milestones = await this.request<GitLabMilestoneDto[]>({
      method: 'GET',
      path: `/projects/${projectRef(repo)}/milestones`,
      query,
      operation: 'milestones.resolve',
    });
    const match = milestones.find(
      (m) =>
        (selector.title !== undefined && m?.title === selector.title) ||
        (selector.number !== undefined && m?.iid === selector.number),
    );
    if (match === undefined || match.id === undefined) {
      throw new NotFoundError(`no GitLab milestone matching the selector in ${project.fullName}`);
    }
    return match.id;
  }

  /* ------------------------------------------------------------------ */
  /* repos                                                               */
  /* ------------------------------------------------------------------ */

  /** Operation `repos.get` — `GET /projects/{id}` (spec 04 §6). */
  private async getRepository(repo: string): Promise<Repo> {
    const dto = await this.request<GitLabRepositoryDto>({
      method: 'GET',
      path: `/projects/${projectRef(repo)}`,
      operation: 'repos.get',
    });
    if (/^\d+$/.test(repo)) {
      this.projects.set(repo, {
        id: dto.id === undefined ? null : String(dto.id),
        fullName: dto.path_with_namespace ?? '',
        webUrl: dto.web_url ?? null,
      });
    }
    return mapRepository(dto, this.rawOptions());
  }

  /** Operation `repos.list` — `GET /projects?membership=true` (spec 04 §6). */
  private async listRepositories(options?: RepoListOptions): Promise<Page<Repo>> {
    const account = options?.account;
    const isOwnAccount = account === undefined || account === this.config.account;
    const page = pageQuery(options?.limit, options?.cursor);
    let path = '/projects';
    const query: Record<string, QueryValue> = {
      per_page: page.perPage,
      page: page.page,
    };
    if (!isOwnAccount) {
      path = `/groups/${encodeURIComponent(account)}/projects`;
    } else if (options?.scope === 'owned') {
      query.owned = true;
    } else {
      query.membership = true;
    }
    if (options?.query !== undefined) query.search = options.query;
    if (options?.order !== undefined)
      Object.assign(
        query,
        orderQuery(options.order, {
          created: 'created_at',
          updated: 'updated_at',
          title: 'name',
        }),
      );
    const req: HttpRequest = {
      method: 'GET',
      path,
      query,
      operation: 'repos.list',
    };
    const response = await this.requestResponse(req);
    if (response.status >= 400) throw this.hostError(req, response);
    const dtos = response.json<GitLabRepositoryDto[]>();
    const text = options?.query?.toLowerCase();
    const items = dtos
      .filter(
        (dto) =>
          text === undefined ||
          (dto.path ?? '').toLowerCase().includes(text) ||
          (dto.path_with_namespace ?? '').toLowerCase().includes(text),
      )
      .map((dto) => mapRepository(dto, this.rawOptions()));
    const cursor = nextCursor(response, page);
    return cursor === undefined ? { items } : { items, cursor };
  }

  /** Operation `repos.create` — `POST /projects` (spec 04 §6). */
  private async createRepository(input: CreateRepoInput): Promise<Repo> {
    const body: Record<string, unknown> = {
      name: input.name,
      path: input.name,
      description: input.description ?? '',
      ...(input.visibility === undefined ? {} : { visibility: input.visibility }),
      initialize_with_readme: input.initializeWithReadme === true,
    };
    const dto = await this.request<GitLabRepositoryDto>({
      method: 'POST',
      path: '/projects',
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'repos.create',
    });
    return mapRepository(dto, this.rawOptions());
  }

  /** Operation `repos.update` — `PUT /projects/{id}` (spec 04 §6, W12). */
  private async updateRepository(repo: string, input: UpdateRepoInput): Promise<Repo> {
    const body: Record<string, unknown> = {};
    if (input.description !== undefined) body.description = input.description ?? '';
    if (input.visibility !== undefined) body.visibility = input.visibility;
    if (input.defaultBranch !== undefined) body.default_branch = input.defaultBranch;
    if (input.topics !== undefined) body.topics = input.topics;
    await this.request<GitLabRepositoryDto>({
      method: 'PUT',
      path: `/projects/${projectRef(repo)}`,
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'repos.update',
    });
    return this.getRepository(repo);
  }

  /** Operations `repos.archive` / `repos.unarchive` — spec 04 §6. */
  private async archiveRepository(repo: string, action: 'archive' | 'unarchive'): Promise<Repo> {
    const dto = await this.request<GitLabRepositoryDto>({
      method: 'POST',
      path: `/projects/${projectRef(repo)}/${action}`,
      operation: `repos.${action}`,
    });
    return mapRepository(dto, this.rawOptions());
  }

  /**
   * Operation `repos.delete` — spec 04 §6/§7.1 W13: a degrade — the adapter
   * archives the project first, then deletes it; requires `allowDestructive`.
   */
  private async deleteRepository(repo: string): Promise<void> {
    this.requireDestructive('repos.delete');
    await this.request<unknown>({
      method: 'POST',
      path: `/projects/${projectRef(repo)}/archive`,
      operation: 'repos.archive',
    });
    // The delete response may be empty; do not parse it.
    await this.requestResponse({
      method: 'DELETE',
      path: `/projects/${projectRef(repo)}`,
      operation: 'repos.delete',
    });
  }

  /* ------------------------------------------------------------------ */
  /* pull requests (merge requests)                                      */
  /* ------------------------------------------------------------------ */

  private mergeRequestPath(repo: string, number: number): string {
    return `/projects/${projectRef(repo)}/merge_requests/${number}`;
  }

  /** Operation `pullRequests.get` — `GET …/merge_requests/{iid}` (spec 04 §6). */
  private async getMergeRequest(repo: string, number: number): Promise<PullRequest> {
    const project = await this.projectFor(repo);
    const dto = await this.request<GitLabMergeRequestDto>({
      method: 'GET',
      path: this.mergeRequestPath(repo, number),
      operation: 'pullRequests.get',
    });
    const labels = await this.labelsFor(repo, project, dto.labels);
    return mapPullRequest(dto, project, {
      ...this.rawOptions(),
      ...(labels === undefined ? {} : { labels }),
    });
  }

  /** Operation `pullRequests.list` — `GET …/merge_requests` (spec 04 §6). */
  private async listMergeRequests(
    repo: string,
    options?: PullRequestListOptions,
  ): Promise<Page<PullRequest>> {
    const project = await this.projectFor(repo);
    const page = pageQuery(options?.limit, options?.cursor);
    const query: Record<string, QueryValue> = {
      per_page: page.perPage,
      page: page.page,
      state: options?.state === undefined || options.state === 'all' ? 'all' : options.state,
    };
    if (options?.head !== undefined) query.source_branch = options.head;
    if (options?.base !== undefined) query.target_branch = options.base;
    if (options?.labels !== undefined && options.labels.length > 0) {
      query.labels = options.labels.join(',');
    }
    if (options?.author !== undefined) query.author_username = options.author;
    if (options?.draft !== undefined) query.wip = options.draft ? 'yes' : 'no';
    Object.assign(
      query,
      orderQuery(options?.order, { created: 'created_at', updated: 'updated_at' }),
    );
    const req: HttpRequest = {
      method: 'GET',
      path: `/projects/${projectRef(repo)}/merge_requests`,
      query,
      operation: 'pullRequests.list',
    };
    const response = await this.requestResponse(req);
    if (response.status >= 400) throw this.hostError(req, response);
    const dtos = response.json<GitLabMergeRequestDto[]>();
    const labels = await this.labelsFor(
      repo,
      project,
      dtos.flatMap((dto) => dto.labels ?? []),
    );
    const raw = this.rawOptions();
    const items = dtos.map((dto) =>
      mapPullRequest(dto, project, { ...raw, ...(labels === undefined ? {} : { labels }) }),
    );
    const cursor = nextCursor(response, page);
    return cursor === undefined ? { items } : { items, cursor };
  }

  /** Operation `pullRequests.create` — `POST …/merge_requests` (spec 04 §6). */
  private async createMergeRequest(
    repo: string,
    input: CreatePullRequestInput,
  ): Promise<PullRequest> {
    const body: Record<string, unknown> = {
      source_branch: input.sourceRef,
      target_branch: input.targetRef,
      title: input.title,
      description: input.body ?? '',
      draft: input.isDraft === true,
    };
    if (input.assignees !== undefined) body.assignee_ids = await this.actorIdsOf(input.assignees);
    if (input.reviewers !== undefined) body.reviewer_ids = await this.actorIdsOf(input.reviewers);
    if (input.labels !== undefined) body.labels = await this.labelIdsFor(repo, input.labels);
    if (input.milestone !== undefined) {
      body.milestone_id = await this.milestoneIdOf(repo, input.milestone);
    }
    const dto = await this.request<GitLabMergeRequestDto>({
      method: 'POST',
      path: `/projects/${projectRef(repo)}/merge_requests`,
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'pullRequests.create',
    });
    const project = await this.projectFor(repo);
    const labels = await this.labelsFor(repo, project, dto.labels);
    return mapPullRequest(dto, project, {
      ...this.rawOptions(),
      ...(labels === undefined ? {} : { labels }),
    });
  }

  /** Operation `pullRequests.update` — `PUT …/merge_requests/{iid}` (W12). */
  private async updateMergeRequest(
    repo: string,
    number: number,
    input: UpdatePullRequestInput,
  ): Promise<PullRequest> {
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.description = input.body ?? '';
    if (input.targetRef !== undefined) body.target_branch = input.targetRef;
    if (input.isDraft !== undefined) body.draft = input.isDraft;
    if (input.assignees !== undefined) body.assignee_ids = await this.actorIdsOf(input.assignees);
    if (input.labels !== undefined) body.labels = await this.labelIdsFor(repo, input.labels);
    if (input.milestone !== undefined) {
      body.milestone_id = await this.milestoneIdOf(repo, input.milestone);
    }
    await this.request<GitLabMergeRequestDto>({
      method: 'PUT',
      path: this.mergeRequestPath(repo, number),
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'pullRequests.update',
    });
    return this.getMergeRequest(repo, number);
  }

  /**
   * Operation `pullRequests.merge` — `PUT …/merge` (spec 04 §7.1 W13).
   * Requires `allowDestructive`; `method: 'rebase'` is unsupported on GitLab.
   */
  private async mergeMergeRequest(
    repo: string,
    number: number,
    input?: MergePullRequestInput,
  ): Promise<PullRequest> {
    this.requireDestructive('pullRequests.merge');
    if (input?.method === 'rebase') {
      throw this.unsupported('pullRequests.mergeRebase', 'unsupported', 'host');
    }
    const body: Record<string, unknown> = {};
    if (input?.commitMessage !== undefined) body.merge_commit_message = input.commitMessage;
    if (input?.method === 'squash') body.squash = true;
    if (input?.deleteSourceBranch === true) body.should_remove_source_branch = true;
    await this.request<GitLabMergeRequestDto>({
      method: 'PUT',
      path: `${this.mergeRequestPath(repo, number)}/merge`,
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'pullRequests.merge',
    });
    return this.getMergeRequest(repo, number);
  }

  /** Operations `pullRequests.close` / `reopen` — `state_event` (W8, W12). */
  private async transitionMergeRequest(
    repo: string,
    number: number,
    stateEvent: 'close' | 'reopen',
  ): Promise<PullRequest> {
    await this.request<GitLabMergeRequestDto>({
      method: 'PUT',
      path: this.mergeRequestPath(repo, number),
      headers: { 'content-type': 'application/json' },
      body: jsonBody({ state_event: stateEvent }),
      operation: stateEvent === 'close' ? 'pullRequests.close' : 'pullRequests.reopen',
    });
    return this.getMergeRequest(repo, number);
  }

  /** A set* helper on a merge request — writes, then re-fetches (W12). */
  private async setMergeRequestField(
    repo: string,
    number: number,
    body: Record<string, unknown>,
  ): Promise<PullRequest> {
    await this.request<GitLabMergeRequestDto>({
      method: 'PUT',
      path: this.mergeRequestPath(repo, number),
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'pullRequests.update',
    });
    return this.getMergeRequest(repo, number);
  }

  /** Operation `pullRequests.setLabels` — `labels: "1,2"` (W6, W15, W16). */
  private async setMergeRequestLabels(
    repo: string,
    number: number,
    labels: LabelSelector[],
  ): Promise<PullRequest> {
    return this.setMergeRequestField(repo, number, {
      labels: await this.labelIdsFor(repo, labels),
    });
  }

  /** Operation `pullRequests.setMilestone` — `milestone_id` (W6). */
  private async setMergeRequestMilestone(
    repo: string,
    number: number,
    milestone: MilestoneSelector | null,
  ): Promise<PullRequest> {
    return this.setMergeRequestField(repo, number, {
      milestone_id: await this.milestoneIdOf(repo, milestone),
    });
  }

  /* ------------------------------------------------------------------ */
  /* issues                                                              */
  /* ------------------------------------------------------------------ */

  private issuePath(repo: string, number: IssueNumber): string {
    const normalized = numericIssueNumber('gitlab', number);
    return `/projects/${projectRef(repo)}/issues/${normalized}`;
  }

  /** Operation `issues.get` — `GET …/issues/{iid}` (spec 04 §6). */
  private async getIssue(repo: string, number: IssueNumber): Promise<Issue> {
    const path = this.issuePath(repo, number);
    const project = await this.projectFor(repo);
    const dto = await this.request<GitLabIssueDto>({
      method: 'GET',
      path,
      operation: 'issues.get',
    });
    const labels = await this.labelsFor(repo, project, dto.labels);
    return mapIssue(dto, project, {
      ...this.rawOptions(),
      ...(labels === undefined ? {} : { labels }),
    });
  }

  /** Operation `issues.list` — `GET …/issues?scope=all` (spec 02 §6). */
  private async listIssues(repo: string, options?: IssueListOptions): Promise<Page<Issue>> {
    const project = await this.projectFor(repo);
    const page = pageQuery(options?.limit, options?.cursor);
    const query: Record<string, QueryValue> = {
      per_page: page.perPage,
      page: page.page,
      scope: 'all',
      state: options?.state === undefined || options.state === 'all' ? 'all' : options.state,
    };
    if (options?.labels !== undefined && options.labels.length > 0) {
      query.labels = options.labels.join(',');
    }
    if (options?.assignee !== undefined) {
      if (options.assignee.login !== undefined) query.assignee_username = options.assignee.login;
      if (options.assignee.id !== undefined) query.assignee_id = options.assignee.id;
    }
    if (options?.since !== undefined) query.updated_after = options.since;
    if (options?.search !== undefined) query.search = options.search;
    Object.assign(
      query,
      orderQuery(options?.order, { created: 'created_at', updated: 'updated_at' }),
    );
    const req: HttpRequest = {
      method: 'GET',
      path: `/projects/${projectRef(repo)}/issues`,
      query,
      operation: 'issues.list',
    };
    const response = await this.requestResponse(req);
    if (response.status >= 400) throw this.hostError(req, response);
    const dtos = response.json<GitLabIssueDto[]>();
    const labels = await this.labelsFor(
      repo,
      project,
      dtos.flatMap((dto) => dto.labels ?? []),
    );
    const raw = this.rawOptions();
    const items = dtos.map((dto) =>
      mapIssue(dto, project, { ...raw, ...(labels === undefined ? {} : { labels }) }),
    );
    const cursor = nextCursor(response, page);
    return cursor === undefined ? { items } : { items, cursor };
  }

  /** Operation `issues.create` — `POST …/issues` (spec 04 §6). */
  private async createIssue(repo: string, input: CreateIssueInput): Promise<Issue> {
    const body: Record<string, unknown> = {
      title: input.title,
      description: input.body ?? '',
      confidential: input.isInternal === true,
    };
    if (input.assignees !== undefined) body.assignee_ids = await this.actorIdsOf(input.assignees);
    if (input.labels !== undefined) body.labels = await this.labelIdsFor(repo, input.labels);
    if (input.milestone !== undefined)
      body.milestone_id = await this.milestoneIdOf(repo, input.milestone);
    if (input.dueOn !== undefined) body.due_date = input.dueOn;
    const dto = await this.request<GitLabIssueDto>({
      method: 'POST',
      path: `/projects/${projectRef(repo)}/issues`,
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'issues.create',
    });
    const project = await this.projectFor(repo);
    const labels = await this.labelsFor(repo, project, dto.labels);
    return mapIssue(dto, project, {
      ...this.rawOptions(),
      ...(labels === undefined ? {} : { labels }),
    });
  }

  /** Operation `issues.update` — `PUT …/issues/{iid}` (W12). */
  private async updateIssue(
    repo: string,
    number: IssueNumber,
    input: UpdateIssueInput,
  ): Promise<Issue> {
    const path = this.issuePath(repo, number);
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.title = input.title;
    if (input.body !== undefined) body.description = input.body ?? '';
    if (input.assignees !== undefined) body.assignee_ids = await this.actorIdsOf(input.assignees);
    if (input.labels !== undefined) body.labels = await this.labelIdsFor(repo, input.labels);
    if (input.milestone !== undefined)
      body.milestone_id = await this.milestoneIdOf(repo, input.milestone);
    if (input.dueOn !== undefined) body.due_date = input.dueOn ?? '';
    if (input.isInternal !== undefined) body.confidential = input.isInternal;
    if (input.state !== undefined) body.state_event = input.state === 'closed' ? 'close' : 'reopen';
    // `stateReason` is dropped on GitLab — spec chapter 04 §6 (degrade).
    await this.request<GitLabIssueDto>({
      method: 'PUT',
      path,
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'issues.update',
    });
    return this.getIssue(repo, number);
  }

  /** Operation `issues.close` — `state_event: 'close'` (W8, W12). */
  private async closeIssue(
    repo: string,
    number: IssueNumber,
    reason?: StateReason,
  ): Promise<Issue> {
    if (reason !== undefined) {
      throw this.unsupported('issues.closeReason', 'unsupported', 'host', 'Issue.stateReason');
    }
    return this.transitionIssue(repo, number, 'close');
  }

  /** Operations `issues.close` / `issues.reopen` — spec 04 §6. */
  private async transitionIssue(
    repo: string,
    number: IssueNumber,
    stateEvent: 'close' | 'reopen',
  ): Promise<Issue> {
    const path = this.issuePath(repo, number);
    await this.request<GitLabIssueDto>({
      method: 'PUT',
      path,
      headers: { 'content-type': 'application/json' },
      body: jsonBody({ state_event: stateEvent }),
      operation: stateEvent === 'close' ? 'issues.close' : 'issues.reopen',
    });
    return this.getIssue(repo, number);
  }

  /** A set* helper on an issue — writes, then re-fetches (W12). */
  private async setIssueField(
    repo: string,
    number: IssueNumber,
    body: Record<string, unknown>,
  ): Promise<Issue> {
    const path = this.issuePath(repo, number);
    await this.request<GitLabIssueDto>({
      method: 'PUT',
      path,
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'issues.update',
    });
    return this.getIssue(repo, number);
  }

  /** Operation `issues.setLabels` — `labels: "1,2"` (W6, W16). */
  private async setIssueLabels(
    repo: string,
    number: IssueNumber,
    labels: LabelSelector[],
  ): Promise<Issue> {
    return this.setIssueField(repo, number, { labels: await this.labelIdsFor(repo, labels) });
  }

  /** Operation `issues.setMilestone` — `milestone_id` (W6). */
  private async setIssueMilestone(
    repo: string,
    number: IssueNumber,
    milestone: MilestoneSelector | null,
  ): Promise<Issue> {
    return this.setIssueField(repo, number, {
      milestone_id: await this.milestoneIdOf(repo, milestone),
    });
  }

  /* ------------------------------------------------------------------ */
  /* comments (notes)                                                    */
  /* ------------------------------------------------------------------ */

  private notesPath(repo: string, parent: ItemRef): string {
    const kind = parent.kind === 'pull_request' ? 'merge_requests' : 'issues';
    return `/projects/${projectRef(repo)}/${kind}/${parent.number}/notes`;
  }

  /** Operation `comments.list` — `GET …/{issues|merge_requests}/{iid}/notes`. */
  private async listNotes(
    repo: string,
    parent: ItemRef,
    options?: CommentListOptions,
  ): Promise<Page<Comment>> {
    const path = this.notesPath(repo, {
      ...parent,
      number: numericIssueNumber('gitlab', parent.number),
    });
    const project = await this.projectFor(repo);
    const page = pageOf(options, DEFAULT_PAGE_SIZE);
    const req: HttpRequest = {
      method: 'GET',
      path,
      query: { per_page: page.perPage, page: page.page, sort: 'asc', order_by: 'created_at' },
      operation: 'comments.list',
    };
    // Every exchange of this adapter goes through `requestResponse`, so a transport failure —
    // a connection error, or a recorded transport reporting ENOMATCH — is translated here and a
    // paginated list can never fail differently from a non-paginated one.
    const response = await this.requestResponse(req);
    if (response.status >= 400) throw this.hostError(req, response);
    // A 204 (or any empty body) carries no JSON — an empty list, there is nothing to map.
    const dtos = response.body.length === 0 ? [] : response.json<GitLabNoteDto[]>();
    const raw = this.rawOptions();
    const items = dtos.map((dto) => mapComment(dto, project, raw));
    const cursor = nextCursor(response, page);
    return cursor === undefined ? { items } : { items, cursor };
  }

  /**
   * Operation `comments.get` — `GET /projects/{id}/notes/{note_id}`
   * (spec chapter 02 §3.3: the single-note fetch is not parent-scoped).
   */
  private async getNote(repo: string, commentId: string): Promise<Comment> {
    const project = await this.projectFor(repo);
    const dto = await this.request<GitLabNoteDto>({
      method: 'GET',
      path: `/projects/${projectRef(repo)}/notes/${commentId}`,
      operation: 'comments.get',
    });
    return mapComment(dto, project, this.rawOptions());
  }

  /** Operation `comments.create` — `POST …/notes` (spec 04 §6). */
  private async createNote(
    repo: string,
    parent: ItemRef,
    input: CreateCommentInput,
  ): Promise<Comment> {
    const path = this.notesPath(repo, {
      ...parent,
      number: numericIssueNumber('gitlab', parent.number),
    });
    if (input.inReplyToId !== undefined) {
      throw this.unsupported('comments.replies', 'unsupported', 'host', 'Comment.inReplyToId');
    }
    const dto = await this.request<GitLabNoteDto>({
      method: 'POST',
      path,
      headers: { 'content-type': 'application/json' },
      body: jsonBody({ body: input.body, confidential: input.isInternal === true }),
      operation: 'comments.create',
    });
    const project = await this.projectFor(repo);
    return mapComment(dto, project, this.rawOptions());
  }

  /** Operation `comments.update` — `PUT /projects/{id}/notes/{id}` (W12). */
  private async updateNote(
    repo: string,
    commentId: string,
    input: UpdateCommentInput,
  ): Promise<Comment> {
    await this.request<GitLabNoteDto>({
      method: 'PUT',
      path: `/projects/${projectRef(repo)}/notes/${commentId}`,
      headers: { 'content-type': 'application/json' },
      body: jsonBody({ body: input.body }),
      operation: 'comments.update',
    });
    return this.getNote(repo, commentId);
  }

  /** Operation `comments.delete` — requires `allowDestructive`. */
  private async deleteNote(repo: string, commentId: string): Promise<void> {
    this.requireDestructive('comments.delete');
    await this.request<unknown>({
      method: 'DELETE',
      path: `/projects/${projectRef(repo)}/notes/${commentId}`,
      operation: 'comments.delete',
    });
  }

  /* ------------------------------------------------------------------ */
  /* labels                                                              */
  /* ------------------------------------------------------------------ */

  /** Operation `labels.list` — `GET /projects/{id}/labels` (spec 04 §6). */
  private async listLabels(repo: string, options?: LabelListOptions): Promise<Page<Label>> {
    const project = await this.projectFor(repo);
    const page = pageOf(options, LABEL_PAGE_SIZE);
    const req: HttpRequest = {
      method: 'GET',
      path: `/projects/${projectRef(repo)}/labels`,
      query: { per_page: page.perPage, page: page.page },
      operation: 'labels.list',
    };
    // Every exchange of this adapter goes through `requestResponse`, so a transport failure —
    // a connection error, or a recorded transport reporting ENOMATCH — is translated here and a
    // paginated list can never fail differently from a non-paginated one.
    const response = await this.requestResponse(req);
    if (response.status >= 400) throw this.hostError(req, response);
    // A 204 (or any empty body) carries no JSON — an empty list, there is nothing to map.
    const dtos = response.body.length === 0 ? [] : response.json<GitLabLabelDto[]>();
    const index = new Map<string, Label>();
    const ids = new Map<string, string>();
    const items = dtos.map((dto) => {
      const label = mapLabel(dto, project.fullName);
      index.set(label.name, label);
      if (dto.id !== undefined) ids.set(label.name, String(dto.id));
      return label;
    });
    const cursor = nextCursor(response, page);
    // Only a complete list may populate the label cache — a partial page would hide labels
    // from the name-to-id resolution of spec chapter 04 §7.1 W16.
    if (cursor === undefined && !this.labelIndexes.has(project.fullName)) {
      this.labelIndexes.set(project.fullName, index);
      this.labelIds.set(project.fullName, ids);
    }
    return cursor === undefined ? { items } : { items, cursor };
  }

  /**
   * Operation `labels.get` — `GET /projects/{id}/labels/{label_id}` (spec 02
   * §5.6: GitLab addresses a label by numeric id, never by name).
   */
  private async getLabel(repo: string, label: LabelSelector): Promise<Label> {
    const id = await this.labelIdOf(repo, label);
    const project = await this.projectFor(repo);
    const dto = await this.request<GitLabLabelDto>({
      method: 'GET',
      path: `/projects/${projectRef(repo)}/labels/${id}`,
      operation: 'labels.get',
    });
    return mapLabel(dto, project.fullName);
  }

  /** The numeric label id of a selector — a numeric selector is used as-is. */
  private async labelIdOf(repo: string, label: LabelSelector): Promise<string> {
    if (/^\d+$/.test(label)) return label;
    const project = await this.projectFor(repo);
    const index = await this.labelIndex(repo, project);
    const resolved = index.get(label);
    if (resolved === undefined) {
      throw new NotFoundError(`no GitLab label named ${label} in ${project.fullName}`);
    }
    return resolved.id;
  }

  /** Operation `labels.create` — `POST /projects/{id}/labels` (W9). */
  private async createLabel(repo: string, input: CreateLabelInput): Promise<Label> {
    const body: Record<string, unknown> = {
      name: input.name,
      ...(input.color === undefined ? {} : { color: `#${input.color.toUpperCase()}` }),
      description: input.description ?? '',
    };
    const project = await this.projectFor(repo);
    const dto = await this.request<GitLabLabelDto>({
      method: 'POST',
      path: `/projects/${projectRef(repo)}/labels`,
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'labels.create',
    });
    return mapLabel(dto, project.fullName);
  }

  /** Operation `labels.update` — `PUT /projects/{id}/labels/{label_id}` (W9). */
  private async updateLabel(
    repo: string,
    label: LabelSelector,
    input: UpdateLabelInput,
  ): Promise<Label> {
    const body: Record<string, unknown> = {};
    if (input.name !== undefined) body.new_name = input.name;
    if (input.color !== undefined) body.new_color = `#${input.color.toUpperCase()}`;
    if (input.description !== undefined) body.description = input.description ?? '';
    const id = await this.labelIdOf(repo, label);
    const project = await this.projectFor(repo);
    const dto = await this.request<GitLabLabelDto>({
      method: 'PUT',
      path: `/projects/${projectRef(repo)}/labels/${id}`,
      headers: { 'content-type': 'application/json' },
      body: jsonBody(body),
      operation: 'labels.update',
    });
    return mapLabel(dto, project.fullName);
  }

  /** Operation `labels.delete` — requires `allowDestructive`. */
  private async deleteLabel(repo: string, label: LabelSelector): Promise<void> {
    this.requireDestructive('labels.delete');
    const id = await this.labelIdOf(repo, label);
    await this.request<unknown>({
      method: 'DELETE',
      path: `/projects/${projectRef(repo)}/labels/${id}`,
      operation: 'labels.delete',
    });
  }
}

/** The GitLab adapter factory — spec chapter 04 §4.6. */
export const gitlabAdapterFactory: AdapterFactory = {
  host: 'gitlab',
  capabilities: () => GITLAB_CAPABILITIES,
  create: (remote: ResolvedRemote, transport: HttpTransport, options: ProviderOptions) =>
    new GitLabAdapter(remote, transport, options),
};
