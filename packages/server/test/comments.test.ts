/**
 * The comment routes — spec chapter 08 §7.5.
 */

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import {
  installRecordedFetch,
  loadFixtures,
  type RecordedFetch,
} from './support/recorded-fetch.js';
import { startTestServer, type TestServer } from './support/harness.js';

let server: TestServer;
let recorded: RecordedFetch;

before(async () => {
  recorded = installRecordedFetch(loadFixtures('github-comments'));
  server = await startTestServer();
});

after(async () => {
  await server.close();
  recorded.restore();
});

test('GET /v1/repos/{owner}/{repo}/comments lists the comments of an item (spec 08 §7.5)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/comments?kind=issue&number=3');

  assert.equal(response.status, 200);
  const body = response.json() as { items: Array<{ id: string; body: string }> };
  assert.equal(body.items.length, 2);
  assert.equal(typeof body.items[0]?.id, 'string');
});

test('GET /v1/repos/{owner}/{repo}/comments without a kind is refused (spec 08 §7.5)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/comments');

  assert.equal(response.status, 400);
  const body = response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'bad_request');
});

test('GET /v1/repos/{owner}/{repo}/issues/{number}/comments is the read-only alias (spec 08 §7.5)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/issues/3/comments');

  assert.equal(response.status, 200);
  const body = response.json() as { items: unknown[] };
  assert.equal(body.items.length, 2);
});

test('GET /v1/repos/{owner}/{repo}/comments/{commentId} answers one comment (spec 08 §7.5)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/comments/4242');

  assert.equal(response.status, 200);
  const body = response.json() as { id: string; body: string };
  assert.equal(body.id, '4242');
  assert.equal(body.body, 'Looks good to me');
});

test('POST /v1/repos/{owner}/{repo}/comments creates a comment (spec 08 §7.5)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/comments', {
    body: { kind: 'issue', number: 3, body: 'A new comment' },
  });

  assert.equal(response.status, 201);
  const body = response.json() as { id: string; body: string };
  assert.equal(body.id, '4244');
  assert.equal(body.body, 'A new comment');
});

test('PATCH /v1/repos/{owner}/{repo}/comments/{commentId} updates a comment (spec 08 §7.5)', async () => {
  const response = await server.request('PATCH', '/v1/repos/octo/demo/comments/4242', {
    body: { body: 'An edited comment' },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { id: string; body: string };
  assert.equal(body.body, 'An edited comment');
});

test('DELETE /v1/repos/{owner}/{repo}/comments/{commentId} is gated (spec 08 §6.3)', async () => {
  const response = await server.request('DELETE', '/v1/repos/octo/demo/comments/4242');

  assert.equal(response.status, 501);
  const body = response.json() as { error: { code: string; details?: { reason?: string } } };
  assert.equal(body.error.code, 'unsupported_capability');
  assert.equal(body.error.details?.reason, 'disabled');
});

test('DELETE /v1/repos/{owner}/{repo}/comments/{commentId} runs with the header (spec 08 §6.3)', async () => {
  const response = await server.request('DELETE', '/v1/repos/octo/demo/comments/4242', {
    headers: { 'X-GitRemote-Allow-Destructive': 'true' },
  });

  assert.equal(response.status, 204);
  assert.equal(response.text, '');
});
