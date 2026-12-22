/**
 * Selectors, list options and write inputs of the Provider interface — spec chapter 04 §3–§4.
 *
 * Everything in this module is pure data. The names, fields and optionality are fixed by the
 * spec; an adapter turns a selector into a host id and a write input into a host body.
 *
 * The write inputs (I4 of chapter 04 §1) contain **only writable** canonical fields: read-only
 * fields (`id`, `uid`, `host`, `createdAt`, `raw`, …) are structurally absent, so a client
 * cannot send them by mistake.
 */

import type { Cursor, IsoDateTime, StateReason, Visibility } from '../model/index.js';

/* -------------------------------------------------------------------------- */
/* §3 — shared primitives                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Which canonical resource a comment or a label set hangs off — spec chapter 04 §3.
 */
export interface ItemRef {
  kind: 'issue' | 'pull_request';
  /** Per-repository sequence number (GitHub `number`, GitLab `iid`); host-native string on widened hosts. */
  number: number | string;
}

/**
 * Identifies an account by host handle or by host id — spec chapter 04 §3.
 */
export interface ActorSelector {
  /** Login (GitHub) or username (GitLab). */
  login?: string;
  /** Host-native id as a decimal string (chapter 02 §2.3). */
  id?: string;
}

/**
 * Identifies a milestone — spec chapter 04 §3. At least one of the three must be given.
 */
export interface MilestoneSelector {
  /** Host-native milestone id, decimal string. */
  id?: string;
  /** Per-repository milestone number. */
  number?: number;
  /** Exact title. */
  title?: string;
}

/**
 * Identifies a label by name (case-insensitive on GitHub, case-sensitive on GitLab) —
 * spec chapter 04 §3.
 */
export type LabelSelector = string;

/**
 * Sort order shared by list operations — spec chapter 04 §3.
 */
export interface ListOrder {
  /** Field to sort by. */
  field: 'created' | 'updated' | 'pushed' | 'number' | 'title';
  /** Direction. Default 'desc' for 'created'/'updated'/'pushed', 'asc' for 'number'/'title'. */
  direction?: 'asc' | 'desc';
}

/* -------------------------------------------------------------------------- */
/* §4.4 — comments                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Options of `comments.list` — spec chapter 04 §4.4.
 *
 * The HTTP contract of chapter 08 §7.5 lists `limit` and `cursor` for the comments route, so
 * the provider has to carry them (amendment 33).
 */
export interface CommentListOptions {
  /** Page size. Default 30; hosts clamp to their own maximum. */
  limit?: number;
  /** Cursor from a previous page. */
  cursor?: Cursor;
}

/* -------------------------------------------------------------------------- */
/* §4.5 — labels                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Options of `labels.list` — spec chapter 04 §4.5.
 *
 * The HTTP contract of chapter 08 §7.6 lists `limit` and `cursor` for the labels route
 * (amendment 33).
 */
export interface LabelListOptions {
  /** Page size. Default 30; hosts clamp to their own maximum. */
  limit?: number;
  /** Cursor from a previous page. */
  cursor?: Cursor;
}

/* -------------------------------------------------------------------------- */
/* §4.1 — repositories                                                         */
/* -------------------------------------------------------------------------- */

/** Options of `repos.list` — spec chapter 04 §4.1. */
export interface RepoListOptions {
  /**
   * 'all' (default) = every repository visible to the credential; 'owned' = the remote
   * account's own; 'member' = repositories the account is a member of.
   */
  scope?: 'all' | 'owned' | 'member';
  /** Restrict to one account (user/org/group). Defaults to the remote's account. */
  account?: string;
  /** Host-side text search. */
  query?: string;
  /** Sort order. */
  order?: ListOrder;
  /** Page size. Default 30; hosts clamp to their own maximum. */
  limit?: number;
  /** Cursor from a previous page. */
  cursor?: Cursor;
}

/** Input of `repos.create` — spec chapter 04 §4.1. */
export interface CreateRepoInput {
  /** Repository name (the slug). */
  name: string;
  /** Owning account. Defaults to the remote's account. */
  owner?: string;
  /** Human description. */
  description?: string;
  /** Canonical visibility. */
  visibility?: Visibility;
  /** Whether the new repository is a template. */
  isTemplate?: boolean;
  /** Initial README. */
  initializeWithReadme?: boolean;
}

/** Input of `repos.update` — spec chapter 04 §4.1. */
export interface UpdateRepoInput {
  description?: string | null;
  /** Canonical visibility. */
  visibility?: Visibility;
  defaultBranch?: string;
  homepage?: string | null;
  topics?: string[];
}

/** Options of `repos.readme` — spec chapter 04 §4.1. */
export interface ReadmeOptions {
  /** Branch or tag to read the README from. Defaults to the repository's default branch. */
  ref?: string;
}

/* -------------------------------------------------------------------------- */
/* §4.2 — pull requests                                                        */
/* -------------------------------------------------------------------------- */

/** Options of `pullRequests.list` — spec chapter 04 §4.2. */
export interface PullRequestListOptions {
  /** 'open' (default) | 'closed' | 'merged' | 'all'. */
  state?: 'open' | 'closed' | 'merged' | 'all';
  /** Filter by source branch. */
  head?: string;
  /** Filter by target branch. */
  base?: string;
  /** Filter by label names. */
  labels?: string[];
  /** Filter by author handle. */
  author?: string;
  /** Filter by draft status. */
  draft?: boolean;
  order?: ListOrder;
  limit?: number;
  cursor?: Cursor;
}

/** Input of `pullRequests.create` — spec chapter 04 §4.2. */
export interface CreatePullRequestInput {
  title: string;
  /** Body text. */
  body?: string | null;
  /** Source branch in the same repository. */
  sourceRef: string;
  /** Target branch. Defaults to the repository's default branch. */
  targetRef?: string;
  /** Draft / work-in-progress. */
  isDraft?: boolean;
  /** Accounts to assign. */
  assignees?: ActorSelector[];
  /** Accounts to request review from. */
  reviewers?: ActorSelector[];
  /** Label names. */
  labels?: string[];
  /** Milestone. */
  milestone?: MilestoneSelector;
}

/** Input of `pullRequests.update` — spec chapter 04 §4.2. */
export interface UpdatePullRequestInput {
  title?: string;
  body?: string | null;
  /** Retarget the pull request. */
  targetRef?: string;
  isDraft?: boolean;
  assignees?: ActorSelector[];
  labels?: LabelSelector[];
  milestone?: MilestoneSelector | null;
  state?: 'open' | 'closed';
}

/** Input of `pullRequests.merge` — spec chapter 04 §4.2. */
export interface MergePullRequestInput {
  /** Commit message for the merge commit. */
  commitMessage?: string;
  /** Merge method. 'merge' (default) | 'squash' | 'rebase'. */
  method?: 'merge' | 'squash' | 'rebase';
  /** Delete the source branch after merging (GitLab honors it; GitHub ignores it). */
  deleteSourceBranch?: boolean;
}

/* -------------------------------------------------------------------------- */
/* §4.3 — issues                                                               */
/* -------------------------------------------------------------------------- */

/** Options of `issues.list` — spec chapter 04 §4.3. */
export interface IssueListOptions {
  /** 'open' (default) | 'closed' | 'all'. */
  state?: 'open' | 'closed' | 'all';
  /** Filter by label names. */
  labels?: string[];
  /** Filter by assignee handle or id. */
  assignee?: ActorSelector;
  /** Only issues updated at or after this timestamp. */
  since?: IsoDateTime;
  /** Host-side text search in title and body. */
  search?: string;
  order?: ListOrder;
  limit?: number;
  cursor?: Cursor;
}

/** Input of `issues.create` — spec chapter 04 §4.3. */
export interface CreateIssueInput {
  title: string;
  body?: string | null;
  assignees?: ActorSelector[];
  labels?: LabelSelector[];
  milestone?: MilestoneSelector;
  /** Due date, "YYYY-MM-DD". */
  dueOn?: string;
  /** Internal (project-members-only) issue. GitLab only; GitHub → CapabilityUnsupportedError. */
  isInternal?: boolean;
}

/** Input of `issues.update` — spec chapter 04 §4.3. */
export interface UpdateIssueInput {
  title?: string;
  body?: string | null;
  assignees?: ActorSelector[];
  labels?: LabelSelector[];
  milestone?: MilestoneSelector | null;
  state?: 'open' | 'closed';
  /** Reason for closing. GitHub only; GitLab → dropped (degrade). */
  stateReason?: StateReason;
  dueOn?: string | null;
  isInternal?: boolean;
}

/* -------------------------------------------------------------------------- */
/* §4.4 — comments                                                             */
/* -------------------------------------------------------------------------- */

/** Input of `comments.create` — spec chapter 04 §4.4. */
export interface CreateCommentInput {
  body: string;
  /** Reply to another comment. GitHub issue comments only; GitLab → degrade. */
  inReplyToId?: string;
  /** Internal (project-members-only) comment. GitLab only; GitHub → CapabilityUnsupportedError. */
  isInternal?: boolean;
}

/** Input of `comments.update` — spec chapter 04 §4.4. */
export interface UpdateCommentInput {
  body: string;
}

/* -------------------------------------------------------------------------- */
/* §4.5 — labels                                                               */
/* -------------------------------------------------------------------------- */

/** Input of `labels.create` — spec chapter 04 §4.5. */
export interface CreateLabelInput {
  /** Label name, without a leading '#'. */
  name: string;
  /** Hex color WITHOUT the leading '#', e.g. "d73a4a". */
  color?: string;
  description?: string | null;
  /** Make the label one of the host's default labels (GitHub only). */
  default?: boolean;
}

/** Input of `labels.update` — spec chapter 04 §4.5. */
export interface UpdateLabelInput {
  /** New name. */
  name?: string;
  /** New hex color without '#'. */
  color?: string;
  description?: string | null;
}

/* -------------------------------------------------------------------------- */
/* §4.6 — constructing a Provider                                              */
/* -------------------------------------------------------------------------- */

/**
 * Options of a Provider — spec chapter 04 §4.6.
 */
export interface ProviderOptions {
  /** Attach the host payload to every returned resource (chapter 02 §1 I6). Default false. */
  includeRaw?: boolean;
  /**
   * Enable destructive operations (`repos.delete`, `labels.delete`, `comments.delete`,
   * `pullRequests.merge`). Default false.
   */
  allowDestructive?: boolean;
  /** Per-request timeout override, ms. Default 30000 (chapter 05 §10.1). */
  timeoutMs?: number;
  /** Polling budget for asynchronous merges (Bitbucket), ms. Default 60000. */
  mergeWaitMs?: number;
}
