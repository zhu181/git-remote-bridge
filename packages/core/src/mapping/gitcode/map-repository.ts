/**
 * GitCode repository mapping — host-expansion spec chapter 3.2.4 / chapter 6.4.
 *
 * This module also owns the shared GitCode primitives used by the other mapping modules:
 * DTO shapes, timestamp/date normalization, raw envelopes, actor/owner/milestone mapping
 * and the name-based label uid.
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

/** A GitCode user object (UserBasic and extended user payloads). */
export interface GitCodeUserDto {
  id?: number | string | null;
  login?: string | null;
  username?: string | null;
  name?: string | null;
  avatar_url?: string | null;
  url?: string | null;
  html_url?: string | null;
  web_url?: string | null;
  type?: string | null;
  [key: string]: unknown;
}

/** A GitCode namespace object embedded on a repository. */
export interface GitCodeNamespaceDto {
  id?: number | string | null;
  path?: string | null;
  name?: string | null;
  full_name?: string | null;
  full_path?: string | null;
  type?: string | null;
  kind?: string | null;
  avatar_url?: string | null;
  html_url?: string | null;
  url?: string | null;
  web_url?: string | null;
  [key: string]: unknown;
}

/** A GitCode milestone object. */
export interface GitCodeMilestoneDto {
  id?: number | string | null;
  number?: number | string | null;
  title?: string | null;
  description?: string | null;
  due_on?: string | null;
  due_date?: string | null;
  state?: string | null;
  [key: string]: unknown;
}

/** A GitCode repository payload — `GET /repos/{owner}/{repo}`. */
export interface GitCodeRepositoryDto {
  id?: number | string | null;
  name?: string | null;
  path?: string | null;
  full_name?: string | null;
  path_with_namespace?: string | null;
  human_name?: string | null;
  description?: string | null;
  visibility?: string | null;
  private?: boolean | number | string | null;
  public?: boolean | number | string | null;
  internal?: boolean | number | string | null;
  default_branch?: string | null;
  fork?: boolean | number | null;
  archived?: boolean | null;
  status?: number | string | null;
  web_url?: string | null;
  html_url?: string | null;
  url?: string | null;
  homepage?: string | null;
  http_url_to_repo?: string | null;
  ssh_url_to_repo?: string | null;
  clone_url?: string | null;
  ssh_url?: string | null;
  language?: string | null;
  license?: string | GitCodeLicenseObjectDto | null;
  stargazers_count?: number | null;
  stars_count?: number | null;
  forks_count?: number | null;
  watchers_count?: number | null;
  open_issues_count?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
  pushed_at?: string | null;
  owner?: GitCodeUserDto | null;
  namespace?: GitCodeNamespaceDto | null;
  [key: string]: unknown;
}

/** A structured license object tolerated when the host drifts from its string shape. */
export interface GitCodeLicenseObjectDto {
  key?: string | null;
  name?: string | null;
  spdx_id?: string | null;
  spdxId?: string | null;
  [key: string]: unknown;
}

/** The repository context every GitCode resource mapping needs. */
export interface GitCodeRepoContext {
  owner: string;
  name: string;
  fullName: string;
  id?: string | null;
  webUrl?: string | null;
}

/** Options shared by every GitCode mapping function. */
export interface GitCodeMappingOptions {
  includeRaw?: boolean;
  fetchedAt?: IsoDateTime;
}

/** Options of {@link mapRepository}. */
export interface GitCodeRepositoryMapOptions extends GitCodeMappingOptions {
  defaultBranchProtected?: boolean | null;
}

/**
 * Normalize a GitCode timestamp to ISO UTC.
 * Null/empty returns null; an unparseable value is preserved verbatim.
 */
export function gitcodeTimestamp(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

/** Truncate a GitCode date/timestamp to its calendar date (`YYYY-MM-DD`). */
export function gitcodeDateOnly(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  if (match !== null) return match[1] ?? null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString().slice(0, 10);
}

function truthy(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') return value === '1' || value.toLowerCase() === 'true';
  return false;
}

/** Map a GitCode account type to the canonical actor kind (defaults to user). */
export function mapGitCodeActorKind(type: string | null | undefined): Actor['kind'] {
  switch ((type ?? '').toLowerCase()) {
    case 'organization':
    case 'org':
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

/** Map a GitCode user object to the canonical actor (id falls back to login last). */
export function mapGitCodeActor(dto: GitCodeUserDto | null | undefined): Actor {
  if (dto === undefined || dto === null) {
    return { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null };
  }
  const login = dto.login ?? dto.username ?? dto.name ?? '';
  const rawId = dto.id;
  return {
    id: rawId === undefined || rawId === null || String(rawId) === '' ? login : String(rawId),
    uid: login,
    login,
    name: dto.name ?? null,
    avatarUrl: dto.avatar_url ?? null,
    kind: mapGitCodeActorKind(dto.type),
    url: dto.html_url ?? dto.web_url ?? dto.url ?? null,
  };
}

/** Map the repository owner, falling back to the namespace and then the path owner. */
export function mapGitCodeOwner(dto: GitCodeRepositoryDto, fallbackOwner = ''): Actor {
  if (dto.owner !== undefined && dto.owner !== null) return mapGitCodeActor(dto.owner);
  const ns = dto.namespace;
  if (ns !== undefined && ns !== null) {
    const login = ns.path ?? ns.name ?? fallbackOwner;
    const id = ns.id === undefined || ns.id === null ? login : String(ns.id);
    return {
      id,
      uid: login,
      login,
      name: ns.name ?? null,
      avatarUrl: ns.avatar_url ?? null,
      kind: mapGitCodeActorKind(ns.type ?? ns.kind),
      url: ns.html_url ?? ns.web_url ?? ns.url ?? null,
    };
  }
  const login = fallbackOwner;
  return {
    id: login,
    uid: login,
    login,
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: null,
  };
}

/**
 * Normalize the documented conflicting visibility shapes (`visibility`, `internal`/`private`/
 * `public` booleans and 0/1 values). Unclear internal semantics fall back to private.
 */
export function mapGitCodeVisibility(dto: GitCodeRepositoryDto): Visibility {
  const explicit = (dto.visibility ?? '').toLowerCase();
  if (explicit === 'public') return 'public';
  if (explicit === 'internal') return 'internal';
  if (explicit === 'private' || explicit === 'secret') return 'private';
  if (truthy(dto.internal)) return 'internal';
  if (truthy(dto.private) || dto.public === false || dto.public === 0 || dto.public === '0') {
    return 'private';
  }
  if (truthy(dto.public) || dto.private === false) return 'public';
  return 'public';
}

/** The raw envelope of a GitCode payload, attached only when `includeRaw` is on. */
export function gitcodeRaw(
  payload: RawPayload,
  options: GitCodeMappingOptions | undefined,
): RawEnvelope | undefined {
  if (options?.includeRaw !== true) return undefined;
  return {
    host: 'gitcode',
    source: 'gitcode.rest',
    payload,
    fetchedAt: options.fetchedAt ?? '',
  };
}

/** Strip a trailing `.git` from a web URL. */
export function gitcodeWebUrl(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  return value.replace(/\.git$/, '');
}

/** The canonical repository reference of a GitCode repository context. */
export function gitcodeRepoRef(context: GitCodeRepoContext): RepoRef {
  return {
    host: 'gitcode',
    id: context.id ?? null,
    uid: context.fullName,
    fullName: context.fullName,
    url: context.webUrl ?? `https://gitcode.com/${context.fullName}`,
  };
}

/** Map a GitCode milestone to the canonical value. */
export function mapGitCodeMilestone(
  dto: GitCodeMilestoneDto | null | undefined,
  fullName: string,
): MilestoneRef | null {
  if (dto === undefined || dto === null) return null;
  const number = dto.number ?? dto.id ?? '';
  const rawState = (dto.state ?? '').toLowerCase();
  return {
    id: String(number),
    uid: `${fullName}#milestones/${String(number)}`,
    title: dto.title ?? '',
    description: dto.description ?? null,
    dueOn: gitcodeDateOnly(dto.due_on ?? dto.due_date),
    state: rawState === 'closed' || rawState === 'close' ? 'closed' : 'open',
  };
}

function mapLicense(dto: GitCodeRepositoryDto): Repo['license'] {
  const license = dto.license;
  if (license === undefined || license === null) return null;
  if (typeof license === 'string') {
    if (license === '') return null;
    // GitCode returns a license display string; key/spdx are not representable.
    return { key: '', name: license, spdxId: null };
  }
  const key = license.key ?? '';
  const name = license.name ?? key;
  if (key === '' && name === '') return null;
  return { key, name, spdxId: license.spdx_id ?? license.spdxId ?? null };
}

/** Map a GitCode repository payload to the canonical `Repo`. */
export function mapRepository(
  dto: GitCodeRepositoryDto,
  context: GitCodeRepoContext,
  options?: GitCodeRepositoryMapOptions,
): Repo {
  const fullName = dto.full_name ?? dto.path_with_namespace ?? context.fullName;
  const owner = mapGitCodeOwner(dto, context.owner || fullName.split('/')[0] || '');
  const url =
    gitcodeWebUrl(dto.web_url) ??
    gitcodeWebUrl(dto.html_url) ??
    context.webUrl ??
    `https://gitcode.com/${fullName}`;
  const raw = gitcodeRaw(dto, options);
  const repo: Repo = {
    id: dto.id === undefined || dto.id === null ? '' : String(dto.id),
    uid: fullName,
    host: 'gitcode',
    name: dto.name ?? dto.path ?? context.name,
    fullName,
    owner,
    description: dto.description ?? null,
    visibility: mapGitCodeVisibility(dto),
    defaultBranch: dto.default_branch ?? null,
    isFork: truthy(dto.fork),
    isArchived: truthy(dto.archived) || dto.status === 2 || dto.status === '2',
    isDisabled: false,
    isTemplate: false,
    url,
    homepage: dto.homepage ?? null,
    cloneUrl: dto.http_url_to_repo ?? dto.clone_url ?? null,
    sshUrl: dto.ssh_url_to_repo ?? dto.ssh_url ?? null,
    language: dto.language ?? null,
    // Topics are host-only (`tags`/`project_labels` remain in raw).
    topics: [],
    stars: dto.stargazers_count ?? dto.stars_count ?? 0,
    forks: dto.forks_count ?? 0,
    watchers: dto.watchers_count ?? null,
    openIssues: dto.open_issues_count ?? 0,
    license: mapLicense(dto),
    createdAt: gitcodeTimestamp(dto.created_at) ?? '',
    updatedAt: gitcodeTimestamp(dto.updated_at) ?? '',
    pushedAt: gitcodeTimestamp(dto.pushed_at),
    defaultBranchProtected: options?.defaultBranchProtected ?? null,
  };
  if (raw !== undefined) repo.raw = raw;
  return repo;
}
