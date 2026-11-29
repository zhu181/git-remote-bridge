/**
 * A label attached to Issues and PullRequests.
 *
 * Note: GitHub returns label objects inline with issues and pull requests
 * (GET /repos/{owner}/{repo}/issues/{issue_number} -> `labels[]` is an array of objects).
 * GitLab returns **strings** in issue and merge-request payloads (`labels: ["bug", "docs"]`) and
 * full objects only from GET /projects/{id}/labels. The GitLab adapter therefore resolves
 * label names to label objects when it can (label list endpoint or the label detail endpoint)
 * and otherwise synthesizes a partial Label (id = name, color = null, description = null,
 * default = false).
 */
export interface Label {
  /**
   * Host-native label id as a decimal string.
   * GitHub: globally unique. GitLab: unique only within the project/group (project labels
   * reuse group ids), so `uid` — not `id` — is the reliable address.
   */
  id: string;
  /** Human address of the label within its repository: "owner/name#labels/bug". */
  uid: string;
  /** Label name, without any leading '#'. */
  name: string;
  /** Hex color WITHOUT the leading '#', e.g. "d73a4a". Null when the host does not expose one. */
  color: string | null;
  /** Label description, or null. */
  description: string | null;
  /** True for the host's built-in default labels (GitHub). Always false for GitLab. */
  default: boolean;
}
