import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { CapabilityUnsupportedError, UpstreamError } from '../../../src/index.js';
import { bodyOf } from '../../support/harness.js';
import { response } from '../../support/mapping.js';
import {
  REPO,
  REPO_PATH,
  assertCnbCall,
  assertCnbHeaders,
  cnbHarness,
  cnbScenario,
  issueDto,
  labelDto,
} from './helpers.js';

const ISSUES = `${REPO_PATH}/-/issues`;

describe('CNB adapter issues', () => {
  it('gets an issue with author resolution (fixture)', async () => {
    const harness = cnbScenario('issue.get.ok');
    const issue = await harness.provider.issues.get(REPO, '42');

    assert.equal(harness.calls.length, 2);
    assertCnbHeaders(harness.calls[0]);
    assertCnbCall(harness.calls[0], 'GET', `${ISSUES}/42`);
    assertCnbCall(harness.calls[1], 'GET', '/users/octo-user');

    assert.equal(issue.id, '42');
    assert.equal(issue.number, 42);
    assert.equal(issue.uid, `${REPO}#42`);
    assert.equal(issue.state, 'open');
    assert.equal(issue.body, 'Fixture issue 42.');
    assert.equal(issue.author.login, 'octo-user');
    assert.equal(issue.author.url, 'https://cnb.example.invalid/octo-user');
    assert.equal(issue.dueOn, '2026-11-20');
    assert.equal(issue.commentsCount, 2);
  });

  it('lists issues without actor lookups or bodies (fixture)', async () => {
    const harness = cnbScenario('issue.list.page1');
    const page = await harness.provider.issues.list(REPO, { limit: 2 });

    assert.equal(harness.calls.length, 1);
    assertCnbCall(harness.calls[0], 'GET', ISSUES, {
      page: 1,
      page_size: 2,
      state: 'open',
    });
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0]!.number, 42);
    assert.equal(page.items[0]!.body, null);
    assert.equal(page.items[0]!.author.login, 'octo-user');
    assert.equal(page.items[0]!.author.url, null);
    assert.ok(page.cursor);
  });

  it('maps issue list filters and resolves id-only assignees', async () => {
    const harness = cnbHarness([
      response('/users/user-42', { id: 'user-42', username: 'resolved-user' }),
      response(ISSUES, []),
    ]);
    await harness.provider.issues.list(REPO, {
      state: 'all',
      labels: ['triage', 'help wanted'],
      assignee: { id: 'user-42' },
      since: '2026-10-05T12:34:56Z',
      search: 'crash',
      order: { field: 'created', direction: 'asc' },
    });

    assertCnbCall(harness.calls[0], 'GET', '/users/user-42');
    assertCnbCall(harness.calls[1], 'GET', ISSUES, {
      page: 1,
      page_size: 30,
      labels: 'triage,help wanted',
      assignees: 'resolved-user',
      updated_time_begin: '2026-10-05',
      keyword: 'crash',
      order_by: 'created_at',
    });
  });

  it('creates an issue with the documented CNB body (inline)', async () => {
    const harness = cnbHarness([
      response(
        ISSUES,
        issueDto({
          number: '46',
          title: 'Created issue',
          author: undefined,
          assignees: [],
          labels: [],
          invisible: true,
          ended_at: '2026-12-01T00:00:00Z',
        }),
        { method: 'POST', status: 201 },
      ),
    ]);
    const created = await harness.provider.issues.create(REPO, {
      title: 'Created issue',
      body: 'Created body',
      assignees: [{ login: 'octo-user' }],
      labels: ['triage', 'help wanted'],
      milestone: { id: 'm-1' },
      isInternal: true,
      dueOn: '2026-12-01',
    });

    assert.equal(harness.calls.length, 1);
    assertCnbCall(harness.calls[0], 'POST', ISSUES);
    assert.deepEqual(bodyOf(harness.calls[0]), {
      title: 'Created issue',
      body: 'Created body',
      assignees: ['octo-user'],
      labels: ['triage', 'help wanted'],
      invisible: true,
      end_date: '2026-12-01',
    });
    assert.equal(created.id, '46');
    assert.equal(created.number, 46);
    assert.equal(created.isInternal, true);
    assert.equal(created.dueOn, '2026-12-01');
  });

  it('clamps issue assignees to 8 and labels to 10 on create', async () => {
    const harness = cnbHarness([
      response(ISSUES, issueDto({ number: '47', author: undefined, labels: [], assignees: [] }), {
        method: 'POST',
        status: 201,
      }),
    ]);
    await harness.provider.issues.create(REPO, {
      title: 'Clamped',
      assignees: Array.from({ length: 9 }, (_, index) => ({ login: `user-${index}` })),
      labels: Array.from({ length: 11 }, (_, index) => `label-${index}`),
    });

    const body = bodyOf(harness.calls[0]) as {
      assignees: string[];
      labels: string[];
    };
    assert.equal(body.assignees.length, 8);
    assert.equal(body.labels.length, 10);
  });

  it('updates an issue, then writes labels/assignees and re-fetches detail', async () => {
    const harness = cnbHarness([
      response(`${ISSUES}/42`, {}, { method: 'PATCH' }),
      response(`${ISSUES}/42/labels`, undefined, {
        method: 'PUT',
        status: 204,
        rawBody: '',
      }),
      response(`${ISSUES}/42/labels`, [labelDto({ name: 'triage', color: '1d76db' })]),
      response(`${ISSUES}/42/assignees`, undefined, {
        method: 'PATCH',
        status: 204,
        rawBody: '',
      }),
      response(
        `${ISSUES}/42`,
        issueDto({
          state: 'closed',
          author: undefined,
          labels: [],
          assignees: [],
          ended_at: null,
        }),
      ),
    ]);

    const updated = await harness.provider.issues.update(REPO, '42', {
      title: 'Updated issue',
      body: 'Updated body',
      dueOn: null,
      isInternal: true,
      state: 'closed',
      stateReason: 'completed',
      labels: ['triage'],
      assignees: [{ login: 'octo-user' }],
      milestone: null,
    });

    assertCnbCall(harness.calls[0], 'PATCH', `${ISSUES}/42`);
    assert.deepEqual(bodyOf(harness.calls[0]), {
      title: 'Updated issue',
      body: 'Updated body',
      end_date: null,
      invisible: true,
      state: 'closed',
      state_reason: 'completed',
    });
    assertCnbCall(harness.calls[1], 'PUT', `${ISSUES}/42/labels`);
    assert.deepEqual(bodyOf(harness.calls[1]), { labels: ['triage'] });
    assertCnbCall(harness.calls[2], 'GET', `${ISSUES}/42/labels`);
    assertCnbCall(harness.calls[3], 'PATCH', `${ISSUES}/42/assignees`);
    assert.deepEqual(bodyOf(harness.calls[3]), { assignees: ['octo-user'] });
    assertCnbCall(harness.calls[4], 'GET', `${ISSUES}/42`);
    assert.equal(harness.calls.length, 5);
    assert.equal(updated.state, 'closed');
    assert.deepEqual(
      updated.labels.map((label) => label.name),
      ['triage'],
    );
  });

  it('closes and reopens an issue, verifying read-back state', async () => {
    const closeHarness = cnbHarness([
      response(`${ISSUES}/42`, {}, { method: 'PATCH' }),
      response(
        `${ISSUES}/42`,
        issueDto({
          state: 'closed',
          state_reason: 'not_planned',
          closed_at: '2026-11-16T09:00:00Z',
          author: undefined,
        }),
      ),
    ]);
    const closed = await closeHarness.provider.issues.close(REPO, 42, 'not_planned');
    assertCnbCall(closeHarness.calls[0], 'PATCH', `${ISSUES}/42`);
    assert.deepEqual(bodyOf(closeHarness.calls[0]), {
      state: 'closed',
      state_reason: 'not_planned',
    });
    assertCnbCall(closeHarness.calls[1], 'GET', `${ISSUES}/42`);
    assert.equal(closed.state, 'closed');
    assert.equal(closed.stateReason, 'not_planned');

    const reopenHarness = cnbHarness([
      response(`${ISSUES}/42`, {}, { method: 'PATCH' }),
      response(`${ISSUES}/42`, issueDto({ state: 'open', author: undefined })),
    ]);
    const reopened = await reopenHarness.provider.issues.reopen(REPO, 42);
    assert.deepEqual(bodyOf(reopenHarness.calls[0]), { state: 'open' });
    assert.equal(reopened.state, 'open');
  });

  it('throws when the issue read-back state differs from the requested state', async () => {
    const harness = cnbHarness([
      response(`${ISSUES}/42`, {}, { method: 'PATCH' }),
      response(`${ISSUES}/42`, issueDto({ state: 'open', author: undefined })),
    ]);
    await assert.rejects(harness.provider.issues.close(REPO, 42), (error: unknown) => {
      assert.ok(error instanceof UpstreamError);
      assert.match(error.message, /read back state "open" instead of "closed"/);
      return true;
    });
    assert.equal(harness.calls.length, 2);
  });

  it('sets issue labels and assignees with companion reads', async () => {
    const labelHarness = cnbHarness([
      response(`${ISSUES}/42/labels`, undefined, {
        method: 'PUT',
        status: 204,
        rawBody: '',
      }),
      response(`${ISSUES}/42/labels`, [labelDto({ name: 'triage', color: '1d76db' })]),
      response(`${ISSUES}/42`, issueDto({ author: undefined, labels: [] })),
    ]);
    const labeled = await labelHarness.provider.issues.setLabels(REPO, 42, ['triage']);
    assertCnbCall(labelHarness.calls[0], 'PUT', `${ISSUES}/42/labels`);
    assert.deepEqual(bodyOf(labelHarness.calls[0]), { labels: ['triage'] });
    assertCnbCall(labelHarness.calls[1], 'GET', `${ISSUES}/42/labels`);
    assertCnbCall(labelHarness.calls[2], 'GET', `${ISSUES}/42`);
    assert.deepEqual(
      labeled.labels.map((label) => label.name),
      ['triage'],
    );

    const assigneeHarness = cnbHarness([
      response(`${ISSUES}/42/assignees`, {}, { method: 'PATCH' }),
      response(`${ISSUES}/42`, issueDto({ author: undefined, assignees: [] })),
    ]);
    await assigneeHarness.provider.issues.setAssignees(REPO, '42', [{ login: 'octo-user' }]);
    assertCnbCall(assigneeHarness.calls[0], 'PATCH', `${ISSUES}/42/assignees`);
    assert.deepEqual(bodyOf(assigneeHarness.calls[0]), { assignees: ['octo-user'] });
    assertCnbCall(assigneeHarness.calls[1], 'GET', `${ISSUES}/42`);
  });

  it('rejects unsupported issue operations before any request', async () => {
    const harness = cnbHarness([]);
    const calls: Array<[() => Promise<unknown>, string]> = [
      [() => harness.provider.issues.lock(REPO, 42, true), 'issues.lock'],
      [() => harness.provider.issues.transfer(REPO, 42, 'octo-org/other'), 'issues.transfer'],
      [() => harness.provider.issues.setMilestone(REPO, 42, null), 'milestones.set'],
    ];
    for (const [invoke, capability] of calls) {
      await assert.rejects(invoke(), (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, capability);
        return true;
      });
    }
    assert.equal(harness.calls.length, 0);
  });
});
