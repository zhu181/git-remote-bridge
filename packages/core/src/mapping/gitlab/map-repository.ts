/**
 * GitLab project mapping — spec chapter 02 §5.1 (GitLab column).
 *
 * `map-repository` is also the home of the small GitLab primitives every other
 * mapping file needs (the project context, the raw-envelope options, actor
 * mapping and timestamp normalization), so that the fixed file list of S7
 * stays at five mapping modules.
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

/** A GitLab user object (`author`, `assignees[]`, `reviewers[]`, …). */
export interface GitLabUserDto {
  id?: number;
  username?: string;
  name?: string;
  avatar_url?: string | null;
  web_url?: string | null;
  state?: string;
  [key: string]: unknown;
}

/** A GitLab milestone object (project- or group-scoped). */
export interface GitLabMilestoneDto {
  id?: number;
  iid?: number;
  title?: string;
  description?: string | null;
  due_date?: string | null;
  state?: string;
  [key: string]: unknown;
}

/** A GitLab project (repository) — `GET /projects/{id}`. */
export interface GitLabRepositoryDto {
  id?: number;
  path?: string;
  name?: string;
  path_with_namespace?: string;
  description?: string | null;
  visibility?: string;
  default_branch?: string | null;
  forked_from_project?: unknown;
  archived?: boolean;
  web_url?: string;
  http_url_to_repo?: string | null;
  ssh_url_to_repo?: string | null;
  language?: string | null;
  topics?: string[];
  tag_list?: string[];
  star_count?: number;
  forks_count?: number;
  open_issues_count?: number;
  license?: { key?: string | null; name?: string | null; spdx_id?: string | null } | null;
  created_at?: string | null;
  last_activity_at?: string | null;
  default_branch_protected?: boolean | null;
  issues_enabled?: boolean;
  merge_requests_enabled?: boolean;
  wiki_enabled?: boolean;
  namespace?: {
    id?: number;
    path?: string;
    full_path?: string;
    kind?: string;
    name?: string;
    web_url?: string | null;
  } | null;
  owner?: GitLabUserDto | null;
  [key: string]: unknown;
}

/**
 * What every canonical GitLab resource needs to know about its project —
 * spec chapter 02 §3.1 (the `group/project` uid prefix) and §5.3/§5.4 (the
 * `project_id` + project lookup).
 */
export interface GitLabProjectContext {
  /** Numeric project id as a decimal string, or `null` when unknown. */
  id: string | null;
  /** `namespace/project` — the uid of the project. */
  fullName: string;
  /** Web URL of the project, or `null` when unknown. */
  webUrl: string | null;
}

/** Options shared by every GitLab mapping function. */
export interface GitLabMappingOptions {
  /** Attach the untouched host payload to the canonical value (spec §6, R8). */
  includeRaw?: boolean;
  /** When the payload was received — stamps `raw.fetchedAt`. */
  fetchedAt?: IsoDateTime;
}

/**
 * Normalize a host timestamp to ISO UTC — spec chapter 02 §4 (rule 7).
 *
 * GitLab already sends ISO UTC strings; the normalization keeps them stable and
 * turns a null/absent value into `null`. A value that cannot be parsed is
 * carried through unchanged rather than silently dropped.
 */
export function gitlabTimestamp(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

/**
 * Map a GitLab visibility string to the canonical value — spec chapter 02 §5.1.
 */
export function gitlabVisibility(value: string | null | undefined): Visibility {
  if (value === 'public') return 'public';
  if (value === 'private') return 'private';
  return 'internal';
}

/**
 * Map a GitLab user to the canonical actor — spec chapter 02 §4 (rule 8).
 *
 * GitLab sends the bot marker in `state`; a deleted author arrives as `null`
 * and is mapped to an empty actor rather than invented values.
 */
export function mapGitLabActor(dto: GitLabUserDto | null | undefined): Actor {
  if (dto === undefined || dto === null) {
    return { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null };
  }
  return {
    id: dto.id === undefined ? '' : String(dto.id),
    uid: dto.username ?? '',
    login: dto.username ?? '',
    name: dto.name ?? null,
    avatarUrl: dto.avatar_url ?? null,
    kind: dto.state === 'bot' ? 'bot' : 'user',
    url: dto.web_url ?? null,
  };
}

/**
 * Map a GitLab namespace (or owner) to the canonical owner actor —
 * spec chapter 02 §5.1: `owner ← namespace` (`path`, `full_path`, `kind`).
 */
export function mapGitLabOwner(dto: GitLabRepositoryDto, fallback?: GitLabUserDto | null): Actor {
  const namespace = dto.namespace;
  if (namespace === undefined || namespace === null) {
    // Spec chapter 02 §5.1: the owner falls back to the project's `owner` user.
    return mapGitLabActor(fallback ?? dto.owner ?? undefined);
  }
  const kind =
    namespace.kind === 'group' ? 'group' : namespace.kind === 'user' ? 'user' : 'service';
  return {
    id: namespace.id === undefined ? '' : String(namespace.id),
    uid: namespace.full_path ?? namespace.path ?? '',
    login: namespace.path ?? namespace.full_path ?? '',
    name: namespace.name ?? null,
    avatarUrl: null,
    kind,
    url: namespace.web_url ?? null,
  };
}

/**
 * Map a GitLab milestone to the canonical value — spec chapter 02 §5.2
 * (MilestoneRef GitLab column) and §3.1 (uid `group/project#milestones/<iid>`).
 */
export function mapGitLabMilestone(
  dto: GitLabMilestoneDto | null | undefined,
  projectFullName: string,
): MilestoneRef | null {
  if (dto === undefined || dto === null) return null;
  return {
    id: dto.id === undefined ? '' : String(dto.id),
    uid: `${projectFullName}#milestones/${dto.iid ?? dto.id ?? ''}`,
    title: dto.title ?? '',
    description: dto.description ?? null,
    dueOn: dto.due_date ?? null,
    state: dto.state === 'closed' ? 'closed' : 'open',
  };
}

/** The raw envelope of a GitLab response — spec chapter 02 §6 (rule 8). */
export function gitlabRaw(
  payload: RawPayload,
  options: GitLabMappingOptions | undefined,
): RawEnvelope | undefined {
  if (options?.includeRaw !== true) return undefined;
  return {
    host: 'gitlab',
    source: 'gitlab.rest',
    payload,
    fetchedAt: options.fetchedAt ?? '',
  };
}

/** The canonical repository reference of a project — spec chapter 02 §3.1. */
export function gitlabRepoRef(project: GitLabProjectContext): RepoRef {
  return {
    host: 'gitlab',
    id: project.id,
    uid: project.fullName,
    fullName: project.fullName,
    url: project.webUrl ?? '',
  };
}

/**
 * Map a GitLab project to the canonical repository — spec chapter 02 §5.1.
 *
 * GitLab sends `topics` as an array in recent versions and `tag_list` in older
 * ones; the mapping takes `topics` and falls back to `tag_list`.
 */
export function mapRepository(dto: GitLabRepositoryDto, options?: GitLabMappingOptions): Repo {
  const fullName = dto.path_with_namespace ?? dto.path ?? '';
  const visibility = gitlabVisibility(dto.visibility);
  const isFork = dto.forked_from_project !== undefined && dto.forked_from_project !== null;
  const lastActivity = gitlabTimestamp(dto.last_activity_at);
  const license = dto.license;
  const raw = gitlabRaw(dto, options);
  const repo: Repo = {
    id: dto.id === undefined ? '' : String(dto.id),
    uid: fullName,
    host: 'gitlab',
    name: dto.path ?? '',
    fullName,
    owner: mapGitLabOwner(dto),
    description: dto.description ?? null,
    visibility,
    defaultBranch: dto.default_branch ?? null,
    isFork,
    isArchived: dto.archived === true,
    isDisabled: false,
    isTemplate: false,
    url: dto.web_url ?? '',
    homepage: dto.web_url ?? '',
    cloneUrl: dto.http_url_to_repo ?? '',
    sshUrl: dto.ssh_url_to_repo ?? '',
    language: dto.language ?? null,
    topics: dto.topics ?? dto.tag_list ?? [],
    stars: dto.star_count ?? 0,
    forks: dto.forks_count ?? 0,
    watchers: null,
    openIssues: dto.open_issues_count ?? 0,
    license:
      license === undefined || license === null
        ? null
        : { key: license.key ?? '', name: license.name ?? '', spdxId: license.spdx_id ?? null },
    createdAt: gitlabTimestamp(dto.created_at) ?? '',
    updatedAt: lastActivity ?? '',
    pushedAt: lastActivity,
    defaultBranchProtected: dto.default_branch_protected ?? null,
  };
  if (raw !== undefined) repo.raw = raw;
  return repo;
}
