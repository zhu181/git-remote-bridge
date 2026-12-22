import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  giteaCommentParentHint,
  mapComment,
  type GiteaCommentContext,
  type GiteaCommentDto,
} from '../../../../src/mapping/gitea/map-comment.js';

const CONTEXT: GiteaCommentContext = {
  host: 'gitea',
  owner: 'octo-org',
  name: 'demo-project',
  fullName: 'octo-org/demo-project',
  id: '731',
  webUrl: 'https://gitea.example.invalid/octo-org/demo-project',
  kind: 'issue',
  number: 42,
};

const COMMENT: GiteaCommentDto = {
  id: 9001,
  body: 'The seam needs a test.',
  user: { id: 7, login: 'octo-user', full_name: 'Octo User' },
  created_at: '2024-05-03T09:00:00Z',
  updated_at: '2024-05-03T09:05:00Z',
  html_url: 'https://gitea.example.invalid/octo-org/demo-project/issues/42#issuecomment-9001',
  issue_url: 'https://gitea.example.invalid/octo-org/demo-project/issues/42',
  pull_request_url: '',
};

const REPO_REF = {
  host: 'gitea' as const,
  id: '731',
  uid: 'octo-org/demo-project',
  fullName: 'octo-org/demo-project',
  url: 'https://gitea.example.invalid/octo-org/demo-project',
};

test('mapComment maps an issue comment to the canonical Comment', () => {
  assert.deepEqual(mapComment(COMMENT, CONTEXT, { host: 'gitea' }), {
    id: '9001',
    uid: 'octo-org/demo-project#42/comments/9001',
    host: 'gitea',
    repo: REPO_REF,
    parent: { kind: 'issue', number: 42, uid: 'octo-org/demo-project#42' },
    author: {
      id: '7',
      uid: 'octo-user',
      login: 'octo-user',
      name: 'Octo User',
      avatarUrl: null,
      kind: 'user',
      url: null,
    },
    body: 'The seam needs a test.',
    createdAt: '2024-05-03T09:00:00.000Z',
    updatedAt: '2024-05-03T09:05:00.000Z',
    url: 'https://gitea.example.invalid/octo-org/demo-project/issues/42#issuecomment-9001',
    isSystem: false,
    isInternal: false,
    inReplyToId: null,
  });
});

test('mapComment uses the pull-request parent uid for pull-request comments', () => {
  const comment = mapComment(
    {
      ...COMMENT,
      id: 9002,
      pull_request_url: 'https://gitea.example.invalid/octo-org/demo-project/pulls/41',
    },
    { ...CONTEXT, kind: 'pull_request', number: 41 },
    { host: 'gitea' },
  );
  assert.deepEqual(comment.parent, {
    kind: 'pull_request',
    number: 41,
    uid: 'octo-org/demo-project!41',
  });
  assert.equal(comment.uid, 'octo-org/demo-project#41/comments/9002');
});

test('mapComment keeps a string parent number from the route context', () => {
  const comment = mapComment(COMMENT, { ...CONTEXT, number: '42' }, { host: 'gitea' });
  assert.equal(comment.parent.number, '42');
  assert.equal(comment.parent.uid, 'octo-org/demo-project#42');
  assert.equal(comment.uid, 'octo-org/demo-project#42/comments/9001');
});

test('mapComment tolerates a sparse payload and reports no internal/reply flags', () => {
  assert.deepEqual(mapComment({}, CONTEXT, { host: 'gitea' }), {
    id: '',
    uid: 'octo-org/demo-project#42/comments/',
    host: 'gitea',
    repo: REPO_REF,
    parent: { kind: 'issue', number: 42, uid: 'octo-org/demo-project#42' },
    author: { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null },
    body: '',
    createdAt: '',
    updatedAt: '',
    url: null,
    isSystem: false,
    isInternal: false,
    inReplyToId: null,
  });
});

test('mapComment parameterizes the host and the raw envelope for Forgejo', () => {
  const comment = mapComment(
    COMMENT,
    { ...CONTEXT, host: 'forgejo' },
    {
      host: 'forgejo',
      includeRaw: true,
      fetchedAt: '2024-06-01T00:00:00.000Z',
    },
  );
  assert.equal(comment.host, 'forgejo');
  assert.equal(comment.repo.host, 'forgejo');
  assert.equal(comment.repo.url, 'https://gitea.example.invalid/octo-org/demo-project');
  assert.equal(comment.raw?.source, 'forgejo.rest');
});

test('giteaCommentParentHint derives the parent from the payload URLs', () => {
  assert.deepEqual(
    giteaCommentParentHint({
      pull_request_url: 'https://gitea.example.invalid/octo-org/demo-project/pulls/41',
    }),
    { kind: 'pull_request', number: 41 },
  );
  assert.deepEqual(
    giteaCommentParentHint({
      issue_url: 'https://gitea.example.invalid/octo-org/demo-project/issues/42',
    }),
    { kind: 'issue', number: 42 },
  );
  assert.deepEqual(
    giteaCommentParentHint({
      pull_request_url:
        'https://gitea.example.invalid/octo-org/demo-project/pulls/41#issuecomment-1',
      issue_url: 'https://gitea.example.invalid/octo-org/demo-project/issues/41',
    }),
    { kind: 'pull_request', number: 41 },
  );
  assert.deepEqual(
    giteaCommentParentHint({
      issue_url: 'https://gitea.example.invalid/octo-org/demo-project/issues/42?notification=1',
    }),
    { kind: 'issue', number: 42 },
  );
  assert.equal(giteaCommentParentHint({}), null);
  assert.equal(giteaCommentParentHint({ issue_url: '', pull_request_url: '' }), null);
  assert.equal(
    giteaCommentParentHint({
      issue_url: 'https://gitea.example.invalid/octo-org/demo-project/issues',
    }),
    null,
  );
});
