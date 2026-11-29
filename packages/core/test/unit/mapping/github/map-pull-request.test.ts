import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapPullRequest,
  mapPullRequestState,
  type GithubPullRequestDto,
} from '../../../../src/index.js';

const base: GithubPullRequestDto = {
  id: 777,
  number: 12,
  title: 'S6: GitHub adapter',
  body: 'Implements the mapping.',
  state: 'open',
  draft: false,
  user: { login: 'zhu181', id: 42, type: 'User', html_url: 'https://github.com/zhu181' },
  assignees: [{ login: 'helper', id: 9, type: 'User' }],
  requested_reviewers: [{ login: 'reviewer', id: 10, type: 'User' }],
  labels: [{ id: 501, name: 'wayfinder:task', color: '0e8a16', default: false }],
  milestone: { id: 5, number: 2, title: 'v1', state: 'open' },
  head: {
    ref: 's6-github',
    sha: 'abc123',
    repo: {
      id: 999,
      full_name: 'zhu181/git-remote-bridge',
      html_url: 'https://github.com/zhu181/git-remote-bridge',
    },
  },
  base: {
    ref: 'main',
    sha: 'def456',
    repo: {
      id: 999,
      full_name: 'zhu181/git-remote-bridge',
      html_url: 'https://github.com/zhu181/git-remote-bridge',
    },
  },
  created_at: '2026-05-01T00:00:00Z',
  updated_at: '2026-05-02T00:00:00Z',
  closed_at: null,
  merged_by: null,
  merge_commit_sha: null,
  html_url: 'https://github.com/zhu181/git-remote-bridge/pull/12',
  comments: 3,
  locked: false,
};

describe('mapPullRequest — chapter 02 §5.2', () => {
  it('maps the full pull-request DTO to the canonical resource', () => {
    assert.deepStrictEqual(mapPullRequest(base, { owner: 'zhu181', name: 'git-remote-bridge' }), {
      id: '777',
      uid: 'zhu181/git-remote-bridge#12',
      host: 'github',
      repo: {
        host: 'github',
        id: '999',
        uid: 'zhu181/git-remote-bridge',
        fullName: 'zhu181/git-remote-bridge',
        url: 'https://github.com/zhu181/git-remote-bridge',
      },
      number: 12,
      title: 'S6: GitHub adapter',
      body: 'Implements the mapping.',
      state: 'open',
      isDraft: false,
      author: {
        id: '42',
        uid: 'zhu181',
        login: 'zhu181',
        name: null,
        avatarUrl: null,
        kind: 'user',
        url: 'https://github.com/zhu181',
      },
      assignees: [
        {
          id: '9',
          uid: 'helper',
          login: 'helper',
          name: null,
          avatarUrl: null,
          kind: 'user',
          url: null,
        },
      ],
      reviewers: [
        {
          id: '10',
          uid: 'reviewer',
          login: 'reviewer',
          name: null,
          avatarUrl: null,
          kind: 'user',
          url: null,
        },
      ],
      labels: [
        {
          id: '501',
          uid: 'zhu181/git-remote-bridge#labels/wayfinder%3Atask',
          name: 'wayfinder:task',
          color: '0e8a16',
          description: null,
          default: false,
        },
      ],
      milestone: {
        id: '5',
        uid: 'zhu181/git-remote-bridge#milestones/2',
        title: 'v1',
        description: null,
        dueOn: null,
        state: 'open',
      },
      sourceRef: 's6-github',
      sourceSha: 'abc123',
      sourceRepo: {
        host: 'github',
        id: '999',
        uid: 'zhu181/git-remote-bridge',
        fullName: 'zhu181/git-remote-bridge',
        url: 'https://github.com/zhu181/git-remote-bridge',
      },
      targetRef: 'main',
      targetSha: 'def456',
      createdAt: '2026-05-01T00:00:00Z',
      updatedAt: '2026-05-02T00:00:00Z',
      closedAt: null,
      mergedAt: null,
      mergedBy: null,
      mergeCommitSha: null,
      url: 'https://github.com/zhu181/git-remote-bridge/pull/12',
      commentsCount: 3,
      locked: false,
    });
  });

  it('maps merged to the merged state even when state says closed (§4 rule 3)', () => {
    const merged = mapPullRequest(
      { ...base, state: 'closed', merged: true, merged_at: '2026-05-03T00:00:00Z' },
      { owner: 'zhu181', name: 'git-remote-bridge' },
    );
    assert.equal(merged.state, 'merged');
    assert.equal(merged.mergedAt, '2026-05-03T00:00:00Z');
  });

  it('falls back to the singular assignee and keeps an empty reviewer list', () => {
    const pr = mapPullRequest(
      { ...base, assignees: null, assignee: { login: 'solo', id: 3 }, requested_reviewers: [] },
      { owner: 'zhu181', name: 'git-remote-bridge' },
    );
    assert.equal(pr.assignees.length, 1);
    assert.equal(pr.assignees[0]?.login, 'solo');
    assert.equal(pr.reviewers.length, 0);
  });

  it('never maps an unknown state to open (§4 rule 3)', () => {
    assert.equal(mapPullRequestState(undefined), 'closed');
    assert.equal(mapPullRequestState('closed'), 'closed');
    assert.equal(mapPullRequestState('open'), 'open');
    assert.equal(mapPullRequestState('open', true), 'merged');
  });

  it('maps a null milestone and a null head repo honestly', () => {
    const pr = mapPullRequest(
      { ...base, milestone: null, head: { ...base.head, repo: null } },
      { owner: 'zhu181', name: 'git-remote-bridge' },
    );
    assert.equal(pr.milestone, null);
    assert.equal(pr.sourceRepo, null);
  });
});
