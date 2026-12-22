import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  bitbucketPullRequestState,
  mapMergeStrategy,
  mapPullRequest,
  type BitbucketPullRequestDto,
} from '../../../../src/mapping/bitbucket/map-pull-request.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { BitbucketRepoContext } from '../../../../src/mapping/bitbucket/map-repository.js';

const CONTEXT: BitbucketRepoContext = {
  id: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
  fullName: 'octo-org/demo-project',
  url: 'https://bitbucket.org/octo-org/demo-project',
};

const PR: BitbucketPullRequestDto = {
  id: 41,
  title: 'Add Bitbucket support',
  description: 'Implements the Bitbucket adapter.',
  rendered: {
    title: {
      raw: 'Add Bitbucket support',
      markup: 'markdown',
      html: '<p>Add Bitbucket support</p>',
    },
    description: {
      raw: 'Implements the Bitbucket adapter.',
      markup: 'markdown',
      html: '<p>Implements the Bitbucket adapter.</p>',
    },
  },
  state: 'OPEN',
  draft: true,
  comment_count: 7,
  author: {
    uuid: '{author-uuid}',
    nickname: 'octo-user',
    display_name: 'Octo User',
    links: { html: { href: 'https://bitbucket.org/octo-user/' } },
  },
  reviewers: [
    { uuid: '{reviewer-uuid}', nickname: 'octo-reviewer', display_name: 'Octo Reviewer' },
  ],
  source: {
    branch: { name: 'feature/bitbucket' },
    commit: { type: 'commit', hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    repository: {
      type: 'repository',
      uuid: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
      full_name: 'octo-org/demo-project',
      links: { html: { href: 'https://bitbucket.org/octo-org/demo-project' } },
    },
  },
  destination: {
    branch: { name: 'main' },
    commit: { type: 'commit', hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
    repository: {
      type: 'repository',
      uuid: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
      full_name: 'octo-org/demo-project',
      links: { html: { href: 'https://bitbucket.org/octo-org/demo-project' } },
    },
  },
  created_on: '2026-03-01T09:00:00+00:00',
  updated_on: '2026-03-02T10:30:00+00:00',
  links: { html: { href: 'https://bitbucket.org/octo-org/demo-project/pull-requests/41' } },
  close_source_branch: true,
};

test('mapPullRequest maps the full Bitbucket PR payload (spec 3.2.2)', () => {
  assert.deepEqual(mapPullRequest(PR, CONTEXT), {
    id: '41',
    uid: 'octo-org/demo-project#41',
    host: 'bitbucket',
    repo: {
      host: 'bitbucket',
      id: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
      uid: 'octo-org/demo-project',
      fullName: 'octo-org/demo-project',
      url: 'https://bitbucket.org/octo-org/demo-project',
    },
    number: 41,
    title: 'Add Bitbucket support',
    body: 'Implements the Bitbucket adapter.',
    state: 'open',
    isDraft: true,
    author: {
      id: '{author-uuid}',
      uid: '{author-uuid}',
      login: 'octo-user',
      name: 'Octo User',
      avatarUrl: null,
      kind: 'user',
      url: 'https://bitbucket.org/octo-user/',
    },
    assignees: [],
    reviewers: [
      {
        id: '{reviewer-uuid}',
        uid: '{reviewer-uuid}',
        login: 'octo-reviewer',
        name: 'Octo Reviewer',
        avatarUrl: null,
        kind: 'user',
        url: null,
      },
    ],
    labels: [],
    milestone: null,
    sourceRef: 'feature/bitbucket',
    sourceSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    sourceRepo: {
      host: 'bitbucket',
      id: '{1d3f0b2a-0f5c-4e6d-9a51-2c7e8b9a1234}',
      uid: 'octo-org/demo-project',
      fullName: 'octo-org/demo-project',
      url: 'https://bitbucket.org/octo-org/demo-project',
    },
    targetRef: 'main',
    targetSha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    createdAt: '2026-03-01T09:00:00.000Z',
    updatedAt: '2026-03-02T10:30:00.000Z',
    closedAt: null,
    mergedAt: null,
    mergedBy: null,
    mergeCommitSha: null,
    url: 'https://bitbucket.org/octo-org/demo-project/pull-requests/41',
    commentsCount: 7,
    locked: false,
  });
});

test('mapPullRequest maps MERGED with closed_on reuse and merge artifacts', () => {
  const merged = mapPullRequest(
    {
      ...PR,
      state: 'MERGED',
      draft: false,
      closed_on: '2026-03-03T12:00:00+00:00',
      closed_by: { uuid: '{closer}', nickname: 'octo-admin' },
      merge_commit: { type: 'commit', hash: 'cccccccccccccccccccccccccccccccccccccccc' },
    },
    CONTEXT,
  );
  assert.equal(merged.state, 'merged');
  assert.equal(merged.closedAt, '2026-03-03T12:00:00.000Z');
  assert.equal(merged.mergedAt, '2026-03-03T12:00:00.000Z');
  assert.equal(merged.mergedBy?.id, '{closer}');
  assert.equal(merged.mergedBy?.login, 'octo-admin');
  assert.equal(merged.mergeCommitSha, 'cccccccccccccccccccccccccccccccccccccccc');
});

test('mapPullRequest maps DECLINED and SUPERSEDED onto closed', () => {
  const declined = mapPullRequest(
    { ...PR, state: 'DECLINED', closed_on: '2026-03-04T08:00:00+00:00' },
    CONTEXT,
  );
  assert.equal(declined.state, 'closed');
  assert.equal(declined.closedAt, '2026-03-04T08:00:00.000Z');
  assert.equal(declined.mergedAt, null);
  assert.equal(declined.mergeCommitSha, null);
  const superseded = mapPullRequest(
    { ...PR, state: 'SUPERSEDED', closed_on: '2026-03-05T08:00:00+00:00' },
    CONTEXT,
  );
  assert.equal(superseded.state, 'closed');
  assert.equal(superseded.mergedBy, null);
});

test('mapPullRequest prefers rendered.description.raw for the body', () => {
  const pr = mapPullRequest(
    {
      ...PR,
      description: 'plain description',
      rendered: {
        title: null,
        description: { raw: 'rendered body', markup: 'markdown', html: '<p>rendered body</p>' },
        reason: null,
      },
    },
    CONTEXT,
  );
  assert.equal(pr.body, 'rendered body');
});

test('mapPullRequest falls back to description and nulls empty bodies', () => {
  const fallback = mapPullRequest(
    { ...PR, description: 'plain description', rendered: null },
    CONTEXT,
  );
  assert.equal(fallback.body, 'plain description');
  const empty = mapPullRequest({ ...PR, description: null, rendered: null }, CONTEXT);
  assert.equal(empty.body, null);
  const blank = mapPullRequest(
    { ...PR, description: '', rendered: { description: { raw: '' } } },
    CONTEXT,
  );
  assert.equal(blank.body, null);
});

test('mapPullRequest tolerates absent branch objects and reviewer arrays', () => {
  const minimal = mapPullRequest({ id: 42, title: 'Minimal', state: 'OPEN' }, CONTEXT);
  assert.equal(minimal.sourceRef, '');
  assert.equal(minimal.targetRef, '');
  assert.equal(minimal.sourceSha, null);
  assert.equal(minimal.targetSha, null);
  assert.equal(minimal.sourceRepo, null);
  assert.deepEqual(minimal.reviewers, []);
  assert.equal(minimal.commentsCount, null);
  assert.equal(minimal.url, '');
  assert.equal(minimal.id, '42');
  assert.equal(minimal.uid, 'octo-org/demo-project#42');
});

test('mapPullRequest retains the raw envelope when requested', () => {
  const options = { includeRaw: true, fetchedAt: '2026-12-18T00:00:00.000Z' };
  const pr = mapPullRequest(PR, CONTEXT, options);
  assert.ok(pr.raw);
  assert.equal(pr.raw.host, 'bitbucket');
  assert.equal(pr.raw.source, 'bitbucket.rest');
  assert.equal(pr.raw.fetchedAt, '2026-12-18T00:00:00.000Z');
  assert.equal(pr.raw.payload.id, 41);
  assert.equal(pr.raw.payload.close_source_branch, true);
});

test('bitbucketPullRequestState maps aliases and defaults to open', () => {
  assert.equal(bitbucketPullRequestState('OPEN'), 'open');
  assert.equal(bitbucketPullRequestState('MERGED'), 'merged');
  assert.equal(bitbucketPullRequestState('DECLINED'), 'closed');
  assert.equal(bitbucketPullRequestState('SUPERSEDED'), 'closed');
  assert.equal(bitbucketPullRequestState(undefined), 'open');
  assert.equal(bitbucketPullRequestState('nonsense'), 'open');
});

test('mapMergeStrategy maps the three canonical methods onto merge strategies', () => {
  assert.equal(mapMergeStrategy('merge'), 'merge_commit');
  assert.equal(mapMergeStrategy('squash'), 'squash');
  assert.equal(mapMergeStrategy('rebase'), 'rebase_merge');
});
