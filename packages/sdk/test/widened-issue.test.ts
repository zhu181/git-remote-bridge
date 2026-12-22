import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Comment, Issue, ItemRef, PullRequest } from '@git-remote-bridge/sdk';

test('the SDK surface exposes widened issue numbers while keeping PR numbers numeric', () => {
  const issueNumber: Issue['number'] = 'I8ABC';
  const commentParentNumber: Comment['parent']['number'] = 'I8ABC';
  const item: ItemRef = { kind: 'issue', number: issueNumber };
  const dueOn: Issue['dueOn'] = '2026-12-31';
  const isInternal: Issue['isInternal'] = true;
  const pullRequestNumber: PullRequest['number'] = 42;

  assert.equal(issueNumber, 'I8ABC');
  assert.equal(commentParentNumber, 'I8ABC');
  assert.equal(item.number, 'I8ABC');
  assert.equal(dueOn, '2026-12-31');
  assert.equal(isInternal, true);
  assert.equal(pullRequestNumber, 42);
});
