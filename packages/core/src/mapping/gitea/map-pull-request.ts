/**
 * Gitea/Forgejo pull-request mapping — host-expansion spec chapter 3.2.1 / chapter 6.1.
 *
 * The host answers one shape for both products. `number` is the repository-local issue
 * counter; `id` is the host-global id. A merged pull request is reported as `state: closed`
 * with `merged: true`, so the canonical state is derived from the merge flags.
 */

import type { Actor, IsoDateTime, PullRequest, RepoRef } from '../../model/index.js';
import type {
  GiteaHost,
  GiteaMappingOptions,
  GiteaMilestoneDto,
  GiteaRepoContext,
  GiteaRepositoryDto,
  GiteaUserDto,
} from './map-repository.js';
import {
  giteaRaw,
  giteaRepoRef,
  giteaTimestamp,
  giteaWebUrl,
  mapGiteaActor,
  mapGiteaMilestone,
} from './map-repository.js';
import { type GiteaLabelDto, resolveGiteaLabels } from './map-label.js';

/** A Gitea/Forgejo branch reference (`head` / `base` of a pull request). */
export interface GiteaBranchDto {
  label?: string | null;
  ref?: string | null;
  sha?: string | null;
  repo_id?: number | string | null;
  repo?: GiteaRepositoryDto | null;
  [key: string]: unknown;
}

/** A Gitea/Forgejo pull request payload. */
export interface GiteaPullRequestDto {
  id?: number | string | null;
  number?: number | string | null;
  title?: string | null;
  body?: string | null;
  state?: string | null;
  draft?: boolean | null;
  user?: GiteaUserDto | null;
  assignee?: GiteaUserDto | null;
  assignees?: GiteaUserDto[] | null;
  requested_reviewers?: GiteaUserDto[] | null;
  labels?: GiteaLabelDto[] | null;
  milestone?: GiteaMilestoneDto | null;
  head?: GiteaBranchDto | null;
  base?: GiteaBranchDto | null;
  html_url?: string | null;
  diff_url?: string | null;
  patch_url?: string | null;
  merged?: boolean | null;
  merged_at?: string | null;
  merged_by?: GiteaUserDto | null;
  merge_commit_sha?: string | null;
  is_locked?: boolean | null;
  comments?: number | null;
  due_date?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  closed_at?: string | null;
  [key: string]: unknown;
}

/** The extra context a pull-request mapping needs. */
export interface GiteaPullRequestContext extends GiteaRepoContext {
  /** The mapping options (host, raw envelope switch). */
  options: GiteaMappingOptions;
}

/** The draft-title prefixes the host recognises (chapter 6.1 `pullRequests.draft`). */
const DRAFT_PREFIXES = ['wip:', '[wip]'] as const;

/**
 * Whether a title carries a documented draft prefix — the read fallback when the payload
 * omits `draft`. The comparison is case-insensitive.
 */
export function hasDraftPrefix(title: string | null | undefined): boolean {
  if (title === undefined || title === null) return false;
  const trimmed = title.trimStart().toLowerCase();
  return DRAFT_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/** Strip a leading documented draft prefix, leaving any other title untouched. */
export function stripDraftPrefix(title: string): string {
  const leading = title.length - title.trimStart().length;
  const trimmed = title.trimStart();
  const lower = trimmed.toLowerCase();
  for (const prefix of DRAFT_PREFIXES) {
    if (lower.startsWith(prefix)) return trimmed.slice(prefix.length).trimStart();
  }
  return leading === 0 ? title : trimmed;
}

/**
 * Emulate a draft write by prefixing the product's documented marker.
 *
 * Gitea documents `WIP:` and Forgejo `[WIP]`; the prefix is an explicit input so the
 * adapter's quirks table stays the only place the two products differ.
 */
export function withDraftPrefix(title: string, prefix: string = 'WIP:'): string {
  return hasDraftPrefix(title) ? title : `${prefix} ${title}`;
}

/** The canonical state of a pull request — merged wins over the host's `closed`. */
export function mapPullRequestState(dto: GiteaPullRequestDto): PullRequest['state'] {
  const merged =
    dto.merged === true ||
    (dto.merged_at !== undefined && dto.merged_at !== null) ||
    (dto.merged_by !== undefined && dto.merged_by !== null) ||
    (dto.merge_commit_sha !== undefined && dto.merge_commit_sha !== null);
  if (merged) return 'merged';
  if (dto.state === 'closed') return 'closed';
  return 'open';
}

/** The canonical repository reference of a branch payload (`head.repo` / `base.repo`). */
export function mapGiteaRepoMini(
  dto: GiteaRepositoryDto | null | undefined,
  host: GiteaHost,
  fallback?: GiteaRepoContext,
): RepoRef | null {
  if (dto === undefined || dto === null) return null;
  const fullName = dto.full_name ?? '';
  if (fullName === '') {
    return fallback === undefined ? null : giteaRepoRef(fallback);
  }
  return {
    host,
    id: dto.id === undefined || dto.id === null ? null : String(dto.id),
    uid: fullName,
    fullName,
    url: giteaWebUrl(dto.html_url) ?? giteaRepoRef({ host, owner: '', name: '', fullName }).url,
  };
}

/** A branch reference as canonical `{ref, sha, repo}`. */
function mapBranchRef(
  dto: GiteaBranchDto | null | undefined,
  host: GiteaHost,
  fallback?: GiteaRepoContext,
): { ref: string; sha: string | null; repo: RepoRef | null } {
  if (dto === undefined || dto === null) return { ref: '', sha: null, repo: null };
  return {
    ref: dto.ref ?? dto.label ?? '',
    sha: dto.sha ?? null,
    repo: mapGiteaRepoMini(dto.repo, host, fallback),
  };
}

/** Map a Gitea/Forgejo pull request to the canonical `PullRequest`. */
export function mapPullRequest(
  dto: GiteaPullRequestDto,
  context: GiteaPullRequestContext,
): PullRequest {
  const options = context.options;
  const number = typeof dto.number === 'number' ? dto.number : Number(dto.number ?? 0);
  const source = mapBranchRef(dto.head, options.host, context);
  const target = mapBranchRef(dto.base, options.host, context);
  const mergedAt: IsoDateTime | null = giteaTimestamp(dto.merged_at);
  const mergedBy: Actor | null =
    dto.merged_by === undefined || dto.merged_by === null ? null : mapGiteaActor(dto.merged_by);
  const raw = giteaRaw(dto, options);
  const pull: PullRequest = {
    id: dto.id === undefined || dto.id === null ? String(number) : String(dto.id),
    uid: `${context.fullName}#${number}`,
    host: options.host,
    repo: giteaRepoRef(context),
    number,
    title: dto.title ?? '',
    body: dto.body === '' ? null : (dto.body ?? null),
    state: mapPullRequestState(dto),
    isDraft:
      dto.draft === true ||
      (dto.draft === undefined || dto.draft === null ? hasDraftPrefix(dto.title) : false),
    author: mapGiteaActor(dto.user),
    assignees: (dto.assignees ?? []).map(mapGiteaActor),
    reviewers: (dto.requested_reviewers ?? []).map(mapGiteaActor),
    labels: resolveGiteaLabels(dto.labels, context.fullName),
    milestone: mapGiteaMilestone(dto.milestone, context.fullName),
    sourceRef: source.ref,
    sourceSha: source.sha,
    sourceRepo: source.repo,
    targetRef: target.ref,
    targetSha: target.sha,
    createdAt: giteaTimestamp(dto.created_at) ?? '',
    updatedAt: giteaTimestamp(dto.updated_at) ?? '',
    closedAt: giteaTimestamp(dto.closed_at),
    mergedAt,
    mergedBy,
    mergeCommitSha: dto.merge_commit_sha ?? null,
    url: dto.html_url ?? '',
    // The payload's `comments` count is not verified against the comment list — chapter 6.1.
    commentsCount: null,
    locked: dto.is_locked === true,
  };
  if (raw !== undefined) pull.raw = raw;
  return pull;
}
