/**
 * GitHub repository DTO → canonical `Repo` — spec chapter 02 §5.1.
 *
 * Pure function: `(host DTO) → canonical resource`. No I/O, no host constants beyond the
 * `host` id.
 */

import type { Actor, RawEnvelope, Repo, Visibility } from '../../model/index.js';
import type { GithubRepoContext } from './map-label.js';

/**
 * A GitHub user/organization as it appears in an `owner` field (`02` §4 rule 8).
 */
export interface GithubActorDto {
  login: string;
  id?: number | undefined;
  type?: string | undefined;
  avatar_url?: string | null | undefined;
  html_url?: string | null | undefined;
}

/**
 * The repository of spec chapter 02 §5.1, from `GET /repos/{owner}/{repo}`.
 *
 * Host-only fields are not declared; they survive in `raw` because the adapter attaches the
 * unmodified payload.
 */
export interface GithubRepositoryDto {
  id: number;
  name: string;
  full_name: string;
  owner: GithubActorDto;
  description?: string | null | undefined;
  visibility?: string | null | undefined;
  default_branch?: string | null | undefined;
  fork?: boolean | undefined;
  archived?: boolean | undefined;
  disabled?: boolean | undefined;
  is_template?: boolean | undefined;
  html_url: string;
  homepage?: string | null | undefined;
  clone_url?: string | null | undefined;
  ssh_url?: string | null | undefined;
  language?: string | null | undefined;
  topics?: string[] | undefined;
  stargazers_count?: number | undefined;
  forks_count?: number | undefined;
  watchers_count?: number | null | undefined;
  open_issues_count?: number | undefined;
  license?: { key: string; name: string; spdx_id?: string | null } | null | undefined;
  created_at: string;
  updated_at: string;
  pushed_at?: string | null | undefined;
  has_issues?: boolean | undefined;
  has_wiki?: boolean | undefined;
  has_discussions?: boolean | undefined;
}

/** The options of {@link mapRepository}. */
export interface GithubRepositoryMapOptions {
  /** The branch-protection result, when the caller opted in (`02` §9 assumption 5). */
  defaultBranchProtected?: boolean | null | undefined;
  /** The `raw` envelope to attach, only when `includeRaw` is on. */
  raw?: RawEnvelope | undefined;
}

/** Map a GitHub `type` to the canonical `Actor.kind` — spec chapter 02 §4 rule 8. */
export function mapActorKind(type: string | null | undefined): Actor['kind'] {
  if (type === 'Organization') return 'organization';
  if (type === 'Bot') return 'bot';
  return 'user';
}

/**
 * Map a GitHub actor — spec chapter 02 §4 rule 8.
 *
 * GitHub REST carries no display name, so `name` is always `null`.
 */
export function mapActor(dto: GithubActorDto): Actor {
  return {
    id: dto.id === undefined ? dto.login : String(dto.id),
    uid: dto.login,
    login: dto.login,
    name: null,
    avatarUrl: dto.avatar_url ?? null,
    kind: mapActorKind(dto.type),
    url: dto.html_url ?? null,
  };
}

/**
 * Map a GitHub milestone — spec chapter 02 §2.5.
 *
 * `null` stays `null`; the object maps with the ids of chapter 02 §4 rule 1.
 */
/** A GitHub milestone as it appears in issue and pull-request payloads (`02` §2.5). */
export interface GithubMilestoneDto {
  id: number;
  number?: number | undefined;
  title: string;
  description?: string | null | undefined;
  due_on?: string | null | undefined;
  state?: string | null | undefined;
}

export function mapMilestone(dto: GithubMilestoneDto | null, ctx: GithubRepoContext) {
  if (dto === null || dto === undefined) return null;
  const number = dto.number ?? 0;
  return {
    id: String(dto.id),
    uid: `${ctx.owner}/${ctx.name}#milestones/${number}`,
    title: dto.title,
    description: dto.description ?? null,
    dueOn: dto.due_on ?? null,
    state: dto.state === 'closed' ? ('closed' as const) : ('open' as const),
  };
}

/** The canonical visibilities a GitHub `visibility` field may hold. */
function asVisibility(value: string | null | undefined): Visibility {
  if (value === 'private' || value === 'internal') return value;
  return 'public';
}

/**
 * Map a GitHub repository — spec chapter 02 §5.1.
 *
 * `defaultBranchProtected` stays `null` unless the caller opts into the branch-protection
 * query (`02` §9 assumption 5).
 */
export function mapRepository(
  dto: GithubRepositoryDto,
  options?: GithubRepositoryMapOptions,
): Repo {
  const repo: Repo = {
    id: String(dto.id),
    uid: dto.full_name,
    host: 'github',
    name: dto.name,
    fullName: dto.full_name,
    owner: mapActor(dto.owner),
    description: dto.description ?? null,
    visibility: asVisibility(dto.visibility),
    defaultBranch: dto.default_branch ?? null,
    isFork: dto.fork ?? false,
    isArchived: dto.archived ?? false,
    isDisabled: dto.disabled ?? false,
    isTemplate: dto.is_template ?? false,
    url: dto.html_url,
    homepage: dto.homepage ?? null,
    cloneUrl: dto.clone_url ?? null,
    sshUrl: dto.ssh_url ?? null,
    language: dto.language ?? null,
    topics: dto.topics ?? [],
    stars: dto.stargazers_count ?? 0,
    forks: dto.forks_count ?? 0,
    watchers: dto.watchers_count ?? null,
    openIssues: dto.open_issues_count ?? 0,
    license:
      dto.license === null || dto.license === undefined
        ? null
        : { key: dto.license.key, name: dto.license.name, spdxId: dto.license.spdx_id ?? null },
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    pushedAt: dto.pushed_at ?? null,
    defaultBranchProtected: options?.defaultBranchProtected ?? null,
  };
  if (options?.raw !== undefined) repo.raw = options.raw;
  return repo;
}
