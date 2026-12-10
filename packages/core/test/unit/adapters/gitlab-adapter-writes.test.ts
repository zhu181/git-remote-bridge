/**
 * The write side of the GitLab adapter — the operations that change a resource.
 *
 * The adapter is driven through the recorded transport of S4; no network and
 * no mocked adapter methods.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  GitLabAdapter,
  RecordedTransport,
  type ProviderOptions,
  type RecordedExchange,
} from '../../../src/index.js';

/** A recorded exchange whose `body` may still be an unserialized value. */
type RawExchange = Omit<RecordedExchange, 'body' | 'query'> & {
  body?: unknown;
  query?: Record<string, string | number | boolean>;
};

const PROJECT = {
  id: 4219,
  path: 'platform',
  path_with_namespace: 'acme/platform',
  visibility: 'private',
  default_branch: 'main',
  archived: false,
  web_url: 'https://gitlab.com/acme/platform',
  namespace: { id: 9, path: 'acme', full_path: 'acme', kind: 'group' },
  issues_enabled: true,
  merge_requests_enabled: true,
  wiki_enabled: true,
};

const LABELS = [
  { id: 11, name: 'bug', color: '#D73A4A', description: 'a defect' },
  { id: 12, name: 'api', color: '#00B8D9', description: null },
];

const ISSUE = {
  id: 700,
  iid: 7,
  project_id: 4219,
  title: 'Crash on save',
  description: 'It crashes',
  state: 'opened',
  author: { id: 1, username: 'ada' },
  labels: ['bug'],
  created_at: '2026-03-01T09:00:00.000Z',
  updated_at: '2026-03-01T09:00:00.000Z',
  web_url: 'https://gitlab.com/acme/platform/-/issues/7',
  user_notes_count: 0,
};

const MR = {
  id: 900,
  iid: 42,
  project_id: 4219,
  title: 'Add the thing',
  description: 'please',
  state: 'opened',
  author: { id: 1, username: 'ada' },
  labels: ['bug'],
  source_branch: 'feature',
  target_branch: 'main',
  created_at: '2026-03-01T09:00:00.000Z',
  updated_at: '2026-03-01T09:00:00.000Z',
};

const NOTE = {
  id: 501,
  body: 'a note',
  author: { id: 1, username: 'ada' },
  created_at: '2026-03-01T09:00:00.000Z',
  updated_at: '2026-03-01T09:00:00.000Z',
  system: false,
  confidential: false,
  noteable_type: 'Issue',
  noteable_iid: 7,
};

function adapter(
  exchanges: readonly RawExchange[],
  options: ProviderOptions = {},
): { adapter: GitLabAdapter; transport: RecordedTransport } {
  const recorded: RecordedExchange[] = exchanges.map((exchange) => {
    const { body, query, ...rest } = exchange;
    return {
      ...rest,
      ...(query === undefined
        ? {}
        : {
            query: Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)])),
          }),
      ...(body === undefined
        ? {}
        : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    };
  });
  const transport = new RecordedTransport(recorded);
  const gitlab = new GitLabAdapter(
    {
      name: 'lab',
      host: 'gitlab',
      credential: { host: 'gitlab', token: 'glpat-secret', kind: 'pat' },
      apiBaseUrl: 'https://gitlab.example/api/v4',
      apiVersion: 'v4',
    },
    transport,
    options,
  );
  return { adapter: gitlab, transport };
}

test('pullRequests.list sends the GitLab merge-request filters', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests', status: 200, body: [MR] },
  ]);
  const page = await gitlab.pullRequests.list('acme/platform', {
    state: 'open',
    head: 'feature',
    base: 'main',
    labels: ['bug'],
    author: 'ada',
    draft: true,
    order: { field: 'updated', direction: 'desc' },
  });
  assert.equal(page.items[0]?.number, 42);
  const query = transport.calls[0]?.query ?? {};
  assert.equal(query['state'], 'open');
  assert.equal(query['source_branch'], 'feature');
  assert.equal(query['target_branch'], 'main');
  assert.equal(query['labels'], 'bug');
  assert.equal(query['author_username'], 'ada');
  assert.equal(query['wip'], 'yes');
  assert.equal(query['order_by'], 'updated_at');
  assert.equal(query['sort'], 'desc');
});

test('pullRequests.update writes the writable fields and re-fetches (W12)', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'PUT', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
    { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
  ]);
  const pr = await gitlab.pullRequests.update('acme/platform', 42, {
    title: 'New title',
    body: '',
    targetRef: 'release',
    isDraft: false,
    assignees: [{ id: '5' }],
  });
  assert.equal(pr.number, 42);
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), {
    title: 'New title',
    description: '',
    target_branch: 'release',
    draft: false,
    assignee_ids: [5],
  });
  assert.equal(transport.calls.length, 2);
});

test('pullRequests.requestReviewers writes reviewer_ids', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'PUT', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
    { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
  ]);
  await gitlab.pullRequests.requestReviewers('acme/platform', 42, [{ id: '9' }]);
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), { reviewer_ids: [9] });
});

test('pullRequests.setLabels resolves the names to numeric ids (W16)', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
    { method: 'PUT', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
    { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
  ]);
  await gitlab.pullRequests.setLabels('acme/platform', 42, ['bug']);
  assert.deepEqual(JSON.parse(String(transport.calls[1]?.body)), { labels: '11' });
});

test('pullRequests.setAssignees and setMilestone write the ids', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'PUT', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
    { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
    { method: 'PUT', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
    { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
  ]);
  await gitlab.pullRequests.setAssignees('acme/platform', 42, [{ id: '3' }]);
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), { assignee_ids: [3] });
  await gitlab.pullRequests.setMilestone('acme/platform', 42, null);
  assert.deepEqual(JSON.parse(String(transport.calls[2]?.body)), { milestone_id: null });
});

test('pullRequests.reopen sends state_event reopen', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'PUT', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
    { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: MR },
  ]);
  await gitlab.pullRequests.reopen('acme/platform', 42);
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), { state_event: 'reopen' });
});

test('issues.setLabels, setAssignees and setMilestone write the ids', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
    { method: 'PUT', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'PUT', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'PUT', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
  ]);
  await gitlab.issues.setLabels('acme/platform', 7, ['bug']);
  assert.deepEqual(JSON.parse(String(transport.calls[1]?.body)), { labels: '11' });
  await gitlab.issues.setAssignees('acme/platform', 7, [{ id: '4' }]);
  assert.deepEqual(JSON.parse(String(transport.calls[3]?.body)), { assignee_ids: [4] });
  await gitlab.issues.setMilestone('acme/platform', 7, null);
  assert.deepEqual(JSON.parse(String(transport.calls[5]?.body)), { milestone_id: null });
});

test('issues.reopen sends state_event reopen', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'PUT', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
  ]);
  await gitlab.issues.reopen('acme/platform', 7);
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), { state_event: 'reopen' });
});

test('issues.list sends the GitLab issue filters', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'GET', path: '/projects/acme%2Fplatform/issues', status: 200, body: [ISSUE] },
  ]);
  await gitlab.issues.list('acme/platform', {
    state: 'open',
    labels: ['bug'],
    assignee: { login: 'ada' },
    since: '2026-01-01T00:00:00.000Z',
    search: 'crash',
    order: { field: 'created', direction: 'asc' },
  });
  const query = transport.calls[0]?.query ?? {};
  assert.equal(query['scope'], 'all');
  assert.equal(query['state'], 'open');
  assert.equal(query['labels'], 'bug');
  assert.equal(query['assignee_username'], 'ada');
  assert.equal(query['updated_after'], '2026-01-01T00:00:00.000Z');
  assert.equal(query['search'], 'crash');
  assert.equal(query['order_by'], 'created_at');
  assert.equal(query['sort'], 'asc');
});

test('repos.create POSTs the project', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'POST', path: '/projects', status: 201, body: PROJECT },
  ]);
  const repo = await gitlab.repos.create({
    name: 'platform',
    description: 'd',
    visibility: 'private',
  });
  assert.equal(repo.name, 'platform');
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), {
    name: 'platform',
    path: 'platform',
    description: 'd',
    visibility: 'private',
    initialize_with_readme: false,
  });
});

test('labels.list returns the canonical labels', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
  ]);
  const page = await gitlab.labels.list('acme/platform');
  assert.equal(page.items.length, 2);
  assert.equal(page.items[0]?.color, 'D73A4A');
  assert.equal(page.items[0]?.uid, 'acme/platform#labels/bug');
});

test('labels.get accepts a numeric selector and labels.update writes the fields', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'GET', path: '/projects/acme%2Fplatform/labels/11', status: 200, body: LABELS[0] },
    {
      method: 'PUT',
      path: '/projects/acme%2Fplatform/labels/11',
      status: 200,
      body: { id: 11, name: 'defect', color: '#00B8D9', description: 'd' },
    },
  ]);
  const label = await gitlab.labels.get('acme/platform', '11');
  assert.equal(label.name, 'bug');
  const updated = await gitlab.labels.update('acme/platform', '11', {
    name: 'defect',
    color: '00b8d9',
    description: 'd',
  });
  assert.equal(updated.name, 'defect');
  assert.deepEqual(JSON.parse(String(transport.calls[1]?.body)), {
    new_name: 'defect',
    new_color: '#00B8D9',
    description: 'd',
  });
});

test('issues.create maps dueOn to due_date and isInternal to confidential — amendment 41', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'POST', path: '/projects/acme%2Fplatform/issues', status: 201, body: ISSUE },
    { method: 'GET', path: '/projects/acme%2Fplatform', status: 200, body: PROJECT },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
  ]);
  const issue = await gitlab.issues.create('acme/platform', {
    title: 'Crash on save',
    dueOn: '2026-05-18',
    isInternal: true,
  });
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), {
    title: 'Crash on save',
    description: '',
    due_date: '2026-05-18',
    confidential: true,
  });
  assert.equal(issue.dueOn, null); // the recorded issue carries none, so the map yields null
  assert.equal(issue.isInternal, false);
});

test('issues.update clears due_date when dueOn is null — amendment 41', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'PUT', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'GET', path: '/projects/acme%2Fplatform', status: 200, body: PROJECT },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
  ]);
  await gitlab.issues.update('acme/platform', 7, { dueOn: null, isInternal: false });
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), {
    due_date: '',
    confidential: false,
  });
});

test('labels.create ignores default — amendment 42', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'POST', path: '/projects/acme%2Fplatform/labels', status: 201, body: LABELS[0] },
  ]);
  await gitlab.labels.create('acme/platform', { name: 'bug', color: 'd73a4a', default: true });
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), {
    name: 'bug',
    color: '#D73A4A',
    description: '',
  });
});

test('labels.delete needs allowDestructive', async () => {
  const { adapter: gitlab, transport } = adapter([]);
  await assert.rejects(() => gitlab.labels.delete('acme/platform', '11'), /allowDestructive/);
  assert.equal(transport.calls.length, 0);

  const allowed = adapter(
    [{ method: 'DELETE', path: '/projects/acme%2Fplatform/labels/11', status: 204, body: '' }],
    { allowDestructive: true },
  );
  await allowed.adapter.labels.delete('acme/platform', '11');
  assert.equal(allowed.transport.calls.length, 1);
});

test('comments.create posts a note and comments.delete removes it', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'POST', path: '/projects/acme%2Fplatform/issues/7/notes', status: 201, body: NOTE },
  ]);
  const note = await gitlab.comments.create(
    'acme/platform',
    { kind: 'issue', number: 7 },
    { body: 'a note' },
  );
  assert.equal(note.id, '501');
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), {
    body: 'a note',
    confidential: false,
  });

  const allowed = adapter(
    [{ method: 'DELETE', path: '/projects/acme%2Fplatform/notes/501', status: 204, body: '' }],
    { allowDestructive: true },
  );
  await allowed.adapter.comments.delete('acme/platform', '501');
  assert.equal(allowed.transport.calls.length, 1);
});

test('a numeric project id is fetched once and cached', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'GET', path: '/projects/4219', status: 200, body: PROJECT },
    { method: 'GET', path: '/projects/4219/issues/7', status: 200, body: ISSUE },
    { method: 'GET', path: '/projects/4219/issues/7', status: 200, body: ISSUE },
  ]);
  const issue = await gitlab.issues.get('4219', 7);
  assert.equal(issue.repo.fullName, 'acme/platform');
  await gitlab.issues.get('4219', 7);
  assert.equal(transport.calls.length, 3);
});

test('an unknown actor and an unknown milestone are not-found errors', async () => {
  const { adapter: gitlab } = adapter([
    { method: 'GET', path: '/users', status: 200, body: [] },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/milestones',
      status: 200,
      body: [{ id: 31, iid: 2, title: 'v1', state: 'active' }],
    },
  ]);
  await assert.rejects(
    () => gitlab.issues.setAssignees('acme/platform', 7, [{ login: 'ghost' }]),
    /no GitLab user named ghost/,
  );
  await assert.rejects(
    () => gitlab.issues.setMilestone('acme/platform', 7, { title: 'nope' }),
    /no GitLab milestone matching the selector/,
  );
});

test('a milestone can be selected by its iid', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/milestones',
      status: 200,
      body: [{ id: 31, iid: 2, title: 'v1', state: 'active' }],
    },
    { method: 'PUT', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
  ]);
  await gitlab.issues.setMilestone('acme/platform', 7, { number: 2 });
  assert.deepEqual(JSON.parse(String(transport.calls[1]?.body)), { milestone_id: 31 });
});

test('the adapter reports the transport rate-limit state', () => {
  const { adapter: gitlab } = adapter([]);
  assert.ok(gitlab.rateLimit() !== undefined);
});
