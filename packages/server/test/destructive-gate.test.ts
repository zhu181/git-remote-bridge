/**
 * The destructive gate against the route table — spec chapter 08 §6.3, §7 and amendment 38.
 *
 * The operations the SDK treats as destructive (`repos.delete`, `pullRequests.merge`,
 * `comments.delete`, `labels.delete`) must be exactly the routes the server gates on
 * `X-GitRemote-Allow-Destructive: true`.
 */

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import {
  installRecordedFetch,
  loadFixtures,
  type RecordedFetch,
} from './support/recorded-fetch.js';
import { startTestServer, type TestServer } from './support/harness.js';
import { ROUTES, type RouteDefinition } from '../src/routes/index.js';

/** The destructive operations of the SDK — chapter 04 §7 W13 and amendment 38. */
const DESTRUCTIVE_OPERATIONS = [
  'repos.delete',
  'pullRequests.merge',
  'comments.delete',
  'labels.delete',
] as const;

/** The routes chapter 08 §7 marks destructive, in the order of the route table. */
const DESTRUCTIVE_ROUTES: readonly { method: string; path: string; operation: string }[] = [
  { method: 'DELETE', path: '/v1/repos/{owner}/{repo}', operation: 'repos.delete' },
  {
    method: 'POST',
    path: '/v1/repos/{owner}/{repo}/pulls/{number}/merge',
    operation: 'pullRequests.merge',
  },
  {
    method: 'DELETE',
    path: '/v1/repos/{owner}/{repo}/comments/{commentId}',
    operation: 'comments.delete',
  },
  { method: 'DELETE', path: '/v1/repos/{owner}/{repo}/labels/{label}', operation: 'labels.delete' },
];

/** The shape of a route this test compares — the table rows only. */
function rowsOf(routes: readonly RouteDefinition[]): {
  method: string;
  path: string;
  operation: string;
}[] {
  return routes.map((route) => ({
    method: route.method,
    path: route.path,
    operation: route.operation ?? '',
  }));
}

test('the route table gates exactly the destructive operations (spec 08 §7, amendment 38)', () => {
  const gated = rowsOf(ROUTES.filter((route) => route.destructive === true));

  assert.deepEqual([...gated].sort(byRow), [...DESTRUCTIVE_ROUTES].sort(byRow));
  for (const row of gated) {
    assert.ok(
      (DESTRUCTIVE_OPERATIONS as readonly string[]).includes(row.operation),
      `${row.method} ${row.path} is gated but ${row.operation} is not a destructive operation`,
    );
  }
});

test('every destructive route of the table is gated on the header (spec 08 §6.3)', () => {
  for (const expected of DESTRUCTIVE_ROUTES) {
    const route = ROUTES.find(
      (candidate) => candidate.method === expected.method && candidate.path === expected.path,
    );
    assert.ok(route !== undefined, `${expected.method} ${expected.path} is missing from the table`);
    assert.equal(route.destructive, true, `${expected.method} ${expected.path} is not gated`);
    assert.equal(route.operation, expected.operation);
  }
});

let server: TestServer;
let recorded: RecordedFetch;

before(async () => {
  recorded = installRecordedFetch(loadFixtures('github-pulls'));
  server = await startTestServer();
});

after(async () => {
  await server.close();
  recorded.restore();
});

/** The one destructive request per gated route, against the default remote. */
const REQUESTS: readonly { operation: string; method: string; path: string; body?: unknown }[] = [
  { operation: 'repos.delete', method: 'DELETE', path: '/v1/repos/octo/demo' },
  {
    operation: 'pullRequests.merge',
    method: 'POST',
    path: '/v1/repos/octo/demo/pulls/7/merge',
    body: { method: 'merge' },
  },
  { operation: 'comments.delete', method: 'DELETE', path: '/v1/repos/octo/demo/comments/400' },
  { operation: 'labels.delete', method: 'DELETE', path: '/v1/repos/octo/demo/labels/bug' },
];

for (const request of REQUESTS) {
  test(`${request.operation} is refused without the destructive header (spec 08 §6.3)`, async () => {
    const response = await server.request(request.method, request.path, { body: request.body });

    assert.equal(response.status, 501);
    const body = response.json() as {
      error: { code: string; details?: { reason?: string } };
    };
    assert.equal(body.error.code, 'unsupported_capability');
    assert.equal(body.error.details?.reason, 'disabled');
    assert.equal(response.headers.get('x-gitremote-error-code'), 'unsupported_capability');
  });
}

test('the merge runs with the destructive header (spec 08 §6.3)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/pulls/7/merge', {
    body: { method: 'merge' },
    headers: { 'X-GitRemote-Allow-Destructive': 'true' },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { number: number };
  assert.equal(body.number, 7);
});

/** The sort key of a route row. */
function byRow(
  left: { method: string; path: string },
  right: { method: string; path: string },
): number {
  return `${left.method} ${left.path}`.localeCompare(`${right.method} ${right.path}`);
}
