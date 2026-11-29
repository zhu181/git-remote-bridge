// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type {
  Actor,
  Comment,
  Cursor,
  Issue,
  Label,
  Page,
  PullRequest,
  Repo,
  RepoRef,
} from '../../src/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

/**
 * Type-level helpers.
 *
 * `Equals` is the standard identity check for two types: it is true only when A and B are
 * the very same type (mutually assignable in both directions with no widening).
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/**
 * The canonical key sets, listed once and used both as a compile-time expectation
 * (`Equals<keyof Resource, ...>`) and as a runtime expectation (`Object.keys`).
 */
const expectedRepoKeys = [
  'id',
  'uid',
  'host',
  'name',
  'fullName',
  'owner',
  'description',
  'visibility',
  'defaultBranch',
  'isFork',
  'isArchived',
  'isDisabled',
  'isTemplate',
  'url',
  'homepage',
  'cloneUrl',
  'sshUrl',
  'language',
  'topics',
  'stars',
  'forks',
  'watchers',
  'openIssues',
  'license',
  'createdAt',
  'updatedAt',
  'pushedAt',
  'defaultBranchProtected',
  'raw',
] as const;

const expectedPullRequestKeys = [
  'id',
  'uid',
  'host',
  'repo',
  'number',
  'title',
  'body',
  'state',
  'isDraft',
  'author',
  'assignees',
  'reviewers',
  'labels',
  'milestone',
  'sourceRef',
  'sourceSha',
  'sourceRepo',
  'targetRef',
  'targetSha',
  'createdAt',
  'updatedAt',
  'closedAt',
  'mergedAt',
  'mergedBy',
  'mergeCommitSha',
  'url',
  'commentsCount',
  'locked',
  'raw',
] as const;

const expectedIssueKeys = [
  'id',
  'uid',
  'host',
  'repo',
  'number',
  'title',
  'body',
  'state',
  'stateReason',
  'author',
  'assignees',
  'labels',
  'milestone',
  'dueOn',
  'isInternal',
  'createdAt',
  'updatedAt',
  'closedAt',
  'closedBy',
  'url',
  'commentsCount',
  'locked',
  'raw',
] as const;

const expectedCommentKeys = [
  'id',
  'uid',
  'host',
  'repo',
  'parent',
  'author',
  'body',
  'createdAt',
  'updatedAt',
  'url',
  'isSystem',
  'isInternal',
  'inReplyToId',
  'raw',
] as const;

const expectedLabelKeys = ['id', 'uid', 'name', 'color', 'description', 'default'] as const;

// Compile-time assertions: the canonical key sets must be exactly these — no extra field,
// no renamed field, no missing field.
const repoKeysAreExact: Equals<keyof Repo, (typeof expectedRepoKeys)[number]> = true;
const pullRequestKeysAreExact: Equals<keyof PullRequest, (typeof expectedPullRequestKeys)[number]> =
  true;
const issueKeysAreExact: Equals<keyof Issue, (typeof expectedIssueKeys)[number]> = true;
const commentKeysAreExact: Equals<keyof Comment, (typeof expectedCommentKeys)[number]> = true;
const labelKeysAreExact: Equals<keyof Label, (typeof expectedLabelKeys)[number]> = true;

/** The keys a literal actually carries: the expected keys minus the optional ones. */
function present(keys: readonly string[], optional: readonly string[]): string[] {
  return keys.filter((key) => !optional.includes(key)).sort();
}

const actor: Actor = {
  id: '42',
  uid: 'zhu181',
  login: 'zhu181',
  name: null,
  avatarUrl: null,
  kind: 'user',
  url: 'https://github.com/zhu181',
};

const repoRef: RepoRef = {
  host: 'github',
  id: '999',
  uid: 'zhu181/git-remote-bridge',
  fullName: 'zhu181/git-remote-bridge',
  url: 'https://github.com/zhu181/git-remote-bridge',
};

const label: Label = {
  id: '501',
  uid: 'zhu181/git-remote-bridge#labels/bug',
  name: 'bug',
  color: 'd73a4a',
  description: null,
  default: false,
};

// Every resource below is built from its canonical fields only: `raw` and the
// host-specific optional fields are omitted.
const repo: Repo = {
  id: '999',
  uid: 'zhu181/git-remote-bridge',
  host: 'github',
  name: 'git-remote-bridge',
  fullName: 'zhu181/git-remote-bridge',
  owner: actor,
  description: null,
  visibility: 'private',
  defaultBranch: 'main',
  isFork: false,
  isArchived: false,
  isDisabled: false,
  isTemplate: false,
  url: 'https://github.com/zhu181/git-remote-bridge',
  homepage: null,
  cloneUrl: 'https://github.com/zhu181/git-remote-bridge.git',
  sshUrl: 'git@github.com:zhu181/git-remote-bridge.git',
  language: 'TypeScript',
  topics: ['git'],
  stars: 0,
  forks: 0,
  watchers: null,
  openIssues: 0,
  license: null,
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-02T10:11:12.000Z',
  pushedAt: null,
  defaultBranchProtected: null,
};

const pullRequest: PullRequest = {
  id: '1234567',
  uid: 'zhu181/git-remote-bridge#12',
  host: 'github',
  repo: repoRef,
  number: 12,
  title: 'Canonical model',
  body: null,
  state: 'open',
  isDraft: false,
  author: actor,
  assignees: [],
  reviewers: [],
  labels: [label],
  milestone: null,
  sourceRef: 'feature/x',
  sourceSha: null,
  sourceRepo: null,
  targetRef: 'main',
  targetSha: null,
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-02T10:11:12.000Z',
  closedAt: null,
  mergedAt: null,
  mergedBy: null,
  mergeCommitSha: null,
  url: 'https://github.com/zhu181/git-remote-bridge/pull/12',
  commentsCount: null,
  locked: false,
};

const issue: Issue = {
  id: '1234567',
  uid: 'zhu181/git-remote-bridge#4',
  host: 'github',
  repo: repoRef,
  number: 4,
  title: 'Canonical model: field-level mapping',
  body: null,
  state: 'open',
  author: actor,
  assignees: [],
  labels: [label],
  milestone: null,
  dueOn: null,
  isInternal: false,
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-02T10:11:12.000Z',
  closedAt: null,
  url: 'https://github.com/zhu181/git-remote-bridge/issues/4',
  commentsCount: 2,
  locked: false,
};

const comment: Comment = {
  id: '42',
  uid: 'zhu181/git-remote-bridge#4/comments/42',
  host: 'github',
  repo: repoRef,
  parent: {
    kind: 'issue',
    number: 4,
    uid: 'zhu181/git-remote-bridge#4',
  },
  author: actor,
  body: '',
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-01T09:00:00.000Z',
  url: null,
  isSystem: false,
  isInternal: false,
  inReplyToId: null,
};

test('the canonical model exposes exactly the specified key sets', () => {
  assert.equal(repoKeysAreExact, true);
  assert.equal(pullRequestKeysAreExact, true);
  assert.equal(issueKeysAreExact, true);
  assert.equal(commentKeysAreExact, true);
  assert.equal(labelKeysAreExact, true);
});

test('every canonical resource carries exactly the canonical fields', () => {
  // The optional fields are absent from these literals, so only the required ones appear.
  assert.deepEqual(Object.keys(repo).sort(), present(expectedRepoKeys, ['raw']));
  assert.deepEqual(Object.keys(pullRequest).sort(), present(expectedPullRequestKeys, ['raw']));
  assert.deepEqual(
    Object.keys(issue).sort(),
    present(expectedIssueKeys, ['raw', 'stateReason', 'closedBy']),
  );
  assert.deepEqual(Object.keys(comment).sort(), present(expectedCommentKeys, ['raw']));
  assert.deepEqual(Object.keys(label).sort(), present(expectedLabelKeys, []));
});

test('the resources keep their canonical values', () => {
  assert.equal(repo.uid, 'zhu181/git-remote-bridge');
  assert.equal(pullRequest.number, 12);
  assert.equal(issue.state, 'open');
  assert.equal(comment.parent.kind, 'issue');
  assert.equal(label.name, 'bug');
});

test('raw and the host-specific optional fields are optional', () => {
  assert.equal(repo.raw, undefined);
  assert.equal(pullRequest.raw, undefined);
  assert.equal(issue.raw, undefined);
  assert.equal(issue.stateReason, undefined);
  assert.equal(issue.closedBy, undefined);
  assert.equal(comment.raw, undefined);
});

test('Page carries items and an optional opaque cursor', () => {
  const page: Page<Label> = { items: [label] };
  const cursor: Cursor = 'opaque-token';
  const nextPage: Page<Label> = { items: [], cursor };

  assert.equal(page.cursor, undefined);
  assert.equal(nextPage.cursor, 'opaque-token');
});
