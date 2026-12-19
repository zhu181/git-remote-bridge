/**
 * Gitee pull-request mapping — host-expansion spec chapter 3.2.3 / chapter 6.3.
 */

import type { Label, PullRequest, PullRequestState, RepoRef } from '../../model/index.js';
import type {
  GiteeMappingOptions,
  GiteeMilestoneDto,
  GiteeRepoContext,
  GiteeUserDto,
} from './map-repository.js';
import {
  giteeRaw,
  giteeRepoRef,
  giteeTimestamp,
  giteeWebUrl,
  mapGiteeActor,
  mapGiteeMilestone,
} from './map-repository.js';
import { type GiteeLabelDto, resolveGiteeLabels } from './map-label.js';

/** A repository mini object embedded in a PR head/base. */
export interface GiteeRepoMiniDto {
  id?: number | string | null;
  full_name?: string | null;
  path?: string | null;
  name?: string | null;
  html_url?: string | null;
  [key: string]: unknown;
}

/** A branch reference object on a PR. */
export interface GiteePullRequestRefDto {
  label?: string | null;
  ref?: string | null;
  sha?: string | null;
  user?: GiteeUserDto | null;
  repo?: GiteeRepoMiniDto | string | null;
  [key: string]: unknown;
}

/** A Gitee pull request payload. */
export interface GiteePullRequestDto {
  id?: number | string | null;
  number?: number | string | null;
  title?: string | null;
  body?: string | null;
  state?: string | null;
  draft?: boolean | null;
  user?: GiteeUserDto | null;
  author?: GiteeUserDto | null;
  assignees?: GiteeUserDto[] | null;
  testers?: GiteeUserDto[] | null;
  labels?: Array<GiteeLabelDto | string> | null;
  milestone?: GiteeMilestoneDto | null;
  head?: GiteePullRequestRefDto | string | null;
  base?: GiteePullRequestRefDto | string | null;
  created_at?: string | null;
  updated_at?: string | null;
  closed_at?: string | null;
  merged_at?: string | null;
  html_url?: string | null;
  comments?: number | null;
  locked?: boolean | null;
  repository?: GiteeRepoMiniDto | null;
  [key: string]: unknown;
}

/** Derive a repository web URL from an issue/PR html_url. */
export function giteeRepoUrlFromItemUrl(htmlUrl: string | null | undefined): string | null {
  if (htmlUrl === undefined || htmlUrl === null || htmlUrl === '') return null;
  const match = /^(https?:\/\/[^/]+\/[^/]+\/[^/]+)\/(?:issues|pulls|pull)\//.exec(htmlUrl);
  if (match === null) return null;
  return giteeWebUrl(match[1]);
}

/** Map an embedded repository mini object to a canonical `RepoRef`. */
export function mapGiteeRepoMini(dto: GiteeRepoMiniDto | string): RepoRef | null {
  if (typeof dto === 'string') {
    return {
      host: 'gitee',
      id: null,
      uid: dto,
      fullName: dto,
      url: `https://gitee.com/${dto}`,
    };
  }
  const fullName = dto.full_name ?? '';
  if (fullName === '') return null;
  return {
    host: 'gitee',
    id: dto.id === undefined || dto.id === null ? null : String(dto.id),
    uid: fullName,
    fullName,
    url: giteeWebUrl(dto.html_url) ?? `https://gitee.com/${fullName}`,
  };
}

function mapRef(ref: GiteePullRequestRefDto | string | null | undefined): {
  ref: string;
  sha: string | null;
  repo: RepoRef | null;
} {
  if (ref === null || ref === undefined) return { ref: '', sha: null, repo: null };
  if (typeof ref === 'string') return { ref, sha: null, repo: null };
  return {
    ref: ref.ref ?? ref.label ?? '',
    sha: ref.sha ?? null,
    repo: ref.repo === undefined || ref.repo === null ? null : mapGiteeRepoMini(ref.repo),
  };
}

/** Map a Gitee pull-request state alias to the canonical state. */
export function mapPullRequestState(state: string | null | undefined): PullRequestState {
  if (state === 'merged') return 'merged';
  if (state === 'rejected' || state === 'closed') return 'closed';
  return 'open';
}

/** Map a Gitee pull request to the canonical `PullRequest`. */
export function mapPullRequest(
  dto: GiteePullRequestDto,
  context: GiteeRepoContext,
  options?: GiteeMappingOptions,
): PullRequest {
  const head = mapRef(dto.head);
  const base = mapRef(dto.base);
  const number = Number(dto.number ?? 0);
  const safeNumber = Number.isFinite(number) ? number : 0;
  const repo: RepoRef = {
    ...giteeRepoRef(context),
    id:
      context.id ??
      (dto.repository?.id === undefined || dto.repository?.id === null
        ? (base.repo?.id ?? null)
        : String(dto.repository.id)),
    url: context.webUrl ?? giteeRepoUrlFromItemUrl(dto.html_url) ?? giteeRepoRef(context).url,
  };
  const raw = giteeRaw(dto, options);
  const pull: PullRequest = {
    id: dto.id === undefined || dto.id === null ? String(dto.number ?? '') : String(dto.id),
    uid: `${context.fullName}!${safeNumber}`,
    host: 'gitee',
    repo,
    number: safeNumber,
    title: dto.title ?? '',
    body: dto.body ?? null,
    state: mapPullRequestState(dto.state),
    isDraft: dto.draft === true,
    author: mapGiteeActor(dto.user ?? dto.author),
    // Host `assignees` are reviewers (审查人员); canonical assignees are unrepresentable.
    assignees: [],
    reviewers: (dto.assignees ?? []).map((actor) => mapGiteeActor(actor)),
    labels: resolveGiteeLabels(dto.labels, context.fullName),
    milestone: mapGiteeMilestone(dto.milestone, context.fullName),
    sourceRef: head.ref,
    sourceSha: head.sha,
    sourceRepo: head.repo,
    targetRef: base.ref,
    targetSha: base.sha,
    createdAt: giteeTimestamp(dto.created_at) ?? '',
    updatedAt: giteeTimestamp(dto.updated_at) ?? '',
    closedAt: null,
    mergedAt: giteeTimestamp(dto.merged_at),
    mergedBy: null,
    mergeCommitSha: null,
    url: dto.html_url ?? '',
    commentsCount: null,
    locked: dto.locked === true,
  };
  if (raw !== undefined) pull.raw = raw;
  return pull;
}

/** Re-export for consumers that build labels from a PR payload. */
export type { Label };
