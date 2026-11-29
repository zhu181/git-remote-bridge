import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapComment,
  type GithubCommentDto,
  type GithubCommentContext,
} from '../../../../src/index.js';

const dto: GithubCommentDto = {
  id: 9001,
  body: 'The mapping is in place.',
  user: { login: 'reviewer', id: 10, type: 'User', html_url: 'https://github.com/reviewer' },
  created_at: '2026-06-03T12:00:00Z',
  updated_at: '2026-06-03T12:30:00Z',
  html_url: 'https://github.com/zhu181/git-remote-bridge/issues/4#issuecomment-9001',
  issue_url: 'https://api.github.com/repos/zhu181/git-remote-bridge/issues/4',
};

const ctx: GithubCommentContext = {
  owner: 'zhu181',
  name: 'git-remote-bridge',
  repoId: '999',
  repoUrl: 'https://github.com/zhu181/git-remote-bridge',
  kind: 'issue',
  number: 4,
};

describe('mapComment — chapter 02 §5.4', () => {
  it('maps the full comment DTO to the canonical resource', () => {
    assert.deepStrictEqual(mapComment(dto, ctx), {
      id: '9001',
      uid: 'zhu181/git-remote-bridge#4/comments/9001',
      host: 'github',
      repo: {
        host: 'github',
        id: '999',
        uid: 'zhu181/git-remote-bridge',
        fullName: 'zhu181/git-remote-bridge',
        url: 'https://github.com/zhu181/git-remote-bridge',
      },
      parent: { kind: 'issue', number: 4, uid: 'zhu181/git-remote-bridge#4' },
      author: {
        id: '10',
        uid: 'reviewer',
        login: 'reviewer',
        name: null,
        avatarUrl: null,
        kind: 'user',
        url: 'https://github.com/reviewer',
      },
      body: 'The mapping is in place.',
      createdAt: '2026-06-03T12:00:00Z',
      updatedAt: '2026-06-03T12:30:00Z',
      url: 'https://github.com/zhu181/git-remote-bridge/issues/4#issuecomment-9001',
      isSystem: false,
      isInternal: false,
      inReplyToId: null,
    });
  });

  it('marks pull-request comments through the endpoint-derived kind', () => {
    const comment = mapComment(dto, { ...ctx, kind: 'pull_request', number: 12 });
    assert.equal(comment.parent.kind, 'pull_request');
    assert.equal(comment.parent.number, 12);
  });

  it('maps an in_reply_to_id to the canonical string id', () => {
    const comment = mapComment({ ...dto, in_reply_to_id: 8000 }, ctx);
    assert.equal(comment.inReplyToId, '8000');
  });

  it('is never system or internal on GitHub (chapter 02 §5.4)', () => {
    const comment = mapComment(dto, ctx);
    assert.equal(comment.isSystem, false);
    assert.equal(comment.isInternal, false);
  });

  it('attaches the raw envelope only when the caller passes one', () => {
    const withRaw = mapComment(dto, {
      ...ctx,
      raw: {
        host: 'github',
        source: 'github.rest',
        payload: { ...dto },
        fetchedAt: '2026-06-03T00:00:00Z',
      },
    });
    assert.deepEqual(withRaw.raw?.payload, { ...dto });
  });
});
