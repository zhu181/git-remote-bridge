/**
 * Gitea/Forgejo repository mapping — host-expansion spec chapter 3.2.1 / chapter 6.1.
 *
 * The two products share the Gitea v1 API shape, so this module owns the primitives every
 * other Gitea mapping module reuses (DTO shapes, timestamp/date normalization, raw envelopes,
 * actor and milestone mapping) parameterized by the canonical host id. The host is always an
 * explicit input: the adapter never auto-detects the product.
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

/** The two host ids this mapping serves — both are separate `HostId`s. */
export type GiteaHost = 'gitea' | 'forgejo';

/**
 * The web base URL of each product, used only when a payload carries no `html_url`.
 *
 * These are the documented defaults of chapter 3.2.1; a self-hosted deployment always answers
 * its own `html_url`, so the fallback never overrides a host URL.
 */
export const GITEA_WEB_BASE_URLS: Readonly<Record<GiteaHost, string>> = {
  gitea: 'https://gitea.com',
  forgejo: 'https://codeberg.org',
};

/** A Gitea/Forgejo `User` object. */
export interface GiteaUserDto {
  id?: number | string | null;
  login?: string | null;
  login_name?: string | null;
  username?: string | null;
  full_name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
  html_url?: string | null;
  [key: string]: unknown;
}

/** A Gitea/Forgejo milestone object — it has an `id` but no per-repository `number`. */
export interface GiteaMilestoneDto {
  id?: number | string | null;
  title?: string | null;
  description?: string | null;
  due_on?: string | null;
  state?: string | null;
  closed_at?: string | null;
  [key: string]: unknown;
}

/** A Gitea/Forgejo repository payload (`GET /repos/{owner}/{repo}`). */
export interface GiteaRepositoryDto {
  id?: number | string | null;
  name?: string | null;
  full_name?: string | null;
  description?: string | null;
  empty?: boolean | null;
  private?: boolean | null;
  internal?: boolean | null;
  fork?: boolean | null;
  template?: boolean | null;
  mirror?: boolean | null;
  archived?: boolean | null;
  html_url?: string | null;
  ssh_url?: string | null;
  clone_url?: string | null;
  website?: string | null;
  language?: string | null;
  default_branch?: string | null;
  topics?: string[] | null;
  stars_count?: number | null;
  forks_count?: number | null;
  watchers_count?: number | null;
  open_issues_count?: number | null;
  open_pr_counter?: number | null;
  has_issues?: boolean | null;
  has_pull_requests?: boolean | null;
  has_wiki?: boolean | null;
  created_at?: string | null;
  updated_at?: string | null;
  owner?: GiteaUserDto | null;
  [key: string]: unknown;
}

/** The repository context every Gitea/Forgejo resource mapping needs. */
export interface GiteaRepoContext {
  host: GiteaHost;
  owner: string;
  name: string;
  fullName: string;
  id?: string | null;
  webUrl?: string | null;
}

/** Options shared by every Gitea/Forgejo mapping function. */
export interface GiteaMappingOptions {
  host: GiteaHost;
  includeRaw?: boolean;
  fetchedAt?: IsoDateTime;
}

/** Options of {@link mapRepository}. */
export interface GiteaRepositoryMapOptions extends GiteaMappingOptions {
  defaultBranchProtected?: boolean | null;
}

/**
 * Normalize a Gitea/Forgejo timestamp to ISO UTC.
 *
 * Null/empty returns null; an unparseable value is preserved verbatim rather than dropped.
 */
export function giteaTimestamp(value: string | null | undefined): IsoDateTime | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

/**
 * Truncate a Gitea/Forgejo date or timestamp to its UTC calendar date (`YYYY-MM-DD`).
 *
 * Gitea answers `due_date` as RFC3339; the canonical model carries the calendar date only.
 */
export function giteaDateOnly(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    return match === null ? value : (match[1] ?? null);
  }
  return parsed.toISOString().slice(0, 10);
}

/**
 * Map a Gitea/Forgejo user object to the canonical actor.
 *
 * The host `User` payload carries no account-type discriminator, so `kind` is `user`; the
 * adapter never invents an organization kind the payload does not state.
 */
export function mapGiteaActor(dto: GiteaUserDto | null | undefined): Actor {
  if (dto === undefined || dto === null) {
    return { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null };
  }
  const login = dto.login ?? dto.username ?? dto.login_name ?? '';
  return {
    id: dto.id === undefined || dto.id === null ? '' : String(dto.id),
    uid: login,
    login,
    name: dto.full_name ?? null,
    avatarUrl: dto.avatar_url ?? null,
    kind: 'user',
    url: dto.html_url ?? null,
  };
}

/** Map the repository owner from the repository payload. */
export function mapGiteaOwner(dto: GiteaRepositoryDto): Actor {
  return mapGiteaActor(dto.owner);
}

/**
 * Map Gitea/Forgejo visibility booleans: `internal` wins over `private`.
 *
 * The read path is representable; the write path degrades `internal` to `private`
 * (`repos.internalVisibility` is P·d in chapter 4.2).
 */
export function mapGiteaVisibility(dto: GiteaRepositoryDto): Visibility {
  if (dto.internal === true) return 'internal';
  if (dto.private === true) return 'private';
  return 'public';
}

/** The raw envelope of a Gitea/Forgejo payload, attached only when `includeRaw` is on. */
export function giteaRaw(
  payload: RawPayload,
  options: GiteaMappingOptions | undefined,
): RawEnvelope | undefined {
  if (options?.includeRaw !== true) return undefined;
  return {
    host: options.host,
    source: options.host === 'gitea' ? 'gitea.rest' : 'forgejo.rest',
    payload,
    fetchedAt: options.fetchedAt ?? '',
  };
}

/** The canonical repository reference of a Gitea/Forgejo repository context. */
export function giteaRepoRef(context: GiteaRepoContext): RepoRef {
  return {
    host: context.host,
    id: context.id ?? null,
    uid: context.fullName,
    fullName: context.fullName,
    url: context.webUrl ?? `${GITEA_WEB_BASE_URLS[context.host]}/${context.fullName}`,
  };
}

/** Strip a trailing `.git` from a web URL. */
export function giteaWebUrl(htmlUrl: string | null | undefined): string | null {
  if (htmlUrl === undefined || htmlUrl === null || htmlUrl === '') return null;
  return htmlUrl.replace(/\.git$/, '');
}

/** Map a Gitea/Forgejo milestone to the canonical value object. */
export function mapGiteaMilestone(
  dto: GiteaMilestoneDto | null | undefined,
  fullName: string,
): MilestoneRef | null {
  if (dto === undefined || dto === null) return null;
  const id = dto.id === undefined || dto.id === null ? '' : String(dto.id);
  return {
    id,
    uid: `${fullName}#milestones/${id}`,
    title: dto.title ?? '',
    description: dto.description === '' ? null : (dto.description ?? null),
    dueOn: giteaDateOnly(dto.due_on),
    state: dto.state === 'closed' ? 'closed' : 'open',
  };
}

/** Map a Gitea/Forgejo repository payload to the canonical `Repo`. */
export function mapRepository(dto: GiteaRepositoryDto, options: GiteaRepositoryMapOptions): Repo {
  const host = options.host;
  const fullName = dto.full_name ?? '';
  const htmlUrl = dto.html_url ?? null;
  const url = giteaWebUrl(htmlUrl) ?? `${GITEA_WEB_BASE_URLS[host]}/${fullName}`;
  const description = dto.description === '' ? null : (dto.description ?? null);
  const raw = giteaRaw(dto, options);
  const repo: Repo = {
    id: dto.id === undefined || dto.id === null ? '' : String(dto.id),
    uid: fullName,
    host,
    name: dto.name ?? '',
    fullName,
    owner: mapGiteaOwner(dto),
    description,
    visibility: mapGiteaVisibility(dto),
    defaultBranch: dto.default_branch ?? null,
    isFork: dto.fork === true,
    isArchived: dto.archived === true,
    isDisabled: false,
    isTemplate: dto.template === true,
    url,
    homepage: dto.website === '' ? null : (dto.website ?? null),
    cloneUrl: dto.clone_url ?? null,
    sshUrl: dto.ssh_url ?? null,
    language: dto.language === '' ? null : (dto.language ?? null),
    topics: Array.isArray(dto.topics) ? [...dto.topics] : [],
    stars: dto.stars_count ?? 0,
    forks: dto.forks_count ?? 0,
    watchers: dto.watchers_count ?? null,
    openIssues: dto.open_issues_count ?? 0,
    // Neither product exposes a structured license on the repository payload — chapter 6.1.
    license: null,
    createdAt: giteaTimestamp(dto.created_at) ?? '',
    updatedAt: giteaTimestamp(dto.updated_at) ?? '',
    // The repository payload has no `pushed_at`; `updated_at` is never substituted for it.
    pushedAt: null,
    defaultBranchProtected: options.defaultBranchProtected ?? null,
  };
  if (raw !== undefined) repo.raw = raw;
  return repo;
}
