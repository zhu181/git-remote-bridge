import assert from 'node:assert/strict';
import { test } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  GitLabAdapter,
  GITLAB_CAPABILITIES,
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
  namespace: { id: 77, path: 'acme', full_path: 'acme', kind: 'group', name: 'Acme' },
  issues_enabled: true,
  merge_requests_enabled: true,
  wiki_enabled: false,
};

const LABELS = [
  { id: 11, name: 'bug', color: '#D73A4A', description: 'broken' },
  { id: 12, name: 'api', color: '#00B8D9', description: null },
];

const ISSUE = {
  id: 9001,
  iid: 7,
  project_id: 4219,
  title: 'Crash on save',
  description: 'It crashes',
  state: 'opened',
  author: { id: 1, username: 'ada' },
  labels: ['bug', 'unlisted'],
  created_at: '2026-03-01T09:00:00.000Z',
  updated_at: '2026-03-01T09:00:00.000Z',
  web_url: 'https://gitlab.com/acme/platform/-/issues/7',
  user_notes_count: 0,
};

function adapter(
  exchanges: readonly RawExchange[],
  options: ProviderOptions = {},
): {
  adapter: GitLabAdapter;
  transport: RecordedTransport;
} {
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

test('capabilities report the GitLab set verbatim', () => {
  const { adapter: gitlab } = adapter([]);
  assert.equal(gitlab.capabilities(), GITLAB_CAPABILITIES);
  assert.equal(gitlab.capabilities().features['issues.lock'].support, 'unsupported');
  assert.equal(gitlab.capabilities().features['issues.transfer'].support, 'unsupported');
  assert.equal(gitlab.capabilities().features['issues.types'].support, 'partial');
});

test('repos.get addresses the project by URL-encoded path', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'GET', path: '/projects/acme%2Fplatform', status: 200, body: PROJECT },
  ]);
  const repo = await gitlab.repos.get('acme/platform');
  assert.equal(repo.id, '4219');
  assert.equal(repo.fullName, 'acme/platform');
  assert.equal(transport.calls.length, 1);
  assert.equal(transport.calls[0]?.path, '/projects/acme%2Fplatform');
});

test('repos.get addresses the project by numeric id and caches the project context', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'GET', path: '/projects/4219', status: 200, body: PROJECT },
    { method: 'GET', path: '/projects/4219/issues/7', status: 200, body: ISSUE },
  ]);
  await gitlab.repos.get('4219');
  const issue = await gitlab.issues.get('4219', 7);
  assert.equal(issue.uid, 'acme/platform#7');
  assert.equal(transport.calls.length, 2);
});

test('issue labels resolve through one cached project label list', async () => {
  const { adapter: gitlab, transport } = adapter(
    [
      { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
      {
        method: 'GET',
        path: '/projects/acme%2Fplatform/labels',
        query: { per_page: 100 },
        status: 200,
        body: LABELS,
      },
      {
        method: 'GET',
        path: '/projects/acme%2Fplatform/issues/8',
        status: 200,
        body: { ...ISSUE, iid: 8, labels: ['api', 'other'] },
      },
    ],
    { includeRaw: true },
  );
  const first = await gitlab.issues.get('acme/platform', 7);
  assert.equal(first.labels[0]?.name, 'bug');
  assert.equal(first.labels[0]?.color, 'D73A4A');
  assert.equal(first.labels[1]?.color, null);
  const second = await gitlab.issues.get('acme/platform', 8);
  assert.equal(second.labels[0]?.name, 'api');
  // one label-list fetch for both reads
  const labelFetches = transport.calls.filter((c) => c.path === '/projects/acme%2Fplatform/labels');
  assert.equal(labelFetches.length, 1);
  assert.equal(transport.calls.length, 3);
});

test('issues.get without includeRaw synthesizes partial labels and never fetches the list (spec 02 §5.6)', async () => {
  const { adapter: gitlab, transport } = adapter(
    [{ method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE }],
    {},
  );
  const issue = await gitlab.issues.get('acme/platform', 7);
  assert.deepEqual(
    issue.labels.map((l) => l.name),
    ['bug', 'unlisted'],
  );
  assert.equal(issue.labels[0]?.color, null);
  assert.equal(issue.raw, undefined);
  assert.equal(transport.calls.length, 1);
});

test('issues.list pages through the x-next-page header', async () => {
  const issue2 = { ...ISSUE, iid: 8 };
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues',
      query: { scope: 'all', state: 'all', per_page: 1, page: 1 },
      status: 200,
      headers: { 'x-next-page': '2' },
      body: [ISSUE],
    },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues',
      query: { scope: 'all', state: 'all', per_page: 1, page: 2 },
      status: 200,
      body: [issue2],
    },
  ]);
  const first = await gitlab.issues.list('acme/platform', { limit: 1 });
  assert.deepEqual(
    first.items.map((i) => i.number),
    [7],
  );
  assert.notEqual(first.cursor, undefined);
  const second = await gitlab.issues.list(
    'acme/platform',
    first.cursor === undefined ? { limit: 1 } : { limit: 1, cursor: first.cursor },
  );
  assert.deepEqual(
    second.items.map((i) => i.number),
    [8],
  );
  assert.equal(second.cursor, undefined);
  assert.equal(transport.calls.length, 2);
});

test('a malformed cursor is rejected before any request', async () => {
  const { adapter: gitlab, transport } = adapter([]);
  await assert.rejects(() => gitlab.issues.list('acme/platform', { cursor: 'grb_%%%' }), /cursor/i);
  assert.equal(transport.calls.length, 0);
});

test('issues.close sends state_event close and re-fetches (W8, W12)', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
    {
      method: 'PUT',
      path: '/projects/acme%2Fplatform/issues/7',
      status: 200,
      body: { state_event: 'close' },
    },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
  ]);
  await gitlab.issues.get('acme/platform', 7);
  const closed = await gitlab.issues.close('acme/platform', 7);
  assert.equal(closed.number, 7);
  const put = transport.calls[1];
  assert.equal(put?.method, 'PUT');
  assert.deepEqual(JSON.parse(String(put?.body)), { state_event: 'close' });
  assert.equal(transport.calls.length, 3);
});

test('unsupported capabilities raise before any request (spec 04 §6)', async () => {
  const { adapter: gitlab, transport } = adapter([]);
  await assert.rejects(() => gitlab.issues.lock('acme/platform', 7, true), /issues\.lock/);
  await assert.rejects(
    () => gitlab.issues.transfer('acme/platform', 7, 'other/repo'),
    /issues\.transfer/,
  );
  await assert.rejects(
    () => gitlab.issues.close('acme/platform', 7, 'completed'),
    /issues\.closeReason/,
  );
  await assert.rejects(
    () =>
      gitlab.comments.create(
        'acme/platform',
        { kind: 'issue', number: 7 },
        { body: 'x', inReplyToId: '9' },
      ),
    /comments\.replies/,
  );
  await assert.rejects(
    () =>
      adapter([], { allowDestructive: true }).adapter.pullRequests.merge('acme/platform', 7, {
        method: 'rebase',
      }),
    /mergeRebase/,
  );
  assert.equal(transport.calls.length, 0);
});

test('merge requires allowDestructive (W13)', async () => {
  const { adapter: gitlab, transport } = adapter([]);
  await assert.rejects(
    () => gitlab.pullRequests.merge('acme/platform', 42, { commitMessage: 'm' }),
    (err: Error) => {
      assert.equal(err.name, 'CapabilityUnsupportedError');
      assert.match(err.message, /allowDestructive/);
      return true;
    },
  );
  assert.equal(transport.calls.length, 0);
});

test('repos.delete archives first and requires allowDestructive (degrade)', async () => {
  const { adapter: gitlab, transport } = adapter([]);
  await assert.rejects(() => gitlab.repos.delete('acme/platform'), /allowDestructive/);
  assert.equal(transport.calls.length, 0);

  const allowed = adapter(
    [
      { method: 'POST', path: '/projects/acme%2Fplatform/archive', status: 200, body: PROJECT },
      { method: 'DELETE', path: '/projects/acme%2Fplatform', status: 202, body: '' },
    ],
    { allowDestructive: true },
  );
  await allowed.adapter.repos.delete('acme/platform');
  assert.equal(allowed.transport.calls.length, 2);
});

test('labels.write resolves names to numeric ids (W16) and prefixes colors (W9)', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
    {
      method: 'PUT',
      path: '/projects/acme%2Fplatform/issues/7',
      status: 200,
      body: { labels: '11,12' },
    },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
  ]);
  await gitlab.issues.setLabels('acme/platform', 7, ['bug', 'api']);
  const put = transport.calls[1];
  assert.deepEqual(JSON.parse(String(put?.body)), { labels: '11,12' });
  assert.equal(transport.calls.length, 3);
});

test('labels.create uppercases and # prefixes the color', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'POST',
      path: '/projects/acme%2Fplatform/labels',
      status: 201,
      body: { id: 13, name: 'docs', color: '#AABBCC', description: '' },
    },
  ]);
  const label = await gitlab.labels.create('acme/platform', { name: 'docs', color: 'aabbcc' });
  assert.equal(label.color, 'AABBCC');
  const post = transport.calls[0];
  assert.deepEqual(JSON.parse(String(post?.body)), {
    name: 'docs',
    color: '#AABBCC',
    description: '',
  });
});

test('a 404 maps to a normalized not-found error', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues/99',
      status: 404,
      body: { message: '404 Issue Not Found' },
    },
  ]);
  await assert.rejects(
    () => gitlab.issues.get('acme/platform', 99),
    (
      err: Error & {
        code?: string;
        host?: string;
        remote?: string;
        operation?: string;
        status?: number;
      },
    ) => {
      assert.equal(err.name, 'NotFoundError');
      assert.equal(err.code, 'not_found');
      assert.equal(err.host, 'gitlab');
      assert.equal(err.remote, 'lab');
      assert.equal(err.operation, 'issues.get');
      assert.equal(err.status, 404);
      return true;
    },
  );
});

test('a 401 maps to an auth error', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform',
      status: 401,
      body: { message: '401 Unauthorized' },
    },
  ]);
  await assert.rejects(
    () => gitlab.repos.get('acme/platform'),
    (err: Error & { code?: string; status?: number }) => {
      assert.equal(err.name, 'AuthError');
      assert.equal(err.code, 'auth_failed');
      assert.equal(err.status, 401);
      return true;
    },
  );
});

test('a 429 maps to a rate-limit error', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform',
      status: 429,
      body: { message: 'Retry later' },
    },
  ]);
  await assert.rejects(
    () => gitlab.repos.get('acme/platform'),
    (err: Error & { code?: string; status?: number }) => {
      assert.equal(err.name, 'RateLimitError');
      assert.equal(err.code, 'rate_limited');
      assert.equal(err.status, 429);
      return true;
    },
  );
});

test('a GitLab 403 that says "Retry later" is a rate-limit error (amendment 24)', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform',
      status: 403,
      body: { message: 'Retry later' },
    },
  ]);
  await assert.rejects(
    () => gitlab.repos.get('acme/platform'),
    (err: Error & { code?: string; status?: number }) => {
      assert.equal(err.name, 'RateLimitError');
      assert.equal(err.code, 'rate_limited');
      assert.equal(err.status, 403);
      return true;
    },
  );
});

test('a 403 without a rate-limit signal is a permission error', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform',
      status: 403,
      body: { message: '403 Forbidden' },
    },
  ]);
  await assert.rejects(
    () => gitlab.repos.get('acme/platform'),
    (err: Error & { code?: string; status?: number }) => {
      assert.equal(err.name, 'PermissionError');
      assert.equal(err.code, 'permission_denied');
      assert.equal(err.status, 403);
      return true;
    },
  );
});

test('a 409 maps to a conflict error', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform',
      status: 409,
      body: { message: '409 Conflict' },
    },
  ]);
  await assert.rejects(
    () => gitlab.repos.get('acme/platform'),
    (err: Error & { code?: string; status?: number }) => {
      assert.equal(err.name, 'ConflictError');
      assert.equal(err.code, 'conflict');
      assert.equal(err.status, 409);
      return true;
    },
  );
});

test('a 500 maps to a host-unavailable error', async () => {
  const { adapter: gitlab } = adapter([
    { method: 'GET', path: '/projects/acme%2Fplatform', status: 500, body: { message: 'boom' } },
  ]);
  await assert.rejects(
    () => gitlab.repos.get('acme/platform'),
    (err: Error & { code?: string; status?: number }) => {
      assert.equal(err.name, 'HostUnavailableError');
      assert.equal(err.code, 'host_unavailable');
      assert.equal(err.status, 500);
      return true;
    },
  );
});

test('an unmatched request fails with ENOMATCH, never the network', async () => {
  const { adapter: gitlab } = adapter([
    { method: 'GET', path: '/projects/other%2Frepo', status: 200, body: PROJECT },
  ]);
  // The transport failure is translated into the canonical taxonomy — same contract as GitHub
  // (chapter 06 §9.2/§10); the miss is a 'network' failure, and the recorded-exchange text
  // survives in the message and in the details (chapter 05 §8 / chapter 09 §4.3).
  await assert.rejects(
    () => gitlab.repos.get('acme/platform'),
    (err: Error & { name?: string; details?: { code?: string } }) => {
      assert.equal(err.name, 'NetworkError');
      assert.match(err.message, /ENOMATCH/);
      assert.equal(err.details?.code, 'ENOMATCH');
      return true;
    },
  );
});

test('repositoryCapabilities reports the project flags (spec 04 §5.2)', async () => {
  const { adapter: gitlab } = adapter([
    { method: 'GET', path: '/projects/acme%2Fplatform', status: 200, body: PROJECT },
  ]);
  const capabilities = await gitlab.repositoryCapabilities('acme/platform');
  assert.deepEqual(capabilities.features, {
    issues: true,
    pullRequests: true,
    labels: true,
    milestones: true,
    discussions: true,
    wiki: false,
  });
  assert.deepEqual(capabilities.unavailable, [
    { feature: 'wiki', reason: 'disabled in the GitLab project settings' },
  ]);
});

test('comments.list uses the issue notes path and maps parents', async () => {
  const note = {
    id: 501,
    body: 'hi',
    author: { id: 2, username: 'bob' },
    created_at: '2026-03-02T09:00:00.000Z',
    updated_at: '2026-03-02T09:00:00.000Z',
    system: false,
    confidential: false,
    noteable_type: 'Issue',
    noteable_iid: 7,
  };
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues/7/notes',
      query: { per_page: 30, sort: 'asc', order_by: 'created_at' },
      status: 200,
      body: [note],
    },
  ]);
  const page = await gitlab.comments.list('acme/platform', { kind: 'issue', number: 7 });
  assert.equal(page.items[0]?.parent.kind, 'issue');
  assert.equal(page.items[0]?.url, null); // project web URL unknown without a numeric id
  assert.equal(transport.calls.length, 1);
});

test('comments.update PUTs the project-level notes path and re-fetches', async () => {
  const note = { id: 501, body: 'edited', noteable_type: 'Issue', noteable_iid: 7 };
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'PUT',
      path: '/projects/acme%2Fplatform/notes/501',
      status: 200,
      body: { body: 'edited' },
    },
    { method: 'GET', path: '/projects/acme%2Fplatform/notes/501', status: 200, body: note },
  ]);
  const comment = await gitlab.comments.update('acme/platform', '501', { body: 'edited' });
  assert.equal(comment.body, 'edited');
  assert.equal(transport.calls.length, 2);
});

test('labels.get resolves a name to the numeric label path (W16)', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
    { method: 'GET', path: '/projects/acme%2Fplatform/labels/11', status: 200, body: LABELS[0] },
  ]);
  const label = await gitlab.labels.get('acme/platform', 'bug');
  assert.equal(label.id, '11');
  assert.equal(transport.calls.length, 2);
});

test('labels.get rejects an unknown name without inventing an id', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
  ]);
  await assert.rejects(
    () => gitlab.labels.get('acme/platform', 'nope'),
    /no GitLab label named nope/,
  );
  assert.equal(transport.calls.length, 1);
});

test('pullRequests.create maps assignees via GET /users (W2) and re-fetches', async () => {
  const mr = {
    id: 8100,
    iid: 42,
    title: 't',
    state: 'opened',
    source_branch: 'f',
    target_branch: 'main',
    created_at: '2026-03-01T09:00:00.000Z',
    updated_at: '2026-03-01T09:00:00.000Z',
  };
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/users',
      query: { username: 'bob' },
      status: 200,
      body: [{ id: 2, username: 'bob' }],
    },
    { method: 'POST', path: '/projects/acme%2Fplatform/merge_requests', status: 201, body: mr },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/merge_requests/42',
      status: 200,
      body: { ...mr, iid: 42 },
    },
  ]);
  const pr = await gitlab.pullRequests.create('acme/platform', {
    title: 't',
    sourceRef: 'f',
    targetRef: 'main',
    assignees: [{ login: 'bob' }],
  });
  assert.equal(pr.number, 42);
  const post = transport.calls[1];
  assert.deepEqual(JSON.parse(String(post?.body)), {
    source_branch: 'f',
    target_branch: 'main',
    title: 't',
    description: '',
    draft: false,
    assignee_ids: [2],
  });
});

test('issues.create resolves a milestone by title (W2)', async () => {
  const issue = {
    id: 9002,
    iid: 8,
    title: 'x',
    state: 'opened',
    created_at: '2026-03-01T09:00:00.000Z',
    updated_at: '2026-03-01T09:00:00.000Z',
  };
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/milestones',
      query: { title: 'v1' },
      status: 200,
      body: [{ id: 31, iid: 3, title: 'v1', state: 'active' }],
    },
    { method: 'POST', path: '/projects/acme%2Fplatform/issues', status: 201, body: issue },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/8', status: 200, body: issue },
  ]);
  const created = await gitlab.issues.create('acme/platform', {
    title: 'x',
    milestone: { title: 'v1' },
  });
  assert.equal(created.number, 8);
  const post = transport.calls[1];
  assert.deepEqual(JSON.parse(String(post?.body)), {
    title: 'x',
    description: '',
    confidential: false,
    milestone_id: 31,
  });
});

test('setMilestone(null) clears the milestone', async () => {
  const issue = {
    id: 9002,
    iid: 8,
    title: 'x',
    state: 'opened',
    created_at: '2026-03-01T09:00:00.000Z',
    updated_at: '2026-03-01T09:00:00.000Z',
  };
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'PUT',
      path: '/projects/acme%2Fplatform/issues/8',
      status: 200,
      body: { milestone_id: null },
    },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/8', status: 200, body: issue },
  ]);
  await gitlab.issues.setMilestone('acme/platform', 8, null);
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), { milestone_id: null });
  assert.equal(transport.calls.length, 2);
});

test('repos.list scopes membership and groups and filters client-side', async () => {
  const other = { ...PROJECT, id: 1, path: 'other', path_with_namespace: 'acme/other' };
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects',
      query: { membership: true, per_page: 30 },
      status: 200,
      body: [PROJECT, other],
    },
  ]);
  const page = await gitlab.repos.list({ query: 'platform' });
  assert.deepEqual(
    page.items.map((r) => r.name),
    ['platform'],
  );
  assert.equal(transport.calls[0]?.path, '/projects');

  const scoped = adapter([
    {
      method: 'GET',
      path: '/groups/acme/projects',
      query: { per_page: 30 },
      status: 200,
      body: [PROJECT],
    },
  ]);
  const groupPage = await scoped.adapter.repos.list({ account: 'acme' });
  assert.deepEqual(
    groupPage.items.map((r) => r.fullName),
    ['acme/platform'],
  );

  const owned = adapter([
    {
      method: 'GET',
      path: '/projects',
      query: { owned: true, per_page: 30 },
      status: 200,
      body: [PROJECT],
    },
  ]);
  const ownedPage = await owned.adapter.repos.list({ scope: 'owned' });
  assert.equal(ownedPage.items.length, 1);
});

test('repos.archive and unarchive POST the dedicated endpoints', async () => {
  const archived = adapter([
    {
      method: 'POST',
      path: '/projects/acme%2Fplatform/archive',
      status: 201,
      body: { ...PROJECT, archived: true },
    },
  ]);
  const repo = await archived.adapter.repos.archive('acme/platform');
  assert.equal(repo.isArchived, true);
  assert.equal(archived.transport.calls.length, 1);

  const unarchived = adapter([
    { method: 'POST', path: '/projects/acme%2Fplatform/unarchive', status: 201, body: PROJECT },
  ]);
  const restored = await unarchived.adapter.repos.unarchive('acme/platform');
  assert.equal(restored.isArchived, false);
});

test('repos.update PUTs the writable fields and re-fetches (W12)', async () => {
  const { adapter: gitlab, transport } = adapter([
    { method: 'PUT', path: '/projects/acme%2Fplatform', status: 200, body: { description: 'new' } },
    { method: 'GET', path: '/projects/acme%2Fplatform', status: 200, body: PROJECT },
  ]);
  const repo = await gitlab.repos.update('acme/platform', { description: 'new' });
  assert.equal(repo.description, null); // the re-fetched fixture has no description
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), { description: 'new' });
  assert.equal(transport.calls.length, 2);
});

test('pullRequests.close sends state_event close', async () => {
  const mr = {
    id: 8100,
    iid: 42,
    title: 't',
    state: 'closed',
    source_branch: 'f',
    target_branch: 'main',
    created_at: '2026-03-01T09:00:00.000Z',
    updated_at: '2026-03-01T09:00:00.000Z',
  };
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'PUT',
      path: '/projects/acme%2Fplatform/merge_requests/42',
      status: 200,
      body: { state_event: 'close' },
    },
    { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: mr },
  ]);
  const pr = await gitlab.pullRequests.close('acme/platform', 42);
  assert.equal(pr.state, 'closed');
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), { state_event: 'close' });
});

test('pullRequests.merge requires allowDestructive and PUTs the merge endpoint', async () => {
  const mr = {
    id: 8100,
    iid: 42,
    title: 't',
    state: 'merged',
    source_branch: 'f',
    target_branch: 'main',
    created_at: '2026-03-01T09:00:00.000Z',
    updated_at: '2026-03-01T09:00:00.000Z',
  };
  const { adapter: gitlab, transport } = adapter(
    [
      {
        method: 'PUT',
        path: '/projects/acme%2Fplatform/merge_requests/42/merge',
        status: 200,
        body: { merge_commit_message: 'm', squash: true },
      },
      { method: 'GET', path: '/projects/acme%2Fplatform/merge_requests/42', status: 200, body: mr },
    ],
    { allowDestructive: true },
  );
  const pr = await gitlab.pullRequests.merge('acme/platform', 42, {
    commitMessage: 'm',
    method: 'squash',
  });
  assert.equal(pr.state, 'merged');
  const put = transport.calls[0];
  assert.deepEqual(JSON.parse(String(put?.body)), { merge_commit_message: 'm', squash: true });
  assert.equal(transport.calls.length, 2);
});

test('issues.update drops unsupported stateReason silently (W4)', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'PUT',
      path: '/projects/acme%2Fplatform/issues/7',
      status: 200,
      body: { title: 'new' },
    },
    { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
  ]);
  await gitlab.issues.update('acme/platform', 7, { title: 'new', stateReason: 'not_planned' });
  assert.deepEqual(JSON.parse(String(transport.calls[0]?.body)), { title: 'new' });
  assert.equal(transport.calls.length, 2);
});

test('raw payloads are untouched, tokens never appear in requests', async () => {
  const { adapter: gitlab, transport } = adapter(
    [
      { method: 'GET', path: '/projects/acme%2Fplatform/issues/7', status: 200, body: ISSUE },
      {
        method: 'GET',
        path: '/projects/acme%2Fplatform/labels',
        query: { per_page: 100 },
        status: 200,
        body: LABELS,
      },
    ],
    { includeRaw: true },
  );
  const issue = await gitlab.issues.get('acme/platform', 7);
  assert.deepEqual(issue.raw?.payload, ISSUE);
  for (const call of transport.calls) {
    const serialized = JSON.stringify(call);
    assert.equal(serialized.includes('glpat-secret'), false);
  }
});
