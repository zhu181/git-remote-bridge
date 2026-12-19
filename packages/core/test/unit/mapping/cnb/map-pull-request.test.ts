import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { ConflictError } from '../../../../src/errors/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  cnbNumber,
  cnbRepoRef,
  mapPullRequest,
  stripCnbRef,
  type CnbPullRequestDto,
} from '../../../../src/mapping/cnb/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import '../../../../src/adapters/cnb/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { RawEnvelope } from '../../../../src/model/index.js';
import { REPOSITORY } from '../../../support/harness.js';
import { buildMappingHarness } from '../../../support/mapping.js';

const repo = cnbRepoRef(REPOSITORY, 'https://cnb.example.invalid/octo-org/demo-project');

describe('CNB pull-request mapping (pure DTOs)', () => {
  it('maps a full PR detail DTO to the canonical model', () => {
    const dto: CnbPullRequestDto = {
      number: '41',
      title: 'Demo pull request',
      body: 'Body text',
      state: 'open',
      is_wip: true,
      author: { username: 'octo-user', nickname: 'Octo User' },
      assignees: [{ username: 'octo-user' }],
      reviewers: [
        { user: { username: 'reviewer', nickname: 'Reviewer One' } },
        { username: 'second-reviewer' },
      ],
      labels: [{ id: 'label-2', name: 'bug', color: '#d73a4a' }, 'fixture'],
      head: { ref: 'refs/heads/feature/demo', sha: 'a'.repeat(40) },
      base: { ref: 'refs/heads/main', sha: 'b'.repeat(40) },
      head_repo: {
        path: 'octo-org/forked-project',
        web_url: 'https://cnb.example.invalid/octo-org/forked-project',
      },
      web_url: 'https://cnb.example.invalid/octo-org/demo-project/-/pulls/41',
      created_at: '2026-11-20T10:00:00Z',
      updated_at: '2026-11-21T10:00:00Z',
      closed_at: null,
      comment_count: 3,
      locked: true,
      milestone: { number: 1 },
    };
    const pr = mapPullRequest(dto, { repo, mergeCommitSha: 'c'.repeat(40) });
    assert.equal(pr.id, '41');
    assert.equal(pr.uid, `${REPOSITORY}#41`);
    assert.equal(pr.number, 41);
    assert.equal(pr.host, 'cnb');
    assert.equal(pr.title, 'Demo pull request');
    assert.equal(pr.body, 'Body text');
    assert.equal(pr.state, 'open');
    assert.equal(pr.isDraft, true);
    assert.equal(pr.author.login, 'octo-user');
    assert.deepEqual(
      pr.assignees.map((a) => a.login),
      ['octo-user'],
    );
    assert.deepEqual(
      pr.reviewers.map((a) => a.login),
      ['reviewer', 'second-reviewer'],
    );
    assert.deepEqual(
      pr.labels.map((l) => l.name),
      ['bug', 'fixture'],
    );
    assert.equal(pr.labels[0]?.color, 'd73a4a');
    assert.equal(pr.milestone, null);
    assert.equal(pr.sourceRef, 'feature/demo');
    assert.equal(pr.sourceSha, 'a'.repeat(40));
    assert.equal(pr.sourceRepo?.fullName, 'octo-org/forked-project');
    assert.equal(pr.targetRef, 'main');
    assert.equal(pr.targetSha, 'b'.repeat(40));
    assert.equal(pr.createdAt, '2026-11-20T10:00:00Z');
    assert.equal(pr.updatedAt, '2026-11-21T10:00:00Z');
    assert.equal(pr.closedAt, null);
    assert.equal(pr.mergedAt, null);
    assert.equal(pr.mergedBy, null);
    assert.equal(pr.mergeCommitSha, 'c'.repeat(40));
    assert.equal(pr.url, 'https://cnb.example.invalid/octo-org/demo-project/-/pulls/41');
    assert.equal(pr.commentsCount, 3);
    assert.equal(pr.locked, false);
  });

  it('normalizes state aliases and merged timestamps', () => {
    const mergedFromFlag = mapPullRequest(
      {
        number: 41,
        state: 'closed',
        is_merged: true,
        closed_at: '2026-11-22T10:00:00Z',
      },
      { repo },
    );
    assert.equal(mergedFromFlag.state, 'merged');
    assert.equal(mergedFromFlag.closedAt, '2026-11-22T10:00:00Z');
    assert.equal(mergedFromFlag.mergedAt, '2026-11-22T10:00:00Z');
    assert.equal(mergedFromFlag.mergeCommitSha, null);

    const mergedFromState = mapPullRequest(
      { number: 42, state: 'MERGED', closed_at: '2026-11-23T10:00:00Z' },
      { repo },
    );
    assert.equal(mergedFromState.state, 'merged');
    assert.equal(mergedFromState.mergedAt, '2026-11-23T10:00:00Z');

    const closed = mapPullRequest(
      { number: 43, state: 'CLOSED', closed_at: '2026-11-24T10:00:00Z' },
      { repo },
    );
    assert.equal(closed.state, 'closed');
    assert.equal(closed.closedAt, '2026-11-24T10:00:00Z');
    assert.equal(closed.mergedAt, null);
  });

  it('keeps mergeCommitSha transient and only supplies it from the merge context', () => {
    const dto: CnbPullRequestDto = {
      number: 41,
      state: 'merged',
      is_merged: true,
      closed_at: '2026-11-22T10:00:00Z',
      // Even if a host payload happened to carry a sha, re-fetch does not invent one.
      sha: 'd'.repeat(40),
    };
    assert.equal(mapPullRequest(dto, { repo }).mergeCommitSha, null);
    assert.equal(
      mapPullRequest(dto, { repo, mergeCommitSha: 'd'.repeat(40) }).mergeCommitSha,
      'd'.repeat(40),
    );
  });

  it('fills missing/null PR fields honestly', () => {
    const pr = mapPullRequest({ number: '41' }, { repo });
    assert.equal(pr.number, 41);
    assert.equal(pr.title, '');
    assert.equal(pr.body, null);
    assert.equal(pr.state, 'open');
    assert.equal(pr.isDraft, false);
    assert.equal(pr.author.login, '');
    assert.deepEqual(pr.assignees, []);
    assert.deepEqual(pr.reviewers, []);
    assert.deepEqual(pr.labels, []);
    assert.equal(pr.milestone, null);
    assert.equal(pr.sourceRef, '');
    assert.equal(pr.sourceSha, null);
    assert.equal(pr.sourceRepo, null);
    assert.equal(pr.targetRef, '');
    assert.equal(pr.targetSha, null);
    assert.equal(pr.createdAt, '');
    assert.equal(pr.updatedAt, '');
    assert.equal(pr.closedAt, null);
    assert.equal(pr.mergedAt, null);
    assert.equal(pr.mergedBy, null);
    assert.equal(pr.mergeCommitSha, null);
    assert.equal(pr.url, `${repo.url}/-/pulls/41`);
    assert.equal(pr.commentsCount, null);
    assert.equal(pr.locked, false);
  });

  it('attaches raw only when the adapter option is enabled', () => {
    const payload = { number: '41', merge_style: 'squash' };
    const raw: RawEnvelope = {
      host: 'cnb',
      source: 'cnb.rest',
      payload,
      fetchedAt: '2026-12-18T12:00:00Z',
    };
    const withRaw = mapPullRequest(payload, { repo, raw });
    assert.equal(withRaw.raw?.source, 'cnb.rest');
    assert.deepEqual(withRaw.raw?.payload, payload);
    assert.equal('raw' in mapPullRequest(payload, { repo }), false);
  });

  it('parses decimal PR numbers and rejects invalid values', () => {
    assert.equal(cnbNumber('41'), 41);
    assert.equal(cnbNumber(41), 41);
    assert.throws(() => cnbNumber('abc'), /must be a decimal integer/);
    assert.throws(() => cnbNumber('0'), /must be a positive integer/);
    assert.equal(stripCnbRef('refs/heads/main'), 'main');
    assert.equal(cnbNumber(41, 'pull request number'), 41);
  });
});

describe('CNB pull-request mapping through the adapter', () => {
  it('combines detail and pull-in-batch and caches the actor lookup', async () => {
    const harness = buildMappingHarness('cnb', [
      {
        path: `/${REPOSITORY}/-/pulls/41`,
        body: {
          number: '41',
          title: 'Demo pull request',
          author: { username: 'octo-user' },
          assignees: [{ username: 'octo-user' }],
          reviewers: [{ user: { username: 'octo-user' } }],
          head: { ref: 'refs/heads/feature/demo', sha: 'a'.repeat(40) },
          base: { ref: 'refs/heads/main', sha: 'b'.repeat(40) },
        },
      },
      {
        path: `/${REPOSITORY}/-/pull-in-batch`,
        query: { n: '41' },
        body: [
          {
            number: '41',
            created_at: '2026-11-20T10:00:00Z',
            updated_at: '2026-11-21T10:00:00Z',
            comment_count: 2,
            assignees: [{ username: 'octo-user' }],
          },
        ],
      },
      {
        path: '/users/octo-user',
        body: {
          id: 'u-1',
          username: 'octo-user',
          web_url: 'https://cnb.example.invalid/octo-user',
        },
      },
    ]);
    const pr = await harness.provider.pullRequests.get(REPOSITORY, 41);
    assert.deepEqual(
      harness.calls.map((call) => `${call.method} ${call.path}`),
      [
        `GET /${REPOSITORY}/-/pulls/41`,
        `GET /${REPOSITORY}/-/pull-in-batch`,
        'GET /users/octo-user',
      ],
    );
    assert.equal(pr.createdAt, '2026-11-20T10:00:00Z');
    assert.equal(pr.updatedAt, '2026-11-21T10:00:00Z');
    assert.equal(pr.commentsCount, 2);
    assert.equal(pr.author.id, 'u-1');
    assert.equal(pr.author.url, 'https://cnb.example.invalid/octo-user');
    assert.equal(pr.assignees[0]?.id, 'u-1');
    assert.equal(pr.reviewers[0]?.id, 'u-1');
  });

  it('normalizes an HTTP 200 {merged:false} merge result to ConflictError', async () => {
    const harness = buildMappingHarness(
      'cnb',
      [
        {
          method: 'PUT',
          path: `/${REPOSITORY}/-/pulls/41/merge`,
          body: { merged: false, message: 'branch protection rejected the merge' },
        },
      ],
      { allowDestructive: true },
    );
    await assert.rejects(
      () => harness.provider.pullRequests.merge(REPOSITORY, 41, { method: 'merge' }),
      (err: unknown) => {
        assert.ok(err instanceof ConflictError);
        assert.equal(err.code, 'conflict');
        assert.equal(err.message, 'branch protection rejected the merge');
        assert.equal(err.host, 'cnb');
        assert.equal(err.status, 200);
        return true;
      },
    );
    assert.equal(harness.calls.length, 1);
    assert.equal(harness.calls[0]?.method, 'PUT');
    assert.equal(harness.calls[0]?.path, `/${REPOSITORY}/-/pulls/41/merge`);
  });
});
