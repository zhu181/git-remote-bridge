import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { mapComment, type GitCodeCommentDto } from '../../../../src/mapping/gitcode/map-comment.js';

const REPO_CONTEXT = {
  owner: 'octo-org',
  name: 'demo-project',
  fullName: 'octo-org/demo-project',
  id: '1234567',
  webUrl: 'https://gitcode.example.invalid/octo-org/demo-project',
};

const COMMENT: GitCodeCommentDto = {
  id: 9001,
  body: 'Fixture comment',
  user: { id: 43, login: 'octo-user', name: 'Octo User', type: 'user' },
  created_at: '2026-11-18T16:12:00+08:00',
  updated_at: '2026-11-18T16:12:00+08:00',
  html_url: 'https://gitcode.example.invalid/octo-org/demo-project/issues/42#comment_9001',
};

test('mapComment maps an issue comment with an issue parent uid and null url', () => {
  const mapped = mapComment(
    COMMENT,
    { ...REPO_CONTEXT, kind: 'issue', number: 42 },
    { includeRaw: true, fetchedAt: '2026-11-20T09:41:00.000Z' },
  );

  assert.deepEqual(mapped, {
    id: '9001',
    uid: 'octo-org/demo-project#42/comments/9001',
    host: 'gitcode',
    repo: {
      host: 'gitcode',
      id: '1234567',
      uid: 'octo-org/demo-project',
      fullName: 'octo-org/demo-project',
      url: 'https://gitcode.example.invalid/octo-org/demo-project',
    },
    parent: { kind: 'issue', number: 42, uid: 'octo-org/demo-project#42' },
    author: {
      id: '43',
      uid: 'octo-user',
      login: 'octo-user',
      name: 'Octo User',
      avatarUrl: null,
      kind: 'user',
      url: null,
    },
    body: 'Fixture comment',
    createdAt: '2026-11-18T08:12:00.000Z',
    updatedAt: '2026-11-18T08:12:00.000Z',
    url: null,
    isSystem: false,
    isInternal: false,
    inReplyToId: null,
    raw: {
      host: 'gitcode',
      source: 'gitcode.rest',
      fetchedAt: '2026-11-20T09:41:00.000Z',
      payload: COMMENT,
    },
  });
});

test('mapComment maps a pull-request parent with "!" uid and keeps host urls', () => {
  const mapped = mapComment(COMMENT, { ...REPO_CONTEXT, kind: 'pull_request', number: 41 });
  assert.equal(mapped.uid, 'octo-org/demo-project#41/comments/9001');
  assert.deepEqual(mapped.parent, {
    kind: 'pull_request',
    number: 41,
    uid: 'octo-org/demo-project!41',
  });
  assert.equal(
    mapped.url,
    'https://gitcode.example.invalid/octo-org/demo-project/issues/42#comment_9001',
  );
  assert.equal('raw' in mapped, false);
});

test('mapComment supports string issue numbers and missing fields', () => {
  const mapped = mapComment(
    { author: { login: 'author-fallback' }, url: 'https://gitcode.example.invalid/comment/2' },
    { ...REPO_CONTEXT, kind: 'pull_request', number: 'ISSUE-7' },
  );
  assert.equal(mapped.id, '');
  assert.equal(mapped.uid, 'octo-org/demo-project#ISSUE-7/comments/');
  assert.equal(mapped.parent.number, 'ISSUE-7');
  assert.equal(mapped.parent.uid, 'octo-org/demo-project!ISSUE-7');
  assert.equal(mapped.author.login, 'author-fallback');
  assert.equal(mapped.body, '');
  assert.equal(mapped.createdAt, '');
  assert.equal(mapped.updatedAt, '');
  assert.equal(mapped.url, 'https://gitcode.example.invalid/comment/2');
});
