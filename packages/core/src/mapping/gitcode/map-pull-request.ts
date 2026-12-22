/**
 * GitCode pull-request mapping — host-expansion spec chapter 3.2.4 / chapter 6.4.
 *
 * Handles both the legacy/list schema (`iid`, `project_id`, `source_branch`, `target_branch`,
 * `diff_refs`) and the detail schema (`head`/`base` objects). `mergeCommitSha` is transient in
 * the merge response only and therefore always null here (re-fetch/raw behavior).
 */

import { UpstreamError } from '../../errors/index.js';
import type { Actor, Label, PullRequest, PullRequestState, RepoRef } from '../../model/index.js';
import type {
  GitCodeMappingOptions,
  GitCodeMilestoneDto,
  GitCodeRepoContext,
  GitCodeUserDto,
} from './map-repository.js';
import {
  gitcodeRaw,
  gitcodeRepoRef,
  gitcodeTimestamp,
  gitcodeWebUrl,
  mapGitCodeActor,
  mapGitCodeMilestone,
} from './map-repository.js';
import { type GitCodeLabelDto, resolveGitCodeLabels } from './map-label.js';

/** A repository mini object embedded in a PR head/base. */
export interface GitCodeRepoMiniDto {
  id?: number | string | null;
  full_name?: string | null;
  path_with_namespace?: string | null;
  path?: string | null;
  name?: string | null;
  owner?: GitCodeUserDto | null;
  web_url?: string | null;
  html_url?: string | null;
  [key: string]: unknown;
}

/** A branch reference object on a PR. */
export interface GitCodePullRequestRefDto {
  label?: string | null;
  ref?: string | null;
  sha?: string | null;
  repo?: GitCodeRepoMiniDto | null;
  [key: string]: unknown;
}

/** A GitCode pull-request payload (legacy/list or detail schema). */
export interface GitCodePullRequestDto {
  id?: number | string | null;
  number?: number | string | null;
  iid?: number | string | null;
  project_id?: number | string | null;
  title?: string | null;
  body?: string | null;
  description?: string | null;
  state?: string | null;
  draft?: boolean | null;
  is_draft?: boolean | null;
  work_in_progress?: boolean | null;
  merged?: boolean | number | string | null;
  user?: GitCodeUserDto | null;
  author?: GitCodeUserDto | null;
  assignee?: GitCodeUserDto | GitCodeUserDto[] | null;
  assignees?: GitCodeUserDto[] | null;
  reviewers?: GitCodeUserDto[] | null;
  approval_reviewers?: GitCodeUserDto[] | null;
  requested_reviewers?: GitCodeUserDto[] | null;
  labels?: Array<GitCodeLabelDto | string> | null;
  milestone?: GitCodeMilestoneDto | null;
  head?: GitCodePullRequestRefDto | string | null;
  base?: GitCodePullRequestRefDto | string | null;
  source_branch?: string | null;
  target_branch?: string | null;
  sha?: string | null;
  source_sha?: string | null;
  target_sha?: string | null;
  diff_refs?: {
    base_sha?: string | null;
    head_sha?: string | null;
    start_sha?: string | null;
  } | null;
  created_at?: string | null;
  updated_at?: string | null;
  closed_at?: string | null;
  merged_at?: string | null;
  merged_by?: GitCodeUserDto | string | null;
  merge_user?: GitCodeUserDto | null;
  html_url?: string | null;
  web_url?: string | null;
  url?: string | null;
  comments_count?: number | null;
  user_notes_count?: number | null;
  comments?: number | null;
  locked?: boolean | null;
  repository?: GitCodeRepoMiniDto | null;
  [key: string]: unknown;
}

/** Map a GitCode PR state alias; unknown spellings are rejected rather than coerced. */
export function mapPullRequestState(
  state: string | null | undefined,
  merged?: boolean | number | string | null,
): PullRequestState {
  if (merged === true || merged === 1 || merged === '1' || merged === 'true') return 'merged';
  if (state === undefined || state === null || state === '') return 'open';
  const normalized = state.toLowerCase();
  if (normalized === 'merged' || normalized === 'merge') return 'merged';
  if (normalized === 'closed' || normalized === 'close' || normalized === 'rejected') {
    return 'closed';
  }
  if (
    normalized === 'open' ||
    normalized === 'opened' ||
    normalized === 'reopening' ||
    normalized === 'active'
  ) {
    return 'open';
  }
  throw new UpstreamError(`GitCode returned an unknown pull-request state "${state}"`, {
    host: 'gitcode',
  });
}

function mapMiniRepo(dto: GitCodeRepoMiniDto): RepoRef | null {
  const fullName = dto.full_name ?? dto.path_with_namespace ?? '';
  if (fullName === '') return null;
  return {
    host: 'gitcode',
    id: dto.id === undefined || dto.id === null ? null : String(dto.id),
    uid: fullName,
    fullName,
    url: gitcodeWebUrl(dto.web_url ?? dto.html_url) ?? `https://gitcode.com/${fullName}`,
  };
}

function mapRef(ref: GitCodePullRequestRefDto | string | null | undefined): {
  ref: string;
  sha: string | null;
  repo: RepoRef | null;
} {
  if (ref === null || ref === undefined) return { ref: '', sha: null, repo: null };
  if (typeof ref === 'string') return { ref, sha: null, repo: null };
  return {
    ref: ref.ref ?? ref.label ?? '',
    sha: ref.sha ?? null,
    repo: ref.repo === undefined || ref.repo === null ? null : mapMiniRepo(ref.repo),
  };
}

function mapPrAssignees(dto: GitCodePullRequestDto): Actor[] {
  const source = dto.assignees ?? dto.assignee;
  if (source === undefined || source === null) return [];
  if (Array.isArray(source)) return source.map((actor) => mapGitCodeActor(actor));
  return [mapGitCodeActor(source)];
}

function mapPrReviewers(dto: GitCodePullRequestDto): Actor[] {
  const source = dto.reviewers ?? dto.approval_reviewers ?? dto.requested_reviewers ?? [];
  return source.map((actor) => mapGitCodeActor(actor));
}

function numericOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Map a GitCode pull request to the canonical `PullRequest`. */
export function mapPullRequest(
  dto: GitCodePullRequestDto,
  context: GitCodeRepoContext,
  options?: GitCodeMappingOptions,
): PullRequest {
  const head = mapRef(dto.head);
  const base = mapRef(dto.base);
  const number = Number(dto.number ?? dto.iid ?? dto.id ?? 0);
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new UpstreamError(`GitCode returned an invalid pull-request number`, {
      host: 'gitcode',
    });
  }
  const repo: RepoRef = {
    ...gitcodeRepoRef(context),
    id:
      context.id ??
      (dto.repository?.id === undefined || dto.repository?.id === null
        ? null
        : String(dto.repository.id)),
  };
  const mergedBy =
    typeof dto.merged_by === 'object' && dto.merged_by !== null
      ? mapGitCodeActor(dto.merged_by)
      : typeof dto.merge_user === 'object' && dto.merge_user !== null
        ? mapGitCodeActor(dto.merge_user)
        : null;
  const raw = gitcodeRaw(dto, options);
  const pull: PullRequest = {
    id: dto.id === undefined || dto.id === null ? String(number) : String(dto.id),
    uid: `${context.fullName}!${number}`,
    host: 'gitcode',
    repo,
    number,
    title: dto.title ?? '',
    body: dto.body ?? dto.description ?? null,
    state: mapPullRequestState(dto.state, dto.merged),
    isDraft: dto.draft === true || dto.is_draft === true || dto.work_in_progress === true,
    author: mapGitCodeActor(dto.user ?? dto.author),
    assignees: mapPrAssignees(dto),
    reviewers: mapPrReviewers(dto),
    labels: resolveGitCodeLabels(dto.labels, context.fullName),
    milestone: mapGitCodeMilestone(dto.milestone, context.fullName),
    sourceRef: head.ref || dto.source_branch || '',
    sourceSha: head.sha ?? dto.sha ?? dto.source_sha ?? dto.diff_refs?.head_sha ?? null,
    sourceRepo: head.repo,
    targetRef: base.ref || dto.target_branch || '',
    targetSha: base.sha ?? dto.target_sha ?? dto.diff_refs?.base_sha ?? null,
    createdAt: gitcodeTimestamp(dto.created_at) ?? '',
    updatedAt: gitcodeTimestamp(dto.updated_at) ?? '',
    closedAt: gitcodeTimestamp(dto.closed_at),
    mergedAt: gitcodeTimestamp(dto.merged_at),
    mergedBy,
    mergeCommitSha: null,
    url:
      dto.html_url ??
      dto.web_url ??
      dto.url ??
      `https://gitcode.com/${context.fullName}/pull/${number}`,
    commentsCount: numericOrNull(dto.comments_count ?? dto.user_notes_count ?? dto.comments),
    locked: dto.locked === true,
  };
  if (raw !== undefined) pull.raw = raw;
  return pull;
}

/** Re-export for consumers that build labels from a PR payload. */
export type { Label };
