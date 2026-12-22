import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { cnbRepoRef, mapIssue, type CnbIssueDto } from '../../../../src/mapping/cnb/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import '../../../../src/adapters/cnb/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import type { RawEnvelope } from '../../../../src/model/index.js';
import { REPOSITORY } from '../../../support/harness.js';
import { buildMappingHarness, issueNumberFor } from '../../../support/mapping.js';

const repo = cnbRepoRef(REPOSITORY, 'https://cnb.example.invalid/octo-org/demo-project');

describe('CNB issue mapping (pure DTOs)', () => {
  it('maps a full issue detail DTO to the canonical model', () => {
    const dto: CnbIssueDto = {
      number: '42',
      title: 'Demo issue detail',
      body: 'Issue body from detail',
      state: 'closed',
      state_reason: 'completed',
      author: { username: 'octo-user', nickname: 'Octo User' },
      assignees: [{ username: 'octo-user' }],
      labels: [{ id: 'label-1', name: 'fixture', color: '#c5def5' }, 'cnb'],
      web_url: 'https://cnb.example.invalid/octo-org/demo-project/-/issues/42',
      created_at: '2026-11-20T10:00:00Z',
      updated_at: '2026-11-21T10:00:00Z',
      closed_at: '2026-11-22T10:00:00Z',
      comment_count: 1,
      invisible: true,
      ended_at: '2026-11-30T15:45:00Z',
      locked: true,
      milestone: { number: 7 },
      closed_by: { username: 'closer' },
    };
    const issue = mapIssue(dto, { repo });
    assert.equal(issue.id, '42');
    assert.equal(issue.number, 42);
    assert.equal(issue.uid, `${REPOSITORY}#42`);
    assert.equal(issue.host, 'cnb');
    assert.equal(issue.title, 'Demo issue detail');
    assert.equal(issue.body, 'Issue body from detail');
    assert.equal(issue.state, 'closed');
    assert.equal(issue.stateReason, 'completed');
    assert.equal(issue.author.login, 'octo-user');
    assert.deepEqual(
      issue.assignees.map((a) => a.login),
      ['octo-user'],
    );
    assert.deepEqual(
      issue.labels.map((l) => l.name),
      ['fixture', 'cnb'],
    );
    assert.equal(issue.milestone, null);
    assert.equal(issue.dueOn, '2026-11-30');
    assert.equal(issue.isInternal, true);
    assert.equal(issue.closedAt, '2026-11-22T10:00:00Z');
    assert.equal(issue.closedBy, null);
    assert.equal(issue.url, 'https://cnb.example.invalid/octo-org/demo-project/-/issues/42');
    assert.equal(issue.commentsCount, 1);
    assert.equal(issue.locked, false);
  });

  it('normalizes state aliases and only keeps stateReason on closed issues', () => {
    assert.equal(mapIssue({ number: 42, state: 'OPEN' }, { repo }).state, 'open');
    assert.equal(
      mapIssue({ number: 42, state: 'closed', state_reason: 'not_planned' }, { repo }).stateReason,
      'not_planned',
    );
    assert.equal(
      mapIssue({ number: 42, state: 'closed', state_reason: 'reopened' }, { repo }).stateReason,
      'reopened',
    );
    const open = mapIssue({ number: 42, state: 'open', state_reason: 'completed' }, { repo });
    assert.equal(open.state, 'open');
    assert.equal('stateReason' in open, false);
    const unknownReason = mapIssue(
      { number: 42, state: 'closed', state_reason: 'unknown' },
      { repo },
    );
    assert.equal('stateReason' in unknownReason, false);
  });

  it('derives dueOn from ended_at or end_date with date-only rounding', () => {
    assert.equal(mapIssue({ number: 42, end_date: '2026-12-01' }, { repo }).dueOn, '2026-12-01');
    assert.equal(
      mapIssue({ number: 42, ended_at: '2026-12-02T23:59:00Z', end_date: '2026-12-01' }, { repo })
        .dueOn,
      '2026-12-02',
    );
    assert.equal(mapIssue({ number: 42 }, { repo }).dueOn, null);
  });

  it('clears closedAt and isInternal defaults for open/missing fields', () => {
    const issue = mapIssue(
      { number: 42, state: 'open', closed_at: '2026-11-22T10:00:00Z' },
      { repo },
    );
    assert.equal(issue.closedAt, null);
    assert.equal(issue.isInternal, false);
    assert.equal(issue.body, null);
    assert.equal(issue.title, '');
    assert.equal(issue.author.login, '');
    assert.deepEqual(issue.assignees, []);
    assert.deepEqual(issue.labels, []);
    assert.equal(issue.createdAt, '');
    assert.equal(issue.updatedAt, '');
    assert.equal(issue.url, `${repo.url}/-/issues/42`);
    assert.equal(issue.commentsCount, null);
    assert.equal(issue.milestone, null);
    assert.equal(issue.locked, false);
  });

  it('respects explicit list/override context and raw payload attachment', () => {
    const payload = { number: '42', priority: 1, work_mode: true };
    const raw: RawEnvelope = {
      host: 'cnb',
      source: 'cnb.rest',
      payload,
      fetchedAt: '2026-12-18T12:00:00Z',
    };
    const issue = mapIssue(payload, {
      repo,
      body: null,
      dueOn: '2026-12-05T10:00:00Z',
      isInternal: true,
      raw,
    });
    assert.equal(issue.body, null);
    assert.equal(issue.dueOn, '2026-12-05');
    assert.equal(issue.isInternal, true);
    assert.equal(issue.raw?.source, 'cnb.rest');
    assert.ok(issue.raw);
    assert.equal((issue.raw.payload as Record<string, unknown>).priority, 1);
    assert.equal('raw' in mapIssue(payload, { repo }), false);
  });
});

describe('CNB issue mapping through the adapter', () => {
  it('resolves issue authors and assignees through the cached user lookup', async () => {
    const number = issueNumberFor('cnb', 42);
    const harness = buildMappingHarness('cnb', [
      {
        path: `/${REPOSITORY}/-/issues/42`,
        body: {
          number: '42',
          title: 'Demo issue detail',
          body: 'Issue body from detail',
          state: 'open',
          author: { username: 'octo-user' },
          assignees: [{ username: 'octo-user' }],
        },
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
    const issue = await harness.provider.issues.get(REPOSITORY, number);
    assert.deepEqual(
      harness.calls.map((call) => `${call.method} ${call.path}`),
      [`GET /${REPOSITORY}/-/issues/42`, 'GET /users/octo-user'],
    );
    assert.equal(issue.id, '42');
    assert.equal(issue.author.id, 'u-1');
    assert.equal(issue.assignees[0]?.id, 'u-1');
  });
});
