import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapMergeRequestState,
  mapPullRequest,
  type GitLabMergeRequestDto,
} from '../../../../src/mapping/gitlab/map-pull-request.js';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { mapLabel } from '../../../../src/mapping/gitlab/map-label.js';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { GitLabProjectContext } from '../../../../src/mapping/gitlab/map-repository.js';

const PROJECT: GitLabProjectContext = {
  id: '4219',
  fullName: 'acme/platform',
  webUrl: 'https://gitlab.com/acme/platform',
};

const DTO: GitLabMergeRequestDto = {
  id: 8100,
  iid: 42,
  project_id: 4219,
  title: 'Add streaming',
  description: 'Streams it',
  state: 'opened',
  draft: true,
  author: { id: 1, username: 'ada' },
  assignees: [{ id: 2, username: 'bob' }],
  reviewers: [{ id: 3, username: 'carol' }],
  labels: ['api'],
  milestone: { id: 31, iid: 3, title: 'v1', state: 'active' },
  source_branch: 'feature/stream',
  target_branch: 'main',
  sha: 'abc123',
  diff_refs: { base_sha: 'def456' },
  created_at: '2026-03-01T09:00:00.000Z',
  updated_at: '2026-03-02T09:00:00.000Z',
  web_url: 'https://gitlab.com/acme/platform/-/merge_requests/42',
  user_notes_count: 2,
};

test('mapPullRequest maps the full merge request (spec 02 §5.2)', () => {
  const api = mapLabel({ id: 21, name: 'api', color: '#00B8D9' }, 'acme/platform');
  const pr = mapPullRequest(DTO, PROJECT, { labels: new Map([['api', api]]) });
  assert.deepEqual(pr, {
    id: '8100',
    uid: 'acme/platform!42',
    host: 'gitlab',
    repo: {
      host: 'gitlab',
      id: '4219',
      uid: 'acme/platform',
      fullName: 'acme/platform',
      url: 'https://gitlab.com/acme/platform',
    },
    number: 42,
    title: 'Add streaming',
    body: 'Streams it',
    state: 'open',
    isDraft: true,
    author: {
      id: '1',
      uid: 'ada',
      login: 'ada',
      name: null,
      avatarUrl: null,
      kind: 'user',
      url: null,
    },
    assignees: [
      { id: '2', uid: 'bob', login: 'bob', name: null, avatarUrl: null, kind: 'user', url: null },
    ],
    reviewers: [
      {
        id: '3',
        uid: 'carol',
        login: 'carol',
        name: null,
        avatarUrl: null,
        kind: 'user',
        url: null,
      },
    ],
    labels: [api],
    milestone: {
      id: '31',
      uid: 'acme/platform#milestones/3',
      title: 'v1',
      description: null,
      dueOn: null,
      state: 'open',
    },
    sourceRef: 'feature/stream',
    sourceSha: 'abc123',
    sourceRepo: null,
    targetRef: 'main',
    targetSha: 'def456',
    createdAt: '2026-03-01T09:00:00.000Z',
    updatedAt: '2026-03-02T09:00:00.000Z',
    closedAt: null,
    mergedAt: null,
    mergedBy: { id: '', uid: '', login: '', name: null, avatarUrl: null, kind: 'user', url: null },
    mergeCommitSha: null,
    url: 'https://gitlab.com/acme/platform/-/merge_requests/42',
    commentsCount: 2,
    locked: false,
  });
});

test('mapPullRequest falls back to work_in_progress for drafts', () => {
  assert.equal(mapPullRequest({ ...DTO, work_in_progress: true }, PROJECT).isDraft, true);
  const noDraft: GitLabMergeRequestDto = { ...DTO };
  delete noDraft.draft;
  assert.equal(mapPullRequest(noDraft, PROJECT).isDraft, false);
});

test('mapPullRequest maps a merged request', () => {
  const pr = mapPullRequest(
    {
      ...DTO,
      state: 'merged',
      merged_at: '2026-03-03T00:00:00.000Z',
      merge_user: { id: 2, username: 'bob' },
      merge_commit_sha: 'fff999',
    },
    PROJECT,
  );
  assert.equal(pr.state, 'merged');
  assert.equal(pr.mergedAt, '2026-03-03T00:00:00.000Z');
  assert.equal(pr.mergedBy?.login, 'bob');
  assert.equal(pr.mergeCommitSha, 'fff999');
});

test('a locked merge request maps to open with locked=true (spec 02 §5.2)', () => {
  const locked = mapPullRequest({ ...DTO, state: 'locked' }, PROJECT);
  assert.equal(locked.state, 'open');
  assert.equal(locked.locked, true);
  const flagged = mapPullRequest({ ...DTO, discussion_locked: true }, PROJECT);
  assert.equal(flagged.locked, true);
});

test('mapMergeRequestState maps every GitLab state', () => {
  assert.equal(mapMergeRequestState({ state: 'opened' }), 'open');
  assert.equal(mapMergeRequestState({ state: 'closed' }), 'closed');
  assert.equal(mapMergeRequestState({ state: 'merged' }), 'merged');
  assert.equal(mapMergeRequestState({ state: 'locked' }), 'open');
});

test('mapPullRequest keeps the raw payload when includeRaw', () => {
  const pr = mapPullRequest(DTO, PROJECT, {
    includeRaw: true,
    fetchedAt: '2026-03-06T00:00:00.000Z',
  });
  assert.deepEqual(pr.raw?.payload, DTO);
  assert.deepEqual(pr.raw?.payload['labels'], ['api']);
});
