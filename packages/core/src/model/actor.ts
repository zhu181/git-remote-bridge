/**
 * A person or non-human account on a host.
 *
 * Used for Repo.owner, Issue.author, Issue.assignees, PullRequest.author,
 * PullRequest.assignees, PullRequest.reviewers, Comment.author, Issue.closedBy,
 * PullRequest.mergedBy.
 */
export interface Actor {
  /** Host-native numeric id, decimal string. Globally unique on both hosts. */
  id: string;
  /** Host-native handle, canonicalized to the login/username: GitHub "octocat", GitLab "root". */
  uid: string;
  /** Same value as `uid`; kept as a separate name so surfaces can render a "login" column. */
  login: string;
  /** Human display name, or null when the host has none (GitHub REST has no display name). */
  name: string | null;
  /** Avatar image URL, or null. */
  avatarUrl: string | null;
  /** What kind of account this is. */
  kind: 'user' | 'organization' | 'group' | 'bot' | 'service';
  /** Profile URL on the host, or null when the host does not expose one. */
  url: string | null;
}
