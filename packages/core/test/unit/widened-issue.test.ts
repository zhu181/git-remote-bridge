// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { Comment, Issue, ItemRef, PullRequest } from '../../src/index.js';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const author = {
  id: '1',
  uid: 'acme',
  login: 'acme',
  name: null,
  avatarUrl: null,
  kind: 'user',
  url: null,
} as const;

const issueBase = {
  id: 'I_1',
  uid: 'I_1',
  host: 'gitee',
  repo: {
    host: 'gitee',
    id: 'R_1',
    uid: 'R_1',
    fullName: 'acme/demo',
    url: 'https://gitee.com/acme/demo',
  },
  title: 'Widened issue',
  body: null,
  state: 'open',
  author,
  assignees: [],
  labels: [],
  milestone: null,
  dueOn: '2026-12-31T00:00:00Z',
  isInternal: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  closedAt: null,
  url: 'https://gitee.com/acme/demo/issues/I8ABC',
  commentsCount: 0,
  locked: false,
} as const satisfies Omit<Issue, 'number'>;

test('Issue.number and issue comment parents serialize host-native strings', () => {
  const issue: Issue = { ...issueBase, number: 'I8ABC' };
  const comment: Comment = {
    id: 'C_1',
    uid: 'C_1',
    host: 'gitee',
    repo: issue.repo,
    parent: { kind: 'issue', number: issue.number, uid: issue.uid },
    author,
    body: 'hello',
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
    url: 'https://gitee.com/acme/demo/issues/I8ABC#note-1',
    isSystem: false,
    inReplyToId: null,
    isInternal: true,
  };

  const issueJson = JSON.parse(JSON.stringify(issue)) as Record<string, unknown>;
  const commentJson = JSON.parse(JSON.stringify(comment)) as {
    parent: { kind: string; number: unknown; uid: string };
  };
  assert.equal(issueJson['number'], 'I8ABC');
  assert.equal(issueJson['dueOn'], '2026-12-31T00:00:00Z');
  assert.equal(issueJson['isInternal'], true);
  assert.equal(commentJson.parent.kind, 'issue');
  assert.equal(commentJson.parent.number, 'I8ABC');
  assert.equal(comment.host, 'gitee');
});

test('numeric issue numbers and PR models keep their canonical types', () => {
  const issue: Issue = { ...issueBase, host: 'github', number: 42 };
  const item: ItemRef = { kind: 'issue', number: 42 };
  const stringItem: ItemRef = { kind: 'issue', number: 'I8ABC' };
  const pullRequestNumber: PullRequest['number'] = 12;

  assert.equal(issue.number, 42);
  assert.equal(item.number, 42);
  assert.equal(stringItem.number, 'I8ABC');
  assert.equal(pullRequestNumber, 12);
});
