import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, ConflictError, UpstreamError } from '../../../src/index.js';
import { bodyOf } from '../../support/harness.js';
import { response } from '../../support/mapping.js';
import {
  REPO,
  REPO_PATH,
  assertCnbCall,
  assertCnbHeaders,
  cnbHarness,
  cnbScenario,
  labelDto,
  prBatchDto,
  prDto,
  userDto,
} from './helpers.js';

const PULLS = `${REPO_PATH}/-/pulls`;

describe('CNB adapter pull requests', () => {
  it('gets a pull request from detail + batch + author lookup (fixture)', async () => {
    const harness = cnbScenario('pull-request.get.ok');
    const pull = await harness.provider.pullRequests.get(REPO, 41);

    assert.equal(harness.calls.length, 3);
    assertCnbHeaders(harness.calls[0]);
    assertCnbCall(harness.calls[0], 'GET', `${PULLS}/41`);
    assertCnbCall(harness.calls[1], 'GET', `${REPO_PATH}/-/pull-in-batch`, { n: '41' });
    assertCnbCall(harness.calls[2], 'GET', '/users/octo-user');

    assert.equal(pull.id, '41');
    assert.equal(pull.number, 41);
    assert.equal(pull.state, 'open');
    assert.equal(pull.isDraft, false);
    assert.equal(pull.title, 'Add retry policy');
    assert.equal(pull.body, 'Fixture pull request 41.');
    assert.equal(pull.sourceRef, 'feature/fixture-41');
    assert.equal(pull.targetRef, 'main');
    assert.equal(pull.mergeCommitSha, null);
    assert.equal(pull.author.login, 'octo-user');
    assert.equal(pull.author.url, 'https://cnb.example.invalid/octo-user');
    assert.equal(pull.commentsCount, 2);
    assert.equal(pull.labels[0]!.name, 'fixture');
  });

  it('lists pull requests with pagination and without actor lookups (fixture)', async () => {
    const harness = cnbScenario('pull-request.list.page1');
    const page = await harness.provider.pullRequests.list(REPO, {
      state: 'open',
      limit: 2,
    });

    assert.equal(harness.calls.length, 1);
    assertCnbCall(harness.calls[0], 'GET', PULLS, {
      page: 1,
      page_size: 2,
      state: 'open',
    });
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0]!.number, 41);
    assert.equal(page.items[1]!.number, 43);
    assert.equal(page.items[0]!.author.login, 'octo-user');
    assert.equal(page.items[0]!.author.url, null);
    assert.ok(page.cursor);
  });

  it('maps list filters and ordering into CNB query parameters', async () => {
    const harness = cnbHarness([response(PULLS, [])]);
    await harness.provider.pullRequests.list(REPO, {
      state: 'merged',
      head: 'refs/heads/octo-org:feature/x',
      base: 'refs/heads/main',
      labels: ['triage', 'bug'],
      author: 'octo-user',
      order: { field: 'updated', direction: 'asc' },
      limit: 30,
    });

    assertCnbCall(harness.calls[0], 'GET', PULLS, {
      page: 1,
      page_size: 30,
      state: 'closed',
      labels: 'triage,bug',
      base_ref: 'refs/heads/main',
      authors: 'octo-user',
      order_by: 'updated_at',
    });
  });

  it('creates a pull request from inline exchanges with the documented body', async () => {
    const harness = cnbHarness([
      response(`${REPO_PATH}`, { default_branch: 'trunk' }),
      response(PULLS, { number: '41' }, { method: 'POST', status: 201 }),
      response(`${PULLS}/41/labels`, undefined, { method: 'PUT', status: 204, rawBody: '' }),
      response(`${PULLS}/41/labels`, [
        labelDto({ name: 'triage', color: '1d76db' }),
        labelDto({ name: 'cnb', color: 'abc' }),
      ]),
      response(`${PULLS}/41/assignees`, undefined, {
        method: 'POST',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41/reviewers`, undefined, {
        method: 'POST',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41`, prDto({ author: undefined, labels: [] })),
      response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto()]),
      response('/users/octo-user', userDto({ web_url: 'https://cnb.example.invalid/octo-user' })),
    ]);

    const created = await harness.provider.pullRequests.create(REPO, {
      title: 'New PR',
      body: 'PR body',
      sourceRef: 'refs/heads/feature/new',
      labels: ['triage', 'cnb'],
      assignees: [{ login: 'octo-user' }],
      reviewers: [{ login: 'reviewer-one' }, { login: 'reviewer-two' }],
    });

    assertCnbCall(harness.calls[0], 'GET', REPO_PATH);
    assertCnbCall(harness.calls[1], 'POST', PULLS);
    assert.deepEqual(bodyOf(harness.calls[1]), {
      base: 'trunk',
      head: 'feature/new',
      title: 'New PR',
      head_repo: REPO,
      body: 'PR body',
    });
    assertCnbCall(harness.calls[2], 'PUT', `${PULLS}/41/labels`);
    assert.deepEqual(bodyOf(harness.calls[2]), { labels: ['triage', 'cnb'] });
    assertCnbCall(harness.calls[3], 'GET', `${PULLS}/41/labels`);
    assertCnbCall(harness.calls[4], 'POST', `${PULLS}/41/assignees`);
    assert.deepEqual(bodyOf(harness.calls[4]), { assignees: ['octo-user'] });
    assertCnbCall(harness.calls[5], 'POST', `${PULLS}/41/reviewers`);
    assert.deepEqual(bodyOf(harness.calls[5]), {
      reviewers: ['reviewer-one', 'reviewer-two'],
    });
    assertCnbCall(harness.calls[6], 'GET', `${PULLS}/41`);
    assertCnbCall(harness.calls[7], 'GET', `${REPO_PATH}/-/pull-in-batch`, { n: '41' });
    assert.equal(created.labels.map((label) => label.name).join(','), 'triage,cnb');
  });

  it('rejects draft creation before any request', async () => {
    const harness = cnbHarness([]);
    await assert.rejects(
      harness.provider.pullRequests.create(REPO, {
        title: 'Draft',
        sourceRef: 'feature/draft',
        isDraft: true,
      }),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'pullRequests.draft');
        return true;
      },
    );
    assert.equal(harness.calls.length, 0);
  });

  it('updates a pull request and diffs assignees (inline)', async () => {
    const harness = cnbHarness([
      response(`${PULLS}/41`, { number: '41' }, { method: 'PATCH' }),
      response(`${PULLS}/41/assignees`, [{ username: 'old-user' }]),
      response(`${PULLS}/41/assignees`, undefined, {
        method: 'POST',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41/assignees`, undefined, {
        method: 'DELETE',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41`, prDto({ author: undefined, labels: [] })),
      response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto()]),
    ]);

    const updated = await harness.provider.pullRequests.update(REPO, 41, {
      title: 'Updated title',
      body: 'Updated body',
      state: 'closed',
      assignees: [{ login: 'octo-user' }],
    });

    assertCnbCall(harness.calls[0], 'PATCH', `${PULLS}/41`);
    assert.deepEqual(bodyOf(harness.calls[0]), {
      title: 'Updated title',
      body: 'Updated body',
      state: 'closed',
    });
    assertCnbCall(harness.calls[1], 'GET', `${PULLS}/41/assignees`);
    assertCnbCall(harness.calls[2], 'POST', `${PULLS}/41/assignees`);
    assert.deepEqual(bodyOf(harness.calls[2]), { assignees: ['octo-user'] });
    assertCnbCall(harness.calls[3], 'DELETE', `${PULLS}/41/assignees`);
    assert.deepEqual(bodyOf(harness.calls[3]), { assignees: ['old-user'] });
    assertCnbCall(harness.calls[4], 'GET', `${PULLS}/41`);
    assertCnbCall(harness.calls[5], 'GET', `${REPO_PATH}/-/pull-in-batch`, { n: '41' });
    assert.equal(updated.state, 'open');
  });

  it('rejects unsupported update fields before any request', async () => {
    for (const [input, capability] of [
      [{ isDraft: false }, 'pullRequests.draft'],
      [{ targetRef: 'main' }, 'pullRequests.setTargetBranch'],
    ] as const) {
      const harness = cnbHarness([]);
      await assert.rejects(
        harness.provider.pullRequests.update(REPO, 41, input),
        (error: unknown) => {
          assert.ok(error instanceof CapabilityUnsupportedError);
          assert.equal(error.capability, capability);
          return true;
        },
      );
      assert.equal(harness.calls.length, 0);
    }
  });

  it('closes and reopens a pull request, verifying the read-back state', async () => {
    const closeHarness = cnbHarness([
      response(`${PULLS}/41`, {}, { method: 'PATCH' }),
      response(
        `${PULLS}/41`,
        prDto({
          state: 'closed',
          closed_at: '2026-11-12T10:00:00Z',
          author: undefined,
          labels: [],
        }),
      ),
      response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto({ state: 'closed' })]),
    ]);
    const closed = await closeHarness.provider.pullRequests.close(REPO, 41);
    assertCnbCall(closeHarness.calls[0], 'PATCH', `${PULLS}/41`);
    assert.deepEqual(bodyOf(closeHarness.calls[0]), { state: 'closed' });
    assert.equal(closed.state, 'closed');

    const reopenHarness = cnbHarness([
      response(`${PULLS}/41`, {}, { method: 'PATCH' }),
      response(`${PULLS}/41`, prDto({ state: 'open', author: undefined, labels: [] })),
      response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto({ state: 'open' })]),
    ]);
    const reopened = await reopenHarness.provider.pullRequests.reopen(REPO, 41);
    assert.deepEqual(bodyOf(reopenHarness.calls[0]), { state: 'open' });
    assert.equal(reopened.state, 'open');
  });

  it('throws when the state read-back does not match the requested close', async () => {
    const harness = cnbHarness([
      response(`${PULLS}/41`, {}, { method: 'PATCH' }),
      response(`${PULLS}/41`, prDto({ state: 'open', author: undefined, labels: [] })),
      response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto({ state: 'open' })]),
    ]);

    await assert.rejects(harness.provider.pullRequests.close(REPO, 41), (error: unknown) => {
      assert.ok(error instanceof UpstreamError);
      assert.match(error.message, /read back state "open" instead of "closed"/);
      return true;
    });
    assert.equal(harness.calls.length, 3);
  });

  it('merges a pull request and preserves the merge commit (fixture)', async () => {
    const harness = cnbScenario('pull-request.merge.ok', { allowDestructive: true });
    const merged = await harness.provider.pullRequests.merge(REPO, 41, {
      method: 'merge',
      commitMessage: 'Ship it',
    });

    assert.equal(harness.calls.length, 4);
    assertCnbCall(harness.calls[0], 'PUT', `${PULLS}/41/merge`);
    assert.deepEqual(bodyOf(harness.calls[0]), {
      merge_style: 'merge',
      commit_message: 'Ship it',
    });
    assert.equal(merged.state, 'merged');
    assert.equal(merged.mergeCommitSha, 'abababababababababababababababababababab');
    assert.equal(merged.closedAt, '2026-11-12T10:00:00Z');
  });

  it('maps squash and rebase merge styles', async () => {
    for (const [method, mergeStyle] of [
      ['squash', 'squash'],
      ['rebase', 'rebase'],
    ] as const) {
      const harness = cnbHarness(
        [
          response(`${PULLS}/41/merge`, { merged: true, sha: null }, { method: 'PUT' }),
          response(
            `${PULLS}/41`,
            prDto({
              state: 'closed',
              is_merged: true,
              author: undefined,
              labels: [],
            }),
          ),
          response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto({ state: 'closed' })]),
        ],
        { allowDestructive: true },
      );
      const merged = await harness.provider.pullRequests.merge(REPO, 41, { method });
      assert.deepEqual(bodyOf(harness.calls[0]), { merge_style: mergeStyle });
      assert.equal(merged.mergeCommitSha, null);
    }
  });

  it('requires allowDestructive before merging', async () => {
    const harness = cnbHarness([]);
    await assert.rejects(harness.provider.pullRequests.merge(REPO, 41), (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.capability, 'pullRequests.merge');
      return true;
    });
    assert.equal(harness.calls.length, 0);
  });

  it('normalizes a logical merge failure {merged:false} to ConflictError', async () => {
    const failure = { merged: false, errmsg: 'merge conflict', errcode: 'merge_failed' };
    const harness = cnbHarness(
      [
        response(`${PULLS}/41/merge`, failure, {
          method: 'PUT',
          headers: { 'content-type': 'application/json', 'x-request-id': 'merge-request-1' },
        }),
      ],
      { allowDestructive: true },
    );
    await assert.rejects(
      harness.provider.pullRequests.merge(REPO, 41, { method: 'merge' }),
      (error: unknown) => {
        assert.ok(error instanceof ConflictError);
        assert.equal(error.host, 'cnb');
        assert.equal(error.status, 200);
        assert.equal(error.hostCode, 'merge_failed');
        assert.equal(error.message, 'merge conflict');
        assert.equal(error.raw, JSON.stringify(failure));
        assert.equal(error.details?.hostRequestId, 'merge-request-1');
        return true;
      },
    );
    assert.equal(harness.calls.length, 1);
  });

  it('diffs pull-request reviewers and clamps at 16 logins (inline)', async () => {
    const detail = prDto({
      author: undefined,
      labels: [],
      reviewers: [{ user: userDto({ username: 'reviewer-old' }) }],
    });
    const desired = Array.from({ length: 17 }, (_, index) => ({ login: `reviewer-${index}` }));
    const harness = cnbHarness([
      response(`${PULLS}/41`, detail),
      response(`${PULLS}/41/reviewers`, undefined, {
        method: 'POST',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41/reviewers`, undefined, {
        method: 'DELETE',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41`, prDto({ author: undefined, labels: [] })),
      response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto()]),
    ]);

    await harness.provider.pullRequests.requestReviewers(REPO, 41, desired);

    assertCnbCall(harness.calls[0], 'GET', `${PULLS}/41`);
    assertCnbCall(harness.calls[1], 'POST', `${PULLS}/41/reviewers`);
    assert.deepEqual(bodyOf(harness.calls[1]), {
      reviewers: desired.slice(0, 16).map((selector) => selector.login),
    });
    assertCnbCall(harness.calls[2], 'DELETE', `${PULLS}/41/reviewers`);
    assert.deepEqual(bodyOf(harness.calls[2]), { reviewers: ['reviewer-old'] });
    assertCnbCall(harness.calls[3], 'GET', `${PULLS}/41`);
    assertCnbCall(harness.calls[4], 'GET', `${REPO_PATH}/-/pull-in-batch`, { n: '41' });
  });

  it('sets pull-request labels by writing then re-reading them (inline)', async () => {
    const harness = cnbHarness([
      response(`${PULLS}/41/labels`, undefined, {
        method: 'PUT',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41/labels`, [labelDto({ name: 'triage', color: '1d76db' })]),
      response(`${PULLS}/41`, prDto({ author: undefined, labels: [] })),
      response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto()]),
    ]);

    const updated = await harness.provider.pullRequests.setLabels(REPO, 41, ['triage']);
    assertCnbCall(harness.calls[0], 'PUT', `${PULLS}/41/labels`);
    assert.deepEqual(bodyOf(harness.calls[0]), { labels: ['triage'] });
    assertCnbCall(harness.calls[1], 'GET', `${PULLS}/41/labels`);
    assert.deepEqual(
      updated.labels.map((label) => label.name),
      ['triage'],
    );
  });

  it('sets pull-request assignees by diffing current membership (inline)', async () => {
    const harness = cnbHarness([
      response(`${PULLS}/41/assignees`, [{ username: 'old-user' }]),
      response(`${PULLS}/41/assignees`, undefined, {
        method: 'POST',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41/assignees`, undefined, {
        method: 'DELETE',
        status: 204,
        rawBody: '',
      }),
      response(`${PULLS}/41`, prDto({ author: undefined, labels: [] })),
      response(`${REPO_PATH}/-/pull-in-batch`, [prBatchDto()]),
    ]);

    await harness.provider.pullRequests.setAssignees(REPO, 41, [{ login: 'octo-user' }]);
    assertCnbCall(harness.calls[0], 'GET', `${PULLS}/41/assignees`);
    assertCnbCall(harness.calls[1], 'POST', `${PULLS}/41/assignees`);
    assert.deepEqual(bodyOf(harness.calls[1]), { assignees: ['octo-user'] });
    assertCnbCall(harness.calls[2], 'DELETE', `${PULLS}/41/assignees`);
    assert.deepEqual(bodyOf(harness.calls[2]), { assignees: ['old-user'] });
  });

  it('rejects pull-request milestones before any request', async () => {
    const harness = cnbHarness([]);
    await assert.rejects(
      harness.provider.pullRequests.setMilestone(REPO, 41, { id: 'm-1' }),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'milestones.set');
        return true;
      },
    );
    assert.equal(harness.calls.length, 0);
  });
});
