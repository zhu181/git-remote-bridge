/**
 * GitLab issue mapping — spec chapter 02 §5.3 (GitLab column).
 *
 * Issue and merge-request numbers are separate spaces on GitLab; `Issue.number`
 * is the issue `iid`. Labels arrive as plain strings and are resolved against
 * the cached project label index (spec §5.6).
 */

import type { Issue, Label } from '../../model/index.js';
import type {
  GitLabMappingOptions,
  GitLabProjectContext,
  GitLabUserDto,
  GitLabMilestoneDto,
} from './map-repository.js';
import {
  gitlabRaw,
  gitlabRepoRef,
  gitlabTimestamp,
  mapGitLabActor,
  mapGitLabMilestone,
} from './map-repository.js';
import { resolveGitLabLabels } from './map-label.js';

/** A GitLab issue — `GET /projects/{id}/issues/{iid}`. */
export interface GitLabIssueDto {
  id?: number;
  iid?: number;
  project_id?: number;
  title?: string;
  description?: string | null;
  state?: string;
  author?: GitLabUserDto | null;
  assignees?: GitLabUserDto[];
  labels?: string[];
  milestone?: GitLabMilestoneDto | null;
  created_at?: string | null;
  updated_at?: string | null;
  closed_at?: string | null;
  closed_by?: GitLabUserDto | null;
  web_url?: string;
  user_notes_count?: number;
  due_date?: string | null;
  confidential?: boolean | null;
  discussion_locked?: boolean | null;
  references?: { full?: string; short?: string };
  [key: string]: unknown;
}

/** Options of the issue mapping — labels come pre-resolved from the adapter. */
export interface GitLabIssueMappingOptions extends GitLabMappingOptions {
  /**
   * Canonical labels of the project keyed by exact name — spec chapter 02
   * §5.6. When absent, every label is synthesized as a partial label.
   */
  labels?: ReadonlyMap<string, Label>;
}

/**
 * Map a GitLab issue to the canonical value — spec chapter 02 §5.3.
 *
 * GitLab `opened` maps to canonical `open`; `stateReason` is left undefined
 * (GitLab has no close reason) and the raw payload keeps the original string
 * labels even when the canonical labels carry resolved objects.
 */
export function mapIssue(
  dto: GitLabIssueDto,
  project: GitLabProjectContext,
  options?: GitLabIssueMappingOptions,
): Issue {
  const state = dto.state === 'closed' ? 'closed' : 'open';
  const raw = gitlabRaw(dto, options);
  const issue: Issue = {
    id: dto.id === undefined ? '' : String(dto.id),
    uid: `${project.fullName}#${dto.iid ?? ''}`,
    host: 'gitlab',
    repo: gitlabRepoRef(project),
    number: dto.iid ?? 0,
    title: dto.title ?? '',
    body: dto.description ?? null,
    state,
    author: mapGitLabActor(dto.author),
    assignees: (dto.assignees ?? []).map((a) => mapGitLabActor(a)),
    labels: resolveGitLabLabels(dto.labels ?? [], project.fullName, options?.labels),
    milestone: mapGitLabMilestone(dto.milestone, project.fullName),
    // Amendment 41 — `due_date` and `confidential` are the canonical pair.
    dueOn: dto.due_date ?? null,
    isInternal: dto.confidential === true,
    createdAt: gitlabTimestamp(dto.created_at) ?? '',
    updatedAt: gitlabTimestamp(dto.updated_at) ?? '',
    closedAt: gitlabTimestamp(dto.closed_at),
    closedBy: mapGitLabActor(dto.closed_by),
    url: dto.web_url ?? '',
    commentsCount: dto.user_notes_count ?? null,
    locked: dto.discussion_locked === true,
  };
  if (raw !== undefined) issue.raw = raw;
  return issue;
}
