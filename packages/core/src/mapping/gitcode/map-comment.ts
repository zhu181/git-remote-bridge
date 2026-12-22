/**
 * GitCode comment mapping — host-expansion spec chapter 3.2.4 / chapter 6.4.
 *
 * Canonical comments are issue comments only. GitCode has no canonical reply linkage,
 * internal flag or per-comment URL; those fields remain null/false.
 */

import type { Comment, RepoRef } from '../../model/index.js';
import type {
  GitCodeMappingOptions,
  GitCodeRepoContext,
  GitCodeUserDto,
} from './map-repository.js';
import { gitcodeRaw, gitcodeRepoRef, gitcodeTimestamp, mapGitCodeActor } from './map-repository.js';

/** A GitCode issue comment payload. */
export interface GitCodeCommentDto {
  id?: number | string | null;
  body?: string | null;
  user?: GitCodeUserDto | null;
  author?: GitCodeUserDto | null;
  created_at?: string | null;
  updated_at?: string | null;
  html_url?: string | null;
  url?: string | null;
  in_reply_to_id?: number | string | null;
  [key: string]: unknown;
}

/** Context a comment mapping needs: its parent kind and sequence number. */
export interface GitCodeCommentContext extends GitCodeRepoContext {
  kind: 'issue' | 'pull_request';
  number: number | string;
  /** Force top-level mapping on reply-degraded creates. */
  topLevel?: boolean;
}

/** Map a GitCode comment to the canonical `Comment`. */
export function mapComment(
  dto: GitCodeCommentDto,
  context: GitCodeCommentContext,
  options?: GitCodeMappingOptions,
): Comment {
  const id = dto.id === undefined || dto.id === null ? '' : String(dto.id);
  const parentUid =
    context.kind === 'pull_request'
      ? `${context.fullName}!${String(context.number)}`
      : `${context.fullName}#${String(context.number)}`;
  const repo: RepoRef = gitcodeRepoRef(context);
  const raw = gitcodeRaw(dto, options);
  const comment: Comment = {
    id,
    uid: `${context.fullName}#${String(context.number)}/comments/${id}`,
    host: 'gitcode',
    repo,
    parent: { kind: context.kind, number: context.number, uid: parentUid },
    author: mapGitCodeActor(dto.user ?? dto.author),
    body: dto.body ?? '',
    createdAt: gitcodeTimestamp(dto.created_at) ?? '',
    updatedAt: gitcodeTimestamp(dto.updated_at) ?? '',
    url: context.kind === 'issue' ? null : (dto.html_url ?? dto.url ?? null),
    isSystem: false,
    isInternal: false,
    inReplyToId: null,
  };
  if (raw !== undefined) comment.raw = raw;
  return comment;
}
