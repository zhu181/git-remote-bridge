import assert from 'node:assert/strict';
import { test } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { mapComment, type GitLabNoteDto } from '../../../../src/mapping/gitlab/map-comment.js';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { GitLabProjectContext } from '../../../../src/mapping/gitlab/map-repository.js';

const PROJECT: GitLabProjectContext = {
  id: '4219',
  fullName: 'acme/platform',
  webUrl: 'https://gitlab.com/acme/platform',
};

test('mapComment maps an issue note (spec 02 §5.4)', () => {
  const dto: GitLabNoteDto = {
    id: 501,
    body: 'Looks good',
    author: { id: 2, username: 'bob' },
    created_at: '2026-03-02T09:00:00.000Z',
    updated_at: '2026-03-02T10:00:00.000Z',
    system: false,
    confidential: true,
    noteable_type: 'Issue',
    noteable_iid: 7,
  };
  assert.deepEqual(mapComment(dto, PROJECT), {
    id: '501',
    uid: 'acme/platform#7/comments/501',
    host: 'gitlab',
    repo: {
      host: 'gitlab',
      id: '4219',
      uid: 'acme/platform',
      fullName: 'acme/platform',
      url: 'https://gitlab.com/acme/platform',
    },
    parent: { kind: 'issue', number: 7, uid: 'acme/platform#7' },
    author: {
      id: '2',
      uid: 'bob',
      login: 'bob',
      name: null,
      avatarUrl: null,
      kind: 'user',
      url: null,
    },
    body: 'Looks good',
    createdAt: '2026-03-02T09:00:00.000Z',
    updatedAt: '2026-03-02T10:00:00.000Z',
    url: 'https://gitlab.com/acme/platform/-/issues/7#note_501',
    isSystem: false,
    isInternal: true,
    inReplyToId: null,
  });
});

test('mapComment builds the merge-request URL', () => {
  const comment = mapComment(
    {
      id: 502,
      body: 'nit',
      noteable_type: 'MergeRequest',
      noteable_iid: 42,
      author: null,
    },
    PROJECT,
  );
  assert.equal(comment.parent.kind, 'pull_request');
  assert.equal(comment.parent.uid, 'acme/platform!42');
  assert.equal(comment.url, 'https://gitlab.com/acme/platform/-/merge_requests/42#note_502');
});

test('mapComment nulls the URL when the project web URL is unknown', () => {
  const comment = mapComment(
    { id: 503, body: 'x', noteable_type: 'Issue', noteable_iid: 1 },
    { id: null, fullName: 'acme/platform', webUrl: null },
  );
  assert.equal(comment.url, null);
  assert.equal(comment.repo.url, '');
});

test('mapComment flags system notes and defaults absent flags', () => {
  const comment = mapComment(
    { id: 504, body: 'changed the title', system: true, noteable_type: 'Issue', noteable_iid: 1 },
    PROJECT,
  );
  assert.equal(comment.isSystem, true);
  assert.equal(comment.isInternal, false);
});

test('mapComment keeps the raw payload when includeRaw', () => {
  const dto: GitLabNoteDto = { id: 505, body: 'raw', noteable_type: 'Issue', noteable_iid: 1 };
  const comment = mapComment(dto, PROJECT, {
    includeRaw: true,
    fetchedAt: '2026-03-06T00:00:00.000Z',
  });
  assert.deepEqual(comment.raw?.payload, dto);
});
