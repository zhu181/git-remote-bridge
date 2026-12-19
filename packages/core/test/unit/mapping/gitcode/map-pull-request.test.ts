import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { UpstreamError } from '../../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  mapPullRequest,
  mapPullRequestState,
  type GitCodePullRequestDto,
} from '../../../../src/mapping/gitcode/map-pull-request.js';

const CONTEXT = {
  owner: 'octo-org',
  name: 'demo-project',
  fullName: 'octo-org/demo-project',
  id: '1234567',
  webUrl: 'https://gitcode.example.invalid/octo-org/demo-project',
};

function pull(overrides: Partial<GitCodePullRequestDto> = {}): GitCodePullRequestDto {
  return {
    id: 41041,
    number: 41,
    title: 'Fixture pull request',
    body: 'Fixture PR body',
    state: 'opened',
    draft: false,
    user: { id: 43, login: 'octo-user', name: 'Octo User', type: 'user' },
    assignees: [{ id: 44, login: 'octo-reviewer' }],
    reviewers: [{ id: 45, login: 'octo-tester' }],
    labels: [{ id: 7001, name: 'bug', color: '#FF0000' }],
    milestone: { id: 6001, number: 7, title: 'v1', state: 'active' },
    head: {
      label: 'octo-user:feature',
      ref: 'feature',
      sha: 'a'.repeat(40),
      repo: {
        id: 1234567,
        full_name: 'octo-org/demo-project',
        web_url: 'https://gitcode.example.invalid/octo-org/demo-project',
      },
    },
    base: {
      label: 'octo-org:main',
      ref: 'main',
      sha: 'b'.repeat(40),
      repo: {
        id: 1234567,
        full_name: 'octo-org/demo-project',
        web_url: 'https://gitcode.example.invalid/octo-org/demo-project',
      },
    },
    created_at: '2026-11-17T18:00:00+08:00',
    updated_at: '2026-11-18T16:12:00+08:00',
    closed_at: null,
    merged_at: null,
    web_url: 'https://gitcode.example.invalid/octo-org/demo-project/pull/41',
    comments_count: 2,
    ...overrides,
  };
}

test('mapPullRequest maps the GitCode detail schema with "!" uids', () => {
  const mapped = mapPullRequest(pull(), CONTEXT, {
    includeRaw: true,
    fetchedAt: '2026-11-20T09:41:00.000Z',
  });

  assert.equal(mapped.id, '41041');
  assert.equal(mapped.uid, 'octo-org/demo-project!41');
  assert.equal(mapped.host, 'gitcode');
  assert.equal(mapped.repo.uid, 'octo-org/demo-project');
  assert.equal(mapped.repo.id, '1234567');
  assert.equal(mapped.number, 41);
  assert.equal(mapped.title, 'Fixture pull request');
  assert.equal(mapped.body, 'Fixture PR body');
  assert.equal(mapped.state, 'open');
  assert.equal(mapped.isDraft, false);
  assert.equal(mapped.author.login, 'octo-user');
  assert.deepEqual(
    mapped.assignees.map((actor) => actor.login),
    ['octo-reviewer'],
  );
  assert.deepEqual(
    mapped.reviewers.map((actor) => actor.login),
    ['octo-tester'],
  );
  assert.equal(mapped.labels[0]?.name, 'bug');
  assert.equal(mapped.milestone?.title, 'v1');
  assert.equal(mapped.sourceRef, 'feature');
  assert.equal(mapped.sourceSha, 'a'.repeat(40));
  assert.equal(mapped.sourceRepo?.fullName, 'octo-org/demo-project');
  assert.equal(mapped.targetRef, 'main');
  assert.equal(mapped.targetSha, 'b'.repeat(40));
  assert.equal(mapped.createdAt, '2026-11-17T10:00:00.000Z');
  assert.equal(mapped.updatedAt, '2026-11-18T08:12:00.000Z');
  assert.equal(mapped.closedAt, null);
  assert.equal(mapped.mergedAt, null);
  assert.equal(mapped.mergedBy, null);
  assert.equal(mapped.mergeCommitSha, null);
  assert.equal(mapped.url, 'https://gitcode.example.invalid/octo-org/demo-project/pull/41');
  assert.equal(mapped.commentsCount, 2);
  assert.equal(mapped.locked, false);
  assert.equal(mapped.raw?.source, 'gitcode.rest');
});

test('mapPullRequest maps the legacy list schema (iid, diff_refs, author, draft aliases)', () => {
  const mapped = mapPullRequest(
    {
      id: 41040,
      iid: 40,
      project_id: 1234567,
      title: 'Legacy pull request',
      description: 'Legacy description',
      state: 'open',
      draft: true,
      author: { id: 43, login: 'octo-user' },
      assignee: { id: 44, login: 'octo-reviewer' },
      labels: ['bug'],
      source_branch: 'legacy',
      target_branch: 'main',
      source_sha: 'd'.repeat(40),
      diff_refs: { base_sha: 'e'.repeat(40), head_sha: 'f'.repeat(40) },
      user_notes_count: 1,
      approval_reviewers: [{ id: 45, login: 'octo-approver' }],
      locked: true,
    },
    { owner: 'octo-org', name: 'demo-project', fullName: 'octo-org/demo-project', id: '1234567' },
  );
  // `sha` is on the request object itself, not a nested field: keep it explicit below.
  assert.equal(mapped.uid, 'octo-org/demo-project!40');
  assert.equal(mapped.body, 'Legacy description');
  assert.equal(mapped.isDraft, true);
  assert.equal(mapped.assignees[0]?.login, 'octo-reviewer');
  assert.equal(mapped.reviewers[0]?.login, 'octo-approver');
  assert.equal(mapped.sourceRef, 'legacy');
  assert.equal(mapped.sourceSha, 'd'.repeat(40));
  assert.equal(mapped.targetRef, 'main');
  assert.equal(mapped.targetSha, 'e'.repeat(40));
  assert.equal(mapped.sourceRepo, null);
  assert.equal(mapped.commentsCount, 1);
  assert.equal(mapped.locked, true);
  assert.equal(mapped.url, 'https://gitcode.com/octo-org/demo-project/pull/40');
  assert.deepEqual(mapped.labels[0], {
    id: 'bug',
    uid: 'octo-org/demo-project#labels/bug',
    name: 'bug',
    color: null,
    description: null,
    default: false,
  });
});

test('mapPullRequest maps merged metadata and draft flags', () => {
  const merged = mapPullRequest(
    pull({
      state: 'merged',
      merged: true,
      is_draft: true,
      closed_at: '2026-11-19T10:00:00+08:00',
      merged_at: '2026-11-19T10:00:00+08:00',
      merged_by: { id: 46, login: 'octo-merger' },
    }),
    CONTEXT,
  );
  assert.equal(merged.state, 'merged');
  assert.equal(merged.isDraft, true);
  assert.equal(merged.closedAt, '2026-11-19T02:00:00.000Z');
  assert.equal(merged.mergedAt, '2026-11-19T02:00:00.000Z');
  assert.equal(merged.mergedBy?.login, 'octo-merger');
  assert.equal(merged.mergeCommitSha, null);

  const mergedByAlias = mapPullRequest(
    pull({
      state: 'closed',
      merged: 1,
      merged_by: 'some-user',
      merge_user: { id: 47, login: 'octo-merge-user' },
    }),
    CONTEXT,
  );
  assert.equal(mergedByAlias.state, 'merged');
  assert.equal(mergedByAlias.mergedBy?.login, 'octo-merge-user');

  const stringRefs = mapPullRequest(
    pull({ head: 'feature', base: 'main', work_in_progress: true, reviewers: [] }),
    CONTEXT,
  );
  assert.equal(stringRefs.sourceRef, 'feature');
  assert.equal(stringRefs.targetRef, 'main');
  assert.equal(stringRefs.sourceSha, null);
  assert.equal(stringRefs.sourceRepo, null);
  assert.equal(stringRefs.isDraft, true);
  assert.equal(stringRefs.reviewers.length, 0);
});

test('mapPullRequest tolerates missing optional fields', () => {
  const mapped = mapPullRequest({ number: 7, title: 'Minimal' }, CONTEXT);
  assert.equal(mapped.id, '7');
  assert.equal(mapped.body, null);
  assert.equal(mapped.author.login, '');
  assert.equal(mapped.assignees.length, 0);
  assert.equal(mapped.reviewers.length, 0);
  assert.equal(mapped.labels.length, 0);
  assert.equal(mapped.milestone, null);
  assert.equal(mapped.sourceSha, null);
  assert.equal(mapped.commentsCount, null);
  assert.equal(mapped.locked, false);
  assert.equal(mapped.createdAt, '');
  assert.equal('raw' in mapped, false);
});

test('mapPullRequestState normalizes aliases and rejects unknown states', () => {
  assert.equal(mapPullRequestState('opened'), 'open');
  assert.equal(mapPullRequestState('reopening'), 'open');
  assert.equal(mapPullRequestState('active'), 'open');
  assert.equal(mapPullRequestState(''), 'open');
  assert.equal(mapPullRequestState(null), 'open');
  assert.equal(mapPullRequestState('closed'), 'closed');
  assert.equal(mapPullRequestState('close'), 'closed');
  assert.equal(mapPullRequestState('rejected'), 'closed');
  assert.equal(mapPullRequestState('merged'), 'merged');
  assert.equal(mapPullRequestState('merge'), 'merged');
  assert.equal(mapPullRequestState('closed', 1), 'merged');
  assert.equal(mapPullRequestState('opened', 'true'), 'merged');
  assert.throws(
    () => mapPullRequestState('drafting'),
    (error: unknown) =>
      error instanceof UpstreamError &&
      error.message === 'GitCode returned an unknown pull-request state "drafting"',
  );
});

test('mapPullRequest rejects missing or invalid pull-request numbers', () => {
  assert.throws(
    () => mapPullRequest({ title: 'No number' }, CONTEXT),
    (error: unknown) =>
      error instanceof UpstreamError &&
      error.message === 'GitCode returned an invalid pull-request number',
  );
  assert.throws(
    () => mapPullRequest({ number: 'abc' }, CONTEXT),
    (error: unknown) =>
      error instanceof UpstreamError &&
      error.message === 'GitCode returned an invalid pull-request number',
  );
});
