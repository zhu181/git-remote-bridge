/**
 * CNB repository mapping — spec chapter 03 §3.2.5 and chapter 06 §6.5.
 *
 * CNB has no repository id in list payloads: `path` is the stable address, so the canonical
 * id falls back to the full path. `Secret` repositories are not canonical `internal`
 * repositories; they degrade to `private` and the original payload stays in `raw`.
 */

import type { Actor, Label, RawEnvelope, Repo, RepoRef, Visibility } from '../../model/index.js';

/** A CNB user (`api.UserInfo` or the fuller `/users/{username}` response). */
export interface CnbUserDto {
  id?: string | number | undefined;
  username?: string | undefined;
  nickname?: string | undefined;
  name?: string | undefined;
  avatar?: string | null | undefined;
  avatar_url?: string | null | undefined;
  email?: string | null | undefined;
  type?: string | undefined;
  web_url?: string | null | undefined;
  [key: string]: unknown;
}

/** A CNB repository (`dto.Repos4User`). */
export interface CnbRepositoryDto {
  id?: string | number | undefined;
  path?: string | undefined;
  name?: string | undefined;
  description?: string | null | undefined;
  visibility_level?: string | undefined;
  visibility?: string | undefined;
  status?: number | string | undefined;
  web_url?: string | undefined;
  site?: string | null | undefined;
  homepage?: string | null | undefined;
  license?: string | { key?: string; name?: string; spdx_id?: string | null } | null | undefined;
  language?: string | null | undefined;
  topics?: string | string[] | null | undefined;
  star_count?: number | undefined;
  fork_count?: number | undefined;
  open_issue_count?: number | undefined;
  open_issues_count?: number | undefined;
  created_at?: string | undefined;
  updated_at?: string | undefined;
  default_branch?: string | null | undefined;
  default_branch_protected?: boolean | null | undefined;
  owner?: CnbUserDto | null | undefined;
  [key: string]: unknown;
}

/** The companion `/git/head` payload (`openapi.HeadRef`). */
export interface CnbHeadDto {
  name?: string | null | undefined;
  protected?: boolean | null | undefined;
  [key: string]: unknown;
}

/** A CNB label (`api.Label`). */
export interface CnbLabelDto {
  id?: string | number | undefined;
  name?: string | undefined;
  color?: string | null | undefined;
  description?: string | null | undefined;
  default?: boolean | undefined;
  [key: string]: unknown;
}

export interface CnbRepoContext {
  /** Full `owner/name` path of the repository. */
  fullName: string;
  /** Resolved owner actor (lookup or fallback from the path). */
  owner?: Actor | undefined;
  /** Companion `/git/head` values. */
  defaultBranch?: string | null | undefined;
  defaultBranchProtected?: boolean | null | undefined;
  /** Web origin used when the repository payload omits `web_url`. */
  webBase?: string | undefined;
  raw?: RawEnvelope | undefined;
}

/** Normalize a bare 6-digit hex colour; CNB writes and reads bare hex. */
export function cnbColor(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const stripped = value.trim().replace(/^#/, '');
  return stripped === '' ? null : stripped;
}

/** Map a CNB `UserInfo` (with optional `/users/{username}` lookup result). */
export function mapActor(dto: CnbUserDto | null | undefined, lookup?: CnbUserDto | null): Actor {
  const user = dto ?? {};
  const looked = lookup ?? {};
  const username = user.username ?? looked.username ?? '';
  const id = looked.id ?? user.id;
  const kindRaw = String(looked.type ?? user.type ?? '').toLowerCase();
  const kind: Actor['kind'] =
    kindRaw === 'organization' || kindRaw === 'org'
      ? 'organization'
      : kindRaw === 'group'
        ? 'group'
        : kindRaw === 'bot'
          ? 'bot'
          : kindRaw === 'service'
            ? 'service'
            : 'user';
  return {
    id: id === undefined ? username : String(id),
    uid: username,
    login: username,
    name: user.nickname ?? looked.nickname ?? user.name ?? looked.name ?? null,
    avatarUrl: user.avatar ?? looked.avatar ?? user.avatar_url ?? looked.avatar_url ?? null,
    kind,
    // Raw UserInfo never carries a URL; only a `/users/{username}` lookup can supply it.
    url: looked.web_url ?? null,
  };
}

/** Parse the CNB `topics` response field: comma-separated string or an array. */
export function cnbTopics(value: string | string[] | null | undefined): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value))
    return value.filter((topic): topic is string => typeof topic === 'string');
  return value
    .split(',')
    .map((topic) => topic.trim())
    .filter((topic) => topic !== '');
}

function cnbVisibility(value: string | null | undefined): Visibility {
  const normalized = String(value ?? '').toLowerCase();
  if (normalized === 'public') return 'public';
  if (normalized === 'private') return 'private';
  if (normalized === 'secret') return 'private';
  return 'private';
}

function mapLicense(value: CnbRepositoryDto['license']): Repo['license'] {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') return { key: value, name: value, spdxId: null };
  const key = value.key ?? value.name ?? '';
  const name = value.name ?? value.key ?? '';
  if (key === '' && name === '') return null;
  return { key, name, spdxId: null };
}

function ownerFromFullName(fullName: string): string {
  const parts = fullName.split('/');
  return parts.length > 1 ? parts.slice(0, -1).join('/') : fullName;
}

/** A repository reference without requiring a payload. */
export function cnbRepoRef(fullName: string, webUrl: string): RepoRef {
  return {
    host: 'cnb',
    id: null,
    uid: fullName,
    fullName,
    url: webUrl,
  };
}

/** Map a CNB repository — spec chapter 03 §3.2.5. */
export function mapRepository(dto: CnbRepositoryDto, ctx: CnbRepoContext): Repo {
  const fullName = dto.path ?? ctx.fullName;
  const name = dto.name ?? fullName.split('/').at(-1) ?? fullName;
  const webBase = (ctx.webBase ?? 'https://cnb.cool').replace(/\/$/, '');
  const webUrl = dto.web_url ?? `${webBase}/${fullName}`;
  const ownerLogin = dto.owner?.username ?? ownerFromFullName(fullName);
  const owner = ctx.owner ?? mapActor(dto.owner ?? { username: ownerLogin });
  const license = mapLicense(dto.license);
  const repo: Repo = {
    id: dto.id === undefined ? fullName : String(dto.id),
    uid: fullName,
    host: 'cnb',
    name,
    fullName,
    owner,
    description: dto.description ?? null,
    visibility: cnbVisibility(dto.visibility_level ?? dto.visibility),
    defaultBranch: ctx.defaultBranch ?? dto.default_branch ?? null,
    isFork: false,
    isArchived: String(dto.status) === '1',
    isDisabled: false,
    isTemplate: false,
    url: webUrl,
    homepage: dto.site ?? dto.homepage ?? null,
    cloneUrl: webUrl,
    sshUrl: null,
    language: dto.language ?? null,
    topics: cnbTopics(dto.topics),
    stars: dto.star_count ?? 0,
    forks: dto.fork_count ?? 0,
    watchers: null,
    openIssues: dto.open_issue_count ?? dto.open_issues_count ?? 0,
    license,
    createdAt: dto.created_at ?? '',
    updatedAt: dto.updated_at ?? dto.created_at ?? '',
    pushedAt: null,
    defaultBranchProtected: ctx.defaultBranchProtected ?? dto.default_branch_protected ?? null,
  };
  if (ctx.raw !== undefined) repo.raw = ctx.raw;
  return repo;
}

/** Map a CNB label — spec chapter 03 §3.2.5. */
export function mapLabel(dto: CnbLabelDto, fullName: string): Label {
  const name = (dto.name ?? '').replace(/^#/, '');
  return {
    id: dto.id === undefined ? name : String(dto.id),
    uid: `${fullName}#labels/${encodeURIComponent(name)}`,
    name,
    color: cnbColor(dto.color),
    description: dto.description ?? null,
    default: false,
  };
}
