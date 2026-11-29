/**
 * GitHub issue DTO → canonical `Issue` — spec chapter 02 §5.3.
 *
 * Pure function: `(host DTO) → canonical resource`. No I/O, no host constants beyond the
 * `host` id.
 */

import type { Actor, Issue, IssueState, Label, StateReason } from '../../model/index.js';
import {
  type GithubActorDto,
  type GithubMilestoneDto,
  mapActor,
  mapMilestone,
} from './map-repository.js';
import { type GithubLabelDto, type GithubRepoContext, mapLabel } from './map-label.js';

/**
 * A GitHub issue from `GET /repos/{owner}/{repo}/issues/{number}` (`02` §5.3).
 *
 * A payload that carries a `pull_request` object is really a pull request; the adapter must
 * reject it rather than map it (`02` §5.3, host-only fields note).
 */
export interface GithubIssueDto {
  id: number;
  number: number;
  title: string;
  body: string | null;
  state: string;
  state_reason?: string | null | undefined;
  user: GithubActorDto;
  assignee?: GithubActorDto | null | undefined;
  assignees?: GithubActorDto[] | null | undefined;
  labels?: Array<GithubLabelDto | string> | null | undefined;
  milestone?: GithubMilestoneDto | null | undefined;
  created_at: string;
  updated_at: string;
  closed_at?: string | null | undefined;
  html_url: string;
  comments?: number | undefined;
  locked?: boolean | undefined;
  repository_url?: string | undefined;
  pull_request?: unknown;
}

/** True when the payload is really a pull request (`02` §5.3). */
export function isPullRequestPayload(dto: GithubIssueDto): boolean {
  return dto.pull_request !== null && dto.pull_request !== undefined;
}

/**
 * Normalize the issue state — spec chapter 02 §4 rule 3.
 *
 * An unknown state is never silently `open`.
 */
export function mapIssueState(state: string | null | undefined): IssueState {
  return state === 'open' ? 'open' : 'closed';
}

/**
 * Map `state_reason` — spec chapter 02 §5.3.
 *
 * `null` maps to `undefined`; an unknown value has no fallback and maps to `undefined` too.
 */
export function mapStateReason(reason: string | null | undefined): StateReason | undefined {
  if (reason === 'completed' || reason === 'not_planned' || reason === 'reopened') return reason;
  return undefined;
}

/** Map the label array of an issue — spec chapter 02 §5.3. */
export function mapIssueLabels(
  labels: readonly (GithubLabelDto | string)[] | null | undefined,
  ctx: GithubRepoContext,
): Label[] {
  if (labels === null || labels === undefined) return [];
  const mapped: Label[] = [];
  for (const entry of labels) {
    if (typeof entry === 'string') {
      // A bare string has no host object behind it; the partial label carries the name only.
      mapped.push(mapLabel({ name: entry }, ctx));
      continue;
    }
    // Entries typed as pull-request labels are dropped (`02` §5.3).
    if (entry.type === 'pull_request') continue;
    mapped.push(mapLabel(entry, ctx));
  }
  return mapped;
}

/** Map the assignees of an issue — spec chapter 02 §4 rule 6. */
export function mapIssueAssignees(
  assignees: readonly GithubActorDto[] | null | undefined,
  assignee: GithubActorDto | null | undefined,
): Actor[] {
  if (assignees !== null && assignees !== undefined) return assignees.map(mapActor);
  if (assignee !== null && assignee !== undefined) return [mapActor(assignee)];
  return [];
}

/**
 * Derive `owner/name` from a GitHub `repository_url`
 * (`https://api.github.com/repos/{owner}/{repo}/…`).
 */
export function ownerNameFromApiUrl(url: string): { owner: string; name: string } | null {
  const match = /\/repos\/([^/]+)\/([^/]+)(?:\/|$)/.exec(url);
  if (match === null) return null;
  return { owner: match[1] ?? '', name: match[2] ?? '' };
}

/**
 * Derive the repository web URL from an issue's `html_url`
 * (`https://github.com/{owner}/{repo}/issues/{n}`).
 */
export function repoUrlFromItemHtmlUrl(htmlUrl: string): string | null {
  const match = /^(https?:\/\/[^/]+\/[^/]+\/[^/]+)\/(?:issues|pull)\/\d+/.exec(htmlUrl);
  return match === null ? null : (match[1] ?? null);
}

/**
 * Map a GitHub issue — spec chapter 02 §5.3.
 *
 * `ctx` supplies the label/milestone namespace; when the payload carries no repository id the
 * `repo` ref keeps the one the adapter resolved (or `null`), never an invented value.
 */
export function mapIssue(dto: GithubIssueDto, ctx: GithubRepoContext): Issue {
  const owner = ctx.owner;
  const name = ctx.name;
  const issue: Issue = {
    id: String(dto.id),
    uid: `${owner}/${name}#${dto.number}`,
    host: 'github',
    repo: {
      host: 'github',
      id: ctx.repoId ?? null,
      uid: `${owner}/${name}`,
      fullName: `${owner}/${name}`,
      url: repoUrlFromItemHtmlUrl(dto.html_url) ?? ctx.repoUrl ?? '',
    },
    number: dto.number,
    title: dto.title,
    body: dto.body,
    state: mapIssueState(dto.state),
    author: mapActor(dto.user),
    assignees: mapIssueAssignees(dto.assignees, dto.assignee),
    labels: mapIssueLabels(dto.labels, { owner, name }),
    milestone: mapMilestone(dto.milestone ?? null, { owner, name }),
    // Amendment 41 — GitHub issues carry neither a due date nor internal visibility.
    dueOn: null,
    isInternal: false,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    closedAt: dto.closed_at ?? null,
    url: dto.html_url,
    commentsCount: dto.comments ?? null,
    locked: dto.locked ?? false,
  };
  const stateReason = mapStateReason(dto.state_reason);
  if (stateReason !== undefined) issue.stateReason = stateReason;
  if (ctx.raw !== undefined) issue.raw = ctx.raw;
  return issue;
}
