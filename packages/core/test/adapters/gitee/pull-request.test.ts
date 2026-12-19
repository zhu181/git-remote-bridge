/**
 * The Gitee pull-request adapter — spec chapter 06 §6.3 (pull requests).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CapabilityUnsupportedError,
  NotFoundError,
  ValidationError,
  type PullRequest,
} from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodePageCursor } from '../../../src/provider/pagination.js';
import { REPOSITORY } from '../../support/harness.js';
import { response } from '../../support/mapping.js';
import {
  assertFormToken,
  assertGiteeHeaders,
  assertJsonToken,
  assertQueryToken,
  giteeHarness,
  giteeScenario,
  HOST,
  REPO_PATH,
  prDto,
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

describe('the Gitee pull-request adapter', () => {
  it('maps the recorded pull request and keeps raw payload available', async () => {
    const { provider, calls } = giteeScenario('pull-request.get.ok', { includeRaw: true });
    const pr = await provider.pullRequests.get(REPOSITORY, 41);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, PR_PATH);
    assertQueryToken(calls[0]);
    assert.equal(pr.host, HOST);
    assert.equal(pr.id, '41041');
    assert.equal(pr.uid, `${REPOSITORY}!41`);
    assert.equal(pr.number, 41);
    assert.equal(pr.state, 'open');
    assert.equal(pr.isDraft, false);
    assert.equal(pr.sourceRef, 'feature/gitee');
    assert.equal(pr.targetRef, 'main');
    assert.deepEqual(pr.assignees, []);
    assert.equal(pr.reviewers[0]?.login, 'octo-reviewer');
    assert.equal(pr.labels[0]?.name, 'bug');
    assert.equal(pr.milestone?.id, '1');
    assert.equal(pr.commentsCount, null);
    assert.equal(pr.closedAt, null);
    assert.equal(pr.mergedBy, null);
    assert.equal(pr.mergeCommitSha, null);
    assert.equal(pr.raw?.host, HOST);
    assert.equal(pr.raw?.source, 'gitee.rest');
    assert.equal((pr.raw?.payload as { number?: number }).number, 41);
  });

  it('maps rejected and merged host states to canonical states', async () => {
    const { provider } = giteeHarness([
      response(`${PR_PATH}`, prDto({ state: 'rejected' })),
      response(
        `${PR_PATH}`,
        prDto({ state: 'merged', merged_at: '2026-11-18T16:12:00+08:00', draft: true }),
      ),
    ]);
    const closed = await provider.pullRequests.get(REPOSITORY, 41);
    const merged = await provider.pullRequests.get(REPOSITORY, 41);
    assert.equal(closed.state, 'closed');
    assert.equal(merged.state, 'merged');
    assert.equal(merged.mergedAt, '2026-11-18T08:12:00.000Z');
    assert.equal(merged.isDraft, true);
  });

  it('lists the recorded first page with a Gitee state query and cursor', async () => {
    const { provider, calls } = giteeScenario('pull-request.list.page1');
    const page = await provider.pullRequests.list(REPOSITORY, { state: 'open', limit: 2 });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, `${REPO_PATH}/pulls`);
    assert.equal(calls[0]?.query?.state, 'open');
    assert.equal(calls[0]?.query?.page, '1');
    assert.equal(calls[0]?.query?.per_page, '2');
    assertQueryToken(calls[0]);
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0]?.number, 41);
    assert.equal(page.items[0]?.state, 'open');
    assert.equal(page.items[1]?.number, 40);
    assert.equal(page.items[1]?.isDraft, true);
    assert.ok(page.cursor);
    const cursor = decodePageCursor(page.cursor ?? '', HOST);
    assert.equal(cursor.page, 2);
    assert.equal(cursor.perPage, 2);
  });

  it('exposes list filters as Gitee query parameters and filters drafts locally', async () => {
    const { provider, calls } = giteeHarness([
      response(`${REPO_PATH}/pulls`, [
        prDto({ number: 41, draft: false }),
        prDto({ number: 40, draft: true }),
      ]),
    ]);
    const page = await provider.pullRequests.list(REPOSITORY, {
      state: 'all',
      head: 'octo-user:feature',
      base: 'main',
      labels: ['bug', '#docs'],
      author: 'octo-user',
      order: { field: 'updated', direction: 'asc' },
      draft: true,
      limit: 5,
    });

    assert.equal(calls[0]?.query?.state, 'all');
    assert.equal(calls[0]?.query?.head, 'octo-user:feature');
    assert.equal(calls[0]?.query?.base, 'main');
    assert.equal(calls[0]?.query?.labels, 'bug,docs');
    assert.equal(calls[0]?.query?.author, 'octo-user');
    assert.equal(calls[0]?.query?.sort, 'updated');
    assert.equal(calls[0]?.query?.direction, 'asc');
    assert.equal(calls[0]?.query?.draft, undefined);
    assert.equal(calls[0]?.query?.per_page, '5');
    assert.deepEqual(
      page.items.map((item) => item.number),
      [40],
    );
  });

  it('pages a second list request with the cursor', async () => {
    const { provider, calls } = giteeHarness([
      response(`${REPO_PATH}/pulls`, [prDto({ number: 41 })], {
        headers: { 'x-total-count': '2' },
      }),
      response(`${REPO_PATH}/pulls`, [prDto({ number: 39 })], {
        headers: { 'x-total-count': '1' },
      }),
    ]);
    const first = await provider.pullRequests.list(REPOSITORY, { limit: 1 });
    const second = await provider.pullRequests.list(REPOSITORY, {
      limit: 1,
      cursor: first.cursor!,
    });
    assert.equal(calls[1]?.query?.page, '2');
    assert.equal(second.items[0]?.number, 39);
    assert.equal(second.cursor, undefined);
  });

  it('creates a PR with form fields and maps the 201 response', async () => {
    const { provider, calls } = giteeHarness([
      response(`${REPO_PATH}/pulls`, prDto({ number: 41, draft: true, title: 'New PR' }), {
        method: 'POST',
        status: 201,
      }),
    ]);
    const pr = await provider.pullRequests.create(REPOSITORY, {
      title: 'New PR',
      body: 'Body text',
      sourceRef: 'feature',
      targetRef: 'main',
      isDraft: true,
      labels: ['bug', '#docs'],
      milestone: { number: 7 },
      assignees: [{ login: 'octo-user' }],
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${REPO_PATH}/pulls`);
    assertFormToken(calls[0]);
    assert.equal(calls[0]?.form?.['title'], 'New PR');
    assert.equal(calls[0]?.form?.['body'], 'Body text');
    assert.equal(calls[0]?.form?.['head'], 'feature');
    assert.equal(calls[0]?.form?.['base'], 'main');
    assert.equal(calls[0]?.form?.['draft'], 'true');
    assert.equal(calls[0]?.form?.['labels'], 'bug,docs');
    assert.equal(calls[0]?.form?.['milestone_number'], '7');
    assert.equal(calls[0]?.form?.['assignees'], undefined);
    assert.equal(pr.title, 'New PR');
    assert.equal(pr.isDraft, true);
    assert.equal(pr.number, 41);
  });

  it('re-fetches the repository default branch when targetRef is omitted', async () => {
    const { provider, calls } = giteeHarness([
      response(REPO_PATH, repoDto({ default_branch: 'trunk' })),
      response(`${REPO_PATH}/pulls`, prDto({ number: 41 }), { method: 'POST', status: 201 }),
    ]);
    await provider.pullRequests.create(REPOSITORY, {
      title: 'PR',
      sourceRef: 'feature',
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, REPO_PATH);
    assertQueryToken(calls[0]);
    assert.equal(calls[1]?.method, 'POST');
    assert.equal(calls[1]?.form?.['base'], 'trunk');
  });

  it('posts reviewers after create and re-fetches the canonical PR', async () => {
    const { provider, calls } = giteeHarness([
      response(`${REPO_PATH}/pulls`, prDto({ number: 41 }), { method: 'POST', status: 201 }),
      response(`${PR_PATH}/assignees`, {}, { method: 'POST', status: 201 }),
      response(PR_PATH, prDto({ number: 41, assignees: [{ id: 44, login: 'r1' }] })),
    ]);
    const pr = await provider.pullRequests.create(REPOSITORY, {
      title: 'PR',
      sourceRef: 'feature',
      targetRef: 'main',
      reviewers: [{ login: 'r1' }, { login: 'r2' }],
    });

    assert.equal(calls.length, 3);
    assert.equal(calls[0]?.form?.['assignees'], 'r1,r2');
    assert.equal(calls[1]?.method, 'POST');
    assert.equal(calls[1]?.path, `${PR_PATH}/assignees`);
    assertFormToken(calls[1]);
    assert.equal(calls[1]?.form?.['assignees'], 'r1,r2');
    assert.equal(calls[2]?.method, 'GET');
    assert.equal(calls[2]?.path, PR_PATH);
    assert.equal(pr.reviewers[0]?.login, 'r1');
  });

  it('rejects reviewer selectors without a username before any request', async () => {
    const { provider, calls } = giteeHarness([]);
    await assert.rejects(
      () =>
        provider.pullRequests.create(REPOSITORY, {
          title: 'PR',
          sourceRef: 'feature',
          targetRef: 'main',
          reviewers: [{ id: '44' }],
        }),
      (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.match(error.message, /Gitee form writes need a username/);
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('resolves a milestone title before creating a PR', async () => {
    const { provider, calls } = giteeHarness([
      response(MILESTONES_PATH, [{ id: 6001, number: 7, title: 'v1', state: 'open' }]),
      response(`${REPO_PATH}/pulls`, prDto({ number: 41 }), { method: 'POST', status: 201 }),
    ]);
    await provider.pullRequests.create(REPOSITORY, {
      title: 'PR',
      sourceRef: 'feature',
      targetRef: 'main',
      milestone: { title: 'v1' },
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, MILESTONES_PATH);
    assert.deepEqual(calls[0]?.query, {
      ...MILESTONE_QUERY,
      access_token: calls[0]?.query?.['access_token'],
    });
    assert.equal(calls[1]?.form?.['milestone_number'], '7');
  });

  it('rejects an unknown milestone title without creating the PR', async () => {
    const { provider, calls } = giteeHarness([
      response(MILESTONES_PATH, [{ id: 6001, number: 7, title: 'v1' }]),
    ]);
    await assert.rejects(
      () =>
        provider.pullRequests.create(REPOSITORY, {
          title: 'PR',
          sourceRef: 'feature',
          targetRef: 'main',
          milestone: { title: 'missing' },
        }),
      (error: unknown) => error instanceof NotFoundError,
    );
    assert.equal(calls.length, 1);
  });

  it('rejects malformed milestone selectors preflight', async () => {
    const { provider, calls } = giteeHarness([]);
    await assert.rejects(
      () =>
        provider.pullRequests.create(REPOSITORY, {
          title: 'PR',
          sourceRef: 'feature',
          targetRef: 'main',
          milestone: {},
        }),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(calls.length, 0);
  });

  it('updates a PR via PATCH form and re-fetches the canonical PR', async () => {
    const { provider, calls } = giteeHarness([
      response(PR_PATH, {}, { method: 'PATCH' }),
      response(PR_PATH, prDto({ number: 41, title: 'Renamed', state: 'closed' })),
    ]);
    const pr = await provider.pullRequests.update(REPOSITORY, 41, {
      title: 'Renamed',
      body: 'New body',
      isDraft: true,
      labels: ['bug'],
      milestone: { id: '6001' },
      state: 'closed',
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'PATCH');
    assert.equal(calls[0]?.path, PR_PATH);
    assertFormToken(calls[0]);
    assert.equal(calls[0]?.form?.['title'], 'Renamed');
    assert.equal(calls[0]?.form?.['body'], 'New body');
    assert.equal(calls[0]?.form?.['draft'], 'true');
    assert.equal(calls[0]?.form?.['labels'], 'bug');
    assert.equal(calls[0]?.form?.['milestone_number'], '6001');
    assert.equal(calls[0]?.form?.['state'], 'closed');
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(pr.title, 'Renamed');
    assert.equal(pr.state, 'closed');
  });

  it('rejects targetRef, assignees and milestone clearing on update with zero requests', async () => {
    const { provider, calls } = giteeHarness([]);
    await assert.rejects(
      () => provider.pullRequests.update(REPOSITORY, 41, { targetRef: 'release' }),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'pullRequests.setTargetBranch');
        assert.equal(error.reason, 'unsupported');
        assert.equal(error.field, 'PullRequest.targetBranch');
        return true;
      },
    );
    await assert.rejects(
      () => provider.pullRequests.update(REPOSITORY, 41, { assignees: [{ login: 'octo-user' }] }),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'assignees.set');
        assert.equal(error.reason, 'field');
        assert.equal(error.field, 'PullRequest.assignees');
        return true;
      },
    );
    await assert.rejects(
      () => provider.pullRequests.update(REPOSITORY, 41, { milestone: null }),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(calls.length, 0);
  });

  it('merges the recorded pull request and re-fetches the merged PR', async () => {
    const { provider, calls } = giteeScenario('pull-request.merge.ok', {
      allowDestructive: true,
    });
    const pr = await provider.pullRequests.merge(REPOSITORY, 41);

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'PUT');
    assert.equal(calls[0]?.path, `${PR_PATH}/merge`);
    assertFormToken(calls[0]);
    assert.equal(calls[0]?.form?.['merge_method'], 'merge');
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[1]?.path, PR_PATH);
    assert.equal(pr.state, 'merged');
  });

  it('requires the destructive gate for merge and sends method, prune and commit message', async () => {
    const blocked = giteeHarness([]);
    await assert.rejects(
      () => blocked.provider.pullRequests.merge(REPOSITORY, 41),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'pullRequests.merge');
        assert.equal(error.reason, 'disabled');
        return true;
      },
    );
    assert.equal(blocked.calls.length, 0);

    const { provider, calls } = giteeHarness(
      [
        response(`${PR_PATH}/merge`, {}, { method: 'PUT' }),
        response(PR_PATH, prDto({ state: 'merged' })),
      ],
      { allowDestructive: true },
    );
    await provider.pullRequests.merge(REPOSITORY, 41, {
      method: 'squash',
      deleteSourceBranch: true,
      commitMessage: 'Merge title\n\nDetailed body',
    });
    assert.equal(calls[0]?.form?.['merge_method'], 'squash');
    assert.equal(calls[0]?.form?.['prune_source_branch'], 'true');
    assert.equal(calls[0]?.form?.['title'], 'Merge title');
    assert.equal(calls[0]?.form?.['description'], '\nDetailed body');

    const rebase = giteeHarness(
      [
        response(`${PR_PATH}/merge`, {}, { method: 'PUT' }),
        response(PR_PATH, prDto({ state: 'merged' })),
      ],
      { allowDestructive: true },
    );
    await rebase.provider.pullRequests.merge(REPOSITORY, 41, { method: 'rebase' });
    assert.equal(rebase.calls[0]?.form?.['merge_method'], 'rebase');
  });

  it('closes and reopens a PR with PATCH state transitions and re-fetch', async () => {
    const { provider, calls } = giteeHarness([
      response(PR_PATH, {}, { method: 'PATCH' }),
      response(PR_PATH, prDto({ state: 'closed' })),
      response(PR_PATH, {}, { method: 'PATCH' }),
      response(PR_PATH, prDto({ state: 'open' })),
    ]);
    const closed = await provider.pullRequests.close(REPOSITORY, 41);
    const reopened = await provider.pullRequests.reopen(REPOSITORY, 41);

    assert.equal(calls.length, 4);
    assert.equal(calls[0]?.form?.['state'], 'closed');
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[2]?.form?.['state'], 'open');
    assert.equal(closed.state, 'closed');
    assert.equal(reopened.state, 'open');
  });

  it('requests reviewers through the host assignees endpoint and re-fetches', async () => {
    const { provider, calls } = giteeHarness([
      response(`${PR_PATH}/assignees`, {}, { method: 'POST', status: 201 }),
      response(PR_PATH, prDto({ assignees: [{ id: 44, login: 'octo-reviewer' }] })),
    ]);
    const pr = await provider.pullRequests.requestReviewers(REPOSITORY, 41, [
      { login: 'octo-reviewer' },
    ]);

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${PR_PATH}/assignees`);
    assertFormToken(calls[0]);
    assert.equal(calls[0]?.form?.['assignees'], 'octo-reviewer');
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(pr.reviewers[0]?.login, 'octo-reviewer');
  });

  it('short-circuits reviewer requests with no selectors and validates selector logins preflight', async () => {
    const { provider, calls } = giteeHarness([response(PR_PATH, prDto())]);
    await provider.pullRequests.requestReviewers(REPOSITORY, 41, []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');

    const invalid = giteeHarness([]);
    await assert.rejects(
      () => invalid.provider.pullRequests.requestReviewers(REPOSITORY, 41, [{ id: '44' }]),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(invalid.calls.length, 0);
  });

  it('sets PR labels with a JSON array and clears them with DELETE', async () => {
    const { provider, calls } = giteeHarness([
      response(`${PR_PATH}/labels`, {}, { method: 'PUT' }),
      response(
        PR_PATH,
        prDto({
          labels: [
            { id: 7001, name: 'bug' },
            { id: 7002, name: 'docs' },
          ],
        }),
      ),
      response(`${PR_PATH}/labels`, {}, { method: 'DELETE' }),
      response(PR_PATH, prDto({ labels: [] })),
    ]);
    const labeled = await provider.pullRequests.setLabels(REPOSITORY, 41, ['bug', '#docs']);
    const cleared = await provider.pullRequests.setLabels(REPOSITORY, 41, []);

    assert.equal(calls.length, 4);
    assert.equal(calls[0]?.method, 'PUT');
    assert.equal(calls[0]?.path, `${PR_PATH}/labels`);
    assertJsonToken(calls[0]);
    assert.deepEqual(JSON.parse(String(calls[0]?.body)), ['bug', 'docs']);
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[2]?.method, 'DELETE');
    assert.equal(calls[2]?.path, `${PR_PATH}/labels`);
    assertQueryToken(calls[2]);
    assert.equal(calls[3]?.method, 'GET');
    assert.equal(labeled.labels.length, 2);
    assert.deepEqual(cleared.labels, []);
  });

  it('rejects canonical assignee writes preflight', async () => {
    const { provider, calls } = giteeHarness([]);
    await assert.rejects(
      () => provider.pullRequests.setAssignees(REPOSITORY, 41, [{ login: 'octo-user' }]),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'assignees.set');
        assert.equal(error.reason, 'field');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('sets a PR milestone by number/id and resolves titles', async () => {
    const { provider, calls } = giteeHarness([
      response(PR_PATH, {}, { method: 'PATCH' }),
      response(PR_PATH, prDto({ milestone: { id: 6001, number: 7, title: 'v1' } })),
      response(MILESTONES_PATH, [{ id: 6001, number: 7, title: 'v1' }]),
      response(PR_PATH, {}, { method: 'PATCH' }),
      response(PR_PATH, prDto({ milestone: { id: 6001, number: 7, title: 'v1' } })),
    ]);
    const first = await provider.pullRequests.setMilestone(REPOSITORY, 41, { id: '6001' });
    const second = await provider.pullRequests.setMilestone(REPOSITORY, 41, { title: 'v1' });

    assert.equal(calls.length, 5);
    assert.equal(calls[0]?.method, 'PATCH');
    assert.equal(calls[0]?.path, PR_PATH);
    assertFormToken(calls[0]);
    assert.equal(calls[0]?.form?.['milestone_number'], '6001');
    assert.equal(calls[2]?.path, MILESTONES_PATH);
    assert.deepEqual(calls[2]?.query, {
      ...MILESTONE_QUERY,
      access_token: calls[2]?.query?.['access_token'],
    });
    assert.equal(calls[3]?.form?.['milestone_number'], '7');
    assert.equal(first.milestone?.id, '7');
    assert.equal(second.milestone?.id, '7');
  });

  it('rejects milestone clearing, unknown milestone titles and invalid PR numbers preflight', async () => {
    const cleared = giteeHarness([]);
    await assert.rejects(
      () => cleared.provider.pullRequests.setMilestone(REPOSITORY, 41, null),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => cleared.provider.pullRequests.update(REPOSITORY, 41, { milestone: null }),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => cleared.provider.pullRequests.get(REPOSITORY, 0),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => cleared.provider.pullRequests.get(REPOSITORY, -3),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => cleared.provider.pullRequests.get(REPOSITORY, 1.5),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(cleared.calls.length, 0);

    const missing = giteeHarness([response(MILESTONES_PATH, [])]);
    await assert.rejects(
      () => missing.provider.pullRequests.setMilestone(REPOSITORY, 41, { title: 'missing' }),
      (error: unknown) => error instanceof NotFoundError,
    );
    assert.equal(missing.calls.length, 1);
  });

  it('uses only profile auth headers and places the token correctly for reads and form writes', async () => {
    const { provider, calls } = giteeHarness([
      response(PR_PATH, prDto()),
      response(PR_PATH, {}, { method: 'PATCH' }),
      response(PR_PATH, prDto({ title: 'Changed' })),
    ]);
    const pr: PullRequest = await provider.pullRequests.get(REPOSITORY, 41);
    await provider.pullRequests.update(REPOSITORY, 41, { title: 'Changed' });
    assertGiteeHeaders(calls[0]);
    assertGiteeHeaders(calls[1]);
    assertGiteeHeaders(calls[2]);
    assert.equal(pr.title, 'Fixture pull request');
    assert.equal(calls[0]?.headers?.['authorization'], undefined);
  });
});
