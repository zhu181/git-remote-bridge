import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  bitbucketIsInlineComment,
  mapComment,
  type BitbucketCommentDto,
} from '../../../../src/mapping/bitbucket/map-comment.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { BitbucketRepoContext } from '../../../../src/mapping/bitbucket/map-repository.js';

const CONTEXT: BitbucketRepoContext = {
  id: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
  fullName: 'octo-org/demo-project',
  url: 'https://bitbucket.org/octo-org/demo-project',
};

const COMMENT: BitbucketCommentDto = {
  id: 301,
  content: {
    raw: 'Looks good overall, one nit below.',
    markup: 'markdown',
    html: '<p>Looks good overall, one nit below.</p>',
  },
  user: {
    uuid: '{commenter-uuid}',
    nickname: 'octo-reviewer',
    display_name: 'Octo Reviewer',
    links: { html: { href: 'https://bitbucket.org/octo-reviewer/' } },
  },
  created_on: '2026-03-02T09:00:00+00:00',
  updated_on: '2026-03-02T10:00:00+00:00',
  links: {
    self: {
      href: 'https://api.bitbucket.org/2.0/repositories/octo-org/demo-project/pullrequests/41/comments/301',
    },
    html: {
      href: 'https://bitbucket.org/octo-org/demo-project/pull-requests/41/_/diff#comment-301',
    },
  },
  type: 'pullrequest_comment',
};

test('mapComment maps a top-level pull request comment (spec 3.2.2)', () => {
  assert.deepEqual(mapComment(COMMENT, CONTEXT, 41), {
    id: '301',
    uid: 'octo-org/demo-project#41/comments/301',
    host: 'bitbucket',
    repo: {
      host: 'bitbucket',
      id: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
      uid: 'octo-org/demo-project',
      fullName: 'octo-org/demo-project',
      url: 'https://bitbucket.org/octo-org/demo-project',
    },
    parent: {
      kind: 'pull_request',
      number: 41,
      uid: 'octo-org/demo-project#41',
    },
    author: {
      id: '{commenter-uuid}',
      uid: '{commenter-uuid}',
      login: 'octo-reviewer',
      name: 'Octo Reviewer',
      avatarUrl: null,
      kind: 'user',
      url: 'https://bitbucket.org/octo-reviewer/',
    },
    body: 'Looks good overall, one nit below.',
    createdAt: '2026-03-02T09:00:00.000Z',
    updatedAt: '2026-03-02T10:00:00.000Z',
    url: 'https://bitbucket.org/octo-org/demo-project/pull-requests/41/_/diff#comment-301',
    isSystem: false,
    isInternal: false,
    inReplyToId: null,
  });
});

test('mapComment maps reply linkage from the parent comment', () => {
  const reply = mapComment(
    { ...COMMENT, id: 302, parent: { type: 'pullrequest_comment', id: 301 } },
    CONTEXT,
    41,
  );
  assert.equal(reply.inReplyToId, '301');
  assert.equal(reply.uid, 'octo-org/demo-project#41/comments/302');
  assert.equal(reply.parent.number, 41);
});

test('mapComment tolerates absent content, users, and timestamps', () => {
  const sparse = mapComment({ id: 303 }, CONTEXT, 7);
  assert.equal(sparse.body, '');
  assert.equal(sparse.author.id, '');
  assert.equal(sparse.author.login, '');
  assert.equal(sparse.url, null);
  assert.equal(sparse.createdAt, '');
  assert.equal(sparse.updatedAt, '');
  assert.equal(sparse.id, '303');
  assert.equal(sparse.uid, 'octo-org/demo-project#7/comments/303');
  assert.equal(sparse.parent.uid, 'octo-org/demo-project#7');
});

test('mapComment retains the raw envelope when requested', () => {
  const options = { includeRaw: true, fetchedAt: '2026-12-18T00:00:00.000Z' };
  const comment = mapComment(COMMENT, CONTEXT, 41, options);
  assert.ok(comment.raw);
  assert.equal(comment.raw.host, 'bitbucket');
  assert.equal(comment.raw.source, 'bitbucket.rest');
  assert.equal(comment.raw.fetchedAt, '2026-12-18T00:00:00.000Z');
  assert.equal(comment.raw.payload.id, 301);
});

test('bitbucketIsInlineComment detects inline diff anchors for filtering', () => {
  const inline: BitbucketCommentDto = {
    id: 304,
    inline: { path: 'src/index.ts', from: 12, to: 14 },
    content: { raw: 'inline nit' },
  };
  assert.equal(bitbucketIsInlineComment(inline), true);
  assert.equal(bitbucketIsInlineComment({ id: 305, inline: null }), false);
  assert.equal(bitbucketIsInlineComment({ id: 306 }), false);
});
