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
    'issues.closeReason': unsupported(
      'GitLab has no close reason; the reason is dropped from the request',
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
    'comments.replies': unsupported(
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
    'labels.default': unsupported('GitLab has no default-label concept', ['Label.default']),
    'labels.setOnItem': supported,
    'assignees.set': supported,
    'milestones.set': supported,
    hostSideSearch: partial(
      'GitLab matches the title only and only inside one project; the adapter filters the fetched page client-side',
    ),
  },
};

/**
 * The static capability table of a host — spec chapter 04 §5.1.
 *
 * The table is a constant per host; no network access is involved.
 */
export function capabilitiesFor(host: HostId): ProviderCapabilities {
  return host === 'github' ? GITHUB_CAPABILITIES : GITLAB_CAPABILITIES;
}
