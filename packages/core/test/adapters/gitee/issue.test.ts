/**
 * The Gitee issue adapter — spec chapter 06 §6.3 (issues, alphanumeric numbers, defaults).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CapabilityUnsupportedError,
  NotFoundError,
  RepoRefInvalidError,
  ValidationError,
} from '../../../src/index.js';
import { REPOSITORY } from '../../support/harness.js';
import { response } from '../../support/mapping.js';
import type { ScenarioHarness } from '../../support/harness.js';
import type { InlineResponse } from '../../support/mapping.js';
import {
  assertFormToken,
  assertJsonToken,
  assertQueryToken,
  giteeHarness,
  giteeScenario,
  HOST,
  REPO_PATH,
  issueDto,
  repoDto,
} from './helpers.js';

const ISSUE_PATH = `${REPO_PATH}/issues/42`;
const ISSUE_OWNER_PATH = '/repos/octo-org/issues';
const MILESTONES_PATH = `${REPO_PATH}/milestones`;
const MILESTONE_QUERY = {
  state: 'all',
  sort: 'due_on',
  direction: 'asc',
  page: '1',
  per_page: '100',
};

function issueHarness(responses: InlineResponse[], options = {}): ScenarioHarness {
  return giteeHarness([response(REPO_PATH, repoDto()), ...responses], options);
}

describe('the Gitee issue adapter', () => {
  it('maps the recorded issue, preserving the string issue number and raw payload', async () => {
    const { provider, calls } = giteeScenario('issue.get.ok', { includeRaw: true });
    const issue = await provider.issues.get(REPOSITORY, '42');

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, REPO_PATH);
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[1]?.path, ISSUE_PATH);
    assertQueryToken(calls[1]);
    assert.equal(issue.host, HOST);
    assert.equal(issue.id, '4200042');
    assert.equal(issue.number, '42');
    assert.equal(issue.uid, `${REPOSITORY}#42`);
    assert.equal(issue.title, 'Fixture issue 42');
    assert.equal(issue.state, 'open');
    assert.equal(issue.author.login, 'octo-user');
    assert.equal(issue.assignees.length, 1);
    assert.equal(issue.assignees[0]?.login, 'octo-user');
    assert.equal(issue.labels[0]?.name, 'bug');
    assert.equal(issue.milestone, null);
    assert.equal(issue.dueOn, '2026-12-31');
    assert.equal(issue.commentsCount, 2);
    assert.equal(issue.isInternal, false);
    assert.equal(issue.closedAt, null);
    assert.equal(issue.closedBy, null);
    assert.equal(issue.locked, false);
    assert.equal(issue.raw?.host, HOST);
    assert.equal(issue.raw?.source, 'gitee.rest');
    assert.equal((issue.raw?.payload as { number?: string }).number, '42');
  });

  it('maps alphanumeric issue numbers from the issue list fixture and supports raw extra fields', async () => {
    const { provider, calls } = giteeScenario('issue.list.page1', { includeRaw: true });
    const page = await provider.issues.list(REPOSITORY, { limit: 2 });

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.path, REPO_PATH);
    assert.equal(calls[1]?.method, 'GET');
    assert.equal(calls[1]?.path, `${REPO_PATH}/issues`);
    assert.equal(calls[1]?.query?.state, 'all');
    assert.equal(calls[1]?.query?.page, '1');
    assert.equal(calls[1]?.query?.per_page, '2');
    assert.equal(page.items.length, 2);
    assert.equal(page.items[0]?.number, 'IL430Z');
    assert.equal(page.items[0]?.uid, `${REPOSITORY}#IL430Z`);
    assert.equal(page.items[0]?.state, 'open');
    assert.equal(page.items[0]?.dueOn, '2026-12-31');
    assert.equal(page.items[1]?.number, '43');
    assert.equal(page.items[1]?.state, 'open');
    assert.equal((page.items[0]?.raw?.payload as { issue_type?: string }).issue_type, 'Bug');
  });

  it('filters open/closed/all states client-side because Gitee queries state=all', async () => {
    const dtos = [
      issueDto({ number: '101', state: 'open' }),
      issueDto({ number: 'IL430Z', state: 'progressing' }),
      issueDto({ number: '102', state: 'closed' }),
      issueDto({ number: '103', state: 'rejected' }),
    ];
    const open = issueHarness([response(`${REPO_PATH}/issues`, dtos)]);
    const openPage = await open.provider.issues.list(REPOSITORY, { state: 'open', limit: 10 });
    assert.equal(open.calls[1]?.query?.state, 'all');
    assert.deepEqual(
      openPage.items.map((issue) => issue.number),
      ['101', 'IL430Z'],
    );
    assert.equal(
      openPage.items.every((issue) => issue.state === 'open'),
      true,
    );

    const closed = issueHarness([response(`${REPO_PATH}/issues`, dtos)]);
    const closedPage = await closed.provider.issues.list(REPOSITORY, {
      state: 'closed',
      limit: 10,
    });
    assert.deepEqual(
      closedPage.items.map((issue) => issue.number),
      ['102', '103'],
    );
    assert.equal(
      closedPage.items.every((issue) => issue.state === 'closed'),
      true,
    );

    const all = issueHarness([response(`${REPO_PATH}/issues`, dtos)]);
    const allPage = await all.provider.issues.list(REPOSITORY, { state: 'all', limit: 10 });
    assert.equal(allPage.items.length, 4);
  });

  it('sends list filters as Gitee query parameters and paginates with cursors', async () => {
    const { provider, calls } = issueHarness([
      response(`${REPO_PATH}/issues`, [issueDto({ number: '42' })], {
        headers: { 'x-total-count': '2' },
      }),
      response(`${REPO_PATH}/issues`, [issueDto({ number: '43' })], {
        headers: { 'x-total-count': '1' },
      }),
    ]);
    const first = await provider.issues.list(REPOSITORY, {
      state: 'all',
      labels: ['bug', '#docs'],
      assignee: { login: 'octo-user' },
      since: '2026-11-01T00:00:00Z',
      search: 'fixture',
      order: { field: 'created', direction: 'asc' },
      limit: 1,
    });
    const second = await provider.issues.list(REPOSITORY, {
      state: 'all',
      assignee: { id: '43001' },
      order: { field: 'updated' },
      limit: 1,
      cursor: first.cursor!,
    });

    assert.equal(calls[1]?.query?.state, 'all');
    assert.equal(calls[1]?.query?.labels, 'bug,docs');
    assert.equal(calls[1]?.query?.assignee, 'octo-user');
    assert.equal(calls[1]?.query?.since, '2026-11-01T00:00:00Z');
    assert.equal(calls[1]?.query?.q, 'fixture');
    assert.equal(calls[1]?.query?.sort, 'created');
    assert.equal(calls[1]?.query?.direction, 'asc');
    assert.equal(calls[2]?.query?.assignee, '43001');
    assert.equal(calls[2]?.query?.sort, 'updated');
    assert.equal(calls[2]?.query?.direction, 'desc');
    assert.equal(calls[2]?.query?.page, '2');
    assert.equal(first.items[0]?.number, '42');
    assert.equal(second.items[0]?.number, '43');
  });

  it('creates an issue with the owner-scoped form endpoint and maps the response', async () => {
    const { provider, calls } = giteeScenario('issue.create.ok');
    const issue = await provider.issues.create(REPOSITORY, {
      title: 'Fixture issue created',
      body: 'Created from the recorded fixture.',
      assignees: [{ login: 'octo-user' }],
      labels: ['#bug'],
      isInternal: false,
      dueOn: '2026-12-31',
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.path, REPO_PATH);
    assert.equal(calls[1]?.method, 'POST');
    assert.equal(calls[1]?.path, `${ISSUE_OWNER_PATH}`);
    assertFormToken(calls[1]);
    assert.equal(calls[1]?.form?.['repo'], 'demo-project');
    assert.equal(calls[1]?.form?.['title'], 'Fixture issue created');
    assert.equal(calls[1]?.form?.['body'], 'Created from the recorded fixture.');
    assert.equal(calls[1]?.form?.['labels'], 'bug');
    assert.equal(calls[1]?.form?.['assignee'], 'octo-user');
    assert.equal(calls[1]?.form?.['security_hole'], 'false');
    assert.equal(calls[1]?.form?.['due_on'], undefined);
    assert.equal(calls[1]?.form?.['deadline'], undefined);
    assert.equal(issue.number, 'IL430Z');
    assert.equal(issue.uid, `${REPOSITORY}#IL430Z`);
    assert.equal(issue.title, 'Fixture issue created');
  });

  it('sends internal=true for security_hole and resolves a milestone title on create', async () => {
    const { provider, calls } = issueHarness([
      response(MILESTONES_PATH, [{ id: 6001, number: 7, title: 'v1' }]),
      response(ISSUE_OWNER_PATH, issueDto({ number: 'IL430Z', security_hole: true }), {
        method: 'POST',
        status: 201,
      }),
    ]);
    const issue = await provider.issues.create(REPOSITORY, {
      title: 'Internal issue',
      milestone: { title: 'v1' },
      isInternal: true,
    });

    assert.equal(calls.length, 3);
    assert.equal(calls[1]?.path, MILESTONES_PATH);
    assert.deepEqual(calls[1]?.query, {
      ...MILESTONE_QUERY,
      access_token: calls[1]?.query?.['access_token'],
    });
    assert.equal(calls[2]?.form?.['security_hole'], 'true');
    assert.equal(calls[2]?.form?.['milestone'], '7');
    assert.equal(issue.isInternal, true);
  });

  it('rejects multi-assignee and malformed issue inputs before any request', async () => {
    const { provider, calls } = issueHarness([]);
    await assert.rejects(
      () =>
        provider.issues.create(REPOSITORY, {
          title: 'Too many',
          assignees: [{ login: 'a' }, { login: 'b' }],
        }),
      (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.match(error.message, /Gitee issues accept at most one assignee; received 2/);
        return true;
      },
    );
    await assert.rejects(
      () => provider.issues.create(REPOSITORY, { title: 'Bad milestone', milestone: {} }),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => provider.issues.get(REPOSITORY, '#42'),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => provider.issues.get(REPOSITORY, 'a/b'),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => provider.issues.get(REPOSITORY, ''),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => provider.issues.get(REPOSITORY, 0),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => provider.issues.get(REPOSITORY, -1),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(calls.length, 0);
  });

  it('accepts alphanumeric issue identifiers in reads and rejects unsafe repository refs preflight', async () => {
    const { provider, calls } = issueHarness([
      response(`${REPO_PATH}/issues/IL430Z`, issueDto({ number: 'IL430Z' })),
    ]);
    const issue = await provider.issues.get(REPOSITORY, 'IL430Z');
    assert.equal(calls[1]?.path, `${REPO_PATH}/issues/IL430Z`);
    assert.equal(issue.number, 'IL430Z');

    const badRepo = issueHarness([]);
    await assert.rejects(
      () => badRepo.provider.issues.get('octo-org/demo-project/extra', '42'),
      (error: unknown) => error instanceof RepoRefInvalidError,
    );
    assert.equal(badRepo.calls.length, 0);
  });

  it('updates an issue via the owner-scoped PATCH form and re-fetches the canonical issue', async () => {
    const { provider, calls } = issueHarness([
      response(`${ISSUE_OWNER_PATH}/42`, {}, { method: 'PATCH' }),
      response(ISSUE_PATH, issueDto({ number: '42', title: 'Updated', state: 'closed' })),
    ]);
    const issue = await provider.issues.update(REPOSITORY, '42', {
      title: 'Updated',
      body: 'Updated body',
      state: 'closed',
      labels: ['bug', '#docs'],
      assignees: [{ login: 'octo-user' }],
      milestone: { number: 7 },
      dueOn: '2026-12-31',
      stateReason: 'completed',
    });

    assert.equal(calls.length, 3);
    assert.equal(calls[1]?.method, 'PATCH');
    assert.equal(calls[1]?.path, `${ISSUE_OWNER_PATH}/42`);
    assertFormToken(calls[1]);
    assert.equal(calls[1]?.form?.['repo'], 'demo-project');
    assert.equal(calls[1]?.form?.['title'], 'Updated');
    assert.equal(calls[1]?.form?.['body'], 'Updated body');
    assert.equal(calls[1]?.form?.['state'], 'closed');
    assert.equal(calls[1]?.form?.['labels'], 'bug,docs');
    assert.equal(calls[1]?.form?.['assignee'], 'octo-user');
    assert.equal(calls[1]?.form?.['milestone'], '7');
    assert.equal(calls[1]?.form?.['due_on'], undefined);
    assert.equal(calls[1]?.form?.['state_reason'], undefined);
    assert.equal(calls[2]?.method, 'GET');
    assert.equal(calls[2]?.path, ISSUE_PATH);
    assert.equal(issue.title, 'Updated');
    assert.equal(issue.state, 'closed');
  });

  it('clears an assignee on update with an empty form value', async () => {
    const { provider, calls } = issueHarness([
      response(`${ISSUE_OWNER_PATH}/42`, {}, { method: 'PATCH' }),
      response(ISSUE_PATH, issueDto({ number: '42', assignee: null })),
    ]);
    const issue = await provider.issues.update(REPOSITORY, '42', { assignees: [] });
    assert.equal(calls[1]?.form?.['assignee'], '');
    assert.deepEqual(issue.assignees, []);
  });

  it('rejects internal toggles, milestone clearing and multi-assignee updates preflight', async () => {
    const { provider, calls } = issueHarness([]);
    await assert.rejects(
      () => provider.issues.update(REPOSITORY, '42', { isInternal: true }),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'issues.internal');
        assert.equal(error.reason, 'field');
        assert.equal(error.field, 'Issue.isInternal');
        return true;
      },
    );
    await assert.rejects(
      () => provider.issues.update(REPOSITORY, '42', { isInternal: false }),
      (error: unknown) => error instanceof CapabilityUnsupportedError,
    );
    await assert.rejects(
      () => provider.issues.update(REPOSITORY, '42', { milestone: null }),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () =>
        provider.issues.update(REPOSITORY, '42', {
          assignees: [{ login: 'a' }, { login: 'b' }],
        }),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => provider.issues.update(REPOSITORY, '42', { milestone: {} }),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => provider.issues.update(REPOSITORY, '#42', { title: 'x' }),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(calls.length, 0);
  });

  it('closes and reopens issues with owner-scoped PATCH state transitions and re-fetch', async () => {
    const { provider, calls } = issueHarness([
      response(`${ISSUE_OWNER_PATH}/42`, {}, { method: 'PATCH' }),
      response(ISSUE_PATH, issueDto({ number: '42', state: 'closed' })),
      response(`${ISSUE_OWNER_PATH}/42`, {}, { method: 'PATCH' }),
      response(ISSUE_PATH, issueDto({ number: '42', state: 'progressing' })),
    ]);
    const closed = await provider.issues.close(REPOSITORY, '42', 'not_planned');
    const reopened = await provider.issues.reopen(REPOSITORY, '42');

    assert.equal(calls.length, 5);
    assert.equal(calls[1]?.method, 'PATCH');
    assert.equal(calls[1]?.path, `${ISSUE_OWNER_PATH}/42`);
    assertFormToken(calls[1]);
    assert.deepEqual(calls[1]?.form, {
      repo: 'demo-project',
      state: 'closed',
      access_token: calls[1]?.form?.['access_token'],
    });
    assert.equal(calls[2]?.method, 'GET');
    assert.equal(calls[3]?.form?.['state'], 'open');
    assert.equal(closed.state, 'closed');
    assert.equal(reopened.state, 'open');
  });

  it('sets and clears issue labels with a JSON array body or DELETE', async () => {
    const { provider, calls } = issueHarness([
      response(`${ISSUE_PATH}/labels`, {}, { method: 'PUT' }),
      response(ISSUE_PATH, issueDto({ number: '42', labels: [{ id: 7001, name: 'bug' }] })),
      response(`${ISSUE_PATH}/labels`, {}, { method: 'DELETE' }),
      response(ISSUE_PATH, issueDto({ number: '42', labels: [] })),
    ]);
    const labeled = await provider.issues.setLabels(REPOSITORY, '42', ['bug', '#docs']);
    const cleared = await provider.issues.setLabels(REPOSITORY, '42', []);

    assert.equal(calls.length, 5);
    assert.equal(calls[1]?.method, 'PUT');
    assert.equal(calls[1]?.path, `${ISSUE_PATH}/labels`);
    assertJsonToken(calls[1]);
    assert.deepEqual(JSON.parse(String(calls[1]?.body)), ['bug', 'docs']);
    assert.equal(calls[2]?.path, ISSUE_PATH);
    assert.equal(calls[3]?.method, 'DELETE');
    assert.equal(calls[3]?.path, `${ISSUE_PATH}/labels`);
    assertQueryToken(calls[3]);
    assert.equal(calls[4]?.path, ISSUE_PATH);
    assert.equal(labeled.labels[0]?.name, 'bug');
    assert.deepEqual(cleared.labels, []);
  });

  it('sets and clears issue assignees through the single-assignee PATCH form', async () => {
    const { provider, calls } = issueHarness([
      response(`${ISSUE_OWNER_PATH}/42`, {}, { method: 'PATCH' }),
      response(ISSUE_PATH, issueDto({ number: '42' })),
      response(`${ISSUE_OWNER_PATH}/42`, {}, { method: 'PATCH' }),
      response(ISSUE_PATH, issueDto({ number: '42', assignee: null })),
    ]);
    const assigned = await provider.issues.setAssignees(REPOSITORY, '42', [{ login: 'octo-user' }]);
    const cleared = await provider.issues.setAssignees(REPOSITORY, '42', []);

    assert.equal(calls.length, 5);
    assert.equal(calls[1]?.method, 'PATCH');
    assert.equal(calls[1]?.path, `${ISSUE_OWNER_PATH}/42`);
    assertFormToken(calls[1]);
    assert.equal(calls[1]?.form?.['repo'], 'demo-project');
    assert.equal(calls[1]?.form?.['assignee'], 'octo-user');
    assert.equal(calls[3]?.form?.['assignee'], '');
    assert.equal(assigned.assignees[0]?.login, 'octo-user');
    assert.deepEqual(cleared.assignees, []);

    const multi = issueHarness([]);
    await assert.rejects(
      () => multi.provider.issues.setAssignees(REPOSITORY, '42', [{ login: 'a' }, { login: 'b' }]),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(multi.calls.length, 0);
  });

  it('sets an issue milestone directly or by resolving a title', async () => {
    const { provider, calls } = issueHarness([
      response(`${ISSUE_OWNER_PATH}/42`, {}, { method: 'PATCH' }),
      response(
        ISSUE_PATH,
        issueDto({ number: '42', milestone: { id: 6001, number: 7, title: 'v1' } }),
      ),
      response(MILESTONES_PATH, [{ id: 6001, number: 7, title: 'v1' }]),
      response(`${ISSUE_OWNER_PATH}/42`, {}, { method: 'PATCH' }),
      response(
        ISSUE_PATH,
        issueDto({ number: '42', milestone: { id: 6001, number: 7, title: 'v1' } }),
      ),
    ]);
    const first = await provider.issues.setMilestone(REPOSITORY, '42', { number: 7 });
    const second = await provider.issues.setMilestone(REPOSITORY, '42', { title: 'v1' });

    assert.equal(calls.length, 6);
    assert.equal(calls[1]?.method, 'PATCH');
    assert.equal(calls[1]?.path, `${ISSUE_OWNER_PATH}/42`);
    assertFormToken(calls[1]);
    assert.equal(calls[1]?.form?.['milestone'], '7');
    assert.equal(calls[3]?.method, 'GET');
    assert.equal(calls[3]?.path, MILESTONES_PATH);
    assert.deepEqual(calls[3]?.query, {
      ...MILESTONE_QUERY,
      access_token: calls[3]?.query?.['access_token'],
    });
    assert.equal(calls[4]?.form?.['milestone'], '7');
    assert.equal(first.milestone?.id, '7');
    assert.equal(second.milestone?.id, '7');
  });

  it('rejects milestone clearing, malformed selectors and unknown titles', async () => {
    const { provider, calls } = issueHarness([]);
    await assert.rejects(
      () => provider.issues.setMilestone(REPOSITORY, '42', null),
      (error: unknown) => error instanceof ValidationError,
    );
    await assert.rejects(
      () => provider.issues.setMilestone(REPOSITORY, '42', {}),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(calls.length, 0);

    const missing = issueHarness([response(MILESTONES_PATH, [])]);
    await assert.rejects(
      () => missing.provider.issues.setMilestone(REPOSITORY, '42', { title: 'missing' }),
      (error: unknown) => error instanceof NotFoundError,
    );
    assert.equal(missing.calls.length, 2);
  });

  it('rejects lock and transfer preflight with zero requests', async () => {
    const { provider, calls } = issueHarness([]);
    await assert.rejects(
      () => provider.issues.lock(REPOSITORY, '42', true),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'issues.lock');
        assert.equal(error.reason, 'unsupported');
        return true;
      },
    );
    await assert.rejects(
      () => provider.issues.transfer(REPOSITORY, '42', 'other/repo'),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'issues.transfer');
        assert.equal(error.reason, 'unsupported');
        return true;
      },
    );
    assert.equal(calls.length, 0);
  });

  it('refuses issue operations on a feature-disabled repository after one cached repository GET', async () => {
    const { provider, calls } = giteeScenario('repository.get.issues-disabled');

    await assert.rejects(
      () =>
        provider.issues.create(REPOSITORY, {
          title: 'Too many',
          assignees: [{ login: 'a' }, { login: 'b' }],
        }),
      (error: unknown) => error instanceof ValidationError,
    );
    assert.equal(calls.length, 0);

    await assert.rejects(
      () => provider.issues.get(REPOSITORY, '42'),
      (error: unknown) => {
        assert.ok(error instanceof CapabilityUnsupportedError);
        assert.equal(error.capability, 'issues.list');
        assert.equal(error.reason, 'unsupported');
        assert.equal(error.scope, 'repository');
        return true;
      },
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.path, REPO_PATH);

    await assert.rejects(
      () => provider.issues.list(REPOSITORY),
      (error: unknown) => error instanceof CapabilityUnsupportedError,
    );
    assert.equal(calls.length, 1);
  });

  it('keeps raw-only priority/type data unrepresentable in canonical fields', async () => {
    const { provider } = issueHarness(
      [
        response(
          ISSUE_PATH,
          issueDto({
            priority: 4,
            issue_type: 'Bug',
            issue_type_detail: { id: 1, title: 'Bug' },
          }),
        ),
      ],
      { includeRaw: true },
    );
    const issue = await provider.issues.get(REPOSITORY, '42');
    assert.equal(issue.stateReason, undefined);
    const raw = issue.raw?.payload as {
      priority?: number;
      issue_type?: string;
      issue_type_detail?: { title?: string };
    };
    assert.equal(raw.priority, 4);
    assert.equal(raw.issue_type, 'Bug');
    assert.equal(raw.issue_type_detail?.title, 'Bug');
  });
});
