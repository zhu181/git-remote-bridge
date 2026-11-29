/**
 * A milestone, carried by value.
 *
 * Milestone is a separate concept on both hosts but it is not one of the five canonical
 * resources of v1. It is therefore carried as a plain value object, never as a separately
 * fetched resource with its own id/uid lifecycle.
 */
export interface MilestoneRef {
  /** Host-native numeric milestone id, decimal string. */
  id: string;
  /** Human address of the milestone within its repository: "owner/name#milestones/3". */
  uid: string;
  /** Milestone title. */
  title: string;
  /** Milestone description, or null. */
  description: string | null;
  /** Due date (date only, "YYYY-MM-DD"), or null. */
  dueOn: string | null;
  /** Canonical state: GitHub "open"/"closed", GitLab "active"/"closed". */
  state: 'open' | 'closed';
}
