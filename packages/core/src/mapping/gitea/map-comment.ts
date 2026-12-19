/**
 * Gitea/Forgejo comment mapping — host-expansion spec chapter 3.2.1 / chapter 6.1.
 *
 * One `Comment` schema covers issue and pull-request comments. The payload has no parent
 * field, so the parent is taken from the route context or derived from the HTML
 * `issue_url` / `pull_request_url`. Comments have no internal flag and no reply threading on
 * these hosts (`comments.replies` is P·d: replies are stored as top-level comments).
 */

import type { Comment, RepoRef } from '../../model/index.js';
import type { GiteaMappingOptions, GiteaRepoContext, GiteaUserDto } from './map-repository.js';
import { giteaRaw, giteaRepoRef, giteaTimestamp, mapGiteaActor } from './map-repository.js';

/** A Gitea/Forgejo comment payload. */
export interface GiteaCommentDto {
  id?: number | string | null;
  body?: string | null;
  user?: GiteaUserDto | null;
  original_author?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  html_url?: string | null;
  issue_url?: string | null;
  pull_request_url?: string | null;
  [key: string]: unknown;
}

/** Extra context a comment mapping needs: its parent kind and sequence number. */
export interface GiteaCommentContext extends GiteaRepoContext {
  kind: 'issue' | 'pull_request';
  number: number | string;
}

/** A parent hint derived from a comment payload's HTML URLs. */
export interface GiteaCommentParentHint {
  kind: 'issue' | 'pull_request';
  number: number;
}

function numberFromUrl(url: string | null | undefined, segment: 'issues' | 'pulls'): number | null {
  if (url === undefined || url === null) return null;
  const match = new RegExp(`/${segment}/(\\d+)(?:[/?#]|$)`).exec(url);
  if (match === null) return null;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Derive the parent item of a comment from its payload URLs.
 *
 * A pull-request comment carries both `pull_request_url` (`/pulls/<n>`) and `issue_url`
 * (`/issues/<n>`), so the pull-request URL wins. Returns null when the payload carries no
 * usable URL — the adapter then falls back to the call context.
 */
export function giteaCommentParentHint(dto: GiteaCommentDto): GiteaCommentParentHint | null {
  const pull = numberFromUrl(dto.pull_request_url, 'pulls');
  if (pull !== null) return { kind: 'pull_request', number: pull };
  const issue = numberFromUrl(dto.issue_url, 'issues');
  if (issue !== null) return { kind: 'issue', number: issue };
  return null;
}

/** Map a Gitea/Forgejo comment to the canonical `Comment`. */
export function mapComment(
  dto: GiteaCommentDto,
  context: GiteaCommentContext,
  options: GiteaMappingOptions,
): Comment {
  const id = dto.id === undefined || dto.id === null ? '' : String(dto.id);
  const parentUid =
    context.kind === 'pull_request'
      ? `${context.fullName}!${String(context.number)}`
      : `${context.fullName}#${String(context.number)}`;
  const repo: RepoRef = giteaRepoRef(context);
  const raw = giteaRaw(dto, options);
  const comment: Comment = {
    id,
    uid: `${context.fullName}#${String(context.number)}/comments/${id}`,
    host: options.host,
    repo,
    parent: { kind: context.kind, number: context.number, uid: parentUid },
    author: mapGiteaActor(dto.user),
    body: dto.body ?? '',
    createdAt: giteaTimestamp(dto.created_at) ?? '',
    updatedAt: giteaTimestamp(dto.updated_at) ?? '',
    url: dto.html_url ?? null,
    // The host has no system/bot comment marker and no internal-comment flag.
    isSystem: false,
    isInternal: false,
    inReplyToId: null,
  };
  if (raw !== undefined) comment.raw = raw;
  return comment;
}
