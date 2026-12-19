import type { Actor } from './actor.js';
import type { Label } from './label.js';
import type { MilestoneRef } from './milestone-ref.js';
import type { HostId, IsoDateTime, RawEnvelope } from './raw-envelope.js';
import type { RepoRef } from './repo-ref.js';

/** Canonical lifecycle state of an Issue. Never "OPEN"/"CLOSED" host strings. */
export type IssueState = 'open' | 'closed';

/** Why an Issue was closed, when the host reports it. */
export type StateReason = 'completed' | 'not_planned' | 'reopened';

export interface Issue {
  /** Host-native numeric id, decimal string (GitHub `id`, GitLab `id`). */
  id: string;
  /** Human address: "<owner>/<name>#<number>". */
  uid: string;
  /** The host this issue lives on. */
  host: HostId;
  /** Repository the issue belongs to. */
  repo: RepoRef;
  /**
   * Sequence number within the repository (GitHub `number`, GitLab `iid`).
   * Numeric hosts use a number; hosts with host-native string numbers (e.g. Gitee) preserve
   * the string (host-expansion §1.3).
   */
  number: number | string;
  /** Title. */
  title: string;
  /** Body / description text, or null. */
  body: string | null;
  /** Canonical state. */
  state: IssueState;
  /**
   * Why the issue was closed, when the host reports it.
   * GitHub `state_reason` ∈ {completed, not_planned, reopened}. GitLab has no equivalent
   * (always undefined). Note GitHub's "reopened" reason accompanies an open issue.
   */
  stateReason?: StateReason;
  /** Author of the issue. */
  author: Actor;
  /** Users assigned to the issue. */
  assignees: Actor[];
  /** Labels attached to the issue. */
  labels: Label[];
  /** Milestone, or null. */
  milestone: MilestoneRef | null;
  /** "YYYY-MM-DD" due date, or null when the host has none (GitHub: always null). */
  dueOn: string | null;
  /** True for an issue only project members may see. Always false on GitHub. */
  isInternal: boolean;
  /** Creation timestamp. */
  createdAt: IsoDateTime;
  /** Last update timestamp. */
  updatedAt: IsoDateTime;
  /** Timestamp when the issue was closed, or null while it is open. */
  closedAt: IsoDateTime | null;
  /** Who closed the issue, or null. GitLab `closed_by`; GitHub has no such field (undefined). */
  closedBy?: Actor | null;
  /** Web URL of the issue. */
  url: string;
  /** Number of comments, or null when the host does not report a count. */
  commentsCount: number | null;
  /** True when discussion is locked. */
  locked: boolean;
  /** Optional host-native escape hatch. */
  raw?: RawEnvelope;
}
