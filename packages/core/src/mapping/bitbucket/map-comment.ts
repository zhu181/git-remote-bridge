/** Bitbucket Cloud pull request comment mapping — spec chapter 02 §5.4. */

import type { Comment } from '../../model/index.js';
import type {
  BitbucketMappingOptions,
  BitbucketRepoContext,
  BitbucketUserDto,
} from './map-repository.js';
import {
  bitbucketRaw,
  bitbucketRepoRef,
  bitbucketTimestamp,
  mapBitbucketActor,
} from './map-repository.js';

export interface BitbucketCommentDto {
  id?: number;
  content?: { raw?: string | null; [key: string]: unknown } | null;
  user?: BitbucketUserDto | null;
  created_on?: string | null;
  updated_on?: string | null;
  parent?: { id?: number | null; [key: string]: unknown } | null;
  inline?: unknown;
  deleted?: boolean;
  links?: { html?: { href?: string | null } | null; [key: string]: unknown } | null;
  pullrequest?: { id?: number | null } | null;
  [key: string]: unknown;
}

/**
 * True when a comment carries an `inline` diff anchor. Bitbucket returns inline diff comments in
 * the same list as discussion comments; canonical `Comment` covers discussion comments only, so
 * the adapter filters anchored entries out (spec §6.2 comments).
 */
export function bitbucketIsInlineComment(dto: BitbucketCommentDto): boolean {
  return dto.inline !== undefined && dto.inline !== null;
}

export function mapComment(
  dto: BitbucketCommentDto,
  repo: BitbucketRepoContext,
  pullRequestNumber: number,
  options?: BitbucketMappingOptions,
): Comment {
  const id = dto.id === undefined ? '' : String(dto.id);
  const raw = bitbucketRaw(dto, options);
  const comment: Comment = {
    id,
    uid: `${repo.fullName}#${pullRequestNumber}/comments/${id}`,
    host: 'bitbucket',
    repo: bitbucketRepoRef(repo),
    parent: {
      kind: 'pull_request',
      number: pullRequestNumber,
      uid: `${repo.fullName}#${pullRequestNumber}`,
    },
    author: mapBitbucketActor(dto.user),
    body: dto.content?.raw ?? '',
    createdAt: bitbucketTimestamp(dto.created_on) ?? '',
    updatedAt: bitbucketTimestamp(dto.updated_on) ?? '',
    url: dto.links?.html?.href ?? null,
    isSystem: false,
    isInternal: false,
    inReplyToId:
      dto.parent !== undefined &&
      dto.parent !== null &&
      dto.parent.id !== undefined &&
      dto.parent.id !== null
        ? String(dto.parent.id)
        : null,
  };
  if (raw !== undefined) comment.raw = raw;
  return comment;
}
