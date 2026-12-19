/**
 * Bitbucket Cloud repository and shared primitives — spec chapter 02 §5.1.
 */

import type {
  Actor,
  IsoDateTime,
  RawEnvelope,
  RawPayload,
  Repo,
  RepoRef,
  Visibility,
} from '../../model/index.js';

export interface BitbucketUserDto {
  uuid?: string;
  account_id?: string;
  nickname?: string;
  username?: string;
  display_name?: string;
  links?: {
    html?: { href?: string | null } | null;
    avatar?: { href?: string | null } | null;
  } | null;
  type?: string;
  [key: string]: unknown;
}

export interface BitbucketRepositoryDto {
  uuid?: string;
  slug?: string;
  name?: string;
  full_name?: string;
  description?: string | null;
  is_private?: boolean;
  mainbranch?: { name?: string | null; [key: string]: unknown } | null;
  parent?: unknown;
  links?: {
    html?: { href?: string | null } | null;
    clone?: Array<{ name?: string; href?: string | null; [key: string]: unknown }> | null;
  } | null;
  language?: string | null;
  created_on?: string | null;
  updated_on?: string | null;
  owner?: BitbucketUserDto | null;
  [key: string]: unknown;
}

export interface BitbucketMappingOptions {
  includeRaw?: boolean;
  fetchedAt?: IsoDateTime;
}

export interface BitbucketRepoContext {
  id: string | null;
  fullName: string;
  url: string | null;
}

export function bitbucketTimestamp(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toISOString();
}

export function bitbucketRaw<T extends object>(
  payload: T,
  options?: BitbucketMappingOptions,
): RawEnvelope | undefined {
  if (options?.includeRaw !== true) return undefined;
  return {
    host: 'bitbucket',
    source: 'bitbucket.rest',
    payload: payload as RawPayload,
    fetchedAt: options.fetchedAt ?? '',
  };
}

export function mapBitbucketActor(dto: BitbucketUserDto | null | undefined): Actor {
  if (dto === undefined || dto === null) {
    return { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null };
  }
  const id = dto.uuid ?? dto.account_id ?? '';
  const login = dto.nickname ?? dto.username ?? '';
  return {
    id,
    uid: id,
    login,
    name: dto.display_name ?? null,
    avatarUrl: dto.links?.avatar?.href ?? null,
    kind: 'user',
    url: dto.links?.html?.href ?? null,
  };
}

export function bitbucketRepoRef(
  repo: BitbucketRepoContext | BitbucketRepositoryDto | null | undefined,
): RepoRef {
  if (repo === undefined || repo === null) {
    return { host: 'bitbucket', id: null, uid: '', fullName: '', url: '' };
  }
  const dto = repo as BitbucketRepositoryDto;
  const context = repo as BitbucketRepoContext;
  if (
    typeof context.fullName === 'string' &&
    !('full_name' in repo) &&
    !('links' in repo) &&
    !('uuid' in repo)
  ) {
    return {
      host: 'bitbucket',
      id: context.id,
      uid: context.fullName,
      fullName: context.fullName,
      url: context.url ?? '',
    };
  }
  {
    const fullName = dto.full_name ?? '';
    return {
      host: 'bitbucket',
      id: dto.uuid ?? null,
      uid: fullName,
      fullName,
      url: dto.links?.html?.href ?? '',
    };
  }
}

export function bitbucketVisibility(dto: BitbucketRepositoryDto): Visibility {
  return dto.is_private === true ? 'private' : 'public';
}

export function mapRepository(
  dto: BitbucketRepositoryDto,
  options?: BitbucketMappingOptions,
): Repo {
  const fullName = dto.full_name ?? dto.slug ?? dto.name ?? '';
  const links = dto.links;
  const clones = links?.clone ?? [];
  const httpsClone = clones.find((clone) => clone.name === 'https');
  const sshClone = clones.find((clone) => clone.name === 'ssh');
  const mainBranch = dto.mainbranch?.name;
  const description = dto.description;
  const raw = bitbucketRaw(dto, options);
  const repo: Repo = {
    id: dto.uuid ?? '',
    uid: fullName,
    host: 'bitbucket',
    name: dto.name ?? dto.slug ?? fullName,
    fullName,
    owner: mapBitbucketActor(dto.owner),
    description:
      description === undefined || description === null || description === '' ? null : description,
    visibility: bitbucketVisibility(dto),
    defaultBranch:
      mainBranch === undefined || mainBranch === null || mainBranch === '' ? null : mainBranch,
    isFork: dto.parent !== undefined && dto.parent !== null,
    isArchived: false,
    isDisabled: false,
    isTemplate: false,
    url: links?.html?.href ?? '',
    homepage: null,
    cloneUrl: httpsClone?.href ?? null,
    sshUrl: sshClone?.href ?? null,
    language: dto.language ?? null,
    topics: [],
    stars: 0,
    forks: 0,
    watchers: null,
    openIssues: 0,
    license: null,
    createdAt: bitbucketTimestamp(dto.created_on) ?? '',
    updatedAt: bitbucketTimestamp(dto.updated_on) ?? '',
    pushedAt: null,
    defaultBranchProtected: null,
  };
  if (raw !== undefined) repo.raw = raw;
  return repo;
}

export function repositoryContext(dto: BitbucketRepositoryDto): BitbucketRepoContext {
  return {
    id: dto.uuid ?? null,
    fullName: dto.full_name ?? '',
    url: dto.links?.html?.href ?? null,
  };
}
