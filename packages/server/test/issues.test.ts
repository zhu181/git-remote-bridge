/**
 * The issue routes — spec chapter 08 §7.4.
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
  recorded = installRecordedFetch(loadFixtures('github-repos', 'github-issues'));
  server = await startTestServer();
});

after(async () => {
  await server.close();
  recorded.restore();
});

test('GET /v1/repos/{owner}/{repo}/issues lists the issues (spec 08 §7.4)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/issues');

  assert.equal(response.status, 200);
  const body = response.json() as { items: Array<{ number: number; title: string }> };
  assert.equal(body.items.length, 2);
  assert.equal(body.items[0]?.number, 3);
  assert.equal(body.items[0]?.title, 'A bug');
});

test('GET /v1/repos/{owner}/{repo}/issues?limit=2 paginates (spec 08 §6.2)', async () => {
  const first = await server.request('GET', '/v1/repos/octo/demo/issues?limit=2');
  assert.equal(first.status, 200);
  const firstBody = first.json() as { items: unknown[]; cursor?: string };
  assert.equal(firstBody.items.length, 2);
  assert.equal(typeof firstBody.cursor, 'string');

  const second = await server.request(
    'GET',
    `/v1/repos/octo/demo/issues?limit=2&cursor=${firstBody.cursor ?? ''}`,
  );
  assert.equal(second.status, 200);
  const secondBody = second.json() as { items: unknown[]; cursor?: string };
  assert.equal(secondBody.items.length, 1);
  assert.equal(secondBody.cursor, undefined);
});

test('GET /v1/repos/{owner}/{repo}/issues/{number} answers one issue (spec 08 §7.4)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/issues/3');

  assert.equal(response.status, 200);
  const body = response.json() as { number: number; title: string; state: string };
  assert.equal(body.number, 3);
  assert.equal(body.title, 'A bug');
  assert.equal(body.state, 'open');
});

test('POST /v1/repos/{owner}/{repo}/issues creates an issue (spec 08 §7.4)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/issues', {
    body: { title: 'A fresh issue', body: 'Reported through the server' },
  });

  assert.equal(response.status, 201);
  const body = response.json() as { number: number; title: string };
  assert.equal(body.number, 5);
  assert.equal(body.title, 'A fresh issue');
});

test('PATCH /v1/repos/{owner}/{repo}/issues/{number} updates an issue (spec 08 §7.4)', async () => {
  const response = await server.request('PATCH', '/v1/repos/octo/demo/issues/3', {
    body: { title: 'A bug' },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { number: number };
  assert.equal(body.number, 3);
});

test('POST /v1/repos/{owner}/{repo}/issues/{number}/lock locks an issue (spec 08 §7.4)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/issues/3/lock', {
    body: { locked: true },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { number: number };
  assert.equal(body.number, 3);
});

test('POST /v1/repos/{owner}/{repo}/issues/{number}/transfer transfers an issue (spec 08 §7.4)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/issues/3/transfer', {
    body: { toRepo: 'octo/other' },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { number: number };
  assert.equal(body.number, 3);
});

test('an issue body without a title is refused (spec 08 §8.3)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/issues', {
    body: { body: 'No title here' },
  });

  assert.equal(response.status, 400);
  const body = response.json() as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'bad_request');
  assert.equal(body.error.message, 'Invalid JSON body');
});
