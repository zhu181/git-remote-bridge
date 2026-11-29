/**
 * The pull-request routes — spec chapter 08 §7.3.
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
  recorded = installRecordedFetch(loadFixtures('github-pulls'));
  server = await startTestServer();
});

after(async () => {
  await server.close();
  recorded.restore();
});

test('GET /v1/repos/{owner}/{repo}/pulls lists the pull requests (spec 08 §7.3)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/pulls');

  assert.equal(response.status, 200);
  const body = response.json() as { items: Array<{ number: number; title: string }> };
  assert.equal(body.items.length, 2);
  assert.equal(body.items[0]?.number, 7);
  assert.equal(body.items[0]?.title, 'Add the server');
});

test('GET /v1/repos/{owner}/{repo}/pulls?limit=2 paginates (spec 08 §6.2)', async () => {
  const first = await server.request('GET', '/v1/repos/octo/demo/pulls?limit=2');
  assert.equal(first.status, 200);
  const firstBody = first.json() as { items: unknown[]; cursor?: string };
  assert.equal(firstBody.items.length, 2);
  assert.equal(typeof firstBody.cursor, 'string');

  const second = await server.request(
    'GET',
    `/v1/repos/octo/demo/pulls?limit=2&cursor=${firstBody.cursor ?? ''}`,
  );
  assert.equal(second.status, 200);
  const secondBody = second.json() as { items: unknown[]; cursor?: string };
  assert.equal(secondBody.items.length, 1);
  assert.equal(secondBody.cursor, undefined);
});

test('GET /v1/repos/{owner}/{repo}/pulls/{number} answers one pull request (spec 08 §7.3)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/pulls/7');

  assert.equal(response.status, 200);
  const body = response.json() as { number: number; title: string; state: string };
  assert.equal(body.number, 7);
  assert.equal(body.title, 'Add the server');
  assert.equal(body.state, 'open');
});

test('PATCH /v1/repos/{owner}/{repo}/pulls/{number} updates a pull request (spec 08 §7.3)', async () => {
  const response = await server.request('PATCH', '/v1/repos/octo/demo/pulls/7', {
    body: { title: 'Add the server' },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { number: number };
  assert.equal(body.number, 7);
});

test('POST /v1/repos/{owner}/{repo}/pulls/{number}/merge merges (spec 08 §7.3)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/pulls/7/merge', {
    body: { method: 'merge' },
    headers: { 'X-GitRemote-Allow-Destructive': 'true' },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { number: number };
  assert.equal(body.number, 7);
});

test('the merge is refused without the destructive header (spec 08 §6.3)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/pulls/7/merge', {
    body: { method: 'merge' },
  });

  assert.equal(response.status, 501);
  const body = response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'unsupported_capability');
});

test('PUT /v1/repos/{owner}/{repo}/pulls/{number}/reviewers requests reviewers (spec 08 §7.3)', async () => {
  const response = await server.request('PUT', '/v1/repos/octo/demo/pulls/7/reviewers', {
    body: { reviewers: [{ login: 'bob' }] },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { number: number };
  assert.equal(body.number, 7);
});

test('a pull request number that is not a number is a validation error (spec 08 §8.2)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/pulls/seven');

  assert.equal(response.status, 400);
  const body = response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'invalid_input');
});
