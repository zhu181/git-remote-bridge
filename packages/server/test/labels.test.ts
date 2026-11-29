/**
 * The label routes — spec chapter 08 §7.6.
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
  recorded = installRecordedFetch(loadFixtures('github-labels'));
  server = await startTestServer();
});

after(async () => {
  await server.close();
  recorded.restore();
});

test('GET /v1/repos/{owner}/{repo}/labels lists the labels (spec 08 §7.6)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/labels');

  assert.equal(response.status, 200);
  const body = response.json() as { items: Array<{ name: string; color: string }> };
  assert.equal(body.items.length, 2);
  assert.equal(body.items[0]?.name, 'bug');
  assert.equal(body.items[0]?.color, 'd73a4a');
});

test('GET /v1/repos/{owner}/{repo}/labels?limit=0 is a validation error (spec 08 §6.2)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/labels?limit=0');

  assert.equal(response.status, 400);
  const body = response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'invalid_input');
});

test('GET /v1/repos/{owner}/{repo}/labels/{label} answers one label (spec 08 §7.6)', async () => {
  const response = await server.request('GET', '/v1/repos/octo/demo/labels/bug');

  assert.equal(response.status, 200);
  const body = response.json() as { name: string; description: string };
  assert.equal(body.name, 'bug');
  assert.equal(body.description, 'Something is not working');
});

test('POST /v1/repos/{owner}/{repo}/labels creates a label (spec 08 §7.6)', async () => {
  const response = await server.request('POST', '/v1/repos/octo/demo/labels', {
    body: { name: 'docs', color: '0075ca', description: 'Documentation only' },
  });

  assert.equal(response.status, 201);
  const body = response.json() as { name: string };
  assert.equal(body.name, 'docs');
});

test('PATCH /v1/repos/{owner}/{repo}/labels/{label} updates a label (spec 08 §7.6)', async () => {
  const response = await server.request('PATCH', '/v1/repos/octo/demo/labels/bug', {
    body: { description: 'A changed description' },
  });

  assert.equal(response.status, 200);
  const body = response.json() as { description: string };
  assert.equal(body.description, 'A changed description');
});

test('DELETE /v1/repos/{owner}/{repo}/labels/{label} is gated (spec 08 §6.3)', async () => {
  const response = await server.request('DELETE', '/v1/repos/octo/demo/labels/bug');

  assert.equal(response.status, 501);
  const body = response.json() as { error: { code: string; details?: { reason?: string } } };
  assert.equal(body.error.code, 'unsupported_capability');
  assert.equal(body.error.details?.reason, 'disabled');
});

test('DELETE /v1/repos/{owner}/{repo}/labels/{label} runs with the header (spec 08 §6.3)', async () => {
  const response = await server.request('DELETE', '/v1/repos/octo/demo/labels/bug', {
    headers: { 'X-GitRemote-Allow-Destructive': 'true' },
  });

  assert.equal(response.status, 204);
  assert.equal(response.text, '');
});
