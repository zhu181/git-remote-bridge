/**
 * CNB comment mapping — spec chapter 03 §3.2.5 and chapter 06 §6.5.
 *
 * Issue comments and flattened pull-request comments share this shape. The host exposes no
 * comment URL, system marker, internal flag, or reply field, so those canonical fields stay
 * null/false; the parent kind comes from the route that returned the comment.
 */

import type { Actor, Comment, RawEnvelope, RepoRef } from '../../model/index.js';
import { mapActor, type CnbUserDto } from './map-repository.js';

/** A CNB issue or flattened pull-request comment. */
export interface CnbCommentDto {
  id?: string | number | undefined;
  body?: string | null | undefined;
  author?: CnbUserDto | null | undefined;
  created_at?: string | null | undefined;
  updated_at?: string | null | undefined;
  [key: string]: unknown;
}

export interface CnbCommentMappingContext {
  repo: RepoRef;
  parent: { kind: 'issue' | 'pull_request'; number: number | string };
  author?: Actor | undefined;
  raw?: RawEnvelope | undefined;
}

/** Map a CNB comment — spec chapter 03 §3.2.5. */
export function mapComment(dto: CnbCommentDto, ctx: CnbCommentMappingContext): Comment {
  const id = dto.id === undefined ? '' : String(dto.id);
  const parentNumber = ctx.parent.number;
  const comment: Comment = {
    id,
    uid: `${ctx.repo.fullName}#${parentNumber}/comments/${id}`,
    host: 'cnb',
    repo: ctx.repo,
    parent: {
      kind: ctx.parent.kind,
      number: parentNumber,
      uid: `${ctx.repo.fullName}#${parentNumber}`,
    },
    author: ctx.author ?? mapActor(dto.author ?? (dto.user as CnbUserDto | undefined)),
    body: dto.body ?? '',
    createdAt: dto.created_at ?? dto.updated_at ?? '',
    updatedAt: dto.updated_at ?? dto.created_at ?? '',
    url: null,
    isSystem: false,
    isInternal: false,
    inReplyToId: null,
  };
  if (ctx.raw !== undefined) comment.raw = ctx.raw;
  return comment;
}
