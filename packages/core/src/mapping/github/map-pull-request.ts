/**
 * GitHub pull-request DTO → canonical `PullRequest` — spec chapter 02 §5.2.
 *
 * Pure function: `(host DTO) → canonical resource`. No I/O, no host constants beyond the
 * `host` id.
 */

import type { Actor, Label, PullRequest, PullRequestState, RepoRef } from '../../model/index.js';
import {
  type GithubActorDto,
  type GithubMilestoneDto,
  type GithubRepositoryDto,
  mapActor,
  mapMilestone,
} from './map-repository.js';
import { type GithubLabelDto, type GithubRepoContext, mapLabel } from './map-label.js';

/**
 * A repository embedded in a pull-request payload (`head.repo`, `base.repo`) — the subset the
 * canonical `RepoRef` needs (`02` §5.2).
 */
export interface GithubRepoMiniDto {
  id: number;
  full_name: string;
  html_url: string;
}

/**
 * A GitHub pull request from `GET /repos/{owner}/{repo}/pulls/{number}` (`02` §5.2).
 */
export interface GithubPullRequestDto {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  merged?: boolean | undefined;
  merged_at?: string | null | undefined;
  draft?: boolean | undefined;
  user: GithubActorDto;
  assignee?: GithubActorDto | null | undefined;
  assignees?: GithubActorDto[] | null | undefined;
  requested_reviewers?: GithubActorDto[] | null | undefined;
  labels?: GithubLabelDto[] | null | undefined;
  milestone?: GithubMilestoneDto | null | undefined;
  head: { ref: string; sha?: string | null | undefined; repo: GithubRepoMiniDto | null };
  base: { ref: string; sha?: string | null | undefined; repo: GithubRepoMiniDto };
  created_at: string;
  updated_at: string;
  closed_at?: string | null | undefined;
  merged_by?: GithubActorDto | null | undefined;
  merge_commit_sha?: string | null | undefined;
  html_url: string;
  comments?: number | undefined;
  locked?: boolean | undefined;
}

/** Map an embedded repository object to the canonical `RepoRef` — spec chapter 02 §5.2. */
export function mapRepoMini(dto: GithubRepoMiniDto): RepoRef {
  return {
    host: 'github',
    id: String(dto.id),
    uid: dto.full_name,
    fullName: dto.full_name,
    url: dto.html_url,
  };
}

/**
 * Normalize the pull-request state — spec chapter 02 §4 rule 3.
 *
 * `merged` wins over `closed`; a state the host does not report as `open` is `closed` — the
 * canonical state is never silently `open`.
 */
export function mapPullRequestState(
  state: string | null | undefined,
  merged?: boolean,
  mergedAt?: string | null,
): PullRequestState {
  if (merged === true || (mergedAt !== null && mergedAt !== undefined)) return 'merged';
  if (state === 'open') return 'open';
  return 'closed';
}

/** The canonical actors of an `assignees[]`/`assignee` pair — spec chapter 02 §4 rule 6. */
export function mapAssignees(
  assignees: readonly GithubActorDto[] | null | undefined,
  assignee: GithubActorDto | null | undefined,
): Actor[] {
  if (assignees !== null && assignees !== undefined) return assignees.map(mapActor);
  if (assignee !== null && assignee !== undefined) return [mapActor(assignee)];
  return [];
}

/** Map the label array of a pull request — spec chapter 02 §5.2. */
export function mapPullRequestLabels(
  labels: readonly GithubLabelDto[] | null | undefined,
  ctx: GithubRepoContext,
): Label[] {
  if (labels === null || labels === undefined) return [];
  return labels.map((label) => mapLabel(label, ctx));
}

/**
 * Map a GitHub pull request — spec chapter 02 §5.2.
 *
 * The `repo` ref comes from `base.repo`; `ctx` supplies the label/milestone uid namespace and
 * the optional `raw` envelope.
 */
export function mapPullRequest(dto: GithubPullRequestDto, ctx: GithubRepoContext): PullRequest {
  const repo = mapRepoMini(dto.base.repo);
  const [owner, name] = [ctx.owner, ctx.name];
  const pullRequest: PullRequest = {
    id: String(dto.id),
    uid: `${repo.fullName}#${dto.number}`,
    host: 'github',
    repo,
    number: dto.number,
    title: dto.title,
    body: dto.body,
    state: mapPullRequestState(dto.state, dto.merged, dto.merged_at),
    isDraft: dto.draft ?? false,
    author: mapActor(dto.user),
    assignees: mapAssignees(dto.assignees, dto.assignee),
    reviewers: (dto.requested_reviewers ?? []).map(mapActor),
    labels: mapPullRequestLabels(dto.labels, { owner, name }),
    milestone: mapMilestone(dto.milestone ?? null, { owner, name }),
    sourceRef: dto.head.ref,
    sourceSha: dto.head.sha ?? null,
    sourceRepo: dto.head.repo === null ? null : mapRepoMini(dto.head.repo),
    targetRef: dto.base.ref,
    targetSha: dto.base.sha ?? null,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    closedAt: dto.closed_at ?? null,
    mergedAt: dto.merged_at ?? null,
    mergedBy:
      dto.merged_by === null || dto.merged_by === undefined ? null : mapActor(dto.merged_by),
    mergeCommitSha: dto.merge_commit_sha ?? null,
    url: dto.html_url,
    commentsCount: dto.comments ?? null,
    locked: dto.locked ?? false,
  };
  if (ctx.raw !== undefined) pullRequest.raw = ctx.raw;
  return pullRequest;
}

/** Keep the repository DTO import referenced for consumers that re-use the shape. */
export type { GithubRepositoryDto };
