/**
 * CNB pull-request mapping — spec chapter 03 §3.2.5 and chapter 06 §6.5.
 *
 * CNB has no PR id; `String(number)` is the synthetic host address. The list payload omits
 * reviewers and can omit body/assignees, while the detail payload omits list counters and
 * timestamps; the adapter combines the two on single-object reads and never enriches lists.
 */

import { ValidationError } from '../../errors/index.js';
import type {
  Actor,
  Label,
  PullRequest,
  PullRequestState,
  RawEnvelope,
  RepoRef,
} from '../../model/index.js';
import {
  cnbRepoRef,
  mapActor,
  mapLabel,
  type CnbLabelDto,
  type CnbUserDto,
} from './map-repository.js';

/** A CNB pull request (`api.PullRequest`, `api.PullRequestInfo` or `api.Pull`). */
export interface CnbPullRequestDto {
  id?: string | number | undefined;
  number?: number | string | undefined;
  title?: string | undefined;
  body?: string | null | undefined;
  state?: string | undefined;
  is_wip?: boolean | undefined;
  is_merged?: boolean | undefined;
  merged?: boolean | undefined;
  author?: CnbUserDto | null | undefined;
  assignees?: CnbUserDto[] | null | undefined;
  reviewers?: Array<CnbUserDto | { user?: CnbUserDto | null }> | null | undefined;
  labels?: Array<CnbLabelDto | string> | null | undefined;
  head?: string | { ref?: string; sha?: string; repo?: unknown } | null | undefined;
  base?: string | { ref?: string; sha?: string; repo?: unknown } | null | undefined;
  head_ref?: string | null | undefined;
  base_ref?: string | null | undefined;
  head_sha?: string | null | undefined;
  base_sha?: string | null | undefined;
  source_branch?: string | null | undefined;
  target_branch?: string | null | undefined;
  head_repo?: string | { path?: string; full_name?: string; web_url?: string } | null | undefined;
  web_url?: string | undefined;
  created_at?: string | null | undefined;
  updated_at?: string | null | undefined;
  closed_at?: string | null | undefined;
  comment_count?: number | null | undefined;
  locked?: boolean | undefined;
  milestone?: unknown;
  [key: string]: unknown;
}

export interface CnbPullRequestMappingContext {
  repo: RepoRef;
  number?: number | string | undefined;
  author?: Actor | undefined;
  assignees?: Actor[] | undefined;
  reviewers?: Actor[] | undefined;
  labels?: Label[] | undefined;
  createdAt?: string | null | undefined;
  updatedAt?: string | null | undefined;
  commentsCount?: number | null | undefined;
  /** Only the merge response carries a transient commit sha. */
  mergeCommitSha?: string | null | undefined;
  raw?: RawEnvelope | undefined;
}

/** Parse a CNB decimal sequence number; non-numeric values are rejected. */
export function cnbNumber(value: unknown, what = 'number'): number {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  if (!/^[0-9]+$/.test(text)) {
    throw new ValidationError(`CNB ${what} must be a decimal integer`, {
      host: 'cnb',
      details: { fields: { [what]: 'must be a decimal integer' } },
    });
  }
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new ValidationError(`CNB ${what} must be a positive integer`, {
      host: 'cnb',
      details: { fields: { [what]: 'must be a positive integer' } },
    });
  }
  return parsed;
}

export function stripCnbRef(value: string): string {
  return value.replace(/^refs\/heads\//, '');
}

function refString(
  value: string | { ref?: string } | null | undefined,
  fallback?: string | null,
): string {
  if (typeof value === 'string') return stripCnbRef(value);
  if (value !== null && typeof value === 'object' && typeof value.ref === 'string') {
    return stripCnbRef(value.ref);
  }
  return fallback === null || fallback === undefined ? '' : stripCnbRef(fallback);
}

function shaString(
  value: string | { sha?: string } | null | undefined,
  fallback?: string | null,
): string | null {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && typeof value.sha === 'string')
    return value.sha;
  return fallback ?? null;
}

function mapState(dto: CnbPullRequestDto): PullRequestState {
  if (dto.is_merged === true || dto.merged === true) return 'merged';
  const state = String(dto.state ?? '').toLowerCase();
  if (state === 'merged') return 'merged';
  if (state === 'closed') return 'closed';
  return 'open';
}

function mapLabels(
  labels: Array<CnbLabelDto | string> | null | undefined,
  fullName: string,
): Label[] {
  if (labels === null || labels === undefined) return [];
  return labels.map((label) =>
    typeof label === 'string'
      ? {
          id: label,
          uid: `${fullName}#labels/${encodeURIComponent(label)}`,
          name: label,
          color: null,
          description: null,
          default: false,
        }
      : mapLabel(label, fullName),
  );
}

function mapSourceRepo(
  value: CnbPullRequestDto['head_repo'],
  fallback: RepoRef | null,
): RepoRef | null {
  if (typeof value === 'string' && value !== '') {
    return cnbRepoRef(value, `https://cnb.cool/${value}`);
  }
  if (value !== null && typeof value === 'object') {
    const fullName = value.path ?? value.full_name;
    if (typeof fullName === 'string' && fullName !== '') {
      return cnbRepoRef(fullName, value.web_url ?? `https://cnb.cool/${fullName}`);
    }
  }
  return fallback;
}

function mapReviewers(reviewers: CnbPullRequestDto['reviewers']): Actor[] {
  if (!Array.isArray(reviewers)) return [];
  return reviewers.map((reviewer) =>
    mapActor(
      reviewer !== null && typeof reviewer === 'object' && 'user' in reviewer
        ? (reviewer.user as CnbUserDto | null | undefined)
        : (reviewer as CnbUserDto),
    ),
  );
}

function nestedHeadRepo(dto: CnbPullRequestDto): unknown {
  if (dto.head_repo !== undefined) return dto.head_repo;
  if (dto.head !== null && typeof dto.head === 'object' && 'repo' in dto.head) {
    return dto.head.repo;
  }
  return undefined;
}

/** Map a CNB pull request — spec chapter 03 §3.2.5. */
export function mapPullRequest(
  dto: CnbPullRequestDto,
  ctx: CnbPullRequestMappingContext,
): PullRequest {
  const rawNumber = ctx.number ?? dto.number;
  const number = cnbNumber(rawNumber, 'number');
  const author = ctx.author ?? mapActor(dto.author ?? (dto.user as CnbUserDto | undefined));
  const assignees =
    ctx.assignees ??
    (Array.isArray(dto.assignees) ? dto.assignees.map((user) => mapActor(user)) : []);
  const reviewers = ctx.reviewers ?? mapReviewers(dto.reviewers);
  const labels = ctx.labels ?? mapLabels(dto.labels, ctx.repo.fullName);
  const createdAt = ctx.createdAt ?? dto.created_at ?? dto.updated_at ?? '';
  const updatedAt = ctx.updatedAt ?? dto.updated_at ?? dto.created_at ?? '';
  const baseUrl = ctx.repo.url.replace(/\/$/, '');
  const pull: PullRequest = {
    id: String(number),
    uid: `${ctx.repo.fullName}#${number}`,
    host: 'cnb',
    repo: ctx.repo,
    number,
    title: String(dto.title ?? ''),
    body: dto.body ?? null,
    state: mapState(dto),
    isDraft: dto.is_wip === true || dto.draft === true,
    author,
    assignees,
    reviewers,
    labels,
    milestone: null,
    sourceRef: refString(dto.head ?? dto.head_ref ?? dto.source_branch, dto.head_ref),
    sourceSha: shaString(dto.head, dto.head_sha),
    sourceRepo: mapSourceRepo(nestedHeadRepo(dto) as CnbPullRequestDto['head_repo'], null),
    targetRef: refString(dto.base ?? dto.base_ref ?? dto.target_branch, dto.base_ref),
    targetSha: shaString(dto.base, dto.base_sha),
    createdAt,
    updatedAt,
    closedAt: dto.closed_at ?? null,
    // CNB conflates close and merge time in closed_at; when merged, it fills mergedAt too.
    mergedAt: mapState(dto) === 'merged' ? (dto.closed_at ?? null) : null,
    mergedBy: null,
    mergeCommitSha: ctx.mergeCommitSha ?? null,
    url: dto.web_url ?? `${baseUrl}/-/pulls/${number}`,
    commentsCount: ctx.commentsCount ?? dto.comment_count ?? null,
    locked: false,
  };
  if (ctx.raw !== undefined) pull.raw = ctx.raw;
  return pull;
}
