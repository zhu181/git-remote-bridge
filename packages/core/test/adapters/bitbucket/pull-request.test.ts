/**
 * Bitbucket Cloud pull-request adapter tests — spec chapter 06 §6.2 (pullRequests.*).
 *
 * Covers endpoint shapes, field queries, state mapping, opaque-next pagination, the async
 * merge poll, decline-close, and the zero-request preflight rejections.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  PULL_REQUEST_NUMBER,
  REPO,
  REPO_PATH,
  USER_UUID,
  assertBearerHeader,
  bitbucketHarness,
  bitbucketHarnessWithProviderOptions,
  condensedRepoDto,
  page,
  prDto,
  repoDto,
  userDto,
} from './helpers.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { bodyOf } from '../../support/harness.js';

const PR_PATH = `${REPO_PATH}/pullrequests/${PULL_REQUEST_NUMBER}`;

describe('the Bitbucket pull-request adapter', () => {
  it('gets a pull request with the closed_on and reviewers fields query', async () => {
    const { provider, calls } = bitbucketHarness([
      { path: PR_PATH, query: { fields: '+closed_on,+reviewers' }, body: prDto() },
    ]);

    const pr = await provider.pullRequests.get(REPO, PULL_REQUEST_NUMBER);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, PR_PATH);
    assert.deepEqual(calls[0]?.query, { fields: '+closed_on,+reviewers' });
    assertBearerHeader(calls[0]);

    assert.equal(pr.number, PULL_REQUEST_NUMBER);
    assert.equal(pr.uid, `${REPO}#${PULL_REQUEST_NUMBER}`);
    assert.equal(pr.state, 'open');
    assert.equal(pr.title, 'Fixture pull request');
    assert.equal(pr.body, 'Fixture PR body');
    assert.equal(pr.sourceRef, 'feature');
    assert.equal(pr.targetRef, 'main');
    assert.equal(pr.sourceSha, 'a'.repeat(40));
    assert.equal(pr.targetSha, 'b'.repeat(40));
    assert.equal(pr.sourceRepo?.fullName, REPO);
    assert.equal(pr.author.login, 'octo-org');
    assert.equal(pr.author.id, USER_UUID);
    assert.equal(pr.mergedAt, null);
    assert.equal(pr.commentsCount, 2);
    assert.equal(pr.url, `https://bitbucket.example.invalid/${REPO}/pull-requests/41`);
  });

  it('maps MERGED pull requests with closed_on, closed_by, and merge commit', async () => {
    const { provider } = bitbucketHarness([
      {
        path: PR_PATH,
        body: prDto({
          state: 'MERGED',
          closed_on: '2026-11-19T10:00:00+00:00',
          closed_by: userDto(),
          merge_commit: { hash: 'c'.repeat(40), type: 'commit' },
        }),
      },
    ]);

    const pr = await provider.pullRequests.get(REPO, PULL_REQUEST_NUMBER);

    assert.equal(pr.state, 'merged');
    assert.equal(pr.closedAt, '2026-11-19T10:00:00.000Z');
    assert.equal(pr.mergedAt, '2026-11-19T10:00:00.000Z');
    assert.equal(pr.mergedBy?.login, 'octo-org');
    assert.equal(pr.mergeCommitSha, 'c'.repeat(40));
  });

  it('maps DECLINED and SUPERSEDED pull requests to closed', async () => {
    for (const state of ['DECLINED', 'SUPERSEDED']) {
      const { provider } = bitbucketHarness([
        { path: PR_PATH, body: prDto({ state, closed_on: '2026-11-19T10:00:00+00:00' }) },
      ]);
      const pr = await provider.pullRequests.get(REPO, PULL_REQUEST_NUMBER);
      assert.equal(pr.state, 'closed', state);
      assert.equal(pr.closedAt, '2026-11-19T10:00:00.000Z');
      assert.equal(pr.mergedAt, null);
      assert.equal(pr.mergeCommitSha, null);
    }
  });

  it('lists open pull requests with a single state-filtered request', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        path: `${REPO_PATH}/pullrequests`,
        query: { pagelen: '30', page: '1', state: 'OPEN', fields: '+values.closed_on' },
        body: page([prDto()]),
      },
    ]);

    const result = await provider.pullRequests.list(REPO, { state: 'open', limit: 30 });

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.query, {
      pagelen: '30',
      page: '1',
      state: 'OPEN',
      fields: '+values.closed_on',
    });
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.number, PULL_REQUEST_NUMBER);
  });

  it('requests one page per state when listing closed pull requests', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        path: `${REPO_PATH}/pullrequests`,
        query: { pagelen: '30', page: '1', state: 'MERGED', fields: '+values.closed_on' },
        body: page([prDto({ id: 50, state: 'MERGED', closed_on: '2026-11-19T10:00:00+00:00' })]),
      },
      {
        path: `${REPO_PATH}/pullrequests`,
        query: { pagelen: '30', page: '1', state: 'DECLINED', fields: '+values.closed_on' },
        body: page([prDto({ id: 51, state: 'DECLINED', closed_on: '2026-11-19T11:00:00+00:00' })]),
      },
      {
        path: `${REPO_PATH}/pullrequests`,
        query: { pagelen: '30', page: '1', state: 'SUPERSEDED', fields: '+values.closed_on' },
        body: page([
          prDto({ id: 52, state: 'SUPERSEDED', closed_on: '2026-11-19T12:00:00+00:00' }),
        ]),
      },
    ]);

    const result = await provider.pullRequests.list(REPO, { state: 'closed' });

    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.map((call) => (call.query as Record<string, string>)['state']),
      ['MERGED', 'DECLINED', 'SUPERSEDED'],
    );
    assert.equal(result.items.length, 3);
    assert.deepEqual(
      result.items.map((item) => item.state),
      ['merged', 'closed', 'closed'],
    );
  });

  it('applies head, base, author, and draft filters client-side', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        path: `${REPO_PATH}/pullrequests`,
        body: page([
          prDto(),
          prDto({
            id: 42,
            source: {
              branch: { name: 'other' },
              commit: { hash: 'd'.repeat(40) },
              repository: condensedRepoDto(),
            },
          }),
        ]),
      },
    ]);

    const result = await provider.pullRequests.list(REPO, {
      state: 'open',
      head: 'feature',
      base: 'main',
      author: 'octo-org',
      draft: false,
    });

    assert.equal(calls.length, 1);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.number, PULL_REQUEST_NUMBER);
  });

  it('advances through the opaque next cursor with a single follow-up call', async () => {
    const next = `https://api.bitbucket.example.invalid/2.0${REPO_PATH}/pullrequests?pagelen=30&state=OPEN&page=2`;
    const first = bitbucketHarness([
      {
        path: `${REPO_PATH}/pullrequests`,
        query: { pagelen: '30', page: '1', state: 'OPEN', fields: '+values.closed_on' },
        body: page([prDto()], next),
      },
    ]);

    const page1 = await first.provider.pullRequests.list(REPO, { state: 'open' });
    assert.ok(page1.cursor);
    assert.match(page1.cursor ?? '', /^grb_/);

    const second = bitbucketHarness([
      {
        path: `${REPO_PATH}/pullrequests`,
        body: page([prDto({ id: 43, title: 'Second page' })]),
      },
    ]);
    const page2 = await second.provider.pullRequests.list(REPO, {
      state: 'open',
      cursor: page1.cursor,
    });

    assert.equal(second.calls.length, 1);
    assert.equal(second.calls[0]?.path, `${REPO_PATH}/pullrequests`);
    assert.equal(page2.items.length, 1);
    assert.equal(page2.items[0]?.number, 43);
    assert.equal(page2.cursor, undefined);
  });

  it('creates a pull request with source, destination, and reviewer usernames', async () => {
    const { provider, calls } = bitbucketHarness([
      { method: 'POST', path: `${REPO_PATH}/pullrequests`, body: prDto() },
    ]);

    const pr = await provider.pullRequests.create(REPO, {
      title: 'Fixture pull request',
      body: 'Fixture PR body',
      sourceRef: 'feature',
      targetRef: 'main',
      reviewers: [{ login: 'octo-reviewer' }, { id: '557058:b222' }],
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${REPO_PATH}/pullrequests`);
    assert.deepEqual(bodyOf(calls[0]), {
      title: 'Fixture pull request',
      description: 'Fixture PR body',
      source: { branch: { name: 'feature' } },
      destination: { branch: { name: 'main' } },
      reviewers: [{ username: 'octo-reviewer' }, { uuid: '557058:b222' }],
    });
    assert.equal(pr.number, PULL_REQUEST_NUMBER);
  });

  it('defaults the target branch from the repository mainbranch', async () => {
    const { provider, calls } = bitbucketHarness([
      { path: REPO_PATH, body: { ...repoDto(), mainbranch: { name: 'trunk' } } },
      { method: 'POST', path: `${REPO_PATH}/pullrequests`, body: prDto() },
    ]);

    await provider.pullRequests.create(REPO, { title: 'T', sourceRef: 'feature' });

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.path, REPO_PATH);
    const body = bodyOf(calls[1]) as { destination?: { branch?: { name: string } } };
    assert.equal(body.destination?.branch?.name, 'trunk');
  });

  it('rejects assignees, labels, and milestones on create before any request', async () => {
    const { provider, calls } = bitbucketHarness([]);

    await assert.rejects(
      provider.pullRequests.create(REPO, {
        title: 'T',
        sourceRef: 'feature',
        assignees: [{ login: 'octo-user' }],
      }),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    await assert.rejects(
      provider.pullRequests.create(REPO, { title: 'T', sourceRef: 'feature', labels: ['bug'] }),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    await assert.rejects(
      provider.pullRequests.create(REPO, {
        title: 'T',
        sourceRef: 'feature',
        milestone: { title: 'v1' },
      }),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('updates only mutable fields and rejects draft toggling and reopen', async () => {
    const { provider, calls } = bitbucketHarness([
      { method: 'PUT', path: PR_PATH, body: prDto({ title: 'Renamed' }) },
    ]);

    const pr = await provider.pullRequests.update(REPO, PULL_REQUEST_NUMBER, {
      title: 'Renamed',
      body: 'New body',
      targetRef: 'release',
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'PUT');
    assert.deepEqual(bodyOf(calls[0]), {
      title: 'Renamed',
      description: 'New body',
      destination: { branch: { name: 'release' } },
    });
    assert.equal(pr.title, 'Renamed');

    const preflight = bitbucketHarness([]);
    await assert.rejects(
      preflight.provider.pullRequests.update(REPO, PULL_REQUEST_NUMBER, { isDraft: true }),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    await assert.rejects(
      preflight.provider.pullRequests.update(REPO, PULL_REQUEST_NUMBER, { state: 'open' }),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    assert.equal(preflight.calls.length, 0);
  });

  it('merges synchronously and reads back the merged pull request', async () => {
    const { provider, calls } = bitbucketHarness(
      [
        { method: 'POST', path: `${PR_PATH}/merge`, body: {} },
        {
          path: PR_PATH,
          body: prDto({
            state: 'MERGED',
            closed_on: '2026-11-19T10:00:00+00:00',
            merge_commit: { hash: 'c'.repeat(40), type: 'commit' },
          }),
        },
      ],
      { allowDestructive: true },
    );

    const pr = await provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, {
      commitMessage: 'Fixture merge',
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${PR_PATH}/merge`);
    assert.deepEqual(calls[0]?.query, { async: 'false' });
    assert.deepEqual(bodyOf(calls[0]), {
      type: 'pullrequest_merge_parameters',
      merge_strategy: 'merge_commit',
      message: 'Fixture merge',
    });
    assert.equal(pr.state, 'merged');
    assert.equal(pr.mergeCommitSha, 'c'.repeat(40));
  });

  it('maps squash and rebase methods to bitbucket merge strategies', async () => {
    const squash = bitbucketHarness(
      [
        { method: 'POST', path: `${PR_PATH}/merge`, body: {} },
        { path: PR_PATH, body: prDto({ state: 'MERGED', closed_on: '2026-11-19T10:00:00+00:00' }) },
      ],
      { allowDestructive: true },
    );
    await squash.provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, { method: 'squash' });
    assert.deepEqual(bodyOf(squash.calls[0]), {
      type: 'pullrequest_merge_parameters',
      merge_strategy: 'squash',
    });

    const rebase = bitbucketHarness(
      [
        { method: 'POST', path: `${PR_PATH}/merge`, body: {} },
        { path: PR_PATH, body: prDto({ state: 'MERGED', closed_on: '2026-11-19T10:00:00+00:00' }) },
      ],
      { allowDestructive: true },
    );
    await rebase.provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, { method: 'rebase' });
    assert.deepEqual(bodyOf(rebase.calls[0]), {
      type: 'pullrequest_merge_parameters',
      merge_strategy: 'rebase_merge',
    });
  });

  it('polls a 202 task link to completion', async () => {
    const { provider, calls } = bitbucketHarness(
      [
        {
          method: 'POST',
          path: `${PR_PATH}/merge`,
          status: 202,
          headers: {
            'content-type': 'application/json',
            location: `https://api.bitbucket.example.invalid/2.0/repositories/octo-org/demo-project/pullrequests/queue/tasks/task-1`,
            'retry-after': '0',
          },
          body: {},
        },
        { path: '/repositories/octo-org/demo-project/pullrequests/queue/tasks/task-1', body: {} },
        {
          path: PR_PATH,
          body: prDto({
            state: 'MERGED',
            closed_on: '2026-11-19T10:00:00+00:00',
            merge_commit: { hash: 'c'.repeat(40), type: 'commit' },
          }),
        },
      ],
      { allowDestructive: true },
    );

    const pr = await provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, {});

    assert.equal(calls.length, 3, 'merge, task poll, and the merged read-back');
    assert.equal(pr.state, 'merged');
  });

  it('rejects a merge task Location outside the configured API', async () => {
    const { provider, calls } = bitbucketHarness(
      [
        {
          method: 'POST',
          path: `${PR_PATH}/merge`,
          status: 202,
          headers: {
            'content-type': 'application/json',
            location: 'https://evil.example.internal/1.0/tasks/task-1',
          },
          body: {},
        },
      ],
      { allowDestructive: true },
    );

    await assert.rejects(
      provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, {}),
      (error: { code: string; message: string }) => {
        assert.equal(error.code, 'upstream_error');
        assert.match(error.message, /Location/);
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('fails when a 202 merge response carries no Location header', async () => {
    const { provider, calls } = bitbucketHarness(
      [{ method: 'POST', path: `${PR_PATH}/merge`, status: 202, body: {} }],
      { allowDestructive: true },
    );

    await assert.rejects(
      provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, {}),
      (error: { code: string }) => {
        assert.equal(error.code, 'upstream_error');
        return true;
      },
    );
    assert.equal(calls.length, 1);
  });

  it('times out when the merge task never finishes', async () => {
    const { provider, calls } = bitbucketHarnessWithProviderOptions(
      [
        {
          method: 'POST',
          path: `${PR_PATH}/merge`,
          status: 202,
          headers: {
            'content-type': 'application/json',
            location: `https://api.bitbucket.example.invalid/2.0${REPO_PATH}/pullrequests/queue/tasks/task-1`,
            'retry-after': '0',
          },
          body: {},
        },
        { path: `${REPO_PATH}/pullrequests/queue/tasks/task-1`, status: 202, body: {} },
      ],
      { allowDestructive: true, mergeWaitMs: 0 },
    );

    await assert.rejects(
      provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, {}),
      (error: { code: string }) => {
        assert.equal(error.code, 'timeout');
        return true;
      },
    );
    assert.equal(calls.length, 2);
  });

  it('surfaces 555 merge responses as host-unavailable without retrying', async () => {
    const { provider, calls } = bitbucketHarness(
      [
        {
          method: 'POST',
          path: `${PR_PATH}/merge`,
          status: 555,
          body: { type: 'error', error: { message: 'Merge timed out; retry later' } },
        },
      ],
      { allowDestructive: true },
    );

    await assert.rejects(
      provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, {}),
      (error: { code: string }) => {
        assert.equal(error.code, 'host_unavailable');
        return true;
      },
    );
    assert.equal(calls.length, 1, '555 must not be auto-retried');
  });

  it('surfaces 409 merge conflicts as conflicts', async () => {
    const { provider } = bitbucketHarness(
      [
        {
          method: 'POST',
          path: `${PR_PATH}/merge`,
          status: 409,
          body: { type: 'error', error: { message: 'The source branch has changed' } },
        },
      ],
      { allowDestructive: true },
    );

    await assert.rejects(
      provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, {}),
      (error: { code: string }) => {
        assert.equal(error.code, 'conflict');
        return true;
      },
    );
  });

  it('requires the destructive gate before merging', async () => {
    const { provider, calls } = bitbucketHarness([
      { method: 'POST', path: `${PR_PATH}/merge`, body: {} },
    ]);

    await assert.rejects(
      provider.pullRequests.merge(REPO, PULL_REQUEST_NUMBER, {}),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('closes a pull request by declining it', async () => {
    const { provider, calls } = bitbucketHarness([
      {
        method: 'POST',
        path: `${PR_PATH}/decline`,
        body: prDto({ state: 'DECLINED', closed_on: '2026-11-19T10:00:00+00:00' }),
      },
    ]);

    const pr = await provider.pullRequests.close(REPO, PULL_REQUEST_NUMBER);

    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[0]?.path, `${PR_PATH}/decline`);
    assert.deepEqual(bodyOf(calls[0]), { type: 'pullrequest' });
    assert.equal(pr.state, 'closed');
    assert.equal(pr.closedAt, '2026-11-19T10:00:00.000Z');
  });

  it('fails reopen, requestReviewers, and set* mutations before any request', async () => {
    const { provider, calls } = bitbucketHarness([]);

    await assert.rejects(
      provider.pullRequests.reopen(REPO, PULL_REQUEST_NUMBER),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    await assert.rejects(
      provider.pullRequests.requestReviewers(REPO, PULL_REQUEST_NUMBER, [{ login: 'octo-user' }]),
      (error: { code: string }) => {
        assert.equal(error.code, 'unsupported_capability');
        return true;
      },
    );
    await assert.rejects(provider.pullRequests.setLabels(REPO, PULL_REQUEST_NUMBER, []));
    await assert.rejects(provider.pullRequests.setAssignees(REPO, PULL_REQUEST_NUMBER, []));
    await assert.rejects(provider.pullRequests.setMilestone(REPO, PULL_REQUEST_NUMBER, null));
    assert.equal(calls.length, 0);
  });

  it('retains the raw envelope when includeRaw is set', async () => {
    const { provider } = bitbucketHarness([{ path: PR_PATH, body: prDto() }], {
      includeRaw: true,
    });

    const pr = await provider.pullRequests.get(REPO, PULL_REQUEST_NUMBER);

    assert.ok(pr.raw, 'expected a raw envelope');
    assert.equal(pr.raw?.host, 'bitbucket');
    assert.equal(pr.raw?.source, 'bitbucket.rest');
    assert.equal((pr.raw?.payload as Record<string, unknown>)['id'], PULL_REQUEST_NUMBER);
    assert.ok(pr.raw?.fetchedAt.length > 0);
  });
});
