/**
 * GitHub comment DTO → canonical `Comment` — spec chapter 02 §5.4.
 *
 * Pure function: `(host DTO) → canonical resource`. No I/O, no host constants beyond the
 * `host` id.
 */

import type { Comment } from '../../model/index.js';
import { type GithubActorDto, mapActor } from './map-repository.js';
import type { GithubRepoContext } from './map-label.js';

/**
 * A GitHub issue comment from `GET /repos/{owner}/{repo}/issues/comments/{id}` or the
 * per-issue list (`02` §5.4).
 */
export interface GithubCommentDto {
  id: number;
  body: string;
  user: GithubActorDto;
  created_at: string;
  updated_at: string;
  html_url?: string | null | undefined;
  issue_url?: string | null | undefined;
  pull_request_url?: string | null | undefined;
  in_reply_to_id?: number | null | undefined;
}

/** The extra context a comment mapping needs on top of the repository context. */
export interface GithubCommentContext extends GithubRepoContext {
  /** `issue` or `pull_request`, derived from the endpoint that served the payload. */
  kind: 'issue' | 'pull_request';
  /** The number of the parent issue or pull request. */
  number: number;
}

/** The number of the parent item, from `issue_url`'s last segment — spec chapter 02 §5.4. */
export function parentNumberFromIssueUrl(issueUrl: string | null | undefined): number | null {
  if (issueUrl === null || issueUrl === undefined || issueUrl === '') return null;
  const last = issueUrl.split('/').at(-1);
  if (last === undefined || last === '') return null;
  const number = Number(last);
  return Number.isInteger(number) ? number : null;
}

/**
 * Map a GitHub comment — spec chapter 02 §5.4.
 *
 * `isSystem` and `isInternal` are GitLab-only concepts on the read path and are always
 * `false`; `inReplyToId` stays `null` when the payload does not carry `in_reply_to_id`.
 */
export function mapComment(dto: GithubCommentDto, ctx: GithubCommentContext): Comment {
  const uid = `${ctx.owner}/${ctx.name}`;
  const comment: Comment = {
    id: String(dto.id),
    uid: `${uid}#${ctx.number}/comments/${dto.id}`,
    host: 'github',
    repo: {
      host: 'github',
      id: ctx.repoId ?? null,
      uid,
      fullName: uid,
      url: repoUrlFromCommentHtmlUrl(dto.html_url) ?? ctx.repoUrl ?? '',
    },
    parent: { kind: ctx.kind, number: ctx.number, uid: `${uid}#${ctx.number}` },
    author: mapActor(dto.user),
    body: dto.body,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    url: dto.html_url ?? null,
    isSystem: false,
    isInternal: false,
    inReplyToId:
      dto.in_reply_to_id === null || dto.in_reply_to_id === undefined
        ? null
        : String(dto.in_reply_to_id),
  };
  if (ctx.raw !== undefined) comment.raw = ctx.raw;
  return comment;
}

/** Derive the repository web URL from a comment's `html_url`. */
function repoUrlFromCommentHtmlUrl(htmlUrl: string | null | undefined): string | null {
  if (htmlUrl === null || htmlUrl === undefined || htmlUrl === '') return null;
  const match = /^(https?:\/\/[^/]+\/[^/]+\/[^/]+)\//.exec(htmlUrl);
  return match === null ? null : (match[1] ?? null);
}
