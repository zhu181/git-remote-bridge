import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  giteeRepoUrlFromItemUrl,
  mapGiteeRepoMini,
  mapPullRequest,
  mapPullRequestState,
  type GiteePullRequestDto,
} from '../../../../src/mapping/gitee/map-pull-request.js';

const CONTEXT = {
  owner: 'gitee-org',
  name: 'demo-project',
  fullName: 'gitee-org/demo-project',
  id: '1234567',
  webUrl: 'https://gitee.com/gitee-org/demo-project',
};

const PR: GiteePullRequestDto = {
  id: 41041,
  number: 41,
  title: 'Add Gitee support',
  body: 'Implements the Gitee adapter.',
  state: 'progressing',
  draft: true,
  html_url: 'https://gitee.com/gitee-org/demo-project/pulls/41',
  user: {
    id: 43,
    login: 'octo-user',
    name: 'Octo User',
    avatar_url: 'https://gitee.com/avatars/octo-user.png',
    html_url: 'https://gitee.com/octo-user',
    type: 'User',
  },
  assignees: [
    {
      id: 44,
      login: 'octo-reviewer',
      name: 'Octo Reviewer',
      html_url: 'https://gitee.com/octo-reviewer',
      type: 'User',
    },
  ],
  testers: [{ id: 45, login: 'octo-tester', name: 'Octo Tester', type: 'User' }],
  labels: [{ id: 701, name: 'bug', color: '#ff0000' }, 'documentation'],
  milestone: {
    id: 55,
    number: 7,
    title: 'v1.0',
    description: 'First release',
    due_on: '2026-12-31T00:00:00+08:00',
    state: 'open',
  },
  head: {
    label: 'octo-user:feature/gitee',
    ref: 'feature/gitee',
    sha: '1111111111111111111111111111111111111111',
    user: { login: 'octo-user' },
    repo: {
      id: 1234567,
      full_name: 'gitee-org/demo-project',
      html_url: 'https://gitee.com/gitee-org/demo-project.git',
    },
  },
  base: {
    label: 'gitee-org:main',
    ref: 'main',
    sha: '2222222222222222222222222222222222222222',
    user: { login: 'gitee-org' },
    repo: {
      id: 1234567,
      full_name: 'gitee-org/demo-project',
      html_url: 'https://gitee.com/gitee-org/demo-project.git',
    },
  },
  created_at: '2026-03-01T09:00:00+08:00',
  updated_at: '2026-03-02T09:00:00+08:00',
  closed_at: '2026-03-03T09:00:00+08:00',
  merged_at: null,
  comments: 9,
  locked: true,
};

test('mapPullRequest maps the full Gitee PR payload and host quirks (spec 3.2.3)', () => {
  assert.deepEqual(mapPullRequest(PR, CONTEXT), {
    id: '41041',
    uid: 'gitee-org/demo-project!41',
    host: 'gitee',
    repo: {
      host: 'gitee',
      id: '1234567',
      uid: 'gitee-org/demo-project',
      fullName: 'gitee-org/demo-project',
      url: 'https://gitee.com/gitee-org/demo-project',
    },
    number: 41,
    title: 'Add Gitee support',
    body: 'Implements the Gitee adapter.',
    state: 'open',
    isDraft: true,
    author: {
      id: '43',
      uid: 'octo-user',
      login: 'octo-user',
      name: 'Octo User',
      avatarUrl: 'https://gitee.com/avatars/octo-user.png',
      kind: 'user',
      url: 'https://gitee.com/octo-user',
    },
    assignees: [],
    reviewers: [
      {
        id: '44',
        uid: 'octo-reviewer',
        login: 'octo-reviewer',
        name: 'Octo Reviewer',
        avatarUrl: null,
        kind: 'user',
        url: 'https://gitee.com/octo-reviewer',
      },
    ],
    labels: [
      {
        id: '701',
        uid: 'gitee-org/demo-project#labels/bug',
        name: 'bug',
        color: 'FF0000',
        description: null,
        default: false,
      },
      {
        id: 'documentation',
        uid: 'gitee-org/demo-project#labels/documentation',
        name: 'documentation',
        color: null,
        description: null,
        default: false,
      },
    ],
    milestone: {
      id: '7',
      uid: 'gitee-org/demo-project#milestones/7',
      title: 'v1.0',
      description: 'First release',
      dueOn: '2026-12-31',
      state: 'open',
    },
    sourceRef: 'feature/gitee',
    sourceSha: '1111111111111111111111111111111111111111',
    sourceRepo: {
      host: 'gitee',
      id: '1234567',
      uid: 'gitee-org/demo-project',
      fullName: 'gitee-org/demo-project',
      url: 'https://gitee.com/gitee-org/demo-project',
    },
    targetRef: 'main',
    targetSha: '2222222222222222222222222222222222222222',
    createdAt: '2026-03-01T01:00:00.000Z',
    updatedAt: '2026-03-02T01:00:00.000Z',
    closedAt: null,
    mergedAt: null,
    mergedBy: null,
    mergeCommitSha: null,
    url: 'https://gitee.com/gitee-org/demo-project/pulls/41',
    commentsCount: null,
    locked: true,
  });
});

test('mapPullRequestState maps progressing/open, rejected/closed, merged and unknown aliases', () => {
  assert.equal(mapPullRequestState('progressing'), 'open');
  assert.equal(mapPullRequestState('open'), 'open');
  assert.equal(mapPullRequestState('rejected'), 'closed');
  assert.equal(mapPullRequestState('closed'), 'closed');
  assert.equal(mapPullRequestState('merged'), 'merged');
  assert.equal(mapPullRequestState('something-new'), 'open');
  assert.equal(mapPullRequestState(null), 'open');
});

test('mapPullRequest handles missing/null fields and string branch refs', () => {
  const mapped = mapPullRequest(
    {
      number: '7',
      title: null,
      body: null,
      state: null,
      head: 'feature/string',
      base: 'main',
      milestone: null,
      draft: null,
      assignees: null,
    },
    { owner: 'a', name: 'b', fullName: 'a/b' },
  );
  assert.equal(mapped.id, '7');
  assert.equal(mapped.uid, 'a/b!7');
  assert.equal(mapped.number, 7);
  assert.equal(mapped.title, '');
  assert.equal(mapped.body, null);
  assert.equal(mapped.state, 'open');
  assert.equal(mapped.isDraft, false);
  assert.deepEqual(mapped.assignees, []);
  assert.deepEqual(mapped.reviewers, []);
  assert.deepEqual(mapped.labels, []);
  assert.equal(mapped.milestone, null);
  assert.equal(mapped.sourceRef, 'feature/string');
  assert.equal(mapped.sourceSha, null);
  assert.equal(mapped.sourceRepo, null);
  assert.equal(mapped.targetRef, 'main');
  assert.equal(mapped.targetSha, null);
  assert.equal(mapped.createdAt, '');
  assert.equal(mapped.updatedAt, '');
  assert.equal(mapped.url, '');
  assert.equal(mapped.repo.url, 'https://gitee.com/a/b');
  assert.equal(mapped.repo.id, null);
});

test('mapPullRequest falls back to embedded repository and item URL, and maps merged state', () => {
  const dto: GiteePullRequestDto = {
    number: 9,
    state: 'merged',
    html_url: 'https://gitee.com/team/project/pulls/9',
    repository: {
      id: 99,
      full_name: 'team/project',
      html_url: 'https://gitee.com/team/project.git',
    },
    base: { ref: 'main', repo: { id: 99, full_name: 'team/project' } },
    merged_at: '2026-03-03T09:00:00+08:00',
  };
  const mapped = mapPullRequest(
    dto,
    { owner: 'team', name: 'project', fullName: 'team/project' },
    { includeRaw: true, fetchedAt: '2026-03-03T02:00:00.000Z' },
  );
  assert.equal(mapped.state, 'merged');
  assert.equal(mapped.mergedAt, '2026-03-03T01:00:00.000Z');
  assert.equal(mapped.repo.id, '99');
  assert.equal(mapped.repo.url, 'https://gitee.com/team/project');
  assert.deepEqual(mapped.raw, {
    host: 'gitee',
    source: 'gitee.rest',
    payload: dto,
    fetchedAt: '2026-03-03T02:00:00.000Z',
  });
});

test('repo URL derivation and mini repo mapping handle object/string shapes', () => {
  assert.equal(giteeRepoUrlFromItemUrl('https://gitee.com/a/b/pulls/1'), 'https://gitee.com/a/b');
  assert.equal(
    giteeRepoUrlFromItemUrl('https://gitee.com/a/b.git/issues/IL430Z'),
    'https://gitee.com/a/b',
  );
  assert.equal(giteeRepoUrlFromItemUrl('https://gitee.com/a/b'), null);
  assert.equal(giteeRepoUrlFromItemUrl(null), null);
  assert.deepEqual(mapGiteeRepoMini('a/b'), {
    host: 'gitee',
    id: null,
    uid: 'a/b',
    fullName: 'a/b',
    url: 'https://gitee.com/a/b',
  });
  assert.equal(mapGiteeRepoMini({ id: 1 }), null);
});
