/**
 * Gitee repository mapping — host-expansion spec chapter 3.2.3 / chapter 6.3.
 *
 * This module also owns the small Gitee primitives shared by the other mapping modules:
 * DTO shapes, timestamp/date normalization, raw envelopes, actor and milestone mapping.
 */

import type {
  Actor,
  IsoDateTime,
  MilestoneRef,
  RawEnvelope,
  RawPayload,
  Repo,
  RepoRef,
  Visibility,
} from '../../model/index.js';

/** A Gitee UserBasic / UserAssignee object. */
export interface GiteeUserDto {
  id?: number | string | null;
  login?: string | null;
  name?: string | null;
  avatar_url?: string | null;
  url?: string | null;
  html_url?: string | null;
  type?: string | null;
  [key: string]: unknown;
}

/** A Gitee namespace object on a repository. */
export interface GiteeNamespaceDto {
  id?: number | string | null;
  path?: string | null;
  name?: string | null;
  full_name?: string | null;
  type?: string | null;
  html_url?: string | null;
  url?: string | null;
  [key: string]: unknown;
}

/** A Gitee milestone object. */
export interface GiteeMilestoneDto {
  id?: number | string | null;
  number?: number | string | null;
  title?: string | null;
  description?: string | null;
  due_on?: string | null;
  state?: string | null;
  [key: string]: unknown;
}

/** A Gitee repository (Project) payload. */
export interface GiteeRepositoryDto {
  id?: number | string | null;
  full_name?: string | null;
  path?: string | null;
  name?: string | null;
  human_name?: string | null;
  description?: string | null;
  public?: boolean | null;
  private?: boolean | null;
  internal?: boolean | null;
  default_branch?: string | null;
  fork?: boolean | null;
  html_url?: string | null;
  ssh_url?: string | null;
  homepage?: string | null;
  language?: string | null;
  stargazers_count?: number | null;
  forks_count?: number | null;
  watchers_count?: number | null;
  open_issues_count?: number | null;
  license?: string | GiteeLicenseObjectDto | null;
  created_at?: string | null;
  updated_at?: string | null;
  pushed_at?: string | null;
  has_issues?: boolean | null;
  has_wiki?: boolean | null;
  pull_requests_enabled?: boolean | null;
  owner?: GiteeUserDto | null;
  namespace?: GiteeNamespaceDto | null;
  [key: string]: unknown;
}

/** A structured license object, tolerated when the host drifts from its string shape. */
export interface GiteeLicenseObjectDto {
  key?: string | null;
  name?: string | null;
  spdx_id?: string | null;
  [key: string]: unknown;
}

/** The repository context every Gitee resource mapping needs. */
export interface GiteeRepoContext {
  owner: string;
  name: string;
  fullName: string;
  id?: string | null;
  webUrl?: string | null;
}

/** Options shared by every Gitee mapping function. */
export interface GiteeMappingOptions {
  includeRaw?: boolean;
  fetchedAt?: IsoDateTime;
}

/** Options of {@link mapRepository}. */
export interface GiteeRepositoryMapOptions extends GiteeMappingOptions {
  defaultBranchProtected?: boolean | null;
}

/**
 * Normalize a Gitee timestamp (`+08:00` offsets included) to ISO UTC.
 * Null/empty returns null; an unparseable value is preserved verbatim.
 */
export function giteeTimestamp(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

/** Truncate a Gitee date/timestamp to its calendar date (`YYYY-MM-DD`). */
export function giteeDateOnly(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  if (match !== null) return match[1] ?? null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString().slice(0, 10);
}

/** Map a Gitee account type to canonical actor kind (defaults to user). */
export function mapGiteeActorKind(type: string | null | undefined): Actor['kind'] {
  switch ((type ?? '').toLowerCase()) {
    case 'organization':
    case 'enterprise':
      return 'organization';
    case 'group':
    case 'team':
      return 'group';
    case 'bot':
      return 'bot';
    case 'service':
      return 'service';
    default:
      return 'user';
  }
}

/** Map a Gitee UserBasic object to the canonical actor. */
export function mapGiteeActor(dto: GiteeUserDto | null | undefined): Actor {
  if (dto === undefined || dto === null) {
    return { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null };
  }
  const login = dto.login ?? '';
  return {
    id: dto.id === undefined || dto.id === null ? '' : String(dto.id),
    uid: login,
    login,
    name: dto.name ?? null,
    avatarUrl: dto.avatar_url ?? null,
    kind: mapGiteeActorKind(dto.type),
    url: dto.html_url ?? dto.url ?? null,
  };
}

/** Map the repository owner; falls back to the namespace when `owner` is absent. */
export function mapGiteeOwner(dto: GiteeRepositoryDto): Actor {
  if (dto.owner !== undefined && dto.owner !== null) return mapGiteeActor(dto.owner);
  const ns = dto.namespace;
  if (ns === undefined || ns === null) return mapGiteeActor(undefined);
  const login = ns.path ?? ns.name ?? '';
  return {
    id: ns.id === undefined || ns.id === null ? '' : String(ns.id),
    uid: ns.full_name ?? login,
    login,
    name: ns.name ?? null,
    avatarUrl: null,
    kind: mapGiteeActorKind(ns.type),
    url: ns.html_url ?? ns.url ?? null,
  };
}

/** Map Gitee visibility booleans (`internal` wins over `private`/`public`). */
export function mapGiteeVisibility(dto: GiteeRepositoryDto): Visibility {
  if (dto.internal === true) return 'internal';
  if (dto.private === true || dto.public === false) return 'private';
  return 'public';
}

/** The raw envelope of a Gitee payload, attached only when `includeRaw` is on. */
export function giteeRaw(
  payload: RawPayload,
  options: GiteeMappingOptions | undefined,
): RawEnvelope | undefined {
  if (options?.includeRaw !== true) return undefined;
  return {
    host: 'gitee',
    source: 'gitee.rest',
    payload,
    fetchedAt: options.fetchedAt ?? '',
  };
}

/** The canonical repository reference of a Gitee repository context. */
export function giteeRepoRef(context: GiteeRepoContext): RepoRef {
  return {
    host: 'gitee',
    id: context.id ?? null,
    uid: context.fullName,
    fullName: context.fullName,
    url: context.webUrl ?? `https://gitee.com/${context.fullName}`,
  };
}

/** Strip a trailing `.git` from a web URL. */
export function giteeWebUrl(htmlUrl: string | null | undefined): string | null {
  if (htmlUrl === undefined || htmlUrl === null || htmlUrl === '') return null;
  return htmlUrl.replace(/\.git$/, '');
}

/** Map a Gitee milestone to the canonical value. */
export function mapGiteeMilestone(
  dto: GiteeMilestoneDto | null | undefined,
  fullName: string,
): MilestoneRef | null {
  if (dto === undefined || dto === null) return null;
  const number = dto.number ?? dto.id ?? '';
  return {
    id: String(number),
    uid: `${fullName}#milestones/${String(number)}`,
    title: dto.title ?? '',
    description: dto.description ?? null,
    dueOn: giteeDateOnly(dto.due_on),
    state: dto.state === 'closed' ? 'closed' : 'open',
  };
}

/** Map a Gitee repository (Project) to the canonical `Repo`. */
export function mapRepository(dto: GiteeRepositoryDto, options?: GiteeRepositoryMapOptions): Repo {
  const fullName = dto.full_name ?? '';
  const owner = mapGiteeOwner(dto);
  const htmlUrl = dto.html_url ?? null;
  const url = giteeWebUrl(htmlUrl) ?? `https://gitee.com/${fullName}`;
  const license =
    typeof dto.license === 'string' && dto.license !== ''
      ? { key: '', name: dto.license, spdxId: null }
      : null;
  const raw = giteeRaw(dto, options);
  const repo: Repo = {
    id: dto.id === undefined || dto.id === null ? '' : String(dto.id),
    uid: fullName,
    host: 'gitee',
    name: dto.path ?? dto.name ?? '',
    fullName,
    owner,
    description: dto.description ?? null,
    visibility: mapGiteeVisibility(dto),
    defaultBranch: dto.default_branch ?? null,
    isFork: dto.fork === true,
    isArchived: false,
    isDisabled: false,
    isTemplate: false,
    url,
    homepage: dto.homepage ?? null,
    cloneUrl: htmlUrl,
    sshUrl: dto.ssh_url ?? null,
    language: dto.language ?? null,
    topics: [],
    stars: dto.stargazers_count ?? 0,
    forks: dto.forks_count ?? 0,
    watchers: dto.watchers_count ?? null,
    openIssues: dto.open_issues_count ?? 0,
    license,
    createdAt: giteeTimestamp(dto.created_at) ?? '',
    updatedAt: giteeTimestamp(dto.updated_at) ?? '',
    pushedAt: giteeTimestamp(dto.pushed_at),
    defaultBranchProtected: options?.defaultBranchProtected ?? null,
  };
  if (raw !== undefined) repo.raw = raw;
  return repo;
}
