import type { HostId } from './raw-envelope.js';

/**
 * A lightweight reference to a repository, embedded in PullRequest, Issue and Comment.
 * `id` may be null when the host payload does not carry the numeric project id
 * (GitHub's `head.repo` / `base.repo` do, but a deleted fork returns null for the whole repo).
 */
export interface RepoRef {
  host: HostId;
  /** Host-native numeric repository id as a decimal string, or null when unknown. */
  id: string | null;
  /** "owner/name" — the human address of the repository on its host. */
  uid: string;
  /** "owner/name" — same as `uid`; the display form used by surfaces. */
  fullName: string;
  /** Web URL of the repository. */
  url: string;
}
