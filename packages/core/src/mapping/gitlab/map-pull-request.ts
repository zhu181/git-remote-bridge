/**
 * GitLab merge-request mapping — spec chapter 02 §5.2 (GitLab column).
 *
 * Merge-request numbers are a separate space from issue numbers; `number` is
 * the merge-request `iid`. A locked merge request (`state === 'locked'` or
 * `discussion_locked`) maps to canonical `open` with `locked: true`.
 */

import type { Label, PullRequest } from '../../model/index.js';
import type {
  GitLabMappingOptions,
  GitLabProjectContext,
  GitLabMilestoneDto,
  GitLabUserDto,
} from './map-repository.js';
import {
  gitlabRaw,
  gitlabRepoRef,
  gitlabTimestamp,
  mapGitLabActor,
  mapGitLabMilestone,
} from './map-repository.js';
import { resolveGitLabLabels } from './map-label.js';

/** A GitLab merge request — `GET /projects/{id}/merge_requests/{iid}`. */
export interface GitLabMergeRequestDto {
  id?: number;
  iid?: number;
  project_id?: number;
  title?: string;
  description?: string | null;
  state?: string;
  draft?: boolean | null;
  work_in_progress?: boolean | null;
  author?: GitLabUserDto | null;
  assignees?: GitLabUserDto[];
  reviewers?: GitLabUserDto[];
  labels?: string[];
  milestone?: GitLabMilestoneDto | null;
  source_branch?: string;
  target_branch?: string;
  sha?: string | null;
  diff_refs?: {
    base_sha?: string | null;
    head_sha?: string | null;
    start_sha?: string | null;
  } | null;
  created_at?: string | null;
  updated_at?: string | null;
  closed_at?: string | null;
  merged_at?: string | null;
  merge_user?: GitLabUserDto | null;
  merge_commit_sha?: string | null;
  web_url?: string;
  user_notes_count?: number;
  discussion_locked?: boolean | null;
  references?: { full?: string; short?: string };
  [key: string]: unknown;
}

/** Options of the merge-request mapping — labels come pre-resolved. */
export interface GitLabPullRequestMappingOptions extends GitLabMappingOptions {
  /** Canonical labels keyed by exact name — spec chapter 02 §5.6. */
  labels?: ReadonlyMap<string, Label>;
}

/** Map a GitLab merge-request state to the canonical state — spec §5.2. */
export function mapMergeRequestState(dto: GitLabMergeRequestDto): PullRequest['state'] {
  if (dto.state === 'merged') return 'merged';
  if (dto.state === 'closed') return 'closed';
  return 'open';
}

/**
 * Map a GitLab merge request to the canonical value — spec chapter 02 §5.2.
 *
 * GitLab marks drafts with `draft` and, historically, `work_in_progress`;
 * the mapping takes `draft` and falls back to `work_in_progress`.
 */
export function mapPullRequest(
  dto: GitLabMergeRequestDto,
  project: GitLabProjectContext,
  options?: GitLabPullRequestMappingOptions,
): PullRequest {
  const state = mapMergeRequestState(dto);
  const locked = dto.discussion_locked === true || dto.state === 'locked';
  const raw = gitlabRaw(dto, options);
  const pr: PullRequest = {
    id: dto.id === undefined ? '' : String(dto.id),
    uid: `${project.fullName}!${dto.iid ?? ''}`,
    host: 'gitlab',
    repo: gitlabRepoRef(project),
    number: dto.iid ?? 0,
    title: dto.title ?? '',
    body: dto.description ?? null,
    state,
    isDraft: dto.draft ?? dto.work_in_progress ?? false,
    author: mapGitLabActor(dto.author),
    assignees: (dto.assignees ?? []).map((a) => mapGitLabActor(a)),
    reviewers: (dto.reviewers ?? []).map((a) => mapGitLabActor(a)),
    labels: resolveGitLabLabels(dto.labels ?? [], project.fullName, options?.labels),
    milestone: mapGitLabMilestone(dto.milestone, project.fullName),
    sourceRef: dto.source_branch ?? '',
    sourceSha: dto.sha ?? null,
    sourceRepo: null,
    targetRef: dto.target_branch ?? '',
    targetSha: dto.diff_refs?.base_sha ?? null,
    createdAt: gitlabTimestamp(dto.created_at) ?? '',
    updatedAt: gitlabTimestamp(dto.updated_at) ?? '',
    closedAt: gitlabTimestamp(dto.closed_at),
    mergedAt: gitlabTimestamp(dto.merged_at),
    mergedBy: mapGitLabActor(dto.merge_user),
    mergeCommitSha: dto.merge_commit_sha ?? null,
    url: dto.web_url ?? '',
    commentsCount: dto.user_notes_count ?? null,
    locked,
  };
  if (raw !== undefined) pr.raw = raw;
  return pr;
}
