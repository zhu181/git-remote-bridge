import assert from 'node:assert/strict';
import { test } from 'node:test';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  GitLabAdapter,
  RecordedTransport,
  createHttpResponse,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type ProviderOptions,
  type RecordedExchange,
} from '../../../src/index.js';

// eslint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import { decodeCursor } from '../../../src/adapters/gitlab/gitlab-adapter.js';

/** A recorded exchange whose `body` may still be an unserialized value. */
type RawExchange = Omit<RecordedExchange, 'body' | 'query'> & {
  body?: unknown;
  query?: Record<string, string | number | boolean>;
};

const NOTE = {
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

const LABELS = [
  { id: 11, name: 'bug', color: '#D73A4A', description: 'broken' },
  { id: 12, name: 'api', color: '#00B8D9', description: null },
];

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

test('comments.list sends the limit as the GitLab per_page', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues/7/notes',
      query: { per_page: 2, page: 1 },
      status: 200,
      body: [NOTE],
    },
  ]);
  const page = await gitlab.comments.list(
    'acme/platform',
    { kind: 'issue', number: 7 },
    { limit: 2 },
  );
  assert.equal(page.items.length, 1);
  assert.equal(transport.calls[0]?.query?.['per_page'], 2);
  assert.equal(transport.calls[0]?.query?.['page'], 1);
});

test('comments.list without options keeps the default page size', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues/7/notes',
      query: { per_page: 30, page: 1 },
      status: 200,
      body: [NOTE],
    },
  ]);
  await gitlab.comments.list('acme/platform', { kind: 'issue', number: 7 });
  assert.equal(transport.calls[0]?.query?.['per_page'], 30);
  assert.equal(transport.calls[0]?.query?.['page'], 1);
});

test('comments.list carries the next-page cursor', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues/7/notes',
      query: { per_page: 1, page: 1 },
      status: 200,
      headers: { 'x-next-page': '2' },
      body: [NOTE],
    },
  ]);
  const page = await gitlab.comments.list(
    'acme/platform',
    { kind: 'issue', number: 7 },
    { limit: 1 },
  );
  assert.notEqual(page.cursor, undefined);
  assert.deepEqual(decodeCursor(page.cursor ?? ''), { page: 2, perPage: 1 });
});

test('a comments cursor round-trips into the next request', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues/7/notes',
      query: { per_page: 1, page: 1 },
      status: 200,
      headers: { 'x-next-page': '2' },
      body: [NOTE],
    },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues/7/notes',
      query: { per_page: 1, page: 2 },
      status: 200,
      body: [{ ...NOTE, id: 502 }],
    },
  ]);
  const first = await gitlab.comments.list(
    'acme/platform',
    { kind: 'issue', number: 7 },
    { limit: 1 },
  );
  const second = await gitlab.comments.list(
    'acme/platform',
    { kind: 'issue', number: 7 },
    first.cursor === undefined ? { limit: 1 } : { cursor: first.cursor },
  );
  assert.equal(second.items[0]?.id, '502');
  assert.equal(second.cursor, undefined);
  assert.equal(transport.calls[1]?.query?.['page'], 2);
  assert.equal(transport.calls[1]?.query?.['per_page'], 1);
});

test('the next-page cursor also honours a Link header with rel="next"', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/issues/7/notes',
      query: { per_page: 1, page: 1 },
      status: 200,
      headers: {
        link: '<https://gitlab.example/api/v4/projects/acme%2Fplatform/issues/7/notes?page=3&per_page=1>; rel="next"',
      },
      body: [NOTE],
    },
  ]);
  const page = await gitlab.comments.list(
    'acme/platform',
    { kind: 'issue', number: 7 },
    { limit: 1 },
  );
  assert.deepEqual(decodeCursor(page.cursor ?? ''), { page: 3, perPage: 1 });
});

test('labels.list sends the limit as the GitLab per_page', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 2, page: 1 },
      status: 200,
      body: LABELS,
    },
  ]);
  const page = await gitlab.labels.list('acme/platform', { limit: 2 });
  assert.equal(page.items.length, 2);
  assert.equal(transport.calls[0]?.query?.['per_page'], 2);
  assert.equal(transport.calls[0]?.query?.['page'], 1);
});

test('labels.list without options keeps the default page size', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100, page: 1 },
      status: 200,
      body: LABELS,
    },
  ]);
  await gitlab.labels.list('acme/platform');
  assert.equal(transport.calls[0]?.query?.['per_page'], 100);
  assert.equal(transport.calls[0]?.query?.['page'], 1);
});

test('labels.list carries the next-page cursor', async () => {
  const { adapter: gitlab } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 1, page: 1 },
      status: 200,
      headers: { 'x-next-page': '2' },
      body: [LABELS[0]],
    },
  ]);
  const page = await gitlab.labels.list('acme/platform', { limit: 1 });
  assert.deepEqual(decodeCursor(page.cursor ?? ''), { page: 2, perPage: 1 });
});

test('a labels cursor round-trips into the next request', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 1, page: 1 },
      status: 200,
      headers: { 'x-next-page': '2' },
      body: [LABELS[0]],
    },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 1, page: 2 },
      status: 200,
      body: [LABELS[1]],
    },
  ]);
  const first = await gitlab.labels.list('acme/platform', { limit: 1 });
  const second = await gitlab.labels.list(
    'acme/platform',
    first.cursor === undefined ? { limit: 1 } : { cursor: first.cursor },
  );
  assert.equal(second.items[0]?.id, '12');
  assert.equal(second.cursor, undefined);
  assert.equal(transport.calls[1]?.query?.['page'], 2);
  assert.equal(transport.calls[1]?.query?.['per_page'], 1);
});

test('a partial label page does not populate the label cache', async () => {
  const { adapter: gitlab, transport } = adapter([
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 1, page: 1 },
      status: 200,
      headers: { 'x-next-page': '2' },
      body: [LABELS[0]],
    },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels',
      query: { per_page: 100 },
      status: 200,
      body: LABELS,
    },
    {
      method: 'GET',
      path: '/projects/acme%2Fplatform/labels/12',
      status: 200,
      body: LABELS[1],
    },
  ]);
  await gitlab.labels.list('acme/platform', { limit: 1 });
  const label = await gitlab.labels.get('acme/platform', 'api');
  assert.equal(label.id, '12');
  // the partial page did not poison the cache: the full list was fetched again
  assert.equal(transport.calls.length, 3);
});

test('a malformed cursor is rejected before any request', async () => {
  const { adapter: gitlab, transport } = adapter([]);
  await assert.rejects(
    () =>
      gitlab.comments.list('acme/platform', { kind: 'issue', number: 7 }, { cursor: 'grb_%%%' }),
    /cursor/i,
  );
  await assert.rejects(() => gitlab.labels.list('acme/platform', { cursor: 'grb_%%%' }), /cursor/i);
  assert.equal(transport.calls.length, 0);
});

/** A transport that answers with a canned response carrying a host request id. */
class RequestIdTransport implements HttpTransport {
  readonly calls: HttpRequest[] = [];

  constructor(
    private readonly status: number,
    private readonly body: unknown,
    private readonly requestId: string,
  ) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return createHttpResponse({
      status: this.status,
      headers: {},
      body: JSON.stringify(this.body),
      attempts: 1,
      host: 'gitlab',
      requestId: this.requestId,
    });
  }

  rateLimit() {
    return { host: 'gitlab' as const, exhausted: false, observedAt: 0 };
  }

  async close(): Promise<void> {
    return Promise.resolve();
  }
}

test('the host request id lands in details.hostRequestId of a mapped error', async () => {
  const transport = new RequestIdTransport(404, { message: '404 Issue Not Found' }, 'req-42');
  const gitlab = new GitLabAdapter(
    {
      name: 'lab',
      host: 'gitlab',
      credential: { host: 'gitlab', token: 'glpat-secret', kind: 'pat' },
      apiBaseUrl: 'https://gitlab.example/api/v4',
      apiVersion: 'v4',
    },
    transport,
    {},
  );
  await assert.rejects(
    () => gitlab.issues.get('acme/platform', 99),
    (err: Error & { details?: { hostRequestId?: string } }) => {
      assert.equal(err.name, 'NotFoundError');
      assert.equal(err.details?.hostRequestId, 'req-42');
      return true;
    },
  );
});

test('the host request id of a list failure lands in details.hostRequestId', async () => {
  const transport = new RequestIdTransport(403, { message: '403 Forbidden' }, 'req-77');
  const gitlab = new GitLabAdapter(
    {
      name: 'lab',
      host: 'gitlab',
      credential: { host: 'gitlab', token: 'glpat-secret', kind: 'pat' },
      apiBaseUrl: 'https://gitlab.example/api/v4',
      apiVersion: 'v4',
    },
    transport,
    {},
  );
  await assert.rejects(
    () => gitlab.labels.list('acme/platform', { limit: 5 }),
    (err: Error & { details?: { hostRequestId?: string } }) => {
      assert.equal(err.name, 'PermissionError');
      assert.equal(err.details?.hostRequestId, 'req-77');
      return true;
    },
  );
});
