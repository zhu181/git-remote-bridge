import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  hasDraftPrefix,
  mapGiteaRepoMini,
  mapPullRequest,
  mapPullRequestState,
  stripDraftPrefix,
  withDraftPrefix,
  type GiteaPullRequestContext,
  type GiteaPullRequestDto,
} from '../../../../src/mapping/gitea/map-pull-request.js';

const REPO_MINI = {
  id: 731,
  full_name: 'octo-org/demo-project',
  html_url: 'https://gitea.example.invalid/octo-org/demo-project',
};

const CONTEXT: GiteaPullRequestContext = {
  host: 'gitea',
  owner: 'octo-org',
  name: 'demo-project',
  fullName: 'octo-org/demo-project',
  id: '731',
  webUrl: 'https://gitea.example.invalid/octo-org/demo-project',
  options: { host: 'gitea' },
};

const PULL: GiteaPullRequestDto = {
  id: 1081,
  number: 41,
  title: 'Add the transport seam',
  body: 'Adds the seam.',
  state: 'open',
  draft: false,
  user: { id: 7, login: 'octo-user', full_name: 'Octo User' },
  assignees: [],
  requested_reviewers: [{ id: 8, login: 'octo-reviewer' }],
  labels: [{ id: 101, name: 'bug', color: '#D73A4A' }],
  milestone: { id: 501, title: 'v0.2', description: '', state: 'open' },
  head: {
    label: 'octo-user:feature/transport',
    ref: 'feature/transport',
    sha: 'aaaa1111',
    repo_id: 731,
    repo: REPO_MINI,
  },
  base: { label: 'main', ref: 'main', sha: 'bbbb2222', repo_id: 731, repo: REPO_MINI },
  html_url: 'https://gitea.example.invalid/octo-org/demo-project/pulls/41',
  merged: false,
  merged_at: null,
  merged_by: null,
  merge_commit_sha: null,
  is_locked: false,
  comments: 3,
  created_at: '2024-05-01T09:00:00Z',
  updated_at: '2024-05-02T09:00:00Z',
  closed_at: null,
};

const REPO_REF = {
  host: 'gitea' as const,
  id: '731',
  uid: 'octo-org/demo-project',
  fullName: 'octo-org/demo-project',
  url: 'https://gitea.example.invalid/octo-org/demo-project',
};

test('mapPullRequest maps a Gitea payload to the canonical PullRequest', () => {
  assert.deepEqual(mapPullRequest(PULL, CONTEXT), {
    id: '1081',
    uid: 'octo-org/demo-project#41',
    host: 'gitea',
    repo: REPO_REF,
    number: 41,
    title: 'Add the transport seam',
    body: 'Adds the seam.',
    state: 'open',
    isDraft: false,
    author: {
      id: '7',
      uid: 'octo-user',
      login: 'octo-user',
      name: 'Octo User',
      avatarUrl: null,
      kind: 'user',
      url: null,
    },
    assignees: [],
    reviewers: [
      {
        id: '8',
        uid: 'octo-reviewer',
        login: 'octo-reviewer',
        name: null,
        avatarUrl: null,
        kind: 'user',
        url: null,
      },
    ],
    labels: [
      {
        id: '101',
        uid: 'octo-org/demo-project#labels/bug',
        name: 'bug',
        color: 'D73A4A',
        description: null,
        default: false,
      },
    ],
    milestone: {
      id: '501',
      uid: 'octo-org/demo-project#milestones/501',
      title: 'v0.2',
      description: null,
      dueOn: null,
      state: 'open',
    },
    sourceRef: 'feature/transport',
    sourceSha: 'aaaa1111',
    sourceRepo: REPO_REF,
    targetRef: 'main',
    targetSha: 'bbbb2222',
    createdAt: '2024-05-01T09:00:00.000Z',
    updatedAt: '2024-05-02T09:00:00.000Z',
    closedAt: null,
    mergedAt: null,
    mergedBy: null,
    mergeCommitSha: null,
    url: 'https://gitea.example.invalid/octo-org/demo-project/pulls/41',
    commentsCount: null,
    locked: false,
  });
});

test('mapPullRequestState prefers the merge flags over the host closed state', () => {
  assert.equal(mapPullRequestState({ merged: true, state: 'closed' }), 'merged');
  assert.equal(
    mapPullRequestState({ merged_at: '2024-06-01T00:00:00Z', state: 'closed' }),
    'merged',
  );
  assert.equal(mapPullRequestState({ merged_by: { login: 'octo-user' } }), 'merged');
  assert.equal(mapPullRequestState({ merge_commit_sha: 'cccc' }), 'merged');
  assert.equal(mapPullRequestState({ merged: false, state: 'closed' }), 'closed');
  assert.equal(mapPullRequestState({ state: 'open' }), 'open');
  assert.equal(mapPullRequestState({}), 'open');
});

test('mapPullRequest keeps a merged payload in the merged state with its merge metadata', () => {
  const merged = mapPullRequest(
    {
      ...PULL,
      state: 'closed',
      merged: true,
      merged_at: '2024-06-01T08:00:00Z',
      merged_by: { id: 42, login: 'octo-org' },
      merge_commit_sha: 'dddd3333',
      closed_at: '2024-06-01T08:00:00Z',
    },
    CONTEXT,
  );
  assert.equal(merged.state, 'merged');
  assert.equal(merged.mergedAt, '2024-06-01T08:00:00.000Z');
  assert.equal(merged.mergedBy?.login, 'octo-org');
  assert.equal(merged.mergeCommitSha, 'dddd3333');
  assert.equal(merged.closedAt, '2024-06-01T08:00:00.000Z');
});

test('mapPullRequest derives the draft state from the flag or the documented title prefix', () => {
  const draftOf = (dto: Partial<GiteaPullRequestDto>): boolean =>
    mapPullRequest({ ...PULL, ...dto }, CONTEXT).isDraft;
  assert.equal(draftOf({ draft: true }), true);
  assert.equal(draftOf({ draft: false }), false);
  assert.equal(draftOf({ draft: null, title: 'WIP: Rework the pagination helpers' }), true);
  assert.equal(draftOf({ draft: null, title: '[WIP] Rework the pagination helpers' }), true);
  assert.equal(draftOf({ draft: null, title: 'wip: lower case prefix' }), true);
  assert.equal(draftOf({ draft: null, title: '  [wip] leading space' }), true);
  assert.equal(draftOf({ draft: null, title: 'Fix WIP: handling' }), false);
  assert.equal(draftOf({ draft: false, title: 'WIP: explicit flag wins' }), false);
});

test('the draft helpers only recognise the documented WIP markers', () => {
  assert.equal(hasDraftPrefix('WIP: x'), true);
  assert.equal(hasDraftPrefix('[WIP] x'), true);
  assert.equal(hasDraftPrefix('Draft: x'), false);
  assert.equal(hasDraftPrefix(null), false);
  assert.equal(stripDraftPrefix('WIP:  Fix the seam'), 'Fix the seam');
  assert.equal(stripDraftPrefix('[WIP] Fix the seam'), 'Fix the seam');
  assert.equal(stripDraftPrefix('  Fix the seam'), 'Fix the seam');
  assert.equal(stripDraftPrefix('Fix the seam'), 'Fix the seam');
  assert.equal(withDraftPrefix('Fix the seam'), 'WIP: Fix the seam');
  assert.equal(withDraftPrefix('Fix the seam', '[WIP]'), '[WIP] Fix the seam');
  assert.equal(withDraftPrefix('[WIP] Fix the seam', '[WIP]'), '[WIP] Fix the seam');
  assert.equal(withDraftPrefix('WIP: Fix the seam', '[WIP]'), 'WIP: Fix the seam');
});

test('mapPullRequest tolerates missing branches and a deleted source repository', () => {
  const pull = mapPullRequest(
    { id: 1082, number: 40, title: 'Rework', state: 'open', head: null, base: null },
    CONTEXT,
  );
  assert.equal(pull.sourceRef, '');
  assert.equal(pull.sourceSha, null);
  assert.equal(pull.sourceRepo, null);
  assert.equal(pull.targetRef, '');
  assert.equal(pull.targetSha, null);
  assert.equal(pull.body, null);
  assert.equal(pull.createdAt, '');
  assert.deepEqual(pull.assignees, []);
  assert.deepEqual(pull.reviewers, []);
  assert.deepEqual(pull.labels, []);

  const deletedFork = mapPullRequest({ ...PULL, head: { ...PULL.head, repo: null } }, CONTEXT);
  assert.equal(deletedFork.sourceRepo, null);
  assert.equal(deletedFork.sourceRef, 'feature/transport');
});

test('mapPullRequest uses the head label when the payload omits ref and keeps empty body as null', () => {
  const pull = mapPullRequest(
    { ...PULL, body: '', head: { label: 'octo-user:feature/x' }, base: { label: 'main' } },
    CONTEXT,
  );
  assert.equal(pull.body, null);
  assert.equal(pull.sourceRef, 'octo-user:feature/x');
  assert.equal(pull.targetRef, 'main');
  assert.equal(pull.sourceRepo, null);
});

test('mapGiteaRepoMini handles null payloads and payloads without a full name', () => {
  assert.equal(mapGiteaRepoMini(null, 'gitea'), null);
  assert.equal(mapGiteaRepoMini(undefined, 'gitea'), null);
  assert.equal(mapGiteaRepoMini({}, 'gitea'), null);
  assert.deepEqual(mapGiteaRepoMini({}, 'gitea', CONTEXT), REPO_REF);
  assert.deepEqual(mapGiteaRepoMini({ id: '9', full_name: 'octo-org/other' }, 'forgejo'), {
    host: 'forgejo',
    id: '9',
    uid: 'octo-org/other',
    fullName: 'octo-org/other',
    url: 'https://codeberg.org/octo-org/other',
  });
});

test('mapPullRequest parameterizes the host and the raw envelope for Forgejo', () => {
  const pull = mapPullRequest(
    { ...PULL, id: 1083, number: 42 },
    {
      host: 'forgejo',
      owner: 'octo-org',
      name: 'demo-project',
      fullName: 'octo-org/demo-project',
      options: { host: 'forgejo', includeRaw: true, fetchedAt: '2024-06-01T00:00:00.000Z' },
    },
  );
  assert.equal(pull.host, 'forgejo');
  assert.equal(pull.repo.host, 'forgejo');
  assert.equal(pull.uid, 'octo-org/demo-project#42');
  assert.equal(pull.raw?.source, 'forgejo.rest');
  assert.equal(pull.raw?.host, 'forgejo');
});
