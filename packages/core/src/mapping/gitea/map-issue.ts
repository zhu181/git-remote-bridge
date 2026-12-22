/**
 * Gitea/Forgejo issue mapping — host-expansion spec chapter 3.2.1 / chapter 6.1.
 *
 * Both products use one issue payload shape: `number` is the repository-local index, `state`
 * is `open` or `closed`, and `due_date` is RFC3339. The canonical issue number stays numeric —
 * Gitea and Forgejo are numeric-number hosts (`NUMERIC_ISSUE_NUMBER_HOSTS`).
 */

import type { Issue, IssueState, RepoRef } from '../../model/index.js';
import type {
  GiteaMappingOptions,
  GiteaMilestoneDto,
  GiteaRepoContext,
  GiteaUserDto,
} from './map-repository.js';
import {
  giteaDateOnly,
  giteaRaw,
  giteaRepoRef,
  giteaTimestamp,
  mapGiteaActor,
  mapGiteaMilestone,
} from './map-repository.js';
import { type GiteaLabelDto, resolveGiteaLabels } from './map-label.js';

/** A Gitea/Forgejo repository mini object embedded in an issue payload. */
export interface GiteaIssueRepositoryDto {
  id?: number | string | null;
  name?: string | null;
  full_name?: string | null;
  html_url?: string | null;
  [key: string]: unknown;
}

/** A Gitea/Forgejo issue payload. */
export interface GiteaIssueDto {
  id?: number | string | null;
  number?: number | string | null;
  title?: string | null;
  body?: string | null;
  state?: string | null;
  user?: GiteaUserDto | null;
  assignee?: GiteaUserDto | null;
  assignees?: GiteaUserDto[] | null;
  labels?: GiteaLabelDto[] | null;
  milestone?: GiteaMilestoneDto | null;
  due_date?: string | null;
  is_locked?: boolean | null;
  comments?: number | null;
  html_url?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  closed_at?: string | null;
  repository?: GiteaIssueRepositoryDto | null;
  pull_request?: unknown;
  [key: string]: unknown;
}

/** Map a Gitea/Forgejo issue state — the host reports only `open` or `closed`. */
export function mapIssueState(state: string | null | undefined): IssueState {
  return state === 'closed' ? 'closed' : 'open';
}

/** Map a Gitea/Forgejo issue to the canonical `Issue`. */
export function mapIssue(
  dto: GiteaIssueDto,
  context: GiteaRepoContext,
  options: GiteaMappingOptions,
): Issue {
  const repo: RepoRef = {
    ...giteaRepoRef(context),
    id:
      context.id ??
      (dto.repository?.id === undefined || dto.repository?.id === null
        ? null
        : String(dto.repository.id)),
    url: context.webUrl ?? dto.repository?.html_url ?? giteaRepoRef(context).url,
  };
  const number = dto.number === undefined || dto.number === null ? 0 : Number(dto.number);
  const raw = giteaRaw(dto, options);
  const issue: Issue = {
    id: dto.id === undefined || dto.id === null ? String(number) : String(dto.id),
    uid: `${context.fullName}#${String(number)}`,
    host: options.host,
    repo,
    number,
    title: dto.title ?? '',
    body: dto.body === '' ? null : (dto.body ?? null),
    state: mapIssueState(dto.state),
    author: mapGiteaActor(dto.user),
    assignees: (dto.assignees ?? (dto.assignee ? [dto.assignee] : [])).map(mapGiteaActor),
    labels: resolveGiteaLabels(dto.labels, context.fullName),
    milestone: mapGiteaMilestone(dto.milestone, context.fullName),
    dueOn: giteaDateOnly(dto.due_date),
    isInternal: false,
    createdAt: giteaTimestamp(dto.created_at) ?? '',
    updatedAt: giteaTimestamp(dto.updated_at) ?? '',
    closedAt: giteaTimestamp(dto.closed_at),
    closedBy: null,
    url: dto.html_url ?? '',
    // The payload's `comments` count is not verified against the comment list — chapter 6.1.
    commentsCount: null,
    locked: dto.is_locked === true,
  };
  if (raw !== undefined) issue.raw = raw;
  return issue;
}
