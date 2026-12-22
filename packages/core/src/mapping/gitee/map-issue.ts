/**
 * Gitee issue mapping — host-expansion spec chapter 3.2.3 / chapter 6.3.
 *
 * Gitee issue numbers are host-native alphanumeric strings (e.g. `IL430Z`) and are preserved
 * as strings without numeric coercion.
 */

import type { Actor, Issue, IssueState, RepoRef } from '../../model/index.js';
import type {
  GiteeMappingOptions,
  GiteeMilestoneDto,
  GiteeRepoContext,
  GiteeUserDto,
} from './map-repository.js';
import {
  giteeDateOnly,
  giteeRaw,
  giteeRepoRef,
  giteeTimestamp,
  mapGiteeActor,
  mapGiteeMilestone,
} from './map-repository.js';
import { type GiteeLabelDto, resolveGiteeLabels } from './map-label.js';
import { giteeRepoUrlFromItemUrl } from './map-pull-request.js';

/** A Gitee repository mini object embedded in an issue payload. */
export interface GiteeIssueRepositoryDto {
  id?: number | string | null;
  full_name?: string | null;
  html_url?: string | null;
  [key: string]: unknown;
}

/** A Gitee issue payload. */
export interface GiteeIssueDto {
  id?: number | string | null;
  number?: number | string | null;
  title?: string | null;
  body?: string | null;
  state?: string | null;
  user?: GiteeUserDto | null;
  author?: GiteeUserDto | null;
  assignee?: GiteeUserDto | GiteeUserDto[] | null;
  collaborators?: GiteeUserDto[] | null;
  labels?: Array<GiteeLabelDto | string> | null;
  milestone?: GiteeMilestoneDto | null;
  deadline?: string | null;
  finished_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  html_url?: string | null;
  comments?: number | null;
  priority?: number | null;
  security_hole?: boolean | null;
  issue_type?: unknown;
  issue_type_detail?: unknown;
  repository?: GiteeIssueRepositoryDto | null;
  [key: string]: unknown;
}

/** Map a Gitee issue state alias (`progressing` -> open, `rejected` -> closed). */
export function mapIssueState(state: string | null | undefined): IssueState {
  return state === 'closed' || state === 'rejected' ? 'closed' : 'open';
}

function mapIssueAssignees(assignee: GiteeIssueDto['assignee']): Actor[] {
  if (assignee === undefined || assignee === null) return [];
  if (Array.isArray(assignee)) return assignee.map((actor) => mapGiteeActor(actor));
  return [mapGiteeActor(assignee)];
}

/** Map a Gitee issue to the canonical `Issue`. */
export function mapIssue(
  dto: GiteeIssueDto,
  context: GiteeRepoContext,
  options?: GiteeMappingOptions,
): Issue {
  const repo: RepoRef = {
    ...giteeRepoRef(context),
    id:
      context.id ??
      (dto.repository?.id === undefined || dto.repository?.id === null
        ? null
        : String(dto.repository.id)),
    url: context.webUrl ?? giteeRepoUrlFromItemUrl(dto.html_url) ?? giteeRepoRef(context).url,
  };
  const number = dto.number === undefined || dto.number === null ? '' : dto.number;
  const comments =
    typeof dto.comments === 'number' && Number.isFinite(dto.comments) ? dto.comments : null;
  const raw = giteeRaw(dto, options);
  const issue: Issue = {
    id: dto.id === undefined || dto.id === null ? '' : String(dto.id),
    uid: `${context.fullName}#${String(number)}`,
    host: 'gitee',
    repo,
    number,
    title: dto.title ?? '',
    body: dto.body ?? null,
    state: mapIssueState(dto.state),
    author: mapGiteeActor(dto.user ?? dto.author),
    assignees: mapIssueAssignees(dto.assignee),
    labels: resolveGiteeLabels(dto.labels, context.fullName),
    milestone: mapGiteeMilestone(dto.milestone, context.fullName),
    dueOn: giteeDateOnly(dto.deadline),
    isInternal: dto.security_hole === true,
    createdAt: giteeTimestamp(dto.created_at) ?? '',
    updatedAt: giteeTimestamp(dto.updated_at) ?? '',
    closedAt: null,
    closedBy: null,
    url: dto.html_url ?? '',
    commentsCount: comments,
    locked: false,
  };
  if (raw !== undefined) issue.raw = raw;
  return issue;
}
