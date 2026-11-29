import type { Actor } from './actor.js';
import type { HostId, IsoDateTime, RawEnvelope } from './raw-envelope.js';

/** Visibility of a repository, in host-neutral terms. */
export type Visibility = 'public' | 'private' | 'internal';

export interface Repo {
  /** Host-native numeric repository id, decimal string (GitHub `id`, GitLab `id`). */
  id: string;
  /** Human address of the repository on its host: "owner/name". */
  uid: string;
  /** The host this repository lives on. */
  host: HostId;
  /** Repository name without the owner, e.g. "git-remote-bridge". */
  name: string;
  /** "owner/name" — GitHub `full_name`, GitLab `path_with_namespace`. */
  fullName: string;
  /** Owning user, organization, or group. */
  owner: Actor;
  /** Repository description, or null. */
  description: string | null;
  /** Canonical visibility. */
  visibility: Visibility;
  /** Default branch name, or null when the repository is empty. */
  defaultBranch: string | null;
  /** True when the repository is a fork of another repository. */
  isFork: boolean;
  /** True when the repository is archived (read-only). */
  isArchived: boolean;
  /** True when the repository is disabled (GitHub `disabled`). GitLab has no equivalent: always false. */
  isDisabled: boolean;
  /** True when the repository is a template (GitHub `is_template`). GitLab: always false. */
  isTemplate: boolean;
  /** Web URL of the repository. */
  url: string;
  /** Homepage URL declared by the repository, or null. */
  homepage: string | null;
  /** HTTPS clone URL, or null. */
  cloneUrl: string | null;
  /** SSH clone URL, or null. */
  sshUrl: string | null;
  /** Primary language, or null when the host does not report one. */
  language: string | null;
  /** Topics / tags. GitHub `topics`, GitLab `topics` (falling back to the legacy `tag_list`). */
  topics: string[];
  /** Star count. GitHub `stargazers_count`, GitLab `star_count`. */
  stars: number;
  /** Fork count. GitHub `forks_count`, GitLab `forks_count`. */
  forks: number;
  /** Watcher/subscriber count, or null when the host does not expose it (GitLab: null). */
  watchers: number | null;
  /**
   * Count of open Issues. GitHub `open_issues_count` COUNTS PULL REQUESTS as well; GitLab
   * `open_issues_count` counts only issues. This field is therefore NOT comparable across
   * hosts.
   */
  openIssues: number;
  /** License: short key, display name, SPDX id. Null when the host reports no license. */
  license: {
    key: string;
    name: string;
    spdxId: string | null;
  } | null;
  /** Creation timestamp. */
  createdAt: IsoDateTime;
  /** Last update timestamp (metadata, not pushes). */
  updatedAt: IsoDateTime;
  /** Timestamp of the last push, or null when the host does not report one. */
  pushedAt: IsoDateTime | null;
  /** True when the default branch is protected, or null when the host does not expose it. */
  defaultBranchProtected: boolean | null;
  /** Optional host-native escape hatch. Undefined unless explicitly requested. */
  raw?: RawEnvelope;
}
