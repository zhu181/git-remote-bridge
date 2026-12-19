import assert from 'node:assert/strict';
import { test } from 'node:test';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  CapabilityUnsupportedError,
  UpstreamError,
  ValidationError,
  type Issue,
} from '../../../src/index.js';
// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodePageCursor } from '../../../src/provider/pagination.js';
import {
  assertGitCodeHeaders,
  assertJsonCall,
  gitcodeHarness,
  gitcodeScenario,
  issueDto,
  parseJsonBody,
  REPO,
  REPO_PATH,
} from './helpers.js';

const ISSUE_PATH = `${REPO_PATH}/issues/42`;
const OWNER_ISSUE_PATH = '/repos/octo-org/issues/42';
const MILESTONES_PATH = `${REPO_PATH}/milestones`;
const MILESTONE_QUERY = {
  state: 'all',
  sort: 'due_on',
  direction: 'asc',
  page: '1',
  per_page: '100',
};

test('issues.get maps the recorded issue fixture and raw payload', async () => {
  const h = gitcodeScenario('issue.get.ok', { includeRaw: true });
  const issue: Issue = await h.provider.issues.get(REPO, 42);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, ISSUE_PATH);
  assertGitCodeHeaders(h.calls[0]);
  assert.equal(issue.host, 'gitcode');
  assert.equal(issue.id, '42042');
  assert.equal(issue.number, 42);
  assert.equal(issue.uid, `${REPO}#42`);
  assert.equal(issue.title, 'Fixture issue 42');
  assert.equal(issue.state, 'open');
  assert.equal(issue.author.login, 'octo-user');
  assert.equal(issue.assignees.length, 1);
  assert.equal(issue.assignees[0]?.login, 'octo-user');
  assert.equal(issue.labels[0]?.color, 'FF0000');
  assert.equal(issue.milestone?.title, 'v1.0');
  assert.equal(issue.milestone?.state, 'open');
  assert.equal(issue.milestone?.dueOn, '2026-12-31');
  assert.equal(issue.dueOn, null);
  assert.equal(issue.isInternal, false);
  assert.equal(issue.stateReason, undefined);
  assert.equal(issue.commentsCount, 2);
  assert.equal(issue.url, 'https://gitcode.example.invalid/octo-org/demo-project/issues/42');
  assert.equal(issue.raw?.host, 'gitcode');
  assert.equal(issue.raw?.source, 'gitcode.rest');
});

test('issues.get accepts a non-numeric host issue number and validates bad ones', async () => {
  const h = gitcodeHarness([
    { path: `${REPO_PATH}/issues/ISS-42`, body: issueDto({ id: 43000, number: 'ISS-42' }) },
  ]);
  const issue = await h.provider.issues.get(REPO, 'ISS-42');
  assert.equal(issue.number, 'ISS-42');
  assert.equal(issue.uid, `${REPO}#ISS-42`);
  for (const bad of ['', '#42', '42/43', 'has space', 0, -1, 1.5]) {
    await assert.rejects(
      h.provider.issues.get(REPO, bad as number | string),
      (error: unknown) => error instanceof ValidationError,
    );
  }
  assert.equal(h.calls.length, 1);
});

test('issues.list reads the recorded first page and cursor', async () => {
  const h = gitcodeScenario('issue.list.page1');
  const page = await h.provider.issues.list(REPO, { state: 'all', limit: 2 });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'GET');
  assert.equal(h.calls[0]?.path, `${REPO_PATH}/issues`);
  assert.deepEqual(h.calls[0]?.query, { state: 'all', page: '1', per_page: '2' });
  assert.equal(page.items.length, 2);
  assert.equal(page.items[0]?.number, 42);
  assert.equal(page.items[0]?.state, 'open');
  assert.equal(page.items[0]?.commentsCount, 2);
  assert.equal(page.items[1]?.number, 40);
  assert.equal(page.items[1]?.state, 'closed');
  assert.ok(page.cursor?.startsWith('grb_'));
  const decoded = decodePageCursor(page.cursor ?? '', 'gitcode');
  assert.equal(decoded.page, 2);
  assert.equal(decoded.perPage, 2);
});

test('issues.list exposes filters and maps closed/unknown states', async () => {
  const h = gitcodeHarness([
    {
      path: `${REPO_PATH}/issues`,
      body: [
        issueDto({ number: 42, state: 'closed' }),
        issueDto({ id: 42041, number: 41, state: 'opened' }),
      ],
    },
  ]);
  const page = await h.provider.issues.list(REPO, {
    state: 'closed',
    labels: ['bug', '#docs'],
    assignee: { login: 'octo-user', id: '43' },
    since: '2026-11-01T00:00:00Z',
    search: 'fixture',
    order: { field: 'updated', direction: 'asc' },
    limit: 5,
  });
  const query = h.calls[0]?.query;
  assert.equal(query?.state, 'closed');
  assert.equal(query?.labels, 'bug,docs');
  assert.equal(query?.assignee, '43');
  assert.equal(query?.since, '2026-11-01T00:00:00Z');
  assert.equal(query?.search, 'fixture');
  assert.equal(query?.sort, 'updated_at');
  assert.equal(query?.direction, 'asc');
  assert.equal(query?.per_page, '5');
  assert.equal(page.items[0]?.state, 'closed');
  assert.equal(page.items[1]?.state, 'open');
});

test('issues.list validates the state before HTTP', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(
    h.provider.issues.list(REPO, { state: 'merged' as 'open' }),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(h.calls.length, 0);
});

test('issues.create uses the recorded fixture and the owner-only path', async () => {
  const h = gitcodeScenario('issue.create.ok');
  const issue = await h.provider.issues.create(REPO, {
    title: 'Fixture issue created',
    body: 'Created from the recorded fixture.',
  });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]?.method, 'POST');
  assert.equal(h.calls[0]?.path, '/repos/octo-org/issues');
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    repo: 'demo-project',
    title: 'Fixture issue created',
    body: 'Created from the recorded fixture.',
  });
  assert.equal(issue.number, 71);
  assert.equal(issue.state, 'open');
  assert.equal(issue.author.login, 'octo-user');
});

test('issues.create sends comma labels, a single assignee and milestone', async () => {
  const h = gitcodeHarness([
    {
      method: 'POST',
      path: '/repos/octo-org/issues',
      status: 201,
      body: issueDto({ id: 43043, number: 72 }),
    },
  ]);
  await h.provider.issues.create(REPO, {
    title: 'Created',
    body: 'Body',
    labels: ['bug', '#docs'],
    assignees: [{ login: 'octo-user' }],
    milestone: { number: 7 },
  });
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    repo: 'demo-project',
    title: 'Created',
    body: 'Body',
    labels: 'bug,docs',
    assignee: 'octo-user',
    milestone: 7,
  });
});

test('issues.create rejects unsupported fields and multiple assignees preflight', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(
    h.provider.issues.create(REPO, { title: 'Issue', dueOn: '2026-12-01' }),
    (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.capability, 'issues.dueDate');
      assert.equal(error.field, 'Issue.dueOn');
      return true;
    },
  );
  await assert.rejects(
    h.provider.issues.create(REPO, { title: 'Issue', isInternal: true }),
    (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.capability, 'issues.internal');
      assert.equal(error.field, 'Issue.isInternal');
      return true;
    },
  );
  await assert.rejects(
    h.provider.issues.create(REPO, {
      title: 'Issue',
      assignees: [{ login: 'a' }, { login: 'b' }],
    }),
    (error: unknown) => {
      assert.ok(error instanceof ValidationError);
      assert.match(error.message, /at most one assignee/);
      return true;
    },
  );
  await assert.rejects(
    h.provider.issues.create(REPO, { title: 'Issue', assignees: [{ id: '44' }] }),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(h.calls.length, 0);
});

test('issues.update PATCHes the owner path with repo and re-fetches', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42, state: 'closed', title: 'Renamed' }) },
  ]);
  const issue = await h.provider.issues.update(REPO, 42, {
    title: 'Renamed',
    body: 'New body',
    labels: ['bug', '#docs'],
    assignees: [{ login: 'octo-user' }],
    milestone: { id: '6001' },
    state: 'closed',
    stateReason: 'completed',
  });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0]?.method, 'PATCH');
  assert.equal(h.calls[0]?.path, OWNER_ISSUE_PATH);
  assertJsonCall(h.calls[0]);
  assert.deepEqual(parseJsonBody(h.calls[0]), {
    repo: 'demo-project',
    title: 'Renamed',
    body: 'New body',
    state: 'close',
    labels: 'bug,docs',
    assignee: 'octo-user',
    milestone: 6001,
  });
  assert.equal(h.calls[1]?.method, 'GET');
  assert.equal(h.calls[1]?.path, ISSUE_PATH);
  assert.equal(issue.state, 'closed');
  assert.equal(issue.title, 'Renamed');
});

test('issues.update validates unsupported fields, clearing and mismatched read-back', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(
    h.provider.issues.update(REPO, 42, { dueOn: '2026-12-01' }),
    (error: unknown) => error instanceof CapabilityUnsupportedError,
  );
  await assert.rejects(
    h.provider.issues.update(REPO, 42, { isInternal: true }),
    (error: unknown) => error instanceof CapabilityUnsupportedError,
  );
  await assert.rejects(
    h.provider.issues.update(REPO, 42, { milestone: null }),
    (error: unknown) => error instanceof ValidationError,
  );
  await assert.rejects(
    h.provider.issues.update(REPO, 42, {
      assignees: [{ login: 'a' }, { login: 'b' }],
    }),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(h.calls.length, 0);

  const mismatch = gitcodeHarness([
    { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42, state: 'opened' }) },
  ]);
  await assert.rejects(
    mismatch.provider.issues.update(REPO, 42, { state: 'closed' }),
    (error: unknown) => {
      assert.ok(error instanceof UpstreamError);
      assert.match(error.message, /issues\.update read back state "open" instead of "closed"/);
      return true;
    },
  );
  assert.equal(mismatch.calls.length, 2);
});

test('issues.close and reopen PATCH state aliases and verify read-back; close drops reason', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42, state: 'closed' }) },
    { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42, state: 'opened' }) },
  ]);
  const closed = await h.provider.issues.close(REPO, 42, 'not_planned');
  assert.equal(closed.state, 'closed');
  assert.equal(h.calls[0]?.operation, 'issues.close');
  assert.deepEqual(parseJsonBody(h.calls[0]), { repo: 'demo-project', state: 'close' });
  const reopened = await h.provider.issues.reopen(REPO, 42);
  assert.equal(reopened.state, 'open');
  assert.equal(h.calls[2]?.operation, 'issues.reopen');
  assert.deepEqual(parseJsonBody(h.calls[2]), { repo: 'demo-project', state: 'reopen' });
});

test('issues.close throws UpstreamError when the read-back state mismatches', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42, state: 'opened' }) },
  ]);
  await assert.rejects(h.provider.issues.close(REPO, 42), (error: unknown) => {
    assert.ok(error instanceof UpstreamError);
    assert.match(error.message, /issues\.close read back state "open" instead of "closed"/);
    return true;
  });
});

test('issues.setLabels updates collection endpoints and refreshes the issue', async () => {
  const h = gitcodeHarness([
    { method: 'PUT', path: `${ISSUE_PATH}/labels`, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42, labels: [{ id: 7001, name: 'bug' }] }) },
    { method: 'DELETE', path: `${ISSUE_PATH}/labels`, status: 204 },
    { path: ISSUE_PATH, body: issueDto({ number: 42, labels: [] }) },
  ]);
  const labelled = await h.provider.issues.setLabels(REPO, 42, ['bug', '#docs']);
  assert.equal(h.calls[0]?.method, 'PUT');
  assert.equal(h.calls[0]?.path, `${ISSUE_PATH}/labels`);
  assert.deepEqual(parseJsonBody(h.calls[0]), { labels: ['bug', 'docs'] });
  assert.equal(labelled.labels[0]?.name, 'bug');

  const cleared = await h.provider.issues.setLabels(REPO, 42, []);
  assert.equal(h.calls[2]?.method, 'DELETE');
  assert.equal(h.calls[2]?.path, `${ISSUE_PATH}/labels`);
  assert.deepEqual(cleared.labels, []);
  assert.equal(h.calls.length, 4);
});

test('issues.setAssignees sets one assignee or clears with null', async () => {
  const h = gitcodeHarness([
    { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42 }) },
    { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42, assignee: null }) },
  ]);
  await h.provider.issues.setAssignees(REPO, 42, [{ login: 'octo-user' }]);
  assert.deepEqual(parseJsonBody(h.calls[0]), { repo: 'demo-project', assignee: 'octo-user' });
  await h.provider.issues.setAssignees(REPO, 42, []);
  assert.deepEqual(parseJsonBody(h.calls[2]), { repo: 'demo-project', assignee: null });
  assert.equal(h.calls.length, 4);

  const blocked = gitcodeHarness([]);
  await assert.rejects(
    blocked.provider.issues.setAssignees(REPO, 42, [{ login: 'a' }, { login: 'b' }]),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(blocked.calls.length, 0);
});

test('issues.setMilestone resolves a selector, PATCHes then refreshes; clearing fails preflight', async () => {
  const h = gitcodeHarness([
    { path: MILESTONES_PATH, body: [{ id: 6001, number: 7, title: 'v1', state: 'active' }] },
    { method: 'PATCH', path: OWNER_ISSUE_PATH, body: {} },
    { path: ISSUE_PATH, body: issueDto({ number: 42 }) },
  ]);
  await h.provider.issues.setMilestone(REPO, 42, { title: 'v1' });
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[0]?.path, MILESTONES_PATH);
  assert.deepEqual(h.calls[0]?.query, MILESTONE_QUERY);
  assert.equal(h.calls[1]?.method, 'PATCH');
  assert.equal(h.calls[1]?.path, OWNER_ISSUE_PATH);
  assert.deepEqual(parseJsonBody(h.calls[1]), { repo: 'demo-project', milestone: 7 });
  assert.equal(h.calls[2]?.method, 'GET');

  const blocked = gitcodeHarness([]);
  await assert.rejects(
    blocked.provider.issues.setMilestone(REPO, 42, null),
    (error: unknown) => error instanceof ValidationError,
  );
  assert.equal(blocked.calls.length, 0);
});

test('issues.lock and issues.transfer are unsupported before HTTP', async () => {
  const h = gitcodeHarness([]);
  await assert.rejects(h.provider.issues.lock(REPO, 42, true), (error: unknown) => {
    assert.ok(error instanceof CapabilityUnsupportedError);
    assert.equal(error.capability, 'issues.lock');
    assert.equal(error.reason, 'unsupported');
    return true;
  });
  await assert.rejects(h.provider.issues.lock(REPO, 42, false), (error: unknown) => {
    assert.ok(error instanceof CapabilityUnsupportedError);
    return true;
  });
  await assert.rejects(
    h.provider.issues.transfer(REPO, 42, 'octo-org/other-project'),
    (error: unknown) => {
      assert.ok(error instanceof CapabilityUnsupportedError);
      assert.equal(error.capability, 'issues.transfer');
      assert.equal(error.reason, 'unsupported');
      return true;
    },
  );
  assert.equal(h.calls.length, 0);
});
