import assert from 'node:assert/strict';
import { test } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CapabilityUnsupportedError,
  ConflictError,
  NotFoundError,
  UpstreamError,
  ValidationError,
  type PullRequest,
} from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodePageCursor } from '../../../src/provider/pagination.js';
import {
  assertGitCodeHeaders,
  assertJsonCall,
  gitcodeHarness,
  gitcodeScenario,
  gitcodeScenarioChain,
  parseJsonBody,
  prDto,
  REPO,
  REPO_PATH,
  repoDto,
} from './helpers.js';

const PR_PATH = `${REPO_PATH}/pulls/41`;
const MILESTONES_PATH = `${REPO_PATH}/milestones`;
const MILESTONE_QUERY = {
  state: 'all',
  sort: 'due_on',
  direction: 'asc',
  page: '1',
  per_page: '100',
};

test('pullRequests.get maps the recorded pull request and optional raw payload', async () => {
  const h = gitcodeScenario('pull-request.get.ok', { includeRaw: true });
  const pr: PullRequest = await h.provider.pullRequests.get(REPO, 41);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, PR_PATH);
  assertGitCodeHeaders(h.calls[0]);
  assert.equal(pr.host, 'gitcode');
  assert.equal(pr.id, '41041');
  assert.equal(pr.uid, `${REPO}!41`);
  assert.equal(pr.number, 41);
  assert.equal(pr.title, 'Fixture pull request 41');
  assert.equal(pr.state, 'open');
  assert.equal(pr.isDraft, false);
  assert.equal(pr.sourceRef, 'feature/gitcode');
  assert.equal(pr.sourceSha, '1111111111111111111111111111111111111111');
  assert.equal(pr.targetRef, 'main');
  assert.equal(pr.targetSha, '2222222222222222222222222222222222222222');
  assert.equal(pr.assignees[0]?.login, 'octo-reviewer');
  assert.equal(pr.reviewers[0]?.login, 'octo-reviewer');
  assert.equal(pr.labels[0]?.name, 'bug');
  assert.equal(pr.labels[0]?.color, 'FF0000');
  assert.equal(pr.milestone?.title, 'v1.0');
  assert.equal(pr.milestone?.state, 'open');
  assert.equal(pr.mergeCommitSha, null);
  assert.equal(pr.raw?.host, 'gitcode');
  assert.equal(pr.raw?.source, 'gitcode.rest');
});

test('pullRequests.get maps merged and rejected states to canonical states', async () => {
  const h = gitcodeHarness([
    {
      path: PR_PATH,
      body: prDto({ state: 'rejected', draft: true }),
    },
    {
      path: PR_PATH,
      body: prDto({
        state: 'merged',
        merged_at: '2026-11-18T16:12:00+08:00',
        closed_at: '2026-11-18T16:12:00+08:00',
        merged_by: { id: 43, login: 'octo-user' },
      }),
    },
  ]);
  const closed = await h.provider.pullRequests.get(REPO, 41);
  const merged = await h.provider.pullRequests.get(REPO, 41);
  assert.equal(closed.state, 'closed');
  assert.equal(closed.isDraft, true);
  assert.equal(merged.state, 'merged');
  assert.equal(merged.mergedAt, '2026-11-18T08:12:00.000Z');
  assert.equal(merged.mergedBy?.login, 'octo-user');
  assert.equal(merged.mergeCommitSha, null);
});

test('pullRequests.list reads page1/page2 fixtures and maps legacy list fields', async () => {
  const h = gitcodeScenarioChain(['pull-request.list.page1', 'pull-request.list.page2']);
  const first = await h.provider.pullRequests.list(REPO, { state: 'open', limit: 2 });
  assert.equal(first.items.length, 2);
  assert.equal(first.items[0]?.number, 41);
  assert.equal(first.items[0]?.uid, `${REPO}!41`);
  assert.equal(first.items[0]?.state, 'open');
  const legacy = first.items[1];
  assert.equal(legacy?.number, 40);
  assert.equal(legacy?.id, '41040');
  assert.equal(legacy?.title, 'Fixture pull request 40');
  assert.equal(legacy?.isDraft, true);
  assert.equal(legacy?.author.login, 'octo-user');
  assert.equal(legacy?.sourceRef, 'feature/legacy-list');
  assert.equal(legacy?.targetRef, 'main');
  assert.equal(legacy?.sourceSha, '4444444444444444444444444444444444444444');
  assert.equal(legacy?.labels.length, 2);
  assert.equal(legacy?.milestone?.title, 'v1.0');
  assert.ok(first.cursor?.startsWith('grb_'));
  const decoded = decodePageCursor(first.cursor ?? '', 'gitcode');
  assert.equal(decoded.page, 2);
  assert.equal(decoded.perPage, 2);

  assert.deepEqual(h.calls[0]?.query, { state: 'open', page: '1', per_page: '2' });
  const second = await h.provider.pullRequests.list(REPO, {
    state: 'open',
    limit: 2,
    ...(first.cursor === undefined ? {} : { cursor: first.cursor }),
  });
  assert.equal(second.items.length, 1);
  assert.equal(second.items[0]?.number, 39);
  assert.equal(second.cursor, undefined);
  assert.deepEqual(h.calls[1]?.query, { state: 'open', page: '2', per_page: '2' });
});

test('pullRequests.list exposes filters and applies draft filtering locally', async () => {
  const h = gitcodeHarness([
    {
      path: `${REPO_PATH}/pulls`,
      body: [prDto({ number: 41, draft: false }), prDto({ number: 40, draft: true })],
    },
  ]);
  const page = await h.provider.pullRequests.list(REPO, {
    state: 'all',
    head: 'octo-user:feature',
    base: 'main',
    labels: ['bug', '#docs'],
    author: 'octo-user',
    order: { field: 'updated', direction: 'asc' },
    draft: true,
    limit: 5,
  });
  const query = h.calls[0]?.query;
  assert.equal(query?.state, 'all');
  assert.equal(query?.head, 'octo-user:feature');
  assert.equal(query?.base, 'main');
  assert.equal(query?.labels, 'bug,docs');
  assert.equal(query?.author, 'octo-user');
  assert.equal(query?.sort, 'updated_at');
  assert.equal(query?.direction, 'asc');
  assert.equal(query?.draft, undefined);
  assert.equal(query?.per_page, '5');
  assert.deepEqual(
    page.items.map((item) => item.number),
    [40],
  );
});

test('pullRequests.create posts JSON, reviewers, and re-fetches when needed', async () => {
  const h = gitcodeHarness([
    { method: 'POST', path: `${REPO_PATH}/pulls`, status: 201, body: prDto({ number: 41 }) },
    { method: 'POST', path: `${PR_PATH}/reviewers`, body: { reviewers: ['octo-reviewer'] } },
    {
      path: PR_PATH,
      body: prDto({ number: 41, reviewers: [{ id: 43002, login: 'octo-reviewer' }] }),
    },
  ]);
  const pr = await h.provider.pullRequests.create(REPO, {
    title: 'New PR',
    body: 'Body text',
    sourceRef: 'feature',
    targetRef: 'main',
    isDraft: true,
    labels: ['bug', '#docs'],
    milestone: { number: 7 },
    assignees: [{ login: 'octo-user' }],
    reviewers: [{ login: 'octo-reviewer' }],
  });
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[0]?.method, 'POST');
  assert.equal(h.calls[0]?.path, `${REPO_PATH}/pulls`);
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    title: 'New PR',
    head: 'feature',
    base: 'main',
    body: 'Body text',
    draft: true,
    labels: ['bug', 'docs'],
    assignees: ['octo-user'],
    milestone: 7,
  });
  assert.equal(h.calls[1]?.method, 'POST');
  assert.equal(h.calls[1]?.path, `${PR_PATH}/reviewers`);
  assertJsonCall(h.calls[1]);
  assert.deepEqual(parseJsonBody(h.calls[1]), { reviewers: ['octo-reviewer'] });
  assert.equal(h.calls[2]?.method, 'GET');
  assert.equal(h.calls[2]?.path, PR_PATH);
  assert.equal(pr.reviewers[0]?.login, 'octo-reviewer');
});

test('pullRequests.create reads the default branch when targetRef is omitted', async () => {
  const h = gitcodeHarness([
    { path: REPO_PATH, body: repoDto({ default_branch: 'trunk' }) },
    { method: 'POST', path: `${REPO_PATH}/pulls`, status: 201, body: prDto({ number: 41 }) },
  ]);
  await h.provider.pullRequests.create(REPO, { title: 'PR', sourceRef: 'feature' });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, REPO_PATH);
  assert.equal(h.calls[1]?.method, 'POST');
  assert.equal(parseJsonBody(h.calls[1])['base'], 'trunk');
});

test('pullRequests.create re-fetches a partial creation response', async () => {
  const h = gitcodeHarness([
    { method: 'POST', path: `${REPO_PATH}/pulls`, status: 201, body: { number: 41 } },
    { path: PR_PATH, body: prDto({ number: 41, title: 'Partial' }) },
  ]);
  const pr = await h.provider.pullRequests.create(REPO, {
    title: 'Partial',
    sourceRef: 'feature',
    targetRef: 'main',
  });
  assert.equal(h.calls.length, 2);
  assert.equal(pr.title, 'Partial');
});

test('pullRequests.create resolves a milestone title before posting', async () => {
  const h = gitcodeHarness([
    { path: MILESTONES_PATH, body: [{ id: 6001, number: 7, title: 'v1', state: 'active' }] },
    { method: 'POST', path: `${REPO_PATH}/pulls`, status: 201, body: prDto({ number: 41 }) },
  ]);
  await h.provider.pullRequests.create(REPO, {
    title: 'PR',
    sourceRef: 'feature',
    targetRef: 'main',
    milestone: { title: 'v1' },
  });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0]?.path, MILESTONES_PATH);
  assert.deepEqual(h.calls[0]?.query, MILESTONE_QUERY);
  assert.equal(parseJsonBody(h.calls[1])['milestone'], 7);
});

test('pullRequests.create rejects unknown or malformed milestones before posting', async () => {
  const h = gitcodeHarness([
    { path: MILESTONES_PATH, body: [{ id: 6001, number: 7, title: 'v1' }] },
  ]);
  await assert.rejects(
    h.provider.pullRequests.create(REPO, {
      title: 'PR',
      sourceRef: 'feature',
      targetRef: 'main',
      milestone: { title: 'missing' },
    }),
    (error: unknown) => error instanceof NotFoundError,
  );
  assert.equal(h.calls.length, 1);
  await assert.rejects(
    h.provider.pullRequests.create(REPO, {
      title: 'PR',
      sourceRef: 'feature',
      targetRef: 'main',
      milestone: {},
    }),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(h.calls.length, 1);
});

test('pullRequests.update PATCHes JSON and re-fetches the canonical pull request', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: PR_PATH, body: { title: 'Renamed' } },
    { path: PR_PATH, body: prDto({ number: 41, title: 'Renamed', state: 'closed' }) },
  ]);
  const pr = await h.provider.pullRequests.update(REPO, 41, {
    title: 'Renamed',
    body: 'New body',
    isDraft: true,
    labels: ['bug'],
    milestone: { id: '6001' },
    state: 'closed',
  });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0]?.method, 'PATCH');
  assert.equal(h.calls[0]?.path, PR_PATH);
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    title: 'Renamed',
    body: 'New body',
    state: 'close',
    draft: true,
    labels: ['bug'],
    milestone: 6001,
  });
  assert.equal(h.calls[1]?.method, 'GET');
  assert.equal(pr.title, 'Renamed');
  assert.equal(pr.state, 'closed');
});

test('pullRequests.update handles assignees through the dedicated endpoint', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: `${PR_PATH}/assignees`, body: { assignees: ['octo-user'] } },
    { path: PR_PATH, body: prDto({ number: 41, assignees: [{ id: 43, login: 'octo-user' }] }) },
  ]);
  const pr = await h.provider.pullRequests.update(REPO, 41, {
    assignees: [{ login: 'octo-user' }],
  });
  assert.equal(h.calls.length, 2);
  assert.deepEqual(parseJsonBody(h.calls[0]), { assignees: ['octo-user'] });
  assert.equal(h.calls[1]?.method, 'GET');
  assert.equal(pr.assignees[0]?.login, 'octo-user');
});

test('pullRequests.update rejects targetRef, milestone clearing and invalid selectors preflight', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(
    h.provider.pullRequests.update(REPO, 41, { targetRef: 'release' }),
    (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.capability, 'pullRequests.setTargetBranch');
      assert.equal(error.reason, 'unsupported');
      assert.equal(error.field, 'PullRequest.targetBranch');
      return true;
    },
  );
  await assert.rejects(
    h.provider.pullRequests.update(REPO, 41, { milestone: null }),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.pullRequests.update(REPO, 41, { assignees: [{ id: '44' }] }),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.pullRequests.update(REPO, 0, { title: 'Invalid' }),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(h.calls.length, 0);
});

test('pullRequests.merge consumes the recorded fixture and carries the transient sha', async () => {
  const h = gitcodeScenario('pull-request.merge.ok', { allowDestructive: true });
  const merged = await h.provider.pullRequests.merge(REPO, 41, {
    commitMessage: 'Recorded merge',
  });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0]?.method, 'PUT');
  assert.equal(h.calls[0]?.path, `${PR_PATH}/merge`);
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    merge_method: 'merge',
    squash_commit_message: 'Recorded merge',
  });
  assert.equal(h.calls[1]?.method, 'GET');
  assert.equal(merged.state, 'merged');
  assert.equal(merged.mergeCommitSha, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(merged.mergedAt, '2026-11-12T04:00:00.000Z');
  assert.equal(merged.mergedBy?.login, 'octo-reviewer');
});

test('pullRequests.merge sends squash and rebase merge methods', async () => {
  const mergedPr = prDto({ number: 41, state: 'merged', merged: true });
  const h = gitcodeHarness(
    [
      {
        method: 'PUT',
        path: `${PR_PATH}/merge`,
        body: { sha: 'c'.repeat(40), merged: true, message: 'ok' },
      },
      { path: PR_PATH, body: mergedPr },
      {
        method: 'PUT',
        path: `${PR_PATH}/merge`,
        body: { sha: null, merged: true, message: 'ok' },
      },
      { path: PR_PATH, body: mergedPr },
    ],
    { allowDestructive: true },
  );
  const squash = await h.provider.pullRequests.merge(REPO, 41, {
    method: 'squash',
    commitMessage: 'squash it',
  });
  assert.equal(h.calls[0]?.operation, 'pullRequests.mergeSquash');
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    merge_method: 'merge',
    squash: true,
    squash_commit_message: 'squash it',
  });
  assert.equal(squash.mergeCommitSha, 'c'.repeat(40));

  const rebase = await h.provider.pullRequests.merge(REPO, 41, { method: 'rebase' });
  assert.equal(h.calls[2]?.operation, 'pullRequests.mergeRebase');
  assert.deepEqual(parseJsonBody(h.calls[2]), { merge_method: 'rebase' });
  assert.equal(rebase.mergeCommitSha, null);
});

test('pullRequests.merge throws a conflict when the host reports merged=false', async () => {
  const h = gitcodeHarness(
    [
      {
        method: 'PUT',
        path: `${PR_PATH}/merge`,
        body: { sha: null, merged: false, message: 'Merge conflict' },
      },
    ],
    { allowDestructive: true },
  );
  await assert.rejects(h.provider.pullRequests.merge(REPO, 41), (error: unknown) => {
    assert.ok(error instanceof ConflictError);
    assert.equal(error.message, 'Merge conflict');
    assert.equal(error.details?.reason, 'not_merged');
    return true;
  });
  assert.equal(h.calls.length, 1);
});

test('pullRequests.merge is gated unless allowDestructive is set', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(h.provider.pullRequests.merge(REPO, 41), (error: unknown) => {
    assert.ok(error instanceof CapabilityUnsupportedError);
    assert.equal(error.capability, 'pullRequests.merge');
    assert.equal(error.reason, 'disabled');
    return true;
  });
  assert.equal(h.calls.length, 0);
});

test('pullRequests.close and reopen PATCH state aliases and verify the read-back', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: PR_PATH, body: {} },
    { path: PR_PATH, body: prDto({ number: 41, state: 'closed' }) },
    { method: 'PATCH', path: PR_PATH, body: {} },
    { path: PR_PATH, body: prDto({ number: 41, state: 'opened' }) },
  ]);
  const closed = await h.provider.pullRequests.close(REPO, 41);
  assert.equal(closed.state, 'closed');
  assert.deepEqual(parseJsonBody(h.calls[0]), { state: 'close' });
  assert.equal(h.calls[0]?.operation, 'pullRequests.close');
  const reopened = await h.provider.pullRequests.reopen(REPO, 41);
  assert.equal(reopened.state, 'open');
  assert.deepEqual(parseJsonBody(h.calls[2]), { state: 'reopen' });
  assert.equal(h.calls[2]?.operation, 'pullRequests.reopen');
});

test('pullRequests.close throws UpstreamError when the read-back state mismatches', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: PR_PATH, body: {} },
    { path: PR_PATH, body: prDto({ number: 41, state: 'opened' }) },
  ]);
  await assert.rejects(h.provider.pullRequests.close(REPO, 41), (error: unknown) => {
    assert.ok(error instanceof UpstreamError);
    assert.match(error.message, /pullRequests\.close read back state "open" instead of "closed"/);
    return true;
  });
});

test('pullRequests.requestReviewers posts reviewer logins and refreshes the PR', async () => {
  const h = gitcodeHarness([
    { method: 'POST', path: `${PR_PATH}/reviewers`, body: {} },
    { path: PR_PATH, body: prDto({ number: 41 }) },
  ]);
  await h.provider.pullRequests.requestReviewers(REPO, 41, [{ login: 'r1' }, { login: 'r2' }]);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0]?.method, 'POST');
  assert.equal(h.calls[0]?.path, `${PR_PATH}/reviewers`);
  assert.deepEqual(parseJsonBody(h.calls[0]), { reviewers: ['r1', 'r2'] });
  assert.equal(h.calls[1]?.method, 'GET');

  const empty = gitcodeHarness([{ path: PR_PATH, body: prDto({ number: 41 }) }]);
  await empty.provider.pullRequests.requestReviewers(REPO, 41, []);
  assert.equal(empty.calls.length, 1);
  assert.equal(empty.calls[0]?.method, 'GET');
});

test('pullRequests.setLabels, setAssignees and setMilestone update then refresh', async () => {
  const h = gitcodeHarness([
    { method: 'PUT', path: `${PR_PATH}/labels`, body: {} },
    { path: PR_PATH, body: prDto({ number: 41, labels: [{ id: 7001, name: 'bug' }] }) },
    { method: 'DELETE', path: `${PR_PATH}/labels`, status: 204 },
    { path: PR_PATH, body: prDto({ number: 41, labels: [] }) },
    { method: 'PATCH', path: `${PR_PATH}/assignees`, body: {} },
    { path: PR_PATH, body: prDto({ number: 41 }) },
    { method: 'PATCH', path: PR_PATH, body: {} },
    { path: PR_PATH, body: prDto({ number: 41 }) },
  ]);
  const labelled = await h.provider.pullRequests.setLabels(REPO, 41, ['bug', '#docs']);
  assert.deepEqual(parseJsonBody(h.calls[0]), { labels: ['bug', 'docs'] });
  assert.equal(labelled.labels[0]?.name, 'bug');

  const cleared = await h.provider.pullRequests.setLabels(REPO, 41, []);
  assert.equal(h.calls[2]?.method, 'DELETE');
  assert.equal(h.calls[2]?.path, `${PR_PATH}/labels`);
  assert.deepEqual(cleared.labels, []);

  await h.provider.pullRequests.setAssignees(REPO, 41, [{ login: 'octo-user' }]);
  assert.deepEqual(parseJsonBody(h.calls[4]), { assignees: ['octo-user'] });

  await h.provider.pullRequests.setMilestone(REPO, 41, { number: 7 });
  assert.deepEqual(parseJsonBody(h.calls[6]), { milestone: 7 });
  assert.equal(h.calls.length, 8);
});

test('pullRequests.setMilestone rejects clearing preflight', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(
    h.provider.pullRequests.setMilestone(REPO, 41, null),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(h.calls.length, 0);
});
