import type { Actor } from './actor.js';
import type { Label } from './label.js';
import type { MilestoneRef } from './milestone-ref.js';
import type { HostId, IsoDateTime, RawEnvelope } from './raw-envelope.js';
import type { RepoRef } from './repo-ref.js';

/** Canonical lifecycle state of a PullRequest. */
export type PullRequestState = 'open' | 'closed' | 'merged';

export interface PullRequest {
  /** Host-native numeric id, decimal string (GitHub `id`, GitLab `id`). */
  id: string;
  /** Human address: "<owner>/<name>#<number>", e.g. "zhu181/git-remote-bridge#12". */
  uid: string;
  /** The host this pull request lives on. */
  host: HostId;
  /** Repository the pull request belongs to. */
  repo: RepoRef;
  /**
   * Human-facing sequence number within the repository.
   * GitHub: `number` (SHARED with Issues). GitLab: `iid` (SEPARATE from Issues).
   * The two number spaces are not comparable.
   */
  number: number;
  /** Title. */
  title: string;
  /** Body / description text, or null. */
  body: string | null;
  /** Canonical state. */
  state: PullRequestState;
  /** True when the change is a draft / work-in-progress. */
  isDraft: boolean;
  /** Author of the change. */
  author: Actor;
  /** Users assigned to the change. */
  assignees: Actor[];
  /**
   * Users asked to review the change.
   * GitHub `requested_reviewers` (plus `requested_teams`, which have no canonical slot and
   * stay in `raw`). GitLab `reviewers`.
   */
  reviewers: Actor[];
  /** Labels attached to the change. */
  labels: Label[];
  /** Milestone, or null. */
  milestone: MilestoneRef | null;
  /** Source branch name (GitHub `head.ref`, GitLab `source_branch`). */
  sourceRef: string;
  /** Head commit sha, or null. */
  sourceSha: string | null;
  /** Repository holding the source branch, or null when unknown or deleted. */
  sourceRepo: RepoRef | null;
  /** Target branch name (GitHub `base.ref`, GitLab `target_branch`). */
  targetRef: string;
  /** Base commit sha, or null. */
  targetSha: string | null;
  /** Creation timestamp. */
  createdAt: IsoDateTime;
  /** Last update timestamp. */
  updatedAt: IsoDateTime;
  /** Timestamp when the change was closed, or null while it is open. */
  closedAt: IsoDateTime | null;
  /** Timestamp when the change was merged, or null. */
  mergedAt: IsoDateTime | null;
  /** Who merged it, or null. */
  mergedBy: Actor | null;
  /** Merge (or squash/rebase) commit sha, or null. */
  mergeCommitSha: string | null;
  /** Web URL of the pull request. */
  url: string;
  /** Number of discussion comments, or null when the host does not report a count. */
  commentsCount: number | null;
  /** True when discussion is locked. */
  locked: boolean;
  /** Optional host-native escape hatch. */
  raw?: RawEnvelope;
}
