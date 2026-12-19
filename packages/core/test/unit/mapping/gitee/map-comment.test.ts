import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapComment,
  type GiteeCommentContext,
  type GiteeCommentDto,
} from '../../../../src/mapping/gitee/map-comment.js';

const ISSUE_CONTEXT: GiteeCommentContext = {
  owner: 'gitee-org',
  name: 'demo-project',
  fullName: 'gitee-org/demo-project',
  kind: 'issue',
  number: 'IL430Z',
};

const PR_CONTEXT: GiteeCommentContext = {
  ...ISSUE_CONTEXT,
  kind: 'pull_request',
  number: 41,
};

const NOTE: GiteeCommentDto = {
  id: 9001,
  body: 'A Gitee Note comment',
  user: {
    id: 43,
    login: 'octo-user',
    name: 'Octo User',
    avatar_url: 'https://gitee.com/avatars/octo-user.png',
    html_url: 'https://gitee.com/octo-user',
    type: 'User',
  },
  source: 'issue',
  target: { issue: { id: 42001, number: 'IL430Z' } },
  created_at: '2026-03-01T09:00:00+08:00',
  updated_at: '2026-03-02T09:00:00+08:00',
  in_reply_to_id: 9000,
};

test('mapComment maps an issue Note with alphanumeric parent and no URL', () => {
  const mapped = mapComment(NOTE, ISSUE_CONTEXT);
  assert.equal(mapped.id, '9001');
  assert.equal(mapped.uid, 'gitee-org/demo-project#IL430Z/comments/9001');
  assert.equal(mapped.host, 'gitee');
  assert.deepEqual(mapped.parent, {
    kind: 'issue',
    number: 'IL430Z',
    uid: 'gitee-org/demo-project#IL430Z',
  });
  assert.equal(mapped.body, 'A Gitee Note comment');
  assert.deepEqual(mapped.author, {
    id: '43',
    uid: 'octo-user',
    login: 'octo-user',
    name: 'Octo User',
    avatarUrl: 'https://gitee.com/avatars/octo-user.png',
    kind: 'user',
    url: 'https://gitee.com/octo-user',
  });
  assert.equal(mapped.url, null);
  assert.equal(mapped.isSystem, false);
  assert.equal(mapped.isInternal, false);
  assert.equal(mapped.inReplyToId, '9000');
  assert.equal(mapped.createdAt, '2026-03-01T01:00:00.000Z');
  assert.equal(mapped.updatedAt, '2026-03-02T01:00:00.000Z');
  assert.equal('raw' in mapped, false);
});

test('mapComment maps a PR comment with html_url and PR parent uid', () => {
  const mapped = mapComment(
    {
      ...NOTE,
      id: 9100,
      html_url: 'https://gitee.com/gitee-org/demo-project/pulls/41#note_9100',
      in_reply_to_id: null,
      comment_type: 'pr_comment',
    },
    PR_CONTEXT,
  );
  assert.equal(mapped.uid, 'gitee-org/demo-project#41/comments/9100');
  assert.deepEqual(mapped.parent, {
    kind: 'pull_request',
    number: 41,
    uid: 'gitee-org/demo-project!41',
  });
  assert.equal(mapped.url, 'https://gitee.com/gitee-org/demo-project/pulls/41#note_9100');
  assert.equal(mapped.inReplyToId, null);
});

test('mapComment degrades reply linkage to top-level on create and handles null fields', () => {
  const mapped = mapComment(
    {
      id: '9200',
      body: null,
      user: null,
      created_at: null,
      updated_at: null,
      in_reply_to_id: 9100,
    },
    { ...ISSUE_CONTEXT, topLevel: true, number: '42', id: '123' },
    { includeRaw: true, fetchedAt: '2026-03-02T02:00:00.000Z' },
  );
  assert.equal(mapped.body, '');
  assert.equal(mapped.createdAt, '');
  assert.equal(mapped.updatedAt, '');
  assert.equal(mapped.inReplyToId, null);
  assert.deepEqual(mapped.author, {
    id: '',
    uid: '',
    login: '',
    name: null,
    avatarUrl: null,
    kind: 'user',
    url: null,
  });
  assert.deepEqual(mapped.parent, {
    kind: 'issue',
    number: '42',
    uid: 'gitee-org/demo-project#42',
  });
  assert.equal(mapped.raw?.source, 'gitee.rest');
});

test('mapComment tolerates missing ids and derives repo URL from PR html_url', () => {
  const mapped = mapComment(
    {
      html_url: 'https://gitee.com/team/project/pulls/5#note_1',
    },
    { owner: 'team', name: 'project', fullName: 'team/project', kind: 'pull_request', number: 5 },
  );
  assert.equal(mapped.id, '');
  assert.equal(mapped.uid, 'team/project#5/comments/');
  assert.equal(mapped.body, '');
  assert.equal(mapped.inReplyToId, null);
  assert.equal(mapped.repo.url, 'https://gitee.com/team/project');
});
