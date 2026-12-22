/** Bitbucket Cloud pull request mapping — spec chapter 02 §5.2. */

import type { PullRequest, PullRequestState } from '../../model/index.js';
import type {
  BitbucketMappingOptions,
  BitbucketRepoContext,
  BitbucketRepositoryDto,
  BitbucketUserDto,
} from './map-repository.js';
import {
  bitbucketRaw,
  bitbucketRepoRef,
  bitbucketTimestamp,
  mapBitbucketActor,
} from './map-repository.js';

export interface BitbucketBranchDto {
  name?: string;
  branch?: { name?: string | null } | null;
  commit?: { hash?: string | null; [key: string]: unknown } | null;
  repository?: BitbucketRepositoryDto | null;
  [key: string]: unknown;
}

export interface BitbucketPullRequestDto {
  id?: number;
  title?: string;
  description?: string | null;
  rendered?: {
    description?: { raw?: string | null; [key: string]: unknown } | null;
    [key: string]: unknown;
  } | null;
  state?: string;
  draft?: boolean;
  author?: BitbucketUserDto | null;
  reviewers?: BitbucketUserDto[] | null;
  source?: BitbucketBranchDto | null;
  destination?: BitbucketBranchDto | null;
  created_on?: string | null;
  updated_on?: string | null;
  closed_on?: string | null;
  closed_by?: BitbucketUserDto | null;
  merge_commit?: { hash?: string | null; [key: string]: unknown } | null;
  comment_count?: number | null;
  links?: { html?: { href?: string | null } | null } | null;
  [key: string]: unknown;
}

export function bitbucketPullRequestState(state: string | undefined): PullRequestState {
  if (state === 'MERGED') return 'merged';
  if (state === 'DECLINED' || state === 'SUPERSEDED') return 'closed';
  return 'open';
}

/**
 * The merge strategies Bitbucket documents for `pullrequest_merge_parameters`. The canonical
 * `MergePullRequestInput.method` names map onto three of the six; the fast-forward variants are
 * reachable only through the raw escape hatch (spec §6.2 merge).
 */
export type BitbucketMergeStrategy =
  | 'merge_commit'
  | 'squash'
  | 'fast_forward'
  | 'squash_fast_forward'
  | 'rebase_fast_forward'
  | 'rebase_merge';

export function mapMergeStrategy(method: 'merge' | 'squash' | 'rebase'): BitbucketMergeStrategy {
  if (method === 'squash') return 'squash';
  if (method === 'rebase') return 'rebase_merge';
  return 'merge_commit';
}

export function mapPullRequest(
  dto: BitbucketPullRequestDto,
  repo: BitbucketRepoContext,
  options?: BitbucketMappingOptions,
): PullRequest {
  const number = dto.id ?? 0;
  const state = bitbucketPullRequestState(dto.state);
  const fullName = repo.fullName;
  const repoRef = bitbucketRepoRef(repo);
  const renderedBody = dto.rendered?.description?.raw;
  const description = dto.description;
  const bodyValue =
    renderedBody !== undefined && renderedBody !== null && renderedBody !== ''
      ? renderedBody
      : description;
  const body = bodyValue !== undefined && bodyValue !== null && bodyValue !== '' ? bodyValue : null;
  const isMerged = state === 'merged';
  const closedOn = bitbucketTimestamp(dto.closed_on);
  const raw = bitbucketRaw(dto, options);
  const pr: PullRequest = {
    id: String(number),
    uid: `${fullName}#${number}`,
    host: 'bitbucket',
    repo: repoRef,
    number,
    title: dto.title ?? '',
    body,
    state,
    isDraft: dto.draft === true,
    author: mapBitbucketActor(dto.author),
    assignees: [],
    reviewers: (dto.reviewers ?? []).map((reviewer) => mapBitbucketActor(reviewer)),
    labels: [],
    milestone: null,
    sourceRef: dto.source?.branch?.name ?? dto.source?.name ?? '',
    sourceSha: dto.source?.commit?.hash ?? null,
    sourceRepo: dto.source?.repository ? bitbucketRepoRef(dto.source.repository) : null,
    targetRef: dto.destination?.branch?.name ?? dto.destination?.name ?? '',
    targetSha: dto.destination?.commit?.hash ?? null,
    createdAt: bitbucketTimestamp(dto.created_on) ?? '',
    updatedAt: bitbucketTimestamp(dto.updated_on) ?? '',
    closedAt: state === 'open' ? null : closedOn,
    mergedAt: isMerged ? closedOn : null,
    mergedBy:
      isMerged && dto.closed_by !== undefined && dto.closed_by !== null
        ? mapBitbucketActor(dto.closed_by)
        : null,
    mergeCommitSha: isMerged ? (dto.merge_commit?.hash ?? null) : null,
    url: dto.links?.html?.href ?? '',
    commentsCount: dto.comment_count ?? null,
    locked: false,
  };
  if (raw !== undefined) pr.raw = raw;
  return pr;
}
