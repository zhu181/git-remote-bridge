/**
 * The capability model — spec chapter 04 §5–§6 and chapter 09 §4.10.
 *
 * A capability is a closed union of ids. Every host has exactly one descriptor per id, so
 * `features` is a total record: a client can ask "does GitLab support `issues.lock`?" without
 * a network request (chapter 04 §1 I6, §5.1).
 *
 * The three behaviours of §5.3 are encoded in the descriptor:
 *
 * - `error`          — raise `CapabilityUnsupportedError` before sending the request,
 * - `degrade`        — perform the closest supported operation; the documented loss is the only loss,
 * - `feature-detect` — resolve at runtime from the repository's own state (§5.2).
 */

import type { HostId } from '../model/index.js';

/**
 * How well a Host supports a capability — spec chapter 04 §5.
 */
export type CapabilitySupport = 'supported' | 'partial' | 'unsupported';

/**
 * What the client must do when a capability is missing — spec chapter 04 §5.
 *
 * - 'error':          raise `CapabilityUnsupportedError` before sending the request.
 * - 'degrade':        perform the closest supported operation, per this descriptor's note;
 *                      the documented loss is the only loss.
 * - 'feature-detect': resolve at runtime from host state (repository-scoped features only).
 */
export type MissingCapabilityBehavior = 'error' | 'degrade' | 'feature-detect';

/**
 * The descriptor of one capability on one host — spec chapter 04 §5.
 */
export interface CapabilityDescriptor {
  /** Support level of this Host. */
  support: CapabilitySupport;
  /** What the client does when the capability is missing. Required when support !== 'supported'. */
  whenUnsupported: MissingCapabilityBehavior;
  /** Canonical fields this capability cannot represent on this Host. */
  unrepresentableFields?: readonly string[];
  /** Human-readable note. Required when support === 'partial'. */
  note?: string;
}

/**
 * The full capability descriptor of one host — spec chapter 04 §5.
 */
export interface ProviderCapabilities {
  /** The Host these capabilities describe. */
  host: HostId;
  /** The descriptor per capability. */
  features: Readonly<Record<CapabilityId, CapabilityDescriptor>>;
}

/**
 * The result of a capability check — spec chapter 09 §4.10.
 */
export interface CapabilityCheck {
  supported: boolean;
  reason?: string;
}

/**
 * The repository-scoped features — spec chapter 04 §5.2.
 */
export type RepositoryFeatureId =
  | 'issues'
  | 'pullRequests'
  | 'labels'
  | 'milestones'
  | 'discussions'
  | 'wiki';

/**
 * The runtime capabilities of one repository — spec chapter 04 §5.2.
 */
export interface RepositoryCapabilities {
  host: HostId;
  /** The repository the features were resolved for ("owner/repo"). */
  repo: string;
  /** Feature availability for this repository. */
  features: Readonly<Record<RepositoryFeatureId, boolean>>;
  /** Features that are off, with the host's own reason when known. */
  unavailable: ReadonlyArray<{ feature: RepositoryFeatureId; reason: string }>;
}

/**
 * The closed union of capability ids — spec chapter 04 §5.
 *
 * A capability that is not in this union does not exist in v1.
 */
export type CapabilityId =
  // repositories
  | 'repos.list'
  | 'repos.get'
  | 'repos.create'
  | 'repos.update'
  | 'repos.archive'
  | 'repos.unarchive'
  | 'repos.delete'
  | 'repos.readme'
  | 'repos.internalVisibility'
  // pull requests
  | 'pullRequests.list'
  | 'pullRequests.get'
  | 'pullRequests.create'
  | 'pullRequests.update'
  | 'pullRequests.merge'
  | 'pullRequests.mergeSquash'
  | 'pullRequests.mergeRebase'
  | 'pullRequests.close'
  | 'pullRequests.reopen'
  | 'pullRequests.requestReviewers'
  | 'pullRequests.draft'
  | 'pullRequests.setTargetBranch'
  | 'pullRequests.mergeQueue'
  // issues
  | 'issues.list'
  | 'issues.get'
  | 'issues.create'
  | 'issues.update'
  | 'issues.close'
  | 'issues.reopen'
  | 'issues.lock'
  | 'issues.transfer'
  | 'issues.closeReason'
  | 'issues.dueDate'
  | 'issues.internal'
  | 'issues.types'
  | 'issues.priority'
  | 'issues.weight'
  // comments
  | 'comments.list'
  | 'comments.get'
  | 'comments.create'
  | 'comments.update'
  | 'comments.delete'
  | 'comments.replies'
  | 'comments.internal'
  | 'comments.review'
  // labels
  | 'labels.list'
  | 'labels.get'
  | 'labels.create'
  | 'labels.update'
  | 'labels.delete'
  | 'labels.description'
  | 'labels.default'
  | 'labels.setOnItem'
  // shared
  | 'assignees.set'
  | 'milestones.set'
  | 'hostSideSearch';

/**
 * The closed union of capability ids, in the order of chapter 04 §5.
 *
 * The runtime list and the compile-time union are kept in step by construction: the table below
 * is typed as `Record<CapabilityId, true>`, so a missing or an extra member is a compile error.
 */
export const CAPABILITY_IDS = [
  'repos.list',
  'repos.get',
  'repos.create',
  'repos.update',
  'repos.archive',
  'repos.unarchive',
  'repos.delete',
  'repos.readme',
  'repos.internalVisibility',
  'pullRequests.list',
  'pullRequests.get',
  'pullRequests.create',
  'pullRequests.update',
  'pullRequests.merge',
  'pullRequests.mergeSquash',
  'pullRequests.mergeRebase',
  'pullRequests.close',
  'pullRequests.reopen',
  'pullRequests.requestReviewers',
  'pullRequests.draft',
  'pullRequests.setTargetBranch',
  'pullRequests.mergeQueue',
  'issues.list',
  'issues.get',
  'issues.create',
  'issues.update',
  'issues.close',
  'issues.reopen',
  'issues.lock',
  'issues.transfer',
  'issues.closeReason',
  'issues.dueDate',
  'issues.internal',
  'issues.types',
  'issues.priority',
  'issues.weight',
  'comments.list',
  'comments.get',
  'comments.create',
  'comments.update',
  'comments.delete',
  'comments.replies',
  'comments.internal',
  'comments.review',
  'labels.list',
  'labels.get',
  'labels.create',
  'labels.update',
  'labels.delete',
  'labels.description',
  'labels.default',
  'labels.setOnItem',
  'assignees.set',
  'milestones.set',
  'hostSideSearch',
] as const satisfies readonly CapabilityId[];

/** Fails to compile unless `T` is `never`. */
type AssertNever<T extends never> = T;

/**
 * Compile-time proof that the runtime list covers the whole union: the list is a subset of the
 * union (`satisfies`) and the union is a subset of the list (this type). If a capability id is
 * added to the union without adding it to the list, this file no longer compiles.
 */
export type CapabilityIdCoverage = AssertNever<
  Exclude<CapabilityId, (typeof CAPABILITY_IDS)[number]>
>;

/* -------------------------------------------------------------------------- */
/* §6 — the capability matrix                                                  */
/* -------------------------------------------------------------------------- */

const supported: CapabilityDescriptor = { support: 'supported', whenUnsupported: 'error' };

function partial(
  note: string,
  unrepresentableFields?: readonly string[],
  whenUnsupported: MissingCapabilityBehavior = 'degrade',
): CapabilityDescriptor {
  const descriptor: CapabilityDescriptor = {
    support: 'partial',
    whenUnsupported,
    note,
  };
  if (unrepresentableFields !== undefined) {
    descriptor.unrepresentableFields = unrepresentableFields;
  }
  return descriptor;
}

function unsupported(
  note: string,
  unrepresentableFields?: readonly string[],
): CapabilityDescriptor {
  const descriptor: CapabilityDescriptor = {
    support: 'unsupported',
    whenUnsupported: 'error',
    note,
  };
  if (unrepresentableFields !== undefined) {
    descriptor.unrepresentableFields = unrepresentableFields;
  }
  return descriptor;
}

/**
 * The GitHub capability table — spec chapter 04 §6.
 */
export const GITHUB_CAPABILITIES: ProviderCapabilities = {
  host: 'github',
  features: {
    'repos.list': supported,
    'repos.get': supported,
    'repos.create': supported,
    'repos.update': supported,
    'repos.archive': supported,
    'repos.unarchive': supported,
    'repos.delete': supported,
    'repos.readme': supported,
    'repos.internalVisibility': partial(
      'internal visibility needs GitHub Enterprise Cloud with org internal-visibility enabled; internal falls back to private',
      ['Visibility.internal'],
    ),
    'pullRequests.list': supported,
    'pullRequests.get': supported,
    'pullRequests.create': supported,
    'pullRequests.update': supported,
    'pullRequests.merge': supported,
    'pullRequests.mergeSquash': supported,
    'pullRequests.mergeRebase': supported,
    'pullRequests.close': supported,
    'pullRequests.reopen': supported,
    'pullRequests.requestReviewers': supported,
    'pullRequests.draft': supported,
    'pullRequests.setTargetBranch': supported,
    'pullRequests.mergeQueue': partial(
      'host-only merge queue; visible in raw only, never through a canonical operation',
      undefined,
      'error',
    ),
    'issues.list': supported,
    'issues.get': supported,
    'issues.create': supported,
    'issues.update': supported,
    'issues.close': supported,
    'issues.reopen': supported,
    'issues.lock': supported,
    'issues.transfer': supported,
    'issues.closeReason': supported,
    'issues.dueDate': unsupported('GitHub has no issue due date', ['Issue.dueOn']),
    'issues.internal': unsupported('GitHub has no confidential issues', ['Issue.isInternal']),
    'issues.types': partial(
      'org-level IssueType objects; not part of the v1 canonical model, the type is not sent',
    ),
    'issues.priority': unsupported('GitHub has no issue priority'),
    'issues.weight': unsupported('GitHub has no issue weight'),
    'comments.list': supported,
    'comments.get': supported,
    'comments.create': supported,
    'comments.update': supported,
    'comments.delete': supported,
    'comments.replies': supported,
    'comments.internal': unsupported('GitHub has no confidential comments'),
    'comments.review': unsupported('diff-anchored review comments are host-specific; use raw'),
    'labels.list': supported,
    'labels.get': supported,
    'labels.create': supported,
    'labels.update': supported,
    'labels.delete': supported,
    'labels.description': supported,
    'labels.default': supported,
    'labels.setOnItem': supported,
    'assignees.set': supported,
    'milestones.set': supported,
    hostSideSearch: supported,
  },
};

/**
 * The GitLab capability table — spec chapter 04 §6.
 */
export const GITLAB_CAPABILITIES: ProviderCapabilities = {
  host: 'gitlab',
  features: {
    'repos.list': supported,
    'repos.get': supported,
    'repos.create': supported,
    'repos.update': supported,
    'repos.archive': supported,
    'repos.unarchive': supported,
    'repos.delete': partial(
      'GitLab deletes the project and its repository content and needs a Maintainer; the adapter archives the project first, then deletes it',
    ),
    'repos.readme': unsupported(
      'GitLab serves the README through its files API; v1 has no canonical README operation',
    ),
    'repos.internalVisibility': supported,
    'pullRequests.list': supported,
    'pullRequests.get': supported,
    'pullRequests.create': supported,
    'pullRequests.update': supported,
    'pullRequests.merge': supported,
    'pullRequests.mergeSquash': supported,
    'pullRequests.mergeRebase': unsupported('GitLab has no rebase merge method'),
    'pullRequests.close': supported,
    'pullRequests.reopen': supported,
    'pullRequests.requestReviewers': supported,
    'pullRequests.draft': supported,
    'pullRequests.setTargetBranch': supported,
    'pullRequests.mergeQueue': unsupported('GitLab has no merge queue'),
    'issues.list': supported,
    'issues.get': supported,
    'issues.create': supported,
    'issues.update': supported,
    'issues.close': supported,
    'issues.reopen': supported,
    'issues.lock': unsupported('GitLab has no issue lock endpoint; discussion_locked is read-only'),
    'issues.transfer': unsupported('the GitLab v4 issue-move endpoint is not covered in v1'),
    'issues.closeReason': partial(
      'GitLab has no close reason; the reason is dropped with a warning and Issue.stateReason is undefined',
      ['Issue.stateReason'],
    ),
    'issues.dueDate': supported,
    'issues.internal': supported,
    'issues.types': partial(
      'flat issue_type enum plus a separate severity field, premium tier; the type is not sent',
    ),
    'issues.priority': partial(
      'premium tier, host-specific; a canonical use is not allowed',
      undefined,
      'error',
    ),
    'issues.weight': partial('premium tier; a canonical use is not allowed', undefined, 'error'),
    'comments.list': supported,
    'comments.get': supported,
    'comments.create': supported,
    'comments.update': supported,
    'comments.delete': supported,
    'comments.replies': partial(
      'GitLab notes are flat; the comment is created as a top-level note',
      ['Comment.inReplyToId'],
    ),
    'comments.internal': supported,
    'comments.review': unsupported('diff-anchored review comments are host-specific; use raw'),
    'labels.list': supported,
    'labels.get': supported,
    'labels.create': supported,
    'labels.update': supported,
    'labels.delete': supported,
    'labels.description': supported,
    'labels.default': partial('GitLab has no default-label concept; Label.default is false', [
      'Label.default',
    ]),
    'labels.setOnItem': supported,
    'assignees.set': supported,
    'milestones.set': supported,
    hostSideSearch: partial(
      'GitLab matches the title only and only inside one project; the adapter filters the fetched page client-side',
    ),
  },
};

/* -------------------------------------------------------------------------- */
/* §6.1 — v2 host capability tables (chapter 4.2 of the host-expansion spec)   */
/* -------------------------------------------------------------------------- */

type MatrixCell = 'S' | 'Pd' | 'Pe' | 'U';

interface CapabilityDetail {
  readonly note?: string;
  readonly fields?: readonly string[];
}

/**
 * Build one complete capability table from the chapter 4.2 matrix.
 *
 * Cells omitted from `cells` are `S` (supported); the matrix only spells out the exceptions.
 * A detail entry supplies the row note and the canonical fields lost by that cell.
 */
function buildCapabilities(
  host: HostId,
  cells: Partial<Record<CapabilityId, Exclude<MatrixCell, 'S'>>>,
  details: Partial<Record<CapabilityId, CapabilityDetail>>,
): ProviderCapabilities {
  const features = {} as Record<CapabilityId, CapabilityDescriptor>;
  for (const id of CAPABILITY_IDS) {
    const cell = cells[id] ?? 'S';
    const detail = details[id];
    const note = detail?.note ?? `${host} does not fully represent ${id}`;
    if (cell === 'S') {
      features[id] =
        detail?.note === undefined
          ? supported
          : { support: 'supported', whenUnsupported: 'error', note: detail.note };
    } else if (cell === 'Pd') {
      features[id] = partial(note, detail?.fields, 'degrade');
    } else if (cell === 'Pe') {
      features[id] = partial(note, detail?.fields, 'error');
    } else {
      features[id] = unsupported(note, detail?.fields);
    }
  }
  return { host, features };
}

const GITEA_CELLS = {
  'repos.readme': 'U',
  'repos.internalVisibility': 'Pd',
  'pullRequests.draft': 'Pd',
  'pullRequests.mergeQueue': 'U',
  'issues.transfer': 'U',
  'issues.closeReason': 'Pd',
  'issues.dueDate': 'Pd',
  'issues.internal': 'U',
  'issues.types': 'U',
  'issues.priority': 'U',
  'issues.weight': 'U',
  'comments.replies': 'Pd',
  'comments.internal': 'U',
  'comments.review': 'U',
  'labels.default': 'Pd',
  hostSideSearch: 'Pd',
} as const satisfies Partial<Record<CapabilityId, Exclude<MatrixCell, 'S'>>>;

const GITEA_DETAILS = {
  'repos.readme': {
    note: 'Gitea has no README content endpoint; contents-file emulation is deliberately not used',
    fields: ['RepoReadme'],
  },
  'repos.internalVisibility': {
    note: 'internal visibility is read-only; writes fall back to private or fail with 422',
    fields: ['Visibility.internal'],
  },
  'pullRequests.draft': {
    note: 'draft is derived from the response; writes emulate WIP: title prefixes (custom prefixes unverified)',
  },
  'pullRequests.mergeQueue': {
    note: 'Gitea has no canonical merge queue operation',
  },
  'issues.transfer': { note: 'canonical issue transfer is not supported on Gitea' },
  'issues.closeReason': {
    note: 'the reason is dropped with a warning; Issue.stateReason is undefined',
    fields: ['Issue.stateReason'],
  },
  'issues.dueDate': {
    note: 'RFC3339 due_date is converted to date-only; clearing uses the unset endpoint',
    fields: ['Issue.dueOn'],
  },
  'issues.internal': {
    note: 'Gitea has no mappable internal issue field',
    fields: ['Issue.isInternal'],
  },
  'issues.types': { note: 'Gitea has no canonical issue type concept', fields: ['Issue.type'] },
  'issues.priority': {
    note: 'host-only priority; a canonical use is not allowed',
    fields: ['Issue.priority'],
  },
  'issues.weight': { note: 'Gitea supports no issue weight', fields: ['Issue.weight'] },
  'comments.replies': {
    note: 'Gitea has no canonical reply linkage; comments are created top-level',
    fields: ['Comment.inReplyToId'],
  },
  'comments.internal': {
    note: 'Gitea has no internal comment flag',
    fields: ['Comment.isInternal'],
  },
  'comments.review': { note: 'review comments are host-only raw data', fields: ['Comment'] },
  'labels.default': {
    note: 'Gitea has no default-label concept; Label.default is false and the input is dropped with a warning',
    fields: ['Label.default'],
  },
  hostSideSearch: {
    note: 'repository search plus issue q; limited scope and sort differences',
  },
  'labels.create': { note: 'color is required on create; no synthetic default is invented' },
} as const satisfies Partial<Record<CapabilityId, CapabilityDetail>>;

const FORGEJO_CELLS = {
  ...GITEA_CELLS,
} as const satisfies Partial<Record<CapabilityId, Exclude<MatrixCell, 'S'>>>;

const FORGEJO_DETAILS = {
  ...GITEA_DETAILS,
  'repos.readme': {
    note: 'Forgejo has no README content endpoint; contents-file emulation is deliberately not used',
    fields: ['RepoReadme'],
  },
  'pullRequests.draft': {
    note: 'draft is derived from the response; writes emulate [WIP] title prefixes (custom prefixes unverified)',
  },
  'pullRequests.mergeQueue': {
    note: 'Forgejo has no canonical merge queue operation',
  },
  'issues.closeReason': {
    note: 'the reason is dropped with a warning; Issue.stateReason is undefined',
    fields: ['Issue.stateReason'],
  },
  'labels.default': {
    note: 'Forgejo has no default-label concept; Label.default is false and the input is dropped with a warning',
    fields: ['Label.default'],
  },
  hostSideSearch: {
    note: 'repository search plus issue q; limited scope and sort differences',
  },
  'pullRequests.create': {
    note: 'reviewers are applied by a documented non-atomic follow-up request after create',
  },
} as const satisfies Partial<Record<CapabilityId, CapabilityDetail>>;

const BITBUCKET_CELLS = {
  'repos.list': 'Pd',
  'repos.archive': 'U',
  'repos.unarchive': 'U',
  'repos.readme': 'U',
  'repos.internalVisibility': 'U',
  'pullRequests.reopen': 'U',
  'pullRequests.requestReviewers': 'U',
  'pullRequests.draft': 'Pe',
  'pullRequests.mergeQueue': 'Pe',
  'issues.list': 'U',
  'issues.get': 'U',
  'issues.create': 'U',
  'issues.update': 'U',
  'issues.close': 'U',
  'issues.reopen': 'U',
  'issues.lock': 'U',
  'issues.transfer': 'U',
  'issues.closeReason': 'U',
  'issues.dueDate': 'U',
  'issues.internal': 'U',
  'issues.types': 'U',
  'issues.priority': 'U',
  'issues.weight': 'U',
  'comments.list': 'Pe',
  'comments.get': 'Pe',
  'comments.create': 'Pe',
  'comments.update': 'Pe',
  'comments.delete': 'Pe',
  'comments.replies': 'Pd',
  'comments.internal': 'U',
  'comments.review': 'U',
  'labels.list': 'U',
  'labels.get': 'U',
  'labels.create': 'U',
  'labels.update': 'U',
  'labels.delete': 'U',
  'labels.description': 'U',
  'labels.default': 'U',
  'labels.setOnItem': 'U',
  'assignees.set': 'U',
  'milestones.set': 'U',
  hostSideSearch: 'U',
} as const satisfies Partial<Record<CapabilityId, Exclude<MatrixCell, 'S'>>>;

const BITBUCKET_DETAILS = {
  'repos.list': {
    note: 'workspace-scoped listing only; no global repository list and several canonical Repo fields are absent',
    fields: ['Repo.watchers', 'Repo.openIssues', 'Repo.license', 'Repo.pushedAt'],
  },
  'repos.archive': {
    note: 'Bitbucket Cloud exposes no repository archive endpoint',
    fields: ['Repo.isArchived'],
  },
  'repos.unarchive': {
    note: 'Bitbucket Cloud exposes no repository unarchive endpoint',
    fields: ['Repo.isArchived'],
  },
  'repos.readme': { note: 'Bitbucket has no README content endpoint', fields: ['RepoReadme'] },
  'repos.internalVisibility': {
    note: 'Bitbucket has no internal visibility concept',
    fields: ['Visibility.internal'],
  },
  'pullRequests.reopen': {
    note: 'Bitbucket declines map to closed and there is no reopen operation',
  },
  'pullRequests.requestReviewers': {
    note: 'Bitbucket has no post-create reviewer mutation endpoint',
    fields: ['PullRequest.reviewers'],
  },
  'pullRequests.draft': {
    note: 'draft is accepted on create; toggling draft is unverified and errors',
    fields: ['PullRequest.isDraft'],
  },
  'pullRequests.mergeQueue': {
    note: 'Bitbucket native merge queue admin endpoints are raw-only; no canonical queue operation exists',
  },
  'issues.list': {
    note: 'Issue Tracker was removed (CHANGE-3401); legacy has_issues and issue endpoints are ignored',
    fields: ['Issue'],
  },
  'issues.get': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue'] },
  'issues.create': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue'] },
  'issues.update': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue'] },
  'issues.close': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue.state'] },
  'issues.reopen': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue.state'] },
  'issues.lock': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue.locked'] },
  'issues.transfer': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue'] },
  'issues.closeReason': {
    note: 'Issue Tracker was removed (CHANGE-3401)',
    fields: ['Issue.stateReason'],
  },
  'issues.dueDate': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue.dueOn'] },
  'issues.internal': {
    note: 'Issue Tracker was removed (CHANGE-3401)',
    fields: ['Issue.isInternal'],
  },
  'issues.types': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue.type'] },
  'issues.priority': {
    note: 'Issue Tracker was removed (CHANGE-3401)',
    fields: ['Issue.priority'],
  },
  'issues.weight': { note: 'Issue Tracker was removed (CHANGE-3401)', fields: ['Issue.weight'] },
  'comments.list': {
    note: 'Bitbucket supports PR comments only; issue-parent comment calls error and inline review comments are excluded',
    fields: ['Comment.parent'],
  },
  'comments.get': {
    note: 'Bitbucket supports PR comments only; issue-parent comment calls error',
    fields: ['Comment.parent'],
  },
  'comments.create': {
    note: 'Bitbucket supports PR comments only; issue-parent comment calls error',
    fields: ['Comment.parent'],
  },
  'comments.update': {
    note: 'Bitbucket supports PR comments only; issue-parent comment calls error',
    fields: ['Comment.parent'],
  },
  'comments.delete': {
    note: 'Bitbucket supports PR comment deletion only; issue-parent comment calls error',
    fields: ['Comment.parent'],
  },
  'comments.replies': {
    note: 'PR replies are supported where the wire shape is fixture-verified; otherwise create top-level and drop inReplyToId',
    fields: ['Comment.inReplyToId'],
  },
  'comments.internal': {
    note: 'Bitbucket has no internal comment flag',
    fields: ['Comment.isInternal'],
  },
  'comments.review': { note: 'inline review comments are host-only raw data', fields: ['Comment'] },
  'labels.list': { note: 'Bitbucket has no label API', fields: ['Label'] },
  'labels.get': { note: 'Bitbucket has no label API', fields: ['Label'] },
  'labels.create': { note: 'Bitbucket has no label API', fields: ['Label'] },
  'labels.update': { note: 'Bitbucket has no label API', fields: ['Label'] },
  'labels.delete': { note: 'Bitbucket has no label API', fields: ['Label'] },
  'labels.description': { note: 'Bitbucket has no label API', fields: ['Label.description'] },
  'labels.default': { note: 'Bitbucket has no label API', fields: ['Label.default'] },
  'labels.setOnItem': { note: 'Bitbucket has no label API', fields: ['Label'] },
  'assignees.set': { note: 'Bitbucket has no assignees API', fields: ['Issue.assignees'] },
  'milestones.set': {
    note: 'Bitbucket has no milestone API',
    fields: ['Issue.milestone', 'PullRequest.milestone'],
  },
  hostSideSearch: {
    note: 'no issue search after Issue Tracker removal; workspace code search is host-only and out of canonical scope',
  },
} as const satisfies Partial<Record<CapabilityId, CapabilityDetail>>;

const GITEE_CELLS = {
  'repos.update': 'Pd',
  'repos.archive': 'U',
  'repos.unarchive': 'U',
  'repos.internalVisibility': 'Pd',
  'pullRequests.update': 'Pd',
  'pullRequests.requestReviewers': 'Pd',
  'pullRequests.setTargetBranch': 'U',
  'pullRequests.mergeQueue': 'U',
  'issues.update': 'Pd',
  'issues.lock': 'U',
  'issues.transfer': 'U',
  'issues.closeReason': 'Pd',
  'issues.dueDate': 'Pd',
  'issues.internal': 'Pd',
  'issues.types': 'Pd',
  'issues.priority': 'Pe',
  'issues.weight': 'U',
  'comments.replies': 'Pd',
  'comments.internal': 'U',
  'comments.review': 'U',
  'labels.description': 'Pd',
  'labels.default': 'Pd',
  'assignees.set': 'Pe',
  hostSideSearch: 'Pd',
} as const satisfies Partial<Record<CapabilityId, Exclude<MatrixCell, 'S'>>>;

const GITEE_DETAILS = {
  'repos.update': {
    note: 'PATCH requires name; only private visibility is writable and homepage/topics/default-branch writes are limited',
    fields: ['Repo.name', 'Repo.visibility', 'Repo.homepage', 'Repo.topics', 'Repo.defaultBranch'],
  },
  'repos.archive': {
    note: 'Gitee exposes no canonical repository archive operation',
    fields: ['Repo.isArchived'],
  },
  'repos.unarchive': {
    note: 'Gitee exposes no canonical repository unarchive operation',
    fields: ['Repo.isArchived'],
  },
  'repos.internalVisibility': {
    note: 'create supports public=2 internal; update can only toggle private, so public/internal transitions degrade',
    fields: ['Visibility.internal'],
  },
  'pullRequests.update': {
    note: 'PATCH lacks target branch, reviewers, assignees and testers; milestone clearing is unverified',
    fields: [
      'PullRequest.targetBranch',
      'PullRequest.reviewers',
      'PullRequest.assignees',
      'PullRequest.milestone',
    ],
  },
  'pullRequests.requestReviewers': {
    note: 'uses the host /pulls/{n}/assignees endpoint; create-time reviewers may be ignored and replace is admin-only',
    fields: ['PullRequest.reviewers'],
  },
  'pullRequests.setTargetBranch': {
    note: 'Gitee has no base field on PATCH; changing the target branch is not supported',
    fields: ['PullRequest.targetBranch'],
  },
  'pullRequests.mergeQueue': {
    note: 'Gitee has no canonical merge queue operation',
  },
  'pullRequests.create': {
    note: 'host assignees are reviewers/testers; canonical PullRequest.assignees is unrepresentable and stays empty',
    fields: ['PullRequest.assignees'],
  },
  'issues.update': {
    note: 'issue type is create-only and toggling security_hole via update errors; other updates succeed',
    fields: ['Issue.type', 'Issue.isInternal'],
  },
  'issues.lock': { note: 'Gitee has no issue lock endpoint', fields: ['Issue.locked'] },
  'issues.transfer': { note: 'Gitee has no canonical issue transfer operation' },
  'issues.closeReason': {
    note: 'the reason is dropped with a warning; Issue.stateReason is undefined',
    fields: ['Issue.stateReason'],
  },
  'issues.dueDate': {
    note: 'deadline is read into dueOn, but there are no create/update write parameters; writes are dropped with a warning',
    fields: ['Issue.dueOn'],
  },
  'issues.internal': {
    note: 'security_hole maps at create time; toggling via update errors',
    fields: ['Issue.isInternal'],
  },
  'issues.types': {
    note: 'issue_type is create-only (issue_type_detail on read) and there is no repository type list',
    fields: ['Issue.type'],
  },
  'issues.priority': {
    note: 'priority 0-4 is read-only raw data with no canonical field',
    fields: ['Issue.priority'],
  },
  'issues.weight': { note: 'Gitee supports no issue weight', fields: ['Issue.weight'] },
  'comments.replies': {
    note: 'Gitee has no canonical reply linkage; comments are created top-level',
    fields: ['Comment.inReplyToId'],
  },
  'comments.internal': {
    note: 'Gitee has no internal comment flag',
    fields: ['Comment.isInternal'],
  },
  'comments.review': { note: 'diff comments are host-only raw data', fields: ['Comment'] },
  'labels.description': {
    note: 'Gitee labels have no description; Label.description is null and input is dropped with a warning',
    fields: ['Label.description'],
  },
  'labels.default': {
    note: 'Gitee has no default-label concept; Label.default is false and input is dropped with a warning',
    fields: ['Label.default'],
  },
  'labels.create': { note: 'color is required on create; no synthetic default is invented' },
  'assignees.set': {
    note: 'issues accept one assignee; more than one or PR host assignees (which are reviewers) error',
    fields: ['Issue.assignees', 'PullRequest.assignees'],
  },
  hostSideSearch: {
    note: 'search issues/repositories/users and issue-list q; no pull request search',
  },
} as const satisfies Partial<Record<CapabilityId, CapabilityDetail>>;

const GITCODE_CELLS = {
  'repos.archive': 'Pe',
  'repos.unarchive': 'Pe',
  'repos.readme': 'U',
  'repos.internalVisibility': 'Pd',
  'pullRequests.close': 'Pe',
  'pullRequests.reopen': 'Pe',
  'pullRequests.setTargetBranch': 'Pe',
  'pullRequests.mergeQueue': 'U',
  'issues.lock': 'U',
  'issues.transfer': 'U',
  'issues.closeReason': 'Pd',
  'issues.dueDate': 'U',
  'issues.internal': 'U',
  'issues.types': 'Pd',
  'issues.priority': 'Pe',
  'issues.weight': 'U',
  'comments.list': 'Pe',
  'comments.get': 'Pe',
  'comments.create': 'Pe',
  'comments.update': 'Pe',
  'comments.delete': 'Pe',
  'comments.replies': 'Pd',
  'comments.internal': 'U',
  'comments.review': 'U',
  'labels.get': 'Pd',
  'labels.description': 'Pd',
  'labels.default': 'Pd',
  'assignees.set': 'Pe',
} as const satisfies Partial<Record<CapabilityId, Exclude<MatrixCell, 'S'>>>;

const GITCODE_DETAILS = {
  'repos.archive': {
    note: 'only the org-level /org/{org}/repo/{repo}/status endpoint exists; personal repositories error',
    fields: ['Repo.isArchived'],
  },
  'repos.unarchive': {
    note: 'only the org-level /org/{org}/repo/{repo}/status endpoint exists; personal repositories error',
    fields: ['Repo.isArchived'],
  },
  'repos.readme': { note: 'GitCode has no README content endpoint', fields: ['RepoReadme'] },
  'repos.internalVisibility': {
    note: 'internal semantics are inconsistent; fallback to private when unclear',
    fields: ['Visibility.internal'],
  },
  'pullRequests.close': {
    note: 'update-state spellings and read-back are unverified; supported portion is fixture-gated',
  },
  'pullRequests.reopen': {
    note: 'update-state spellings and read-back are unverified; supported portion is fixture-gated',
  },
  'pullRequests.setTargetBranch': {
    note: 'the update schema has no documented target-branch change',
    fields: ['PullRequest.targetBranch'],
  },
  'pullRequests.mergeQueue': { note: 'GitCode has no canonical merge queue operation' },
  'issues.lock': { note: 'GitCode has no issue lock endpoint', fields: ['Issue.locked'] },
  'issues.transfer': { note: 'GitCode has no canonical issue transfer operation' },
  'issues.closeReason': {
    note: 'the reason is dropped with a warning; Issue.stateReason is undefined',
    fields: ['Issue.stateReason'],
  },
  'issues.dueDate': { note: 'GitCode has no issue due date', fields: ['Issue.dueOn'] },
  'issues.internal': {
    note: 'security_hole semantics are too ambiguous to map to isInternal',
    fields: ['Issue.isInternal'],
  },
  'issues.types': {
    note: 'types are enterprise-only host data; the canonical type is not representable',
    fields: ['Issue.type'],
  },
  'issues.priority': {
    note: 'priority is enterprise-only raw data with no canonical field',
    fields: ['Issue.priority'],
  },
  'issues.weight': { note: 'GitCode supports no issue weight', fields: ['Issue.weight'] },
  'comments.list': {
    note: 'canonical comments are issue comments only; PR discussion/diff threads error as host-only review data',
    fields: ['Comment.parent'],
  },
  'comments.get': {
    note: 'canonical comments are issue comments only; PR-parent calls error',
    fields: ['Comment.parent'],
  },
  'comments.create': {
    note: 'canonical comments are issue comments only; PR-parent calls error',
    fields: ['Comment.parent'],
  },
  'comments.update': {
    note: 'canonical comments are issue comments only; PR-parent calls error',
    fields: ['Comment.parent'],
  },
  'comments.delete': {
    note: 'canonical comments are issue comments only; PR-parent calls error',
    fields: ['Comment.parent'],
  },
  'comments.replies': {
    note: 'GitCode has no canonical reply linkage; comments are created top-level',
    fields: ['Comment.inReplyToId'],
  },
  'comments.internal': {
    note: 'GitCode has no internal comment flag',
    fields: ['Comment.isInternal'],
  },
  'comments.review': {
    note: 'PR discussion and diff threads are host-only raw data',
    fields: ['Comment'],
  },
  'labels.get': {
    note: 'no dedicated get-by-name endpoint; list plus exact match (cached per repository)',
  },
  'labels.description': {
    note: 'GitCode labels have no description; Label.description is null and input is dropped with a warning',
    fields: ['Label.description'],
  },
  'labels.default': {
    note: 'GitCode has no default-label concept; Label.default is false and input is dropped with a warning',
    fields: ['Label.default'],
  },
  'labels.create': { note: 'color is required on create; no synthetic default is invented' },
  'assignees.set': {
    note: 'issues accept one assignee object; more than one assignee errors',
    fields: ['Issue.assignees'],
  },
  hostSideSearch: { note: 'documented search endpoints; fixture-gated' },
} as const satisfies Partial<Record<CapabilityId, CapabilityDetail>>;

const CNB_CELLS = {
  'repos.create': 'Pd',
  'repos.update': 'Pd',
  'repos.readme': 'U',
  'repos.internalVisibility': 'U',
  'pullRequests.create': 'Pd',
  'pullRequests.update': 'Pd',
  'pullRequests.requestReviewers': 'Pd',
  'pullRequests.draft': 'Pe',
  'pullRequests.setTargetBranch': 'U',
  'pullRequests.mergeQueue': 'U',
  'issues.create': 'Pd',
  'issues.update': 'Pd',
  'issues.lock': 'U',
  'issues.transfer': 'U',
  'issues.dueDate': 'Pd',
  'issues.internal': 'Pd',
  'issues.types': 'U',
  'issues.priority': 'Pe',
  'issues.weight': 'U',
  'comments.delete': 'U',
  'comments.replies': 'Pd',
  'comments.internal': 'U',
  'comments.review': 'U',
  'labels.get': 'Pd',
  'labels.default': 'Pd',
  'assignees.set': 'Pd',
  'milestones.set': 'U',
  hostSideSearch: 'Pd',
} as const satisfies Partial<Record<CapabilityId, Exclude<MatrixCell, 'S'>>>;

const CNB_DETAILS = {
  'repos.create': {
    note: 'creates a basic repository; template, README and default-branch inputs are absent',
    fields: ['CreateRepoInput.defaultBranch', 'CreateRepoInput.topics', 'CreateRepoInput.homepage'],
  },
  'repos.update': {
    note: 'writes description/license/site/topics only; visibility, defaultBranch and name are dropped with a warning',
    fields: ['Repo.name', 'Repo.visibility', 'Repo.defaultBranch'],
  },
  'repos.readme': { note: 'CNB has no README content endpoint', fields: ['RepoReadme'] },
  'repos.internalVisibility': {
    note: 'CNB has Public/Private/Secret only; Secret is a separate concept and not internal',
    fields: ['Visibility.internal'],
  },
  'pullRequests.create': {
    note: 'the form lacks draft/labels/assignees/reviewers; follow-up calls are non-atomic and the PR is re-fetched',
    fields: [
      'PullRequest.isDraft',
      'PullRequest.labels',
      'PullRequest.assignees',
      'PullRequest.reviewers',
    ],
  },
  'pullRequests.update': {
    note: 'PATCH writes title/body/state; labels, assignees and reviewers use follow-up calls',
    fields: ['PullRequest.labels', 'PullRequest.assignees', 'PullRequest.reviewers'],
  },
  'pullRequests.requestReviewers': {
    note: 'add/remove only with no replace or GET; maximum 16 reviewers',
    fields: ['PullRequest.reviewers'],
  },
  'pullRequests.draft': {
    note: 'is_wip is read-only; draft writes error',
    fields: ['PullRequest.isDraft'],
  },
  'pullRequests.setTargetBranch': {
    note: 'CNB lacks a documented target-branch change',
    fields: ['PullRequest.targetBranch'],
  },
  'pullRequests.mergeQueue': { note: 'CNB has no canonical merge queue operation' },
  'issues.create': {
    note: 'creates the issue with supported fields; unsupported inputs are dropped with a warning',
    fields: ['Issue.milestone'],
  },
  'issues.update': {
    note: 'updates supported fields; unsupported inputs are dropped with a warning',
    fields: ['Issue.milestone'],
  },
  'issues.lock': { note: 'CNB has no issue lock endpoint', fields: ['Issue.locked'] },
  'issues.transfer': { note: 'CNB has no canonical issue transfer operation' },
  'issues.dueDate': {
    note: 'maps start/end dates to one dueOn with host rounding/truncation loss',
    fields: ['Issue.dueOn'],
  },
  'issues.internal': {
    note: 'maps the host invisible flag to isInternal (partial mapping)',
    fields: ['Issue.isInternal'],
  },
  'issues.types': { note: 'CNB has no canonical issue type concept', fields: ['Issue.type'] },
  'issues.priority': {
    note: 'priority is a host-only enum with no canonical field',
    fields: ['Issue.priority'],
  },
  'issues.weight': { note: 'CNB supports no issue weight', fields: ['Issue.weight'] },
  'comments.delete': { note: 'CNB has no comment delete endpoint', fields: ['Comment'] },
  'comments.replies': {
    note: 'CNB has no canonical reply linkage; comments are created top-level and warnings report the loss',
    fields: ['Comment.inReplyToId'],
  },
  'comments.internal': { note: 'CNB has no internal comment flag', fields: ['Comment.isInternal'] },
  'comments.review': {
    note: 'review and diff comments are host-only raw data',
    fields: ['Comment'],
  },
  'labels.get': {
    note: 'no dedicated get-by-name endpoint; list plus exact match (cached per repository)',
  },
  'labels.default': {
    note: 'CNB has no default-label concept; Label.default is false and input is dropped with a warning',
    fields: ['Label.default'],
  },
  'assignees.set': {
    note: 'issues replace up to 8 assignees; PRs add/remove up to 8',
    fields: ['Issue.assignees', 'PullRequest.assignees'],
  },
  'milestones.set': {
    note: 'milestones are unsupported on CNB',
    fields: ['Issue.milestone', 'PullRequest.milestone'],
  },
  hostSideSearch: {
    note: 'public repository search plus repository-scoped issue keyword search only',
  },
} as const satisfies Partial<Record<CapabilityId, CapabilityDetail>>;

/** Gitea capability table — spec host-expansion chapter 4.2. */
export const GITEA_CAPABILITIES: ProviderCapabilities = buildCapabilities(
  'gitea',
  GITEA_CELLS,
  GITEA_DETAILS,
);

/** Forgejo capability table — spec host-expansion chapter 4.2. */
export const FORGEJO_CAPABILITIES: ProviderCapabilities = buildCapabilities(
  'forgejo',
  FORGEJO_CELLS,
  FORGEJO_DETAILS,
);

/** Bitbucket capability table — spec host-expansion chapter 4.2. */
export const BITBUCKET_CAPABILITIES: ProviderCapabilities = buildCapabilities(
  'bitbucket',
  BITBUCKET_CELLS,
  BITBUCKET_DETAILS,
);

/** Gitee capability table — spec host-expansion chapter 4.2. */
export const GITEE_CAPABILITIES: ProviderCapabilities = buildCapabilities(
  'gitee',
  GITEE_CELLS,
  GITEE_DETAILS,
);

/** GitCode capability table — spec host-expansion chapter 4.2. */
export const GITCODE_CAPABILITIES: ProviderCapabilities = buildCapabilities(
  'gitcode',
  GITCODE_CELLS,
  GITCODE_DETAILS,
);

/** CNB capability table — spec host-expansion chapter 4.2. */
export const CNB_CAPABILITIES: ProviderCapabilities = buildCapabilities(
  'cnb',
  CNB_CELLS,
  CNB_DETAILS,
);

const CAPABILITY_TABLES: Readonly<Record<HostId, ProviderCapabilities>> = {
  github: GITHUB_CAPABILITIES,
  gitlab: GITLAB_CAPABILITIES,
  gitea: GITEA_CAPABILITIES,
  forgejo: FORGEJO_CAPABILITIES,
  bitbucket: BITBUCKET_CAPABILITIES,
  gitee: GITEE_CAPABILITIES,
  gitcode: GITCODE_CAPABILITIES,
  cnb: CNB_CAPABILITIES,
};

/**
 * The static capability table of a host — spec chapter 04 §5.1.
 *
 * The table is a constant per host; no network access is involved.
 */
export function capabilitiesFor(host: HostId): ProviderCapabilities {
  return CAPABILITY_TABLES[host];
}
