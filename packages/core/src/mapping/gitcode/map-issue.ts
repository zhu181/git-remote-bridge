/**
 * GitCode issue mapping — host-expansion spec chapter 3.2.4 / chapter 6.4.
 *
 * Issue numbers preserve the host-native numeric or string value. State reasons, due dates
 * and internal visibility have no canonical representation on GitCode.
 */

import { UpstreamError } from '../../errors/index.js';
import type { Actor, Issue, IssueState, RepoRef } from '../../model/index.js';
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
  mapGitCodeActor,
  mapGitCodeMilestone,
} from './map-repository.js';
import { type GitCodeLabelDto, resolveGitCodeLabels } from './map-label.js';

/** A GitCode repository mini object embedded in an issue payload. */
export interface GitCodeIssueRepositoryDto {
  id?: number | string | null;
  full_name?: string | null;
  path_with_namespace?: string | null;
  web_url?: string | null;
  html_url?: string | null;
  [key: string]: unknown;
}

/** A GitCode issue payload. */
export interface GitCodeIssueDto {
  id?: number | string | null;
  number?: number | string | null;
  title?: string | null;
  body?: string | null;
  state?: string | null;
  user?: GitCodeUserDto | null;
  author?: GitCodeUserDto | null;
  assignee?: GitCodeUserDto | GitCodeUserDto[] | null;
  assignees?: GitCodeUserDto[] | null;
  labels?: Array<GitCodeLabelDto | string> | null;
  milestone?: GitCodeMilestoneDto | null;
  due_on?: string | null;
  deadline?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  closed_at?: string | null;
  finished_at?: string | null;
  html_url?: string | null;
  web_url?: string | null;
  url?: string | null;
  comments?: number | string | null;
  comments_count?: number | string | null;
  locked?: boolean | null;
  security_hole?: boolean | null;
  priority?: number | null;
  issue_type?: unknown;
  repository?: GitCodeIssueRepositoryDto | null;
  [key: string]: unknown;
}

const OPEN_STATES = new Set(['open', 'opened', 'active', 'reopened', 'reopening', 'progressing']);
const CLOSED_STATES = new Set(['closed', 'close', 'rejected']);

/** Map a GitCode issue state alias to canonical state; unknown spellings are rejected. */
export function mapIssueState(state: string | null | undefined): IssueState {
  if (state === undefined || state === null || state === '') return 'open';
  const normalized = state.toLowerCase();
  if (OPEN_STATES.has(normalized)) return 'open';
  if (CLOSED_STATES.has(normalized)) return 'closed';
  throw new UpstreamError(`GitCode returned an unknown issue state "${state}"`, {
    host: 'gitcode',
  });
}

function mapIssueAssignees(dto: GitCodeIssueDto): Actor[] {
  const source = dto.assignees ?? dto.assignee;
  if (source === undefined || source === null) return [];
  if (Array.isArray(source)) return source.map((actor) => mapGitCodeActor(actor));
  return [mapGitCodeActor(source)];
}

function numericOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Map a GitCode issue to the canonical `Issue`. */
export function mapIssue(
  dto: GitCodeIssueDto,
  context: GitCodeRepoContext,
  options?: GitCodeMappingOptions,
): Issue {
  const repo: RepoRef = {
    ...gitcodeRepoRef(context),
    id:
      context.id ??
      (dto.repository?.id === undefined || dto.repository?.id === null
        ? null
        : String(dto.repository.id)),
  };
  const number = dto.number === undefined || dto.number === null ? '' : dto.number;
  const raw = gitcodeRaw(dto, options);
  const url =
    dto.html_url ??
    dto.web_url ??
    dto.url ??
    `https://gitcode.com/${context.fullName}/issues/${String(number)}`;
  const issue: Issue = {
    id: dto.id === undefined || dto.id === null ? String(number) : String(dto.id),
    uid: `${context.fullName}#${String(number)}`,
    host: 'gitcode',
    repo,
    number,
    title: dto.title ?? '',
    body: dto.body ?? null,
    state: mapIssueState(dto.state),
    author: mapGitCodeActor(dto.user ?? dto.author),
    assignees: mapIssueAssignees(dto),
    labels: resolveGitCodeLabels(dto.labels, context.fullName),
    milestone: mapGitCodeMilestone(dto.milestone, context.fullName),
    // GitCode has no canonical due date, internal visibility, lock or close reason.
    dueOn: null,
    isInternal: false,
    createdAt: gitcodeTimestamp(dto.created_at) ?? '',
    updatedAt: gitcodeTimestamp(dto.updated_at) ?? '',
    closedAt: null,
    closedBy: null,
    url,
    commentsCount: numericOrNull(dto.comments_count ?? dto.comments),
    locked: false,
  };
  if (raw !== undefined) issue.raw = raw;
  return issue;
}
