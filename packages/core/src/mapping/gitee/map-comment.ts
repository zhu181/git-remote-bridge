/**
 * Gitee comment mapping — host-expansion spec chapter 3.2.3 / chapter 6.3.
 *
 * Issue comments use the `Note` schema (no URL field), while PR comments use
 * `PullRequestComments` (carries `html_url`). Diff-anchored PR comments are not canonical and
 * are excluded by the adapter's `comment_type=pr_comment` filter.
 */

import type { Comment, RepoRef } from '../../model/index.js';
import type { GiteeMappingOptions, GiteeRepoContext, GiteeUserDto } from './map-repository.js';
import { giteeRaw, giteeRepoRef, giteeTimestamp, mapGiteeActor } from './map-repository.js';
import { giteeRepoUrlFromItemUrl } from './map-pull-request.js';

/** A Gitee issue comment (`Note`) or PR comment (`PullRequestComments`). */
export interface GiteeCommentDto {
  id?: number | string | null;
  body?: string | null;
  user?: GiteeUserDto | null;
  author?: GiteeUserDto | null;
  created_at?: string | null;
  updated_at?: string | null;
  html_url?: string | null;
  url?: string | null;
  in_reply_to_id?: number | string | null;
  in_reply_to_user?: GiteeUserDto | null;
  comment_type?: string | null;
  issue_url?: string | null;
  pull_request_url?: string | null;
  [key: string]: unknown;
}

/** Extra context a comment mapping needs: its parent kind and sequence number. */
export interface GiteeCommentContext extends GiteeRepoContext {
  kind: 'issue' | 'pull_request';
  number: number | string;
  /** Force top-level mapping on reply-degraded creates. */
  topLevel?: boolean;
}

/** Map a Gitee comment to the canonical `Comment`. */
export function mapComment(
  dto: GiteeCommentDto,
  context: GiteeCommentContext,
  options?: GiteeMappingOptions,
): Comment {
  const id = dto.id === undefined || dto.id === null ? '' : String(dto.id);
  const parentUid =
    context.kind === 'pull_request'
      ? `${context.fullName}!${String(context.number)}`
      : `${context.fullName}#${String(context.number)}`;
  const repo: RepoRef = {
    ...giteeRepoRef(context),
    url: context.webUrl ?? giteeRepoUrlFromItemUrl(dto.html_url) ?? giteeRepoRef(context).url,
  };
  const raw = giteeRaw(dto, options);
  const comment: Comment = {
    id,
    uid: `${context.fullName}#${String(context.number)}/comments/${id}`,
    host: 'gitee',
    repo,
    parent: { kind: context.kind, number: context.number, uid: parentUid },
    author: mapGiteeActor(dto.user ?? dto.author),
    body: dto.body ?? '',
    createdAt: giteeTimestamp(dto.created_at) ?? '',
    updatedAt: giteeTimestamp(dto.updated_at) ?? '',
    url: context.kind === 'pull_request' ? (dto.html_url ?? dto.url ?? null) : null,
    isSystem: false,
    isInternal: false,
    inReplyToId:
      context.topLevel === true
        ? null
        : dto.in_reply_to_id === undefined || dto.in_reply_to_id === null
          ? null
          : String(dto.in_reply_to_id),
  };
  if (raw !== undefined) comment.raw = raw;
  return comment;
}
