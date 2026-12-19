import type { Actor } from './actor.js';
import type { HostId, IsoDateTime, RawEnvelope } from './raw-envelope.js';
import type { RepoRef } from './repo-ref.js';

export interface Comment {
  /** Host-native numeric id, decimal string (GitHub `id`, GitLab `id`). */
  id: string;
  /** Human address: "<owner>/<name>#<number>/comments/<id>". */
  uid: string;
  /** The host this comment lives on. */
  host: HostId;
  /** Repository the comment belongs to. */
  repo: RepoRef;
  /** The resource the comment is attached to. */
  parent: {
    /** Which canonical resource the comment hangs off. */
    kind: 'issue' | 'pull_request';
    /** The parent's sequence number within the repository (numeric or host-native string). */
    number: number | string;
    /** The parent's uid, e.g. "zhu181/git-remote-bridge#12". */
    uid: string;
  };
  /** Comment author. */
  author: Actor;
  /** Comment body. Never null on either host (an empty comment is ""). */
  body: string;
  /** Creation timestamp. */
  createdAt: IsoDateTime;
  /** Last update timestamp. */
  updatedAt: IsoDateTime;
  /** Web URL of the comment, or null when the host does not expose a stable per-comment URL. */
  url: string | null;
  /**
   * True for host-generated system messages ("changed the description", "assigned to @x").
   * GitLab `notes[].system`; GitHub has no equivalent in the REST issue comment payload
   * (its equivalent events are a different API and are out of scope) — always false there.
   */
  isSystem: boolean;
  /**
   * True for internal notes visible only to project members (GitLab `confidential`).
   * Always false for GitHub.
   */
  isInternal: boolean;
  /**
   * Id of the comment this one replies to, or null.
   * GitHub `in_reply_to_id` (issue comments only); GitLab notes are flat — always null.
   */
  inReplyToId: string | null;
  /** Optional host-native escape hatch. */
  raw?: RawEnvelope;
}
