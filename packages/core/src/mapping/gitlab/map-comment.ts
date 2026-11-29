/**
 * GitLab comment (note) mapping — spec chapter 02 §5.4 (GitLab column).
 *
 * GitLab notes serve issues and merge requests; the noteable type decides the
 * canonical parent kind and the URL fragment (`/-/issues/…` vs
 * `/-/merge_requests/…`).
 */

import type { Comment } from '../../model/index.js';
import type {
  GitLabMappingOptions,
  GitLabProjectContext,
  GitLabUserDto,
} from './map-repository.js';
import { gitlabRaw, gitlabRepoRef, gitlabTimestamp, mapGitLabActor } from './map-repository.js';

/** A GitLab note — `GET /projects/{id}/issues|merge_requests/{iid}/notes`. */
export interface GitLabNoteDto {
  id?: number;
  body?: string | null;
  author?: GitLabUserDto | null;
  created_at?: string | null;
  updated_at?: string | null;
  system?: boolean;
  confidential?: boolean;
  noteable_type?: string;
  noteable_id?: number;
  noteable_iid?: number;
  [key: string]: unknown;
}

/**
 * The canonical parent of a note — spec chapter 02 §5.4: `noteable_type`
 * `Issue` maps to `issue`, `MergeRequest` to `pull_request`.
 */
export function mapNoteParentKind(dto: GitLabNoteDto): 'issue' | 'pull_request' {
  return dto.noteable_type === 'MergeRequest' ? 'pull_request' : 'issue';
}

/**
 * Map a GitLab note to the canonical value — spec chapter 02 §5.4.
 *
 * The URL is constructed from the project web URL (`{webUrl}/-/issues/{iid}#note_{id}`,
 * or `/-/merge_requests/{iid}#note_{id}` for merge requests) and is `null`
 * when the project URL is unknown. `inReplyToId` is always `null` (the
 * capability reports replies as unsupported on GitLab).
 */
export function mapComment(
  dto: GitLabNoteDto,
  project: GitLabProjectContext,
  options?: GitLabMappingOptions,
): Comment {
  const kind = mapNoteParentKind(dto);
  const iid = dto.noteable_iid ?? 0;
  const parentUid =
    kind === 'pull_request' ? `${project.fullName}!${iid}` : `${project.fullName}#${iid}`;
  const url =
    project.webUrl === null || project.webUrl === ''
      ? null
      : `${project.webUrl}/-/${kind === 'pull_request' ? 'merge_requests' : 'issues'}/${iid}#note_${dto.id ?? ''}`;
  const raw = gitlabRaw(dto, options);
  const comment: Comment = {
    id: dto.id === undefined ? '' : String(dto.id),
    uid: `${project.fullName}#${iid}/comments/${dto.id ?? ''}`,
    host: 'gitlab',
    repo: gitlabRepoRef(project),
    parent: { kind, number: iid, uid: parentUid },
    author: mapGitLabActor(dto.author),
    body: dto.body ?? '',
    createdAt: gitlabTimestamp(dto.created_at) ?? '',
    updatedAt: gitlabTimestamp(dto.updated_at) ?? '',
    url,
    isSystem: dto.system === true,
    isInternal: dto.confidential === true,
    inReplyToId: null,
  };
  if (raw !== undefined) comment.raw = raw;
  return comment;
}
